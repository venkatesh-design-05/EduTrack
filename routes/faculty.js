const express = require('express');
const { readDb, VALID_STAGES } = require('../lib/db');
const { auth, teacherAccess, sameInstitution, computeProfileCompletion } = require('../lib/security');
const { computeDeadlineMeta } = require('./applications');

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function escapeCsvCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function getScopedStudents(db, reqUser) {
  return (db.users || []).filter((u) => {
    if (u.role !== 'student') return false;
    if (reqUser.role === 'superadmin') return true;
    return sameInstitution(u.institution, reqUser.institution);
  });
}

function analyzeStudentNeedsGuidance(student, studentApps, studentDocs, reminderDays = 14) {
  const completion = computeProfileCompletion(student);
  const reasons = [];
  let priorityScore = 0;

  if (completion.percent < 60) {
    reasons.push(`Profile only ${completion.percent}% complete`);
    priorityScore += 3;
  }

  if (!studentApps.length) {
    reasons.push('No university applications started yet');
    priorityScore += 2;
  }

  const urgentDeadlines = studentApps.filter((a) => {
    const dm = computeDeadlineMeta(a.deadline, a.status, reminderDays);
    return dm.reminderNeeded;
  });
  if (urgentDeadlines.length) {
    reasons.push(`${urgentDeadlines.length} urgent admission deadline(s)`);
    priorityScore += 4;
  }

  const revisionDocs = studentDocs.filter((d) => d.status === 'Needs Revision');
  if (revisionDocs.length) {
    reasons.push(`${revisionDocs.length} document(s) need revision`);
    priorityScore += 3;
  }

  const pendingDocs = studentDocs.filter((d) => d.status === 'Pending');
  if (pendingDocs.length) {
    reasons.push(`${pendingDocs.length} document(s) pending faculty review`);
    priorityScore += 2;
  }

  return {
    needsGuidance: reasons.length > 0,
    priorityScore,
    reasons,
    profilePercent: completion.percent,
    applicationCount: studentApps.length,
    documentCount: studentDocs.length
  };
}

function createFacultyRouter() {
  const router = express.Router();

  router.get('/api/faculty/insights', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);
    const students = getScopedStudents(db, req.user);
    const studentIds = new Set(students.map((s) => s.id));

    const scopedApps = (db.applications || []).filter((a) => studentIds.has(a.userId));
    const scopedDocs = (db.documents || []).filter((d) => studentIds.has(d.userId));

    const appsByUser = new Map();
    for (const a of scopedApps) {
      if (!appsByUser.has(a.userId)) appsByUser.set(a.userId, []);
      appsByUser.get(a.userId).push(a);
    }

    const docsByUser = new Map();
    for (const d of scopedDocs) {
      if (!docsByUser.has(d.userId)) docsByUser.set(d.userId, []);
      docsByUser.get(d.userId).push(d);
    }

    const guidanceQueue = [];
    let profileSum = 0;

    for (const stu of students) {
      const sApps = appsByUser.get(stu.id) || [];
      const sDocs = docsByUser.get(stu.id) || [];
      const analysis = analyzeStudentNeedsGuidance(stu, sApps, sDocs, reminderDays);
      profileSum += analysis.profilePercent;
      if (analysis.needsGuidance) {
        guidanceQueue.push({
          id: stu.id,
          name: stu.name,
          email: stu.email,
          institution: stu.institution || '',
          targetDegree: stu.targetDegree || '',
          targetField: stu.targetField || '',
          ...analysis
        });
      }
    }

    guidanceQueue.sort((a, b) => b.priorityScore - a.priorityScore);

    const countryCounts = {};
    const uniCounts = {};
    const courseCounts = {};
    const stageCounts = Object.fromEntries(VALID_STAGES.map((s) => [s, 0]));

    for (const a of scopedApps) {
      if (stageCounts[a.status] !== undefined) stageCounts[a.status] += 1;
      const c = a.country || 'International';
      countryCounts[c] = (countryCounts[c] || 0) + 1;
      const u = a.university || 'Unknown';
      uniCounts[u] = (uniCounts[u] || 0) + 1;
      const course = a.course || 'General';
      courseCounts[course] = (courseCounts[course] || 0) + 1;
    }

    const topSort = (obj) =>
      Object.entries(obj)
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

    res.json({
      cohortSummary: {
        totalStudents: students.length,
        avgProfileCompletion: students.length ? Math.round(profileSum / students.length) : 0,
        totalApplications: scopedApps.length,
        pendingDocReviews: scopedDocs.filter((d) => d.status === 'Pending').length,
        studentsNeedingGuidance: guidanceQueue.length
      },
      stageCounts,
      topCountries: topSort(countryCounts),
      topUniversities: topSort(uniCounts),
      topCourses: topSort(courseCounts),
      guidanceQueue: guidanceQueue.slice(0, 30)
    });
  });

  router.get('/api/faculty/students/:id/report', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const student = db.users.find((u) => u.id === req.params.id && u.role === 'student');
    if (!student) return res.status(404).json({ error: 'Student account not found.' });

    if (['teacher', 'admin'].includes(req.user.role) && !sameInstitution(student.institution, req.user.institution)) {
      return res.status(403).json({ error: 'You can only generate reports for students in your own college.' });
    }

    const apps = (db.applications || []).filter((a) => a.userId === student.id);
    const docs = (db.documents || []).filter((d) => d.userId === student.id);
    const completion = computeProfileCompletion(student);
    const format = String(req.query.format || 'html').toLowerCase();

    if (format === 'json') {
      return res.json({
        generatedAt: new Date().toISOString(),
        reviewedBy: req.user.name,
        student: {
          name: student.name,
          email: student.email,
          institution: student.institution || '',
          gpa: student.gpa || '',
          targetDegree: student.targetDegree || '',
          targetField: student.targetField || '',
          preferredCountries: student.preferredCountries || '',
          skills: student.skills || []
        },
        profileCompletion: completion,
        applications: apps.map((a) => ({ university: a.university, course: a.course, status: a.status, deadline: a.deadline })),
        documents: docs.map((d) => ({ title: d.title, category: d.category, status: d.status }))
      });
    }

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Faculty Progress Report — ${escapeHtml(student.name)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #18181b; margin: 36px auto; max-width: 820px; line-height: 1.5; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .meta { color: #52525b; font-size: 13px; margin-bottom: 22px; }
    .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; background: #fff7ed; color: #c2410c; border: 1px solid #fdba74; font-size: 12px; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0 22px; font-size: 13px; }
    th, td { border: 1px solid #e4e4e7; padding: 8px 10px; text-align: left; }
    th { background: #fafafa; }
    .box { border: 1px solid #e4e4e7; border-radius: 10px; padding: 14px; margin-bottom: 16px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:center">
    <div>
      <h1>EduTrack Faculty Progress Report</h1>
      <div class="meta">Student: <b>${escapeHtml(student.name)}</b> (${escapeHtml(student.email)}) · Reviewed by: ${escapeHtml(req.user.name)} · Generated ${new Date().toLocaleDateString()}</div>
    </div>
    <button class="no-print" onclick="window.print()" style="padding:8px 14px;background:#f97316;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer">Print / Save PDF</button>
  </div>

  <div class="box">
    <b>Academic Profile</b> <span class="badge">${completion.percent}% Complete</span>
    <p><b>Institution:</b> ${escapeHtml(student.institution || 'Not specified')}<br>
    <b>Target Study:</b> ${escapeHtml(`${student.targetDegree || ''} ${student.targetField || ''}`.trim() || 'Not specified')} · <b>GPA:</b> ${escapeHtml(student.gpa || 'N/A')}<br>
    <b>Skills:</b> ${escapeHtml((student.skills || []).join(', ') || 'None listed')}</p>
  </div>

  <h3>Applications (${apps.length})</h3>
  <table>
    <thead><tr><th>University</th><th>Course</th><th>Country</th><th>Deadline</th><th>Stage</th><th>Faculty Notes</th></tr></thead>
    <tbody>
      ${apps.length ? apps.map((a) => `<tr><td>${escapeHtml(a.university)}</td><td>${escapeHtml(a.course)}</td><td>${escapeHtml(a.country)}</td><td>${escapeHtml(a.deadline || '—')}</td><td>${escapeHtml(a.status)}</td><td>${escapeHtml(a.staffNotes || '—')}</td></tr>`).join('') : '<tr><td colspan="6">No applications recorded.</td></tr>'}
    </tbody>
  </table>

  <h3>Document Verification Status (${docs.length})</h3>
  <table>
    <thead><tr><th>Document Title</th><th>Category</th><th>Status</th><th>Reviewer Notes</th></tr></thead>
    <tbody>
      ${docs.length ? docs.map((d) => `<tr><td>${escapeHtml(d.title)}</td><td>${escapeHtml(d.category)}</td><td>${escapeHtml(d.status)}</td><td>${escapeHtml(d.reviewerNotes || '—')}</td></tr>`).join('') : '<tr><td colspan="4">No documents uploaded yet.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  router.get('/api/faculty/export/cohort.csv', auth, teacherAccess, (req, res) => {
    const db = readDb();
    const students = getScopedStudents(db, req.user);
    const appsByUser = new Map();
    for (const a of db.applications || []) {
      if (!appsByUser.has(a.userId)) appsByUser.set(a.userId, []);
      appsByUser.get(a.userId).push(a);
    }

    const header = ['Student Name', 'Institution', 'Target Degree', 'Target Field', 'Profile %', 'Applications', 'Accepted', 'Under Review'];
    const rows = students.map((s) => {
      const sApps = appsByUser.get(s.id) || [];
      const comp = computeProfileCompletion(s);
      return [
        s.name,
        s.institution || '',
        s.targetDegree || '',
        s.targetField || '',
        `${comp.percent}%`,
        sApps.length,
        sApps.filter((a) => a.status === 'Accepted').length,
        sApps.filter((a) => a.status === 'Under Review').length
      ].map(escapeCsvCell).join(',');
    });

    const csv = [header.map(escapeCsvCell).join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="edutrack-cohort-report.csv"');
    res.send(csv);
  });

  return router;
}

module.exports = {
  createFacultyRouter
};
