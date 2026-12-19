const crypto = require('crypto');
const express = require('express');
const { readDb, writeDb, addAuditLog, addActivityLog } = require('../lib/db');
const { auth, adminAccess, safeWebsiteUrl, sanitizeList, getClientIp } = require('../lib/security');
const { VERIFIED_SCHOLARSHIPS_SEED, getMergedScholarships } = require('../lib/scholarships');
const { computeDeadlineMeta } = require('./applications');

const VALID_SCHOLARSHIP_CATEGORIES = ['Government', 'International', 'University', 'Private'];

function enrichScholarship(s, savedIdsSet, reminderDays = 14) {
  const dm = s.deadlineDate
    ? computeDeadlineMeta(s.deadlineDate, 'Interested', reminderDays)
    : { hasDeadline: false, daysRemaining: null, urgency: 'none', reminderNeeded: false, label: 'Verify on official portal' };

  return {
    ...s,
    saved: savedIdsSet ? savedIdsSet.has(s.id) : false,
    deadlineMeta: dm
  };
}

function createScholarshipsRouter() {
  const router = express.Router();

  router.get('/api/scholarships', auth, (req, res) => {
    const db = readDb();
    const me = db.users.find((u) => u.id === req.user.id);
    const savedSet = new Set(Array.isArray(me?.savedScholarships) ? me.savedScholarships : []);
    const reminderDays = Number(db.platformSettings?.reminderDaysBeforeDeadline || 14);

    let list = getMergedScholarships(db);

    const category = String(req.query.category || 'all').trim();
    const country = String(req.query.country || 'all').trim().toLowerCase();
    const degree = String(req.query.degree || 'all').trim().toLowerCase();
    const savedOnly = String(req.query.saved || '') === 'true';
    const q = String(req.query.q || '').trim().toLowerCase();

    if (category && category !== 'all') {
      list = list.filter((s) => s.category === category);
    }
    if (country && country !== 'all') {
      list = list.filter(
        (s) =>
          String(s.country || '').toLowerCase().includes(country) ||
          String(s.country || '').toLowerCase().includes('global')
      );
    }
    if (degree && degree !== 'all') {
      list = list.filter((s) =>
        (s.degreeLevels || []).some((d) => String(d).toLowerCase().includes(degree))
      );
    }
    if (savedOnly) {
      list = list.filter((s) => savedSet.has(s.id));
    }
    if (q) {
      list = list.filter((s) =>
        [
          s.title,
          s.provider,
          s.country,
          s.category,
          s.eligibility,
          s.fundingSummary,
          ...(s.fields || []),
          ...(s.requiredDocs || [])
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }

    const enriched = list.map((s) => enrichScholarship(s, savedSet, reminderDays));
    res.json({
      categories: VALID_SCHOLARSHIP_CATEGORIES,
      savedCount: savedSet.size,
      scholarships: enriched
    });
  });

  router.post('/api/scholarships/:id/save', auth, (req, res) => {
    if (req.user.role === 'superadmin') {
      return res.status(403).json({ error: 'Super Admin accounts supervise the platform.' });
    }
    const db = readDb();
    const all = getMergedScholarships(db);
    const target = all.find((s) => s.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'Scholarship not found.' });

    const me = db.users.find((u) => u.id === req.user.id);
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (!Array.isArray(me.savedScholarships)) me.savedScholarships = [];
    if (!me.savedScholarships.includes(target.id)) {
      me.savedScholarships.unshift(target.id);
      addActivityLog(db, {
        userId: me.id,
        type: 'scholarship',
        title: `Saved scholarship: ${target.title}`,
        detail: `${target.category} · ${target.country}`
      });
      writeDb(db);
    }
    res.json({ ok: true, savedScholarships: me.savedScholarships });
  });

  router.delete('/api/scholarships/:id/save', auth, (req, res) => {
    const db = readDb();
    const me = db.users.find((u) => u.id === req.user.id);
    if (!me) return res.status(404).json({ error: 'User not found.' });
    me.savedScholarships = (me.savedScholarships || []).filter((id) => id !== req.params.id);
    writeDb(db);
    res.json({ ok: true, savedScholarships: me.savedScholarships });
  });

  router.post('/api/admin/scholarships', auth, adminAccess, (req, res) => {
    const title = String(req.body.title || '').trim().slice(0, 160);
    const provider = String(req.body.provider || '').trim().slice(0, 160);
    const category = String(req.body.category || 'University').trim();
    const country = String(req.body.country || '').trim().slice(0, 100);
    const officialUrl = safeWebsiteUrl(req.body.officialUrl);
    const eligibility = String(req.body.eligibility || '').trim().slice(0, 600);
    const fundingSummary = String(req.body.fundingSummary || '').trim().slice(0, 400);

    if (title.length < 3 || !provider || !officialUrl) {
      return res.status(400).json({
        error: 'Title, provider organization, and a valid https:// official URL are required.'
      });
    }
    if (!VALID_SCHOLARSHIP_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: `Category must be one of: ${VALID_SCHOLARSHIP_CATEGORIES.join(', ')}` });
    }

    const db = readDb();
    if (!Array.isArray(db.scholarships)) db.scholarships = [];
    const nowDate = new Date().toISOString().slice(0, 10);

    const record = {
      id: `sch-${crypto.randomUUID().slice(0, 8)}`,
      title,
      provider,
      category,
      country: country || 'International',
      degreeLevels: sanitizeList(req.body.degreeLevels || ["Master's"], 8, 50),
      fields: sanitizeList(req.body.fields || ['All Disciplines'], 12, 60),
      fundingSummary: fundingSummary || 'Verify current award coverage on the official scholarship portal.',
      eligibility: eligibility || 'Verify full academic and nationality eligibility on the official portal.',
      requiredDocs: sanitizeList(req.body.requiredDocs || ['Academic Transcripts', 'SOP', 'CV'], 15, 80),
      typicalCycle: String(req.body.typicalCycle || 'Annual cycle — verify active dates on official portal').trim().slice(0, 200),
      deadlineDate: String(req.body.deadlineDate || '').trim().slice(0, 40),
      officialUrl,
      sourceLabel: String(req.body.sourceLabel || 'Verified Official Portal').trim().slice(0, 120),
      lastVerifiedAt: String(req.body.lastVerifiedAt || nowDate).trim().slice(0, 20),
      curated: false,
      addedBy: req.user.name,
      createdAt: new Date().toISOString()
    };

    db.scholarships.unshift(record);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'scholarship_added',
      targetType: 'scholarship',
      targetId: record.id,
      institution: req.user.institution || '',
      details: `Added verified scholarship "${record.title}" (${record.category})`,
      ip: getClientIp(req),
      severity: 'info'
    });
    writeDb(db);
    res.status(201).json(record);
  });

  router.patch('/api/admin/scholarships/:id', auth, adminAccess, (req, res) => {
    const db = readDb();
    if (!Array.isArray(db.scholarships)) db.scholarships = [];
    const merged = getMergedScholarships(db);
    const existing = merged.find((s) => s.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Scholarship not found.' });

    const idx = db.scholarships.findIndex((s) => s.id === req.params.id);
    const updated = { ...existing };

    if (req.body.deadlineDate !== undefined) updated.deadlineDate = String(req.body.deadlineDate || '').trim().slice(0, 40);
    if (req.body.typicalCycle !== undefined) updated.typicalCycle = String(req.body.typicalCycle || '').trim().slice(0, 200);
    if (req.body.lastVerifiedAt !== undefined) {
      updated.lastVerifiedAt = String(req.body.lastVerifiedAt || new Date().toISOString().slice(0, 10)).trim().slice(0, 20);
    } else {
      updated.lastVerifiedAt = new Date().toISOString().slice(0, 10);
    }
    if (req.body.eligibility !== undefined) updated.eligibility = String(req.body.eligibility || '').trim().slice(0, 600);
    if (req.body.fundingSummary !== undefined) updated.fundingSummary = String(req.body.fundingSummary || '').trim().slice(0, 400);
    if (req.body.officialUrl !== undefined) {
      const url = safeWebsiteUrl(req.body.officialUrl);
      if (!url) return res.status(400).json({ error: 'Invalid official URL.' });
      updated.officialUrl = url;
    }

    updated.updatedBy = req.user.name;
    updated.updatedAt = new Date().toISOString();

    if (idx === -1) db.scholarships.unshift(updated);
    else db.scholarships[idx] = updated;

    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'scholarship_verified_update',
      targetType: 'scholarship',
      targetId: updated.id,
      institution: req.user.institution || '',
      details: `Updated scholarship verification/cycle for "${updated.title}"`,
      ip: getClientIp(req),
      severity: 'info'
    });
    writeDb(db);
    res.json(updated);
  });

  router.delete('/api/admin/scholarships/:id', auth, adminAccess, (req, res) => {
    const db = readDb();
    const isSeeded = VERIFIED_SCHOLARSHIPS_SEED.some((s) => s.id === req.params.id);
    if (isSeeded) {
      return res.status(400).json({
        error: 'Built-in verified scholarships cannot be deleted; update their verification date or deadline instead.'
      });
    }
    const idx = (db.scholarships || []).findIndex((s) => s.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Custom scholarship not found.' });
    const [removed] = db.scholarships.splice(idx, 1);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'scholarship_deleted',
      targetType: 'scholarship',
      targetId: removed.id,
      institution: req.user.institution || '',
      details: `Deleted custom scholarship "${removed.title}"`,
      ip: getClientIp(req),
      severity: 'warn'
    });
    writeDb(db);
    res.json({ ok: true });
  });

  return router;
}

module.exports = {
  createScholarshipsRouter,
  getMergedScholarships,
  VALID_SCHOLARSHIP_CATEGORIES
};
