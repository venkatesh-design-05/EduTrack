const crypto = require('crypto');
const express = require('express');
const { readDb, writeDb, addAuditLog, addActivityLog, VALID_STAGES } = require('../lib/db');
const { auth, teacherAccess, sameInstitution, safeWebsiteUrl, getClientIp } = require('../lib/security');
const { searchUniversities } = require('../lib/universities');
const { createNotification } = require('../lib/notify');

const DEFAULT_CHECKLIST_TEMPLATES = [
  { key: 'sop', label: 'Statement of Purpose (SOP)', required: true },
  { key: 'transcripts', label: 'Official Academic Transcripts', required: true },
  { key: 'lors', label: 'Letters of Recommendation (LORs)', required: true },
  { key: 'tests', label: 'Standardized Test Scores (IELTS / TOEFL / GRE / SAT)', required: false },
  { key: 'resume', label: 'Updated Resume / CV', required: true },
  { key: 'passport', label: 'Passport / Government ID Copy', required: false }
];

const VALID_PRIORITIES = ['High', 'Target', 'Safety'];

function buildDefaultChecklist() {
  return DEFAULT_CHECKLIST_TEMPLATES.map((t) => ({
    id: crypto.randomUUID(),
    key: t.key,
    label: t.label,
    required: t.required,
    done: false,
    linkedDocId: '',
    completedAt: null
  }));
}

function sanitizeChecklist(rawChecklist) {
  if (!Array.isArray(rawChecklist)) return [];
  return rawChecklist
    .slice(0, 30)
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const label = String(entry.label || '').trim().slice(0, 140);
      if (label.length < 2) return null;
      const done = Boolean(entry.done);
      return {
        id: String(entry.id || crypto.randomUUID()).slice(0, 80),
        key: String(entry.key || '').trim().slice(0, 40),
        label,
        required: Boolean(entry.required),
        done,
        linkedDocId: String(entry.linkedDocId || '').trim().slice(0, 80),
        completedAt: done ? entry.completedAt || new Date().toISOString() : null
      };
    })
    .filter(Boolean);
}

function makeHistoryEntry({ type = 'updated', title, note = '', fromStage = '', toStage = '', stage = '', actor }) {
  return {
    id: crypto.randomUUID(),
    type,
    title: String(title || 'Application updated').slice(0, 160),
    note: String(note || '').trim().slice(0, 500),
    fromStage: String(fromStage || ''),
    toStage: String(toStage || ''),
    stage: String(stage || toStage || ''),
    actorId: actor?.id || '',
    actorName: actor?.name || 'System',
    actorRole: actor?.role || 'system',
    createdAt: new Date().toISOString()
  };
}

function computeDeadlineMeta(deadlineStr, status, reminderDaysWindow = 14) {
  const clean = String(deadlineStr || '').trim();
  if (!clean) {
    return {
      hasDeadline: false,
      daysRemaining: null,
      urgency: 'none',
      reminderNeeded: false,
      label: 'No deadline set'
    };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  let targetUtc = null;
  if (match) {
    targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  } else {
    const parsed = Date.parse(clean);
    if (!Number.isNaN(parsed)) {
      const dt = new Date(parsed);
      targetUtc = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
    }
  }
  if (targetUtc === null) {
    return {
      hasDeadline: false,
      daysRemaining: null,
      urgency: 'none',
      reminderNeeded: false,
      label: clean
    };
  }

  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysRemaining = Math.round((targetUtc - todayUtc) / 86400000);

  if (['Accepted', 'Rejected'].includes(status)) {
    return {
      hasDeadline: true,
      daysRemaining,
      urgency: 'closed',
      reminderNeeded: false,
      label: `Closed (${clean})`
    };
  }

  let urgency = 'normal';
  let label = `Due in ${daysRemaining}d`;
  if (daysRemaining < 0) {
    urgency = 'overdue';
    label = `Overdue by ${Math.abs(daysRemaining)}d`;
  } else if (daysRemaining === 0) {
    urgency = 'urgent';
    label = 'Due today';
  } else if (daysRemaining <= 7) {
    urgency = 'urgent';
    label = `Due in ${daysRemaining}d`;
  } else if (daysRemaining <= 30) {
    urgency = 'soon';
    label = `Due in ${daysRemaining}d`;
  }

  const isActivePending = ['Interested', 'Applied', 'Under Review'].includes(status);
  const reminderNeeded = isActivePending && daysRemaining <= reminderDaysWindow;

  return {
    hasDeadline: true,
    daysRemaining,
    urgency,
    reminderNeeded,
    label
  };
}

function ensureApplicationFields(item) {
  let mutated = false;
  if (!item.checklistInitialized && (!Array.isArray(item.checklist) || item.checklist.length === 0)) {
    item.checklist = buildDefaultChecklist();
    item.checklistInitialized = true;
    mutated = true;
  } else if (!Array.isArray(item.checklist)) {
    item.checklist = [];
    mutated = true;
  }

  if (!Array.isArray(item.history) || item.history.length === 0) {
    item.history = [
      {
        id: crypto.randomUUID(),
        type: 'created',
        title: `Application tracked (${item.status || 'Interested'})`,
        note: item.course ? `${item.university} — ${item.course}` : item.university || '',
        fromStage: '',
        toStage: item.status || 'Interested',
        stage: item.status || 'Interested',
        actorId: item.userId || '',
        actorName: item.student || 'Student',
        actorRole: 'student',
        createdAt: item.createdAt || new Date().toISOString()
      }
    ];
    mutated = true;
  }

  if (!Array.isArray(item.guidanceNotes)) {
    item.guidanceNotes = [];
    mutated = true;
  }

  if (!VALID_PRIORITIES.includes(item.priority)) {
    item.priority = 'Target';
    mutated = true;
  }

  if (typeof item.portalUrl !== 'string') {
    item.portalUrl = '';
    mutated = true;
  }

  return mutated;
}

function enrichApplicationRecord(item, owner, reminderDays = 14) {
  ensureApplicationFields(item);
  const totalChecklist = item.checklist.length;
  const completedChecklist = item.checklist.filter((c) => c.done).length;
  const requiredItems = item.checklist.filter((c) => c.required);
  const completedRequired = requiredItems.filter((c) => c.done).length;

  return {
    ...item,
    student: owner?.name || item.student || 'Student',
    studentEmail: owner?.email || '',
    studentInstitution: owner?.institution || '',
    checklistSummary: {
      total: totalChecklist,
      completed: completedChecklist,
      requiredTotal: requiredItems.length,
      requiredCompleted: completedRequired,
      percent: totalChecklist ? Math.round((completedChecklist / totalChecklist) * 100) : 100
    },
    deadlineMeta: computeDeadlineMeta(item.deadline, item.status, reminderDays)
  };
}

function canViewApplication(reqUser, item, owner) {
  if (reqUser.role === 'superadmin') return true;
  if (item.userId === reqUser.id) return true;
  if (['teacher', 'admin'].includes(reqUser.role)) {
    return Boolean(owner && sameInstitution(owner.institution, reqUser.institution));
  }
  return false;
}

function createApplicationsRouter() {
  const router = express.Router();

  router.get('/api/applications', auth, (req, res) => {
    const db = readDb();
    const usersById = new Map(db.users.map((u) => [u.id, u]));
    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    let dirty = false;

    for (const appItem of db.applications) {
      if (ensureApplicationFields(appItem)) dirty = true;
    }
    if (dirty) writeDb(db);

    let list;
    if (req.user.role === 'superadmin') {
      list = db.applications;
    } else if (['admin', 'teacher'].includes(req.user.role)) {
      list = db.applications.filter((a) => {
        const owner = usersById.get(a.userId);
        return owner && sameInstitution(owner.institution, req.user.institution);
      });
    } else {
      list = db.applications.filter((a) => a.userId === req.user.id);
    }

    const statusFilter = String(req.query.status || '').trim();
    const countryFilter = String(req.query.country || '').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const sortBy = String(req.query.sort || 'recent').trim();

    if (statusFilter && statusFilter !== 'all') {
      list = list.filter((a) => a.status === statusFilter);
    }
    if (countryFilter && countryFilter !== 'all') {
      list = list.filter((a) => String(a.country || '').toLowerCase() === countryFilter);
    }
    if (q) {
      list = list.filter((a) => {
        const owner = usersById.get(a.userId);
        return [a.university, a.course, a.country, a.city, a.student, a.notes, owner?.email]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      });
    }

    const enriched = list.map((a) => enrichApplicationRecord(a, usersById.get(a.userId), reminderDays));

    if (sortBy === 'deadline') {
      enriched.sort((a, b) => {
        const ad = a.deadlineMeta?.hasDeadline ? a.deadlineMeta.daysRemaining : 99999;
        const bd = b.deadlineMeta?.hasDeadline ? b.deadlineMeta.daysRemaining : 99999;
        return ad - bd;
      });
    } else if (sortBy === 'readiness') {
      enriched.sort((a, b) => (a.checklistSummary?.percent || 0) - (b.checklistSummary?.percent || 0));
    }

    res.json(enriched);
  });

  router.get('/api/applications/summary/deadlines', auth, (req, res) => {
    const db = readDb();
    const usersById = new Map(db.users.map((u) => [u.id, u]));
    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    const items = db.applications
      .filter((a) => {
        if (req.user.role === 'superadmin') return true;
        if (['admin', 'teacher'].includes(req.user.role)) {
          const owner = usersById.get(a.userId);
          return owner && sameInstitution(owner.institution, req.user.institution);
        }
        return a.userId === req.user.id;
      })
      .map((a) => enrichApplicationRecord(a, usersById.get(a.userId), reminderDays))
      .filter((a) => a.deadlineMeta.hasDeadline && !['Accepted', 'Rejected'].includes(a.status))
      .sort((a, b) => a.deadlineMeta.daysRemaining - b.deadlineMeta.daysRemaining);

    res.json({
      reminderDaysWindow: reminderDays,
      overdueCount: items.filter((i) => i.deadlineMeta.urgency === 'overdue').length,
      urgentCount: items.filter((i) => i.deadlineMeta.urgency === 'urgent').length,
      upcoming: items.slice(0, 20)
    });
  });

  router.get('/api/applications/:id', auth, async (req, res) => {
    const db = readDb();
    const item = db.applications.find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Application not found.' });

    const owner = db.users.find((u) => u.id === item.userId);
    if (!canViewApplication(req.user, item, owner)) {
      return res.status(403).json({ error: 'Not authorized to view this application.' });
    }

    if (ensureApplicationFields(item)) writeDb(db);
    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    const enriched = enrichApplicationRecord(item, owner, reminderDays);

    let universityProfile = null;
    try {
      const matches = await searchUniversities({ q: item.university, country: item.country || 'all', limit: 3 });
      universityProfile =
        matches.find((u) => u.name.toLowerCase() === item.university.toLowerCase()) || matches[0] || null;
    } catch {
      universityProfile = null;
    }

    const linkedDocuments = (db.documents || [])
      .filter((d) => d.userId === item.userId)
      .map((d) => ({
        id: d.id,
        title: d.title,
        category: d.category,
        status: d.status,
        fileName: d.originalName
      }));

    res.json({
      application: enriched,
      universityProfile,
      studentDocuments: linkedDocuments
    });
  });

  router.post('/api/applications', auth, (req, res) => {
    if (req.user.role === 'superadmin') {
      return res.status(403).json({ error: 'Super Admin accounts supervise the platform and cannot submit student applications.' });
    }
    const university = String(req.body.university || '').trim();
    const course = String(req.body.course || '').trim();
    if (university.length < 2 || course.length < 2) {
      return res.status(400).json({ error: 'University name and course are required.' });
    }

    const requestedStatus = String(req.body.status || 'Applied').trim();
    const allowedStudentInitial = ['Interested', 'Applied'];
    const status = allowedStudentInitial.includes(requestedStatus) ? requestedStatus : 'Applied';
    const requestedPriority = String(req.body.priority || 'Target').trim();
    const priority = VALID_PRIORITIES.includes(requestedPriority) ? requestedPriority : 'Target';

    const db = readDb();
    const customChecklist = sanitizeChecklist(req.body.checklist);
    const checklist = customChecklist.length ? customChecklist : buildDefaultChecklist();
    const now = new Date().toISOString();

    const item = {
      id: crypto.randomUUID(),
      userId: req.user.id,
      student: req.user.name,
      university: university.slice(0, 180),
      country: String(req.body.country || '').trim().slice(0, 100) || 'International',
      city: String(req.body.city || '').trim().slice(0, 100),
      website: safeWebsiteUrl(req.body.website),
      portalUrl: safeWebsiteUrl(req.body.portalUrl),
      course: course.slice(0, 160),
      intake: String(req.body.intake || '').trim().slice(0, 60),
      deadline: String(req.body.deadline || '').trim().slice(0, 40),
      priority,
      notes: String(req.body.notes || '').trim().slice(0, 500),
      staffNotes: '',
      status,
      checklistInitialized: true,
      checklist,
      history: [
        makeHistoryEntry({
          type: 'created',
          title: `Created application as ${status}`,
          note: `${university} — ${course}`,
          toStage: status,
          stage: status,
          actor: req.user
        })
      ],
      guidanceNotes: [],
      createdAt: now,
      updatedAt: now
    };

    db.applications.unshift(item);
    addActivityLog(db, {
      userId: req.user.id,
      type: 'application',
      title: `Added application: ${item.university}`,
      detail: `${item.course} (${item.status})`
    });
    writeDb(db);

    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    res.status(201).json(enrichApplicationRecord(item, req.user, reminderDays));
  });

  router.patch('/api/applications/:id', auth, (req, res) => {
    const db = readDb();
    const item = db.applications.find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Application not found.' });

    const owner = db.users.find((u) => u.id === item.userId);
    const isSupervisor = ['teacher', 'admin', 'superadmin'].includes(req.user.role);
    const isOwner = item.userId === req.user.id;
    if (!isOwner && !isSupervisor) {
      return res.status(403).json({ error: 'Not authorized to update this application.' });
    }
    if (!isOwner && ['teacher', 'admin'].includes(req.user.role) && (!owner || !sameInstitution(owner.institution, req.user.institution))) {
      return res.status(403).json({ error: 'You can only review applications from students in your own college.' });
    }

    ensureApplicationFields(item);
    const prevStatus = item.status;
    const prevDeadline = item.deadline;
    const changes = [];

    if (isOwner) {
      if (req.body.university !== undefined) {
        const uni = String(req.body.university).trim().slice(0, 180);
        if (uni.length < 2) return res.status(400).json({ error: 'University name is required.' });
        if (uni !== item.university) changes.push('university');
        item.university = uni;
      }
      if (req.body.course !== undefined) {
        const course = String(req.body.course).trim().slice(0, 160);
        if (course.length < 2) return res.status(400).json({ error: 'Course name is required.' });
        if (course !== item.course) changes.push('course');
        item.course = course;
      }
      if (req.body.country !== undefined) item.country = String(req.body.country).trim().slice(0, 100) || 'International';
      if (req.body.city !== undefined) item.city = String(req.body.city).trim().slice(0, 100);
      if (req.body.website !== undefined) item.website = safeWebsiteUrl(req.body.website);
      if (req.body.portalUrl !== undefined) item.portalUrl = safeWebsiteUrl(req.body.portalUrl);
      if (req.body.intake !== undefined) item.intake = String(req.body.intake).trim().slice(0, 60);
      if (req.body.deadline !== undefined) {
        const nextDeadline = String(req.body.deadline).trim().slice(0, 40);
        if (nextDeadline !== prevDeadline) changes.push(`deadline (${nextDeadline || 'cleared'})`);
        item.deadline = nextDeadline;
      }
      if (req.body.priority !== undefined && VALID_PRIORITIES.includes(String(req.body.priority).trim())) {
        item.priority = String(req.body.priority).trim();
      }
      if (req.body.notes !== undefined) item.notes = String(req.body.notes).trim().slice(0, 500);

      if (Array.isArray(req.body.checklist)) {
        item.checklist = sanitizeChecklist(req.body.checklist);
        item.checklistInitialized = true;
      }

      if (req.body.status !== undefined && !isSupervisor) {
        const nextStatus = String(req.body.status).trim();
        if (!['Interested', 'Applied'].includes(nextStatus)) {
          return res.status(403).json({ error: 'Students can only switch between Interested and Applied.' });
        }
        item.status = nextStatus;
      }
    }

    if (isSupervisor) {
      if (req.body.status !== undefined) {
        const nextStatus = String(req.body.status).trim();
        if (!VALID_STAGES.includes(nextStatus)) {
          return res.status(400).json({ error: `Invalid stage. Allowed: ${VALID_STAGES.join(', ')}` });
        }
        item.status = nextStatus;
      }
      if (req.body.staffNotes !== undefined) {
        const noteStr = String(req.body.staffNotes).trim().slice(0, 500);
        if (noteStr && noteStr !== item.staffNotes) {
          item.guidanceNotes.unshift({
            id: crypto.randomUUID(),
            authorId: req.user.id,
            authorName: req.user.name,
            authorRole: req.user.role,
            text: noteStr,
            createdAt: new Date().toISOString()
          });
        }
        item.staffNotes = noteStr;
      }
      item.updatedBy = req.user.name;
    }

    if (item.status !== prevStatus) {
      item.history.unshift(
        makeHistoryEntry({
          type: 'stage_change',
          title: `Stage updated: ${prevStatus} → ${item.status}`,
          note: isSupervisor && req.body.staffNotes ? String(req.body.staffNotes).trim() : '',
          fromStage: prevStatus,
          toStage: item.status,
          stage: item.status,
          actor: req.user
        })
      );
      if (owner) {
        addActivityLog(db, {
          userId: owner.id,
          type: 'application',
          title: `${item.university}: ${item.status}`,
          detail: `${item.course} moved from ${prevStatus} to ${item.status}`
        });
        if (req.user.id !== owner.id) {
          createNotification(db, {
            user: owner,
            type: 'application',
            title: `Application Update: ${item.university}`,
            message: `${req.user.name} moved your ${item.course} application from ${prevStatus} to ${item.status}.`,
            linkPage: 'applications',
            emailPrefKey: 'emailAppUpdates'
          });
        }
      }
    } else if (changes.length) {
      item.history.unshift(
        makeHistoryEntry({
          type: 'updated',
          title: `Updated ${changes.join(', ')}`,
          stage: item.status,
          actor: req.user
        })
      );
    }

    item.history = item.history.slice(0, 50);
    item.updatedAt = new Date().toISOString();
    writeDb(db);

    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    res.json(enrichApplicationRecord(item, owner, reminderDays));
  });

  router.patch('/api/applications/:id/status', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const item = db.applications.find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Application not found.' });

    const owner = db.users.find((u) => u.id === item.userId);
    if (['teacher', 'admin'].includes(req.user.role) && (!owner || !sameInstitution(owner.institution, req.user.institution))) {
      return res.status(403).json({ error: 'You can only update applications for students in your own college.' });
    }

    const nextStatus = String(req.body.status || '').trim();
    if (!VALID_STAGES.includes(nextStatus)) {
      return res.status(400).json({ error: `Invalid status. Allowed: ${VALID_STAGES.join(', ')}` });
    }

    ensureApplicationFields(item);
    const prevStatus = item.status;
    item.status = nextStatus;

    let noteText = '';
    if (req.body.staffNotes !== undefined) {
      noteText = String(req.body.staffNotes).trim().slice(0, 500);
      if (noteText && noteText !== item.staffNotes) {
        item.guidanceNotes.unshift({
          id: crypto.randomUUID(),
          authorId: req.user.id,
          authorName: req.user.name,
          authorRole: req.user.role,
          text: noteText,
          createdAt: new Date().toISOString()
        });
      }
      item.staffNotes = noteText;
    }

    if (prevStatus !== nextStatus || noteText) {
      item.history.unshift(
        makeHistoryEntry({
          type: prevStatus !== nextStatus ? 'stage_change' : 'guidance',
          title:
            prevStatus !== nextStatus
              ? `Faculty changed stage: ${prevStatus} → ${nextStatus}`
              : 'Faculty review note updated',
          note: noteText,
          fromStage: prevStatus,
          toStage: nextStatus,
          stage: nextStatus,
          actor: req.user
        })
      );
      item.history = item.history.slice(0, 50);
    }

    if (owner && prevStatus !== nextStatus) {
      addActivityLog(db, {
        userId: owner.id,
        type: 'application',
        title: `${item.university} marked ${nextStatus}`,
        detail: `Reviewed by ${req.user.name}`
      });
      if (req.user.id !== owner.id) {
        createNotification(db, {
          user: owner,
          type: 'application',
          title: `Application Status: ${nextStatus}`,
          message: `${req.user.name} updated ${item.university} (${item.course}) to ${nextStatus}.${noteText ? ` Note: ${noteText}` : ''}`,
          linkPage: 'applications',
          emailPrefKey: 'emailAppUpdates'
        });
      }
    }

    item.updatedBy = req.user.name;
    item.updatedAt = new Date().toISOString();
    writeDb(db);

    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    res.json(enrichApplicationRecord(item, owner, reminderDays));
  });

  router.patch('/api/applications/:id/checklist', auth, (req, res) => {
    const db = readDb();
    const item = db.applications.find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Application not found.' });

    const owner = db.users.find((u) => u.id === item.userId);
    const isOwner = item.userId === req.user.id;
    const isSupervisor = ['teacher', 'admin', 'superadmin'].includes(req.user.role);
    if (!isOwner && !isSupervisor) {
      return res.status(403).json({ error: 'Not authorized to modify checklist.' });
    }
    if (!isOwner && ['teacher', 'admin'].includes(req.user.role) && (!owner || !sameInstitution(owner.institution, req.user.institution))) {
      return res.status(403).json({ error: 'College boundary prevents modifying external student checklists.' });
    }

    ensureApplicationFields(item);
    const now = new Date().toISOString();

    if (req.body.toggleId) {
      const target = item.checklist.find((c) => c.id === String(req.body.toggleId));
      if (!target) return res.status(404).json({ error: 'Checklist item not found.' });
      target.done = !target.done;
      target.completedAt = target.done ? now : null;
      item.history.unshift(
        makeHistoryEntry({
          type: 'checklist',
          title: `${target.done ? 'Completed' : 'Reopened'} checklist item: ${target.label}`,
          stage: item.status,
          actor: req.user
        })
      );
    } else if (req.body.addLabel) {
      const label = String(req.body.addLabel || '').trim().slice(0, 140);
      if (label.length < 2) return res.status(400).json({ error: 'Checklist label must be at least 2 characters.' });
      if (item.checklist.length >= 30) return res.status(400).json({ error: 'Maximum 30 checklist items per application.' });
      const newEntry = {
        id: crypto.randomUUID(),
        key: '',
        label,
        required: Boolean(req.body.required),
        done: false,
        linkedDocId: '',
        completedAt: null
      };
      item.checklist.push(newEntry);
      item.history.unshift(
        makeHistoryEntry({
          type: 'checklist',
          title: `Added checklist requirement: ${label}`,
          stage: item.status,
          actor: req.user
        })
      );
    } else if (req.body.removeId) {
      const removeId = String(req.body.removeId);
      const removed = item.checklist.find((c) => c.id === removeId);
      if (!removed) return res.status(404).json({ error: 'Checklist item not found.' });
      item.checklist = item.checklist.filter((c) => c.id !== removeId);
    } else if (req.body.itemId) {
      const target = item.checklist.find((c) => c.id === String(req.body.itemId));
      if (!target) return res.status(404).json({ error: 'Checklist item not found.' });
      if (req.body.done !== undefined) {
        target.done = Boolean(req.body.done);
        target.completedAt = target.done ? now : null;
      }
      if (req.body.label !== undefined) {
        const lbl = String(req.body.label || '').trim().slice(0, 140);
        if (lbl.length >= 2) target.label = lbl;
      }
      if (req.body.linkedDocId !== undefined) {
        target.linkedDocId = String(req.body.linkedDocId || '').trim().slice(0, 80);
      }
    } else if (Array.isArray(req.body.items)) {
      item.checklist = sanitizeChecklist(req.body.items);
    } else {
      return res.status(400).json({ error: 'Provide toggleId, addLabel, removeId, itemId, or items.' });
    }

    item.checklistInitialized = true;
    item.history = item.history.slice(0, 50);
    item.updatedAt = now;
    writeDb(db);

    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    res.json(enrichApplicationRecord(item, owner, reminderDays));
  });

  router.post('/api/applications/:id/guidance', auth, (req, res) => {
    const db = readDb();
    const item = db.applications.find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Application not found.' });

    const owner = db.users.find((u) => u.id === item.userId);
    if (!canViewApplication(req.user, item, owner)) {
      return res.status(403).json({ error: 'Not authorized to post guidance on this application.' });
    }

    const text = String(req.body.text || '').trim().slice(0, 800);
    if (text.length < 2) {
      return res.status(400).json({ error: 'Guidance note must be at least 2 characters.' });
    }

    ensureApplicationFields(item);
    const note = {
      id: crypto.randomUUID(),
      authorId: req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      text,
      createdAt: new Date().toISOString()
    };

    item.guidanceNotes.unshift(note);
    item.guidanceNotes = item.guidanceNotes.slice(0, 60);
    if (['teacher', 'admin', 'superadmin'].includes(req.user.role)) {
      item.staffNotes = text.slice(0, 500);
      item.updatedBy = req.user.name;
    }

    item.history.unshift(
      makeHistoryEntry({
        type: 'guidance',
        title: `${req.user.role === 'student' ? 'Student' : 'Faculty'} note added`,
        note: text.slice(0, 200),
        stage: item.status,
        actor: req.user
      })
    );
    item.history = item.history.slice(0, 50);
    item.updatedAt = new Date().toISOString();

    if (owner && req.user.id !== owner.id) {
      addActivityLog(db, {
        userId: owner.id,
        type: 'guidance',
        title: `Faculty guidance on ${item.university}`,
        detail: `${req.user.name}: ${text.slice(0, 80)}`
      });
      createNotification(db, {
        user: owner,
        type: 'guidance',
        title: `New Faculty Guidance: ${item.university}`,
        message: `${req.user.name} added guidance on ${item.course}: "${text.slice(0, 180)}"`,
        linkPage: 'applications',
        emailPrefKey: 'emailAppUpdates'
      });
    }

    writeDb(db);
    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    res.status(201).json({
      note,
      application: enrichApplicationRecord(item, owner, reminderDays)
    });
  });

  router.delete('/api/applications/:id', auth, (req, res) => {
    const db = readDb();
    const idx = db.applications.findIndex((x) => x.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Application not found.' });

    const item = db.applications[idx];
    const owner = db.users.find((u) => u.id === item.userId);
    if (item.userId !== req.user.id && !['admin', 'superadmin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Not authorized to delete this application.' });
    }
    if (item.userId !== req.user.id && req.user.role === 'admin' && (!owner || !sameInstitution(owner.institution, req.user.institution))) {
      return res.status(403).json({ error: 'You can only delete applications belonging to students in your own college.' });
    }

    db.applications.splice(idx, 1);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'application_deleted',
      targetType: 'application',
      targetId: item.id,
      institution: owner?.institution || req.user.institution || '',
      details: `Deleted application for ${item.university} (${item.course})`,
      ip: getClientIp(req),
      severity: req.user.id !== item.userId ? 'warn' : 'info'
    });
    writeDb(db);
    res.json({ ok: true });
  });

  return router;
}

module.exports = {
  createApplicationsRouter,
  DEFAULT_CHECKLIST_TEMPLATES,
  computeDeadlineMeta,
  ensureApplicationFields,
  enrichApplicationRecord
};
