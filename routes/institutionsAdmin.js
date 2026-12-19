const express = require('express');
const crypto = require('crypto');
const { readDb, writeDb, addAuditLog } = require('../lib/db');
const { auth, adminAccess, superAdminAccess, safeWebsiteUrl, getClientIp, sanitizeList } = require('../lib/security');
const { CURATED_UNIVERSITIES, enrichUniversity } = require('../lib/universities');
const { normalizeType } = require('../lib/institutions');

function createInstitutionsAdminRouter() {
  const router = express.Router();

  router.post('/api/universities/compare', auth, (req, res) => {
    const list = Array.isArray(req.body.universities) ? req.body.universities.slice(0, 4) : [];
    if (list.length < 2) {
      return res.status(400).json({ error: 'Select at least 2 universities (up to 4) to compare.' });
    }
    const db = readDb();
    const curatedByName = new Map(CURATED_UNIVERSITIES.map((u) => [u.name.toLowerCase(), u]));
    const instByName = new Map((db.institutions || []).map((i) => [String(i.name || '').toLowerCase(), i]));

    const items = list.map((raw) => {
      const name = String(raw?.name || '').trim().slice(0, 140);
      const curated = curatedByName.get(name.toLowerCase());
      const stored = instByName.get(name.toLowerCase());
      return enrichUniversity({
        ...(curated || {}),
        ...(stored || {}),
        ...(raw && typeof raw === 'object' ? raw : {}),
        name: curated?.name || stored?.name || name || 'University',
        website: safeWebsiteUrl(raw?.website || curated?.website || stored?.website || '')
      });
    });

    res.json({ items });
  });

  router.get('/api/admin/institutions', auth, adminAccess, (req, res) => {
    const db = readDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const country = String(req.query.country || '').trim().toLowerCase();
    const type = String(req.query.type || '').trim().toLowerCase();

    let items = (db.institutions || []).slice();
    if (q) {
      items = items.filter((i) =>
        [i.name, i.city, i.state, i.country, i.type, i.source].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
      );
    }
    if (country && country !== 'all') {
      items = items.filter((i) => String(i.country || '').toLowerCase().includes(country));
    }
    if (type && type !== 'all') {
      items = items.filter((i) => String(i.type || '').toLowerCase().includes(type));
    }
    res.json({ institutions: items.slice(0, 200), total: items.length });
  });

  router.post('/api/admin/institutions', auth, adminAccess, (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 140);
    const country = String(req.body.country || '').trim().slice(0, 80);
    const city = String(req.body.city || '').trim().slice(0, 80);
    const state = String(req.body.state || '').trim().slice(0, 80);
    const type = normalizeType(String(req.body.type || '').trim().slice(0, 60), name);
    const website = safeWebsiteUrl(req.body.website);
    const courses = sanitizeList(req.body.courses, 12, 80);

    if (name.length < 3 || !country) {
      return res.status(400).json({ error: 'Institution name (3+ chars) and country are required.' });
    }

    const db = readDb();
    const existing = db.institutions.find(
      (x) => String(x.name || '').toLowerCase() === name.toLowerCase() && String(x.country || '').toLowerCase() === country.toLowerCase()
    );
    if (existing) {
      return res.status(409).json({ error: 'This institution already exists in the verified directory.', institution: existing });
    }

    const inst = {
      id: `edutrack:${crypto.randomUUID().slice(0, 12)}`,
      name,
      type,
      city,
      state,
      country,
      website,
      courses,
      source: 'EduTrack Verified',
      approved: true,
      createdBy: req.user.name,
      createdAt: new Date().toISOString()
    };

    db.institutions.unshift(inst);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'institution_added',
      targetType: 'institution',
      targetId: inst.id,
      institution: req.user.institution || inst.name,
      details: `Added ${inst.name} (${inst.city ? `${inst.city}, ` : ''}${inst.country})`,
      ip: getClientIp(req)
    });
    writeDb(db);
    res.status(201).json({ institution: inst });
  });

  router.delete('/api/admin/institutions/:id', auth, superAdminAccess, (req, res) => {
    const db = readDb();
    const idx = db.institutions.findIndex((i) => i.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Institution not found.' });
    const removed = db.institutions[idx];
    db.institutions.splice(idx, 1);
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'institution_deleted',
      targetType: 'institution',
      targetId: removed.id,
      details: `Removed institution ${removed.name}`,
      ip: getClientIp(req),
      severity: 'warn'
    });
    writeDb(db);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createInstitutionsAdminRouter };
