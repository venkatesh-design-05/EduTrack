const express = require('express');
const { readDb, writeDb } = require('../lib/db');
const { auth } = require('../lib/security');
const {
  getUserNotificationPrefs,
  isSmtpConfigured,
  syncUserDeadlineReminders
} = require('../lib/notify');

function createNotificationsRouter() {
  const router = express.Router();

  router.get('/api/notifications', auth, (req, res) => {
    const db = readDb();
    const me = db.users.find((u) => u.id === req.user.id);
    if (!me) return res.status(404).json({ error: 'User not found.' });

    const synced = syncUserDeadlineReminders(db, me);
    if (synced > 0) writeDb(db);

    const typeFilter = String(req.query.type || 'all').trim();
    const unreadOnly = String(req.query.unread || '') === 'true';

    const allMine = (db.notifications || []).filter((n) => n.userId === req.user.id);
    const unreadCount = allMine.filter((n) => !n.read).length;

    let filtered = allMine;
    if (unreadOnly) filtered = filtered.filter((n) => !n.read);
    if (typeFilter && typeFilter !== 'all') {
      filtered = filtered.filter((n) => n.type === typeFilter);
    }

    res.json({
      unreadCount,
      notifications: filtered.slice(0, 80),
      preferences: getUserNotificationPrefs(me),
      smtpConfigured: isSmtpConfigured()
    });
  });

  router.post('/api/notifications/check-deadlines', auth, (req, res) => {
    const db = readDb();
    const me = db.users.find((u) => u.id === req.user.id);
    if (!me) return res.status(404).json({ error: 'User not found.' });

    const createdCount = syncUserDeadlineReminders(db, me);
    if (createdCount > 0) writeDb(db);

    const mine = (db.notifications || []).filter((n) => n.userId === req.user.id);
    res.json({
      createdCount,
      unreadCount: mine.filter((n) => !n.read).length,
      notifications: mine.slice(0, 80)
    });
  });

  router.patch('/api/notifications/:id/read', auth, (req, res) => {
    const db = readDb();
    const item = (db.notifications || []).find((n) => n.id === req.params.id && n.userId === req.user.id);
    if (!item) return res.status(404).json({ error: 'Notification not found.' });
    item.read = req.body?.read !== undefined ? Boolean(req.body.read) : true;
    writeDb(db);
    res.json(item);
  });

  router.post('/api/notifications/read-all', auth, (req, res) => {
    const db = readDb();
    let updated = 0;
    for (const n of db.notifications || []) {
      if (n.userId === req.user.id && !n.read) {
        n.read = true;
        updated += 1;
      }
    }
    if (updated > 0) writeDb(db);
    res.json({ ok: true, updated });
  });

  router.delete('/api/notifications/:id', auth, (req, res) => {
    const db = readDb();
    const list = Array.isArray(db.notifications) ? db.notifications : [];
    const idx = list.findIndex((n) => n.id === req.params.id && n.userId === req.user.id);
    if (idx === -1) return res.status(404).json({ error: 'Notification not found.' });
    list.splice(idx, 1);
    writeDb(db);
    res.json({ ok: true });
  });

  router.get('/api/notifications/preferences', auth, (req, res) => {
    const db = readDb();
    const me = db.users.find((u) => u.id === req.user.id);
    res.json({
      preferences: getUserNotificationPrefs(me),
      smtpConfigured: isSmtpConfigured()
    });
  });

  router.patch('/api/notifications/preferences', auth, (req, res) => {
    const db = readDb();
    const me = db.users.find((u) => u.id === req.user.id);
    if (!me) return res.status(404).json({ error: 'User not found.' });

    const current = getUserNotificationPrefs(me);
    const next = {
      inApp: req.body.inApp !== undefined ? Boolean(req.body.inApp) : current.inApp,
      emailAppUpdates:
        req.body.emailAppUpdates !== undefined ? Boolean(req.body.emailAppUpdates) : current.emailAppUpdates,
      emailDeadlines:
        req.body.emailDeadlines !== undefined ? Boolean(req.body.emailDeadlines) : current.emailDeadlines,
      emailAnnouncements:
        req.body.emailAnnouncements !== undefined ? Boolean(req.body.emailAnnouncements) : current.emailAnnouncements
    };
    me.notificationPrefs = next;
    me.updatedAt = new Date().toISOString();
    writeDb(db);

    res.json({ preferences: next, smtpConfigured: isSmtpConfigured() });
  });

  return router;
}

module.exports = {
  createNotificationsRouter
};
