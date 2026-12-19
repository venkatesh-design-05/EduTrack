const express = require('express');
const { readDb, writeDb, createBackup, listBackups, addAuditLog, DEFAULT_SETTINGS } = require('../lib/db');
const { sameInstitution, getClientIp, auth, adminAccess, superAdminAccess } = require('../lib/security');

function createAdminSecurityRouter() {
  const router = express.Router();

  router.get('/api/settings', (req, res) => {
    const db = readDb();
    const s = db.platformSettings || DEFAULT_SETTINGS;
    res.json({
      platformName: s.platformName || DEFAULT_SETTINGS.platformName,
      tagline: s.tagline || DEFAULT_SETTINGS.tagline,
      allowTeacherSignup: s.allowTeacherSignup !== false,
      communityEnabled: s.communityEnabled !== false,
      maxUploadMb: Number(s.maxUploadMb || 5)
    });
  });

  router.post('/api/metrics/visit', (req, res) => {
    const db = readDb();
    const prev = Math.max(0, Number(db.platformStats?.totalVisitors || 0));
    const next = prev + 1;
    db.platformStats = { totalVisitors: next };
    writeDb(db);
    res.json({
      totalVisitors: next,
      registeredUsers: db.users.length,
      trackedApplications: db.applications.length
    });
  });

  router.get('/api/admin/settings', auth, superAdminAccess, (req, res) => {
    const db = readDb();
    res.json(db.platformSettings || DEFAULT_SETTINGS);
  });

  router.patch('/api/admin/settings', auth, superAdminAccess, (req, res) => {
    const db = readDb();
    const cur = db.platformSettings || { ...DEFAULT_SETTINGS };
    const next = {
      platformName: String(req.body.platformName || cur.platformName || 'EduTrack').trim().slice(0, 60) || 'EduTrack',
      tagline:
        String(req.body.tagline || cur.tagline || DEFAULT_SETTINGS.tagline).trim().slice(0, 140) ||
        DEFAULT_SETTINGS.tagline,
      allowTeacherSignup:
        req.body.allowTeacherSignup !== undefined ? Boolean(req.body.allowTeacherSignup) : cur.allowTeacherSignup !== false,
      communityEnabled:
        req.body.communityEnabled !== undefined ? Boolean(req.body.communityEnabled) : cur.communityEnabled !== false,
      maxUploadMb: Math.min(20, Math.max(1, Number(req.body.maxUploadMb || cur.maxUploadMb || 5))),
      reminderDaysBeforeDeadline: Math.min(
        30,
        Math.max(1, Number(req.body.reminderDaysBeforeDeadline || cur.reminderDaysBeforeDeadline || 7))
      )
    };
    db.platformSettings = next;
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'platform_settings_updated',
      targetType: 'settings',
      details: `Updated platform settings (allowTeacherSignup=${next.allowTeacherSignup}, community=${next.communityEnabled})`,
      ip: getClientIp(req),
      severity: 'info'
    });
    writeDb(db);
    res.json(next);
  });

  router.get('/api/admin/audit-logs', auth, adminAccess, (req, res) => {
    const db = readDb();
    const isSuper = req.user.role === 'superadmin';
    const severity = String(req.query.severity || 'all').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(250, Math.max(10, Number(req.query.limit || 100)));

    let logs = (db.auditLogs || []).filter((log) => {
      if (isSuper) return true;
      return log.institution && sameInstitution(log.institution, req.user.institution);
    });

    if (severity && severity !== 'all') {
      logs = logs.filter((l) => l.severity === severity);
    }
    if (q) {
      logs = logs.filter((l) =>
        [l.action, l.actorEmail, l.actorName, l.details, l.institution, l.ip]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }

    const suspiciousCount = logs.filter((l) => l.severity === 'alert').length;
    res.json({ logs: logs.slice(0, limit), total: logs.length, suspiciousCount });
  });

  router.get('/api/admin/backups', auth, superAdminAccess, (req, res) => {
    res.json({ backups: listBackups() });
  });

  router.post('/api/admin/backups', auth, superAdminAccess, (req, res) => {
    const backup = createBackup('manual');
    const db = readDb();
    addAuditLog(db, {
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'database_backup_created',
      targetType: 'database',
      targetId: backup.filename,
      details: `Manual snapshot ${backup.filename} (${backup.sizeBytes} bytes)`,
      ip: getClientIp(req),
      severity: 'info'
    });
    writeDb(db);
    res.status(201).json({ backup });
  });

  return router;
}

module.exports = { createAdminSecurityRouter };
