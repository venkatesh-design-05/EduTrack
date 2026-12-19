const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const BUNDLED_DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const IS_VERCEL = process.env.VERCEL === '1' || process.env.VERCEL === 'true';
const DATA_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'edutrack-data') : path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const SCHEMA_VERSION = 2;

const VALID_STAGES = ['Interested', 'Applied', 'Under Review', 'Accepted', 'Rejected'];
const VALID_ROLES = ['student', 'teacher', 'admin', 'superadmin'];
const VALID_APPROVALS = ['approved', 'pending', 'rejected'];

const DEFAULT_SETTINGS = {
  platformName: 'EduTrack',
  tagline: 'One Platform. Every Opportunity. A Clearer Path to the Future.',
  allowTeacherSignup: true,
  communityEnabled: true,
  maxUploadMb: 5,
  reminderDaysBeforeDeadline: 7
};

const DEFAULT_DB = {
  schemaVersion: SCHEMA_VERSION,
  users: [],
  applications: [],
  favourites: [],
  otps: [],
  passwordResets: [],
  announcements: [],
  messages: [],
  institutions: [],
  institutionRequests: [],
  documents: [],
  notifications: [],
  scholarships: [],
  communityPosts: [],
  communityReports: [],
  auditLogs: [],
  activityLogs: [],
  platformSettings: { ...DEFAULT_SETTINGS },
  platformStats: { totalVisitors: 0 }
};

let migrationChecked = false;

function ensureDbFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    if (IS_VERCEL && fs.existsSync(BUNDLED_DB_PATH)) {
      fs.copyFileSync(BUNDLED_DB_PATH, DB_PATH);
    } else {
      fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_DB, null, 2), 'utf8');
    }
  }
}

function createBackup(reason = 'manual') {
  ensureDbFile();
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const safeReason = String(reason || 'manual').replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || 'manual';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `db-${safeReason}-${stamp}.json`;
  const dest = path.join(BACKUP_DIR, filename);
  fs.copyFileSync(DB_PATH, dest);

  // Retain latest 20 backups cleanly
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of files.slice(20)) {
      fs.unlinkSync(path.join(BACKUP_DIR, old.name));
    }
  } catch {
    // ignore cleanup error
  }
  const stat = fs.statSync(dest);
  return { filename, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
}

function listBackups() {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const st = fs.statSync(path.join(BACKUP_DIR, f));
        return { filename: f, sizeBytes: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  } catch {
    return [];
  }
}

function normalizeRole(role) {
  if (role === 'staff') return 'teacher';
  return VALID_ROLES.includes(role) ? role : 'student';
}

function normalizeDb(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    users: Array.isArray(data.users)
      ? data.users.map((u) => ({
          ...u,
          role: normalizeRole(u.role),
          approvalStatus: VALID_APPROVALS.includes(u.approvalStatus) ? u.approvalStatus : 'approved',
          active: u.active !== false,
          skills: Array.isArray(u.skills) ? u.skills : [],
          interests: Array.isArray(u.interests) ? u.interests : [],
          achievements: Array.isArray(u.achievements) ? u.achievements : [],
          careerGoals: typeof u.careerGoals === 'string' ? u.careerGoals : '',
          educationHistory: Array.isArray(u.educationHistory) ? u.educationHistory : [],
          budgetRange: typeof u.budgetRange === 'string' ? u.budgetRange : '',
          recentlyViewed: Array.isArray(u.recentlyViewed) ? u.recentlyViewed : [],
          notificationPrefs:
            u.notificationPrefs && typeof u.notificationPrefs === 'object'
              ? {
                  inApp: u.notificationPrefs.inApp !== false,
                  emailAppUpdates: (u.notificationPrefs.emailAppUpdates ?? u.notificationPrefs.emailStatus) !== false,
                  emailStatus: (u.notificationPrefs.emailAppUpdates ?? u.notificationPrefs.emailStatus) !== false,
                  emailDeadlines: u.notificationPrefs.emailDeadlines !== false,
                  emailAnnouncements: u.notificationPrefs.emailAnnouncements !== false
                }
              : { inApp: true, emailAppUpdates: true, emailStatus: true, emailDeadlines: true, emailAnnouncements: true }
        }))
      : [],
    applications: Array.isArray(data.applications)
      ? data.applications.map((app) => ({
          ...app,
          status: app.status === 'Shortlisted' ? 'Under Review' : VALID_STAGES.includes(app.status) ? app.status : 'Interested',
          checklist: Array.isArray(app.checklist) ? app.checklist : [],
          history: Array.isArray(app.history) ? app.history : [],
          guidanceNotes: Array.isArray(app.guidanceNotes) ? app.guidanceNotes : []
        }))
      : [],
    favourites: Array.isArray(data.favourites) ? data.favourites : [],
    otps: Array.isArray(data.otps) ? data.otps : [],
    passwordResets: Array.isArray(data.passwordResets) ? data.passwordResets : [],
    announcements: Array.isArray(data.announcements) ? data.announcements : [],
    messages: Array.isArray(data.messages) ? data.messages : [],
    institutions: Array.isArray(data.institutions) ? data.institutions : [],
    institutionRequests: Array.isArray(data.institutionRequests) ? data.institutionRequests : [],
    documents: Array.isArray(data.documents) ? data.documents : [],
    notifications: Array.isArray(data.notifications) ? data.notifications : [],
    scholarships: Array.isArray(data.scholarships) ? data.scholarships : [],
    communityPosts: Array.isArray(data.communityPosts) ? data.communityPosts : [],
    communityReports: Array.isArray(data.communityReports) ? data.communityReports : [],
    auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs : [],
    activityLogs: Array.isArray(data.activityLogs) ? data.activityLogs : [],
    platformSettings: {
      ...DEFAULT_SETTINGS,
      ...(data.platformSettings && typeof data.platformSettings === 'object' ? data.platformSettings : {})
    },
    platformStats: {
      totalVisitors: Math.max(0, Number(data.platformStats?.totalVisitors || 0))
    }
  };
}

function readDb() {
  ensureDbFile();
  try {
    const content = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(content);
    const normalized = normalizeDb(parsed);

    if (!migrationChecked) {
      migrationChecked = true;
      const oldVer = Number(parsed?.schemaVersion || 1);
      if (oldVer < SCHEMA_VERSION) {
        try {
          createBackup(`pre-v${SCHEMA_VERSION}`);
          writeDb(normalized);
        } catch {
          // non-fatal if read-only or concurrent test write
        }
      }
    }

    return normalized;
  } catch (err) {
    console.error('Database read error, restoring safe structure:', err.message);
    return normalizeDb(DEFAULT_DB);
  }
}

function writeDb(data) {
  ensureDbFile();
  const normalized = normalizeDb(data);
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function addAuditLog(db, entry) {
  if (!db || !Array.isArray(db.auditLogs)) return null;
  const item = {
    id: crypto.randomUUID(),
    actorId: entry.actorId || null,
    actorName: String(entry.actorName || 'System').slice(0, 80),
    actorEmail: String(entry.actorEmail || '').slice(0, 140),
    actorRole: String(entry.actorRole || 'system').slice(0, 30),
    action: String(entry.action || 'event').slice(0, 80),
    targetType: String(entry.targetType || '').slice(0, 40),
    targetId: String(entry.targetId || '').slice(0, 80),
    institution: String(entry.institution || '').slice(0, 140),
    details: String(entry.details || '').slice(0, 400),
    ip: String(entry.ip || '').slice(0, 64),
    severity: ['info', 'warn', 'alert'].includes(entry.severity) ? entry.severity : 'info',
    createdAt: new Date().toISOString()
  };
  db.auditLogs.unshift(item);
  if (db.auditLogs.length > 2000) db.auditLogs.length = 2000;
  return item;
}

function addActivityLog(db, entry) {
  if (!db || !Array.isArray(db.activityLogs) || !entry?.userId) return null;
  const item = {
    id: crypto.randomUUID(),
    userId: String(entry.userId),
    type: String(entry.type || 'activity').slice(0, 40),
    title: String(entry.title || '').slice(0, 140),
    detail: String(entry.detail || '').slice(0, 280),
    createdAt: new Date().toISOString()
  };
  db.activityLogs.unshift(item);
  if (db.activityLogs.length > 3000) db.activityLogs.length = 3000;
  return item;
}

module.exports = {
  DATA_DIR,
  DB_PATH,
  SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  VALID_STAGES,
  VALID_ROLES,
  VALID_APPROVALS,
  readDb,
  writeDb,
  createBackup,
  listBackups,
  addAuditLog,
  addActivityLog
};
