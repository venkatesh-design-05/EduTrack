const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { getMergedScholarships } = require('./scholarships');

const DEFAULT_NOTIFICATION_PREFS = {
  inApp: true,
  emailAppUpdates: true,
  emailDeadlines: true,
  emailAnnouncements: true
};

function getUserNotificationPrefs(user) {
  const raw = user?.notificationPrefs || {};
  return {
    inApp: raw.inApp !== undefined ? Boolean(raw.inApp) : DEFAULT_NOTIFICATION_PREFS.inApp,
    emailAppUpdates:
      raw.emailAppUpdates !== undefined ? Boolean(raw.emailAppUpdates) : DEFAULT_NOTIFICATION_PREFS.emailAppUpdates,
    emailDeadlines:
      raw.emailDeadlines !== undefined ? Boolean(raw.emailDeadlines) : DEFAULT_NOTIFICATION_PREFS.emailDeadlines,
    emailAnnouncements:
      raw.emailAnnouncements !== undefined
        ? Boolean(raw.emailAnnouncements)
        : DEFAULT_NOTIFICATION_PREFS.emailAnnouncements
  };
}

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS && process.env.EMAIL_FROM);
}

let cachedTransporter = null;
function getMailer() {
  if (!isSmtpConfigured()) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || 'true') === 'true',
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
  }
  return cachedTransporter;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

async function dispatchEmailNotification({ toEmail, toName, subject, title, message }) {
  if (process.env.EDUTRACK_TEST_MODE === '1') return false;
  if (!toEmail || /\.(test|local|invalid)$/i.test(toEmail)) return false;
  const mailer = getMailer();
  if (!mailer) return false;
  try {
    await mailer.sendMail({
      from: process.env.EMAIL_FROM,
      to: toEmail,
      subject: `EduTrack Notification: ${subject}`,
      html: `
        <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #27272a;border-radius:12px;background:#0a0a0e;color:#f4f4f5">
          <div style="color:#f97316;font-weight:700;font-size:12px;letter-spacing:0.08em;text-transform:uppercase">EDUTRACK ALERT</div>
          <h2 style="margin:10px 0 8px;color:#ffffff">${escapeHtml(title)}</h2>
          <p style="color:#d4d4d8;line-height:1.6">${escapeHtml(message)}</p>
          <p style="color:#a1a1aa;font-size:12px;margin-top:18px">Hi ${escapeHtml(toName || 'Student')}, sign in to your EduTrack dashboard to review full details or adjust notification settings.</p>
        </div>`
    });
    return true;
  } catch {
    return false;
  }
}

function createNotification(db, { user, type = 'platform', title, message, linkPage = 'overview', refKey = '', emailPrefKey = '' }) {
  if (!db || !user || !user.id) return null;
  if (!Array.isArray(db.notifications)) db.notifications = [];

  if (refKey && db.notifications.some((n) => n.userId === user.id && n.refKey === refKey)) {
    return null;
  }

  const prefs = getUserNotificationPrefs(user);
  const now = new Date().toISOString();
  let created = null;

  if (prefs.inApp) {
    created = {
      id: crypto.randomUUID(),
      userId: user.id,
      type: String(type || 'platform'),
      title: String(title || 'EduTrack Update').slice(0, 160),
      message: String(message || '').slice(0, 600),
      linkPage: String(linkPage || 'overview'),
      refKey: String(refKey || ''),
      read: false,
      createdAt: now
    };
    db.notifications.unshift(created);
    if (db.notifications.length > 2500) {
      db.notifications = db.notifications.slice(0, 2500);
    }
  }

  const shouldEmail = emailPrefKey ? Boolean(prefs[emailPrefKey]) : false;
  if (shouldEmail && user.email && user.verified !== false && user.active !== false) {
    // Non-blocking best-effort SMTP alert
    void dispatchEmailNotification({
      toEmail: user.email,
      toName: user.name,
      subject: title,
      title,
      message
    });
  }

  return created;
}

function parseDaysRemaining(deadlineStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(deadlineStr || '').trim());
  if (!match) return null;
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((targetUtc - todayUtc) / 86400000);
}

function syncUserDeadlineReminders(db, user) {
  if (!db || !user || user.role !== 'student') return 0;
  const windowDays = Math.min(60, Math.max(1, Number(db.platformSettings?.reminderDaysBeforeDeadline || 14)));
  let addedCount = 0;

  const userApps = (db.applications || []).filter((a) => a.userId === user.id);
  for (const appItem of userApps) {
    if (!appItem.deadline || ['Accepted', 'Rejected'].includes(appItem.status)) continue;
    const daysLeft = parseDaysRemaining(appItem.deadline);
    if (daysLeft === null || daysLeft > windowDays) continue;

    const urgencyLabel =
      daysLeft < 0 ? `was due ${Math.abs(daysLeft)} day(s) ago` : daysLeft === 0 ? 'is due TODAY' : `is due in ${daysLeft} day(s)`;

    const created = createNotification(db, {
      user,
      type: 'deadline',
      title: `Deadline Reminder: ${appItem.university}`,
      message: `Your application for ${appItem.course} (${appItem.status}) ${urgencyLabel} (${appItem.deadline}). Review your document checklist now.`,
      linkPage: 'applications',
      refKey: `deadline:app:${appItem.id}:${appItem.deadline}`,
      emailPrefKey: 'emailDeadlines'
    });
    if (created) addedCount += 1;
  }

  const savedSet = new Set(Array.isArray(user.savedScholarships) ? user.savedScholarships : []);
  const scholarships = getMergedScholarships(db);
  for (const sch of scholarships) {
    if (!sch.deadlineDate) continue;
    const isRelevant =
      savedSet.has(sch.id) ||
      !user.targetDegree ||
      (sch.degreeLevels || []).some((d) => String(d).toLowerCase().includes(String(user.targetDegree).toLowerCase().slice(0, 5)));
    if (!isRelevant) continue;

    const daysLeft = parseDaysRemaining(sch.deadlineDate);
    if (daysLeft === null || daysLeft < 0 || daysLeft > windowDays) continue;

    const created = createNotification(db, {
      user,
      type: 'scholarship',
      title: `Scholarship Cutoff: ${sch.title}`,
      message: `Cutoff deadline ${daysLeft === 0 ? 'is TODAY' : `in ${daysLeft} day(s)`} (${sch.deadlineDate}). Confirm eligibility and submit via official portal.`,
      linkPage: 'scholarships',
      refKey: `deadline:sch:${sch.id}:${sch.deadlineDate}`,
      emailPrefKey: 'emailDeadlines'
    });
    if (created) addedCount += 1;
  }

  return addedCount;
}

module.exports = {
  DEFAULT_NOTIFICATION_PREFS,
  getUserNotificationPrefs,
  isSmtpConfigured,
  createNotification,
  syncUserDeadlineReminders
};
