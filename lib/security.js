const crypto = require('crypto');
const { addAuditLog } = require('./db');

const emailNorm = (x) => String(x || '').trim().toLowerCase();
const instNorm = (x) => String(x || '').trim().toLowerCase();
const sameInstitution = (a, b) => !!instNorm(a) && instNorm(a) === instNorm(b);

const isValidEmail = (email) => {
  const e = emailNorm(email);
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
};

const safeWebsiteUrl = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
};

const validatePassword = (password) => {
  const pw = String(password || '');
  if (pw.length < 8) return 'Password must be at least 8 characters long.';
  if (pw.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(pw)) return 'Password must include at least one number.';
  return null;
};

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

const sanitizeList = (arr, maxItems = 25, maxLen = 80) =>
  Array.isArray(arr)
    ? Array.from(
        new Set(
          arr
            .map((v) => String(v || '').trim().slice(0, maxLen))
            .filter(Boolean)
        )
      ).slice(0, maxItems)
    : [];

const sanitizeEducationHistory = (list) =>
  Array.isArray(list)
    ? list
        .slice(0, 10)
        .map((item) => ({
          id: String(item?.id || crypto.randomUUID()).slice(0, 64),
          level: String(item?.level || '').trim().slice(0, 60),
          institution: String(item?.institution || '').trim().slice(0, 140),
          field: String(item?.field || '').trim().slice(0, 100),
          year: String(item?.year || '').trim().slice(0, 20),
          score: String(item?.score || '').trim().slice(0, 40)
        }))
        .filter((e) => e.level || e.institution)
    : [];

function computeProfileCompletion(u) {
  if (!u) return { percent: 0, completed: 0, total: 10, missing: [] };
  const checks = [
    { label: 'Full name', ok: String(u.name || '').trim().length >= 2 },
    { label: 'College / Institution', ok: String(u.institution || '').trim().length >= 2 },
    { label: 'Residence country', ok: String(u.residenceCountry || '').trim().length >= 2 },
    { label: 'Target degree', ok: String(u.targetDegree || '').trim().length >= 2 },
    { label: 'Target field of study', ok: String(u.targetField || '').trim().length >= 2 },
    { label: 'GPA / Academic score', ok: String(u.gpa || '').trim().length >= 1 },
    { label: 'Preferred study countries', ok: String(u.preferredCountries || '').trim().length >= 2 },
    { label: 'Skills', ok: Array.isArray(u.skills) && u.skills.length > 0 },
    { label: 'Career goals or interests', ok: String(u.careerGoals || '').trim().length >= 5 || (Array.isArray(u.interests) && u.interests.length > 0) },
    { label: 'Educational background', ok: (Array.isArray(u.educationHistory) && u.educationHistory.length > 0) || String(u.bio || '').trim().length >= 10 }
  ];
  const completed = checks.filter((c) => c.ok).length;
  return {
    percent: Math.round((completed / checks.length) * 100),
    completed,
    total: checks.length,
    missing: checks.filter((c) => !c.ok).map((c) => c.label)
  };
}

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role || 'student',
  approvalStatus: u.approvalStatus || 'approved',
  institution: u.institution || '',
  institutionId: u.institutionId || '',
  institutionDetails: u.institutionDetails || null,
  createdBy: u.createdBy || null,
  createdByName: u.createdByName || '',
  avatar: u.avatar || null,
  verified: !!u.verified,
  emailVerified: u.emailVerified !== undefined ? !!u.emailVerified : !!u.verified,
  active: u.active !== false,
  provider: u.provider || 'email',
  hasPassword: !!u.passwordHash,
  phone: u.phone || '',
  residenceCountry: u.residenceCountry || '',
  targetDegree: u.targetDegree || '',
  targetField: u.targetField || '',
  gpa: u.gpa || '',
  preferredCountries: u.preferredCountries || '',
  bio: u.bio || '',
  skills: Array.isArray(u.skills) ? u.skills : [],
  interests: Array.isArray(u.interests) ? u.interests : [],
  achievements: Array.isArray(u.achievements) ? u.achievements : [],
  careerGoals: u.careerGoals || '',
  educationHistory: Array.isArray(u.educationHistory) ? u.educationHistory : [],
  budgetRange: u.budgetRange || '',
  recentlyViewed: Array.isArray(u.recentlyViewed) ? u.recentlyViewed : [],
  notificationPrefs: u.notificationPrefs || { emailDeadlines: true, emailStatus: true, emailAnnouncements: true },
  profileCompletion: computeProfileCompletion(u),
  createdAt: u.createdAt || null,
  lastLoginAt: u.lastLoginAt || null
});

function getClientIp(req) {
  return String(req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .slice(0, 64);
}

// Track failed login attempts per IP/email to surface suspicious bursts in auditLogs
const failedLoginTracker = new Map();

function recordFailedLogin(db, email, ip, reason = 'Invalid password') {
  const key = `${ip}|${email || 'unknown'}`;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const recent = (failedLoginTracker.get(key) || []).filter((ts) => now - ts < windowMs);
  recent.push(now);
  failedLoginTracker.set(key, recent);

  const isBurst = recent.length >= 5;
  addAuditLog(db, {
    actorEmail: email,
    actorRole: 'anonymous',
    action: isBurst ? 'suspicious_login_burst' : 'login_failed',
    targetType: 'auth',
    details: isBurst
      ? `${recent.length} failed login attempts in 15m (${reason})`
      : `Failed sign-in attempt (${reason})`,
    ip,
    severity: isBurst ? 'alert' : 'warn'
  });
}

function auth(req, res, next) {
  if (!req.isAuthenticated?.() || !req.user) {
    return res.status(401).json({ error: 'Please sign in first.' });
  }
  if (req.user.active === false) {
    return res.status(403).json({ error: 'Your account has been suspended. Contact an administrator.' });
  }
  if (req.user.role === 'teacher' && req.user.approvalStatus !== 'approved') {
    return res.status(403).json({ error: 'Your Teacher account is awaiting Administrator approval.' });
  }
  next();
}

function teacherAccess(req, res, next) {
  if (!['teacher', 'admin', 'superadmin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Teacher or administrator access required.' });
  }
  next();
}

function adminAccess(req, res, next) {
  if (!['admin', 'superadmin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  next();
}

function superAdminAccess(req, res, next) {
  if (req.user.role !== 'superadmin') {
    return res.status(403).json({ error: 'Super Admin access required.' });
  }
  next();
}

module.exports = {
  emailNorm,
  instNorm,
  sameInstitution,
  isValidEmail,
  safeWebsiteUrl,
  validatePassword,
  sha256,
  sanitizeList,
  sanitizeEducationHistory,
  computeProfileCompletion,
  publicUser,
  getClientIp,
  recordFailedLogin,
  auth,
  teacherAccess,
  adminAccess,
  superAdminAccess
};
