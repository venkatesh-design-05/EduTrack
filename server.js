const dotenv = require('dotenv');
dotenv.config();
const express = require('express');
const fs = require('fs');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const crypto = require('crypto');

const { VALID_STAGES, VALID_ROLES, readDb, writeDb, addAuditLog, addActivityLog } = require('./lib/db');
const {
  emailNorm,
  sameInstitution,
  isValidEmail,
  safeWebsiteUrl,
  validatePassword,
  sha256,
  sanitizeList,
  sanitizeEducationHistory,
  publicUser,
  getClientIp,
  recordFailedLogin,
  auth,
  teacherAccess,
  adminAccess
} = require('./lib/security');
const { createAdminSecurityRouter } = require('./routes/adminSecurity');
const { createStudentProfileRouter } = require('./routes/studentProfile');
const { createInstitutionsAdminRouter } = require('./routes/institutionsAdmin');
const { createApplicationsRouter } = require('./routes/applications');
const { createDocumentsRouter } = require('./routes/documents');
const { createScholarshipsRouter } = require('./routes/scholarships');
const { createAiRouter, getLiveGeminiConfig } = require('./routes/ai');
const { createNotificationsRouter } = require('./routes/notifications');
const { createCommunityRouter } = require('./routes/community');
const { createFacultyRouter } = require('./routes/faculty');
const { createNotification } = require('./lib/notify');
const { getLiveRecaptchaConfig, verifyRecaptchaToken } = require('./lib/recaptcha');
const {
  AUTH_COOKIE_NAME,
  isVercelEnvironment,
  resolveGoogleCallbackUrl,
  getEffectiveSessionSecret,
  getAuthCookieOptions,
  parseCookies,
  signAuthToken,
  verifyAuthToken
} = require('./lib/oauth');
const { searchUniversities, getCountries } = require('./lib/universities');
const { searchGlobalInstitutions, normalizeType } = require('./lib/institutions');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 3000);
const IS_VERCEL = isVercelEnvironment();
const EFFECTIVE_SESSION_SECRET = getEffectiveSessionSecret();

function cleanEnvSecretVal(raw) {
  const s = String(raw || '').replace(/[\r\n]+/g, '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function ensureBootstrapSuperAdmin(db) {
  const email = emailNorm(cleanEnvSecretVal(process.env.SUPERADMIN_EMAIL));
  const password = cleanEnvSecretVal(process.env.SUPERADMIN_PASSWORD);
  const name = cleanEnvSecretVal(process.env.SUPERADMIN_NAME) || 'Super Admin';
  if (!isValidEmail(email)) return false;

  const existing = db.users.find((u) => emailNorm(u.email) === email);
  if (existing) {
    let changed = false;
    if (existing.role !== 'superadmin') {
      existing.role = 'superadmin';
      changed = true;
    }
    if (existing.approvalStatus !== 'approved') {
      existing.approvalStatus = 'approved';
      changed = true;
    }
    if (!existing.verified || !existing.emailVerified) {
      existing.verified = true;
      existing.emailVerified = true;
      changed = true;
    }
    if (existing.active === false) {
      existing.active = true;
      changed = true;
    }
    if (password.length >= 6 && (!existing.passwordHash || IS_VERCEL)) {
      const alreadyMatches = existing.passwordHash ? bcrypt.compareSync(password, existing.passwordHash) : false;
      if (!alreadyMatches) {
        existing.passwordHash = bcrypt.hashSync(password, 12);
        changed = true;
      }
    }
    return changed;
  }

  if (password.length < 6) return false;
  db.users.push({
    id: crypto.randomUUID(),
    name,
    email,
    role: 'superadmin',
    approvalStatus: 'approved',
    verified: true,
    emailVerified: true,
    mobileVerified: true,
    active: true,
    provider: 'email',
    passwordHash: bcrypt.hashSync(password, 12),
    createdAt: new Date().toISOString(),
    lastLoginAt: null
  });
  return true;
}

function setAuthFallbackCookie(req, res, user, maxAgeMs = 8 * 60 * 60 * 1000) {
  const token = signAuthToken(user, EFFECTIVE_SESSION_SECRET, maxAgeMs);
  res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions(req, process.env, maxAgeMs));
}

function sanitizeInstitutionData(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 140);
  const id = String(raw.id || '').trim().slice(0, 120);
  if (name.length < 2) return null;
  return {
    id: id || `inst:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
    name,
    type: String(raw.type || normalizeType('', name)).trim().slice(0, 60),
    city: String(raw.city || '').trim().slice(0, 80),
    state: String(raw.state || '').trim().slice(0, 80),
    country: String(raw.country || '').trim().slice(0, 80),
    source: String(raw.source || 'Selected').trim().slice(0, 40),
    externalId: String(raw.externalId || id).trim().slice(0, 160),
    website: safeWebsiteUrl(raw.website)
  };
}

function upsertCanonicalInstitution(db, inst) {
  if (!inst || !inst.name) return null;
  const normKey = `${inst.name.toLowerCase()}|${(inst.country || '').toLowerCase()}`;
  let found = db.institutions.find(
    (x) => x.id === inst.id || `${String(x.name || '').toLowerCase()}|${String(x.country || '').toLowerCase()}` === normKey
  );
  if (!found) {
    found = {
      id: inst.id,
      name: inst.name,
      type: inst.type || 'Higher Education Institution',
      city: inst.city || '',
      state: inst.state || '',
      country: inst.country || '',
      source: inst.source || 'Selected',
      externalId: inst.externalId || inst.id,
      website: inst.website || '',
      approved: true,
      createdAt: new Date().toISOString()
    };
    db.institutions.push(found);
  }
  return {
    id: found.id,
    name: found.name,
    type: found.type,
    city: found.city,
    state: found.state,
    country: found.country,
    source: found.source,
    website: found.website
  };
}

const googleReady = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const mailReady = () => !!(process.env.SMTP_USER && process.env.SMTP_PASS && process.env.EMAIL_FROM);
const geminiReady = () => !!String(getLiveGeminiConfig().apiKey || '').trim();

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: IS_VERCEL || String(process.env.COOKIE_SECURE || 'false').toLowerCase() === 'true'
  })
);
app.use('/api/documents', express.json({ limit: '15mb' }));
app.use(express.json({ limit: '1mb' }));
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Uploaded file payload exceeds the maximum request limit.' });
  }
  return next(err);
});
app.use(
  session({
    name: 'edutrack.sid',
    secret: EFFECTIVE_SESSION_SECRET,
    proxy: true,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: String(process.env.COOKIE_SECURE || 'false').toLowerCase() === 'true' ? true : 'auto',
      maxAge: 8 * 60 * 60 * 1000
    }
  })
);
app.use(passport.initialize());
app.use(passport.session());
app.use((req, res, next) => {
  if (req.user) return next();
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[AUTH_COOKIE_NAME];
  if (!rawToken) return next();
  const claims = verifyAuthToken(rawToken, EFFECTIVE_SESSION_SECRET);
  if (!claims) return next();
  const configuredSuperEmail = emailNorm(cleanEnvSecretVal(process.env.SUPERADMIN_EMAIL));
  const isConfiguredSuper = Boolean(configuredSuperEmail && emailNorm(claims.email) === configuredSuperEmail);
  let db = null;
  let user = null;
  try {
    db = readDb();
    if (IS_VERCEL && isConfiguredSuper && ensureBootstrapSuperAdmin(db)) {
      writeDb(db);
    }
    user = db.users.find((u) => u.id === claims.uid || u.email === emailNorm(claims.email)) || null;
  } catch {
    db = null;
  }
  if (user) {
    if (isConfiguredSuper) {
      user.role = 'superadmin';
      user.approvalStatus = 'approved';
      user.active = true;
    }
    if (user.active === false) return next();
    if (user.role === 'teacher' && user.approvalStatus !== 'approved') return next();
    req.user = user;
    return next();
  }
  if (IS_VERCEL) {
    const recoveredUser = {
      id: claims.uid,
      name: claims.name || claims.email.split('@')[0],
      email: emailNorm(claims.email),
      role: isConfiguredSuper ? 'superadmin' : claims.role || 'student',
      approvalStatus: isConfiguredSuper ? 'approved' : claims.approvalStatus || 'approved',
      verified: true,
      emailVerified: true,
      active: true,
      provider: claims.provider || 'google',
      institution: claims.institution || '',
      avatar: claims.avatar || null,
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString()
    };
    if (recoveredUser.role === 'teacher' && recoveredUser.approvalStatus !== 'approved') {
      return next();
    }
    req.user = recoveredUser;
    if (db) {
      try {
        db.users.push(recoveredUser);
        writeDb(db);
      } catch {
        // ignore read-only or ephemeral write failures during recovery
      }
    }
  }
  return next();
});

passport.serializeUser((u, done) => done(null, u.id));
passport.deserializeUser((id, done) => {
  try {
    const db = readDb();
    const user = db.users.find((x) => x.id === id);
    if (!user || user.active === false) return done(null, false);
    const configuredSuperEmail = emailNorm(cleanEnvSecretVal(process.env.SUPERADMIN_EMAIL));
    if (configuredSuperEmail && emailNorm(user.email) === configuredSuperEmail && user.role !== 'superadmin') {
      user.role = 'superadmin';
      user.approvalStatus = 'approved';
      writeDb(db);
    }
    if (user.role === 'teacher' && user.approvalStatus !== 'approved') return done(null, false);
    done(null, user);
  } catch (err) {
    done(err);
  }
});

if (googleReady()) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: resolveGoogleCallbackUrl({ env: process.env, port: PORT }),
        proxy: true
      },
      (accessToken, refreshToken, profile, done) => {
        try {
          const email = emailNorm(profile.emails?.[0]?.value);
          if (!email) return done(new Error('Google did not return an email address.'));
          const db = readDb();
          const configuredSuperEmail = emailNorm(cleanEnvSecretVal(process.env.SUPERADMIN_EMAIL));
          const isConfiguredSuper = Boolean(configuredSuperEmail && email === configuredSuperEmail);
          let user = db.users.find((x) => x.email === email);
          if (!user) {
            user = {
              id: crypto.randomUUID(),
              name: profile.displayName || email.split('@')[0],
              email,
              role: isConfiguredSuper ? 'superadmin' : 'student',
              approvalStatus: 'approved',
              verified: true,
              emailVerified: true,
              active: true,
              provider: 'google',
              avatar: profile.photos?.[0]?.value || null,
              createdAt: new Date().toISOString(),
              lastLoginAt: new Date().toISOString()
            };
            db.users.push(user);
          } else {
            if (isConfiguredSuper) {
              user.role = 'superadmin';
              user.approvalStatus = 'approved';
              user.active = true;
            }
            if (user.active === false) {
              return done(null, false, { message: 'Account is suspended.' });
            }
            if (user.role === 'teacher' && user.approvalStatus !== 'approved') {
              return done(null, false, { message: 'Teacher account is pending admin approval.' });
            }
            user.verified = true;
            user.emailVerified = true;
            user.avatar = profile.photos?.[0]?.value || user.avatar;
            user.lastLoginAt = new Date().toISOString();
          }
          if (isConfiguredSuper) {
            ensureBootstrapSuperAdmin(db);
            user = db.users.find((x) => emailNorm(x.email) === email) || user;
          }
          writeDb(db);
          done(null, user);
        } catch (err) {
          done(err);
        }
      }
    )
  );
}

const mailer = mailReady()
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || 'true') === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    })
  : null;

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 35,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification requests. Please wait 15 minutes and try again.' }
});

const instReqLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many institution requests. Please wait 15 minutes and try again.' }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait a few minutes and try again.' }
});

app.use(createAdminSecurityRouter());
app.use(createStudentProfileRouter());
app.use(createInstitutionsAdminRouter());
app.use(createApplicationsRouter());
app.use(createDocumentsRouter());
app.use(createScholarshipsRouter());
app.use(createAiRouter());
app.use(createNotificationsRouter());
app.use(createCommunityRouter());
app.use(createFacultyRouter());

function reqLogin(req, res, user, rememberMe = false) {
  req.login(user, (err) => {
    if (err) return res.status(500).json({ error: 'Could not create session.' });
    const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 8 * 60 * 60 * 1000;
    if (req.session?.cookie) {
      req.session.cookie.maxAge = ttlMs;
    }
    setAuthFallbackCookie(req, res, user, ttlMs);
    if (typeof req.session?.save === 'function') {
      return req.session.save((saveErr) => {
        if (saveErr) return res.status(500).json({ error: 'Could not persist session.' });
        res.json({ user: publicUser(user) });
      });
    }
    res.json({ user: publicUser(user) });
  });
}

// Public list of existing colleges/institutions for enrollment dropdowns
app.get('/api/colleges', (req, res) => {
  const db = readDb();
  const seen = new Map();
  for (const u of db.users) {
    const raw = String(u.institution || '').trim();
    if (raw && !seen.has(raw.toLowerCase())) {
      seen.set(raw.toLowerCase(), raw);
    }
  }
  res.json(Array.from(seen.values()).sort((a, b) => a.localeCompare(b)));
});

// Public config & session
app.get('/api/config', (req, res) => {
  const db = readDb();
  const s = db.platformSettings || {};
  const recaptchaCfg = getLiveRecaptchaConfig();
  const recaptchaEnabled = Boolean(recaptchaCfg.siteKey && recaptchaCfg.secretKey);
  res.json({
    googleEnabled: googleReady(),
    emailEnabled: !!mailer,
    geminiEnabled: geminiReady(),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-3-flash-preview',
    recaptchaEnabled,
    recaptchaSiteKey: recaptchaEnabled ? recaptchaCfg.siteKey : '',
    platformName: s.platformName || 'EduTrack',
    tagline: s.tagline || 'One Platform. Every Opportunity. A Clearer Path to the Future.',
    allowTeacherSignup: s.allowTeacherSignup !== false,
    communityEnabled: s.communityEnabled !== false,
    maxUploadMb: Number(s.maxUploadMb || 5),
    stages: VALID_STAGES,
    roles: VALID_ROLES
  });
});

app.get('/api/me', (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null });
});

app.get('/api/health', (req, res) => res.json({ ok: true, timestamp: new Date().toISOString() }));

async function dispatchEmailOtp(email, name, enrollRole, code) {
  await mailer.sendMail({
    from: process.env.EMAIL_FROM,
    to: email,
    subject: 'Your EduTrack verification code',
    text: `Hi ${name},\n\nYour EduTrack ${enrollRole === 'teacher' ? 'Teacher' : 'Student'} email verification code is: ${code}\n\nThis code expires in 10 minutes.`
  });
}

// Global Institution Search & Add-Institution Requests
app.get('/api/institutions/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 12);
  if (q.length < 3) {
    return res.json({ items: [], page: 1, hasMore: false, sources: [] });
  }
  const db = readDb();
  const result = await searchGlobalInstitutions({
    q,
    page,
    limit,
    storedInstitutions: db.institutions
  });
  res.json(result);
});

app.post('/api/institutions/request', instReqLimiter, (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 140);
  const type = String(req.body.type || 'College').trim().slice(0, 60);
  const city = String(req.body.city || '').trim().slice(0, 80);
  const state = String(req.body.state || '').trim().slice(0, 80);
  const country = String(req.body.country || '').trim().slice(0, 80);
  const website = safeWebsiteUrl(req.body.website);
  const requestedByName = String(req.user?.name || req.body.requestedByName || 'User').trim().slice(0, 80);
  const requestedByEmail = emailNorm(req.user?.email || req.body.requestedByEmail || '');

  if (name.length < 3 || !city || !country) {
    return res.status(400).json({ error: 'Institution name, city, and country are required.' });
  }

  const db = readDb();
  const dup = db.institutionRequests.find(
    (r) => r.name.toLowerCase() === name.toLowerCase() && r.country.toLowerCase() === country.toLowerCase() && r.status === 'pending'
  );
  if (dup) {
    return res.status(200).json({ request: dup, message: 'This institution suggestion is already pending review.' });
  }

  const item = {
    id: crypto.randomUUID(),
    name,
    type,
    city,
    state,
    country,
    website,
    requestedBy: req.user?.id || null,
    requestedByName,
    requestedByEmail,
    status: 'pending',
    createdAt: new Date().toISOString()
  };

  db.institutionRequests.unshift(item);
  writeDb(db);
  res.status(201).json({
    request: item,
    message: 'Institution suggestion submitted for Admin verification. Once approved, it will appear in search.'
  });
});

app.get('/api/institutions/requests', auth, adminAccess, (req, res) => {
  const db = readDb();
  res.json(db.institutionRequests);
});

app.patch('/api/institutions/requests/:id', auth, adminAccess, (req, res) => {
  const status = String(req.body.status || '').trim();
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Status must be approved or rejected.' });
  }
  const db = readDb();
  const item = db.institutionRequests.find((r) => r.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Request not found.' });

  item.status = status;
  item.reviewedBy = req.user.name;
  item.updatedAt = new Date().toISOString();

  if (status === 'approved') {
    upsertCanonicalInstitution(db, {
      id: `custom:${item.id}`,
      name: item.name,
      type: item.type,
      city: item.city,
      state: item.state,
      country: item.country,
      website: item.website,
      source: 'EduTrack Verified'
    });
  }

  writeDb(db);
  res.json({ request: item });
});

// Step 1 & 2: Start registration (collect name, email, verified institution; send Email OTP)
app.post('/api/auth/register/start', otpLimiter, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = emailNorm(req.body.email);
    const enrollRole = req.body.enrollRole === 'teacher' ? 'teacher' : 'student';
    const instData = sanitizeInstitutionData(req.body.institutionData);
    const fallbackInstName = String(req.body.institution || '').trim().slice(0, 140);

    if (name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Enter your full name (2–80 characters).' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!mailer) {
      return res.status(503).json({ error: 'Email OTP is not configured. Add SMTP_USER, SMTP_PASS, and EMAIL_FROM to .env.' });
    }

    const db = readDb();
    if (enrollRole === 'teacher' && db.platformSettings?.allowTeacherSignup === false) {
      return res.status(403).json({ error: 'Self-service teacher registration is currently disabled by platform settings.' });
    }
    let verifiedInst = instData;
    if (!verifiedInst && fallbackInstName) {
      const matched = db.institutions.find((x) => x.name.toLowerCase() === fallbackInstName.toLowerCase() && x.approved !== false);
      if (matched) verifiedInst = matched;
    }
    if (!verifiedInst || !verifiedInst.id || !verifiedInst.name) {
      return res.status(400).json({ error: 'Please search and select your college or institution from the global suggestions.' });
    }

    if (db.users.some((u) => u.email === email && u.verified)) {
      return res.status(409).json({ error: 'An account with this email address already exists. Please sign in.' });
    }

    const canonicalInst = upsertCanonicalInstitution(db, verifiedInst);
    const code = String(crypto.randomInt(100000, 1000000));
    const regToken = crypto.randomUUID();
    const now = Date.now();

    db.otps = db.otps.filter((o) => o.email !== email);
    db.otps.push({
      regToken,
      name,
      email,
      enrollRole,
      institution: canonicalInst.name,
      institutionId: canonicalInst.id,
      institutionDetails: canonicalInst,
      emailOtpHash: sha256(code),
      emailExpires: now + 10 * 60 * 1000,
      emailAttempts: 0,
      emailSentAt: now,
      emailVerified: false,
      sessionExpires: now + 30 * 60 * 1000
    });
    writeDb(db);

    await dispatchEmailOtp(email, name, enrollRole, code);
    res.json({
      regToken,
      email,
      institution: canonicalInst.name,
      message: `Verification code sent to ${email}. It expires in 10 minutes.`
    });
  } catch (err) {
    console.error('Register start error:', err.message);
    res.status(500).json({ error: 'Could not send verification email. Check SMTP settings in .env.' });
  }
});

app.post('/api/auth/register/resend-email', otpLimiter, async (req, res) => {
  try {
    const regToken = String(req.body.regToken || '').trim();
    const db = readDb();
    const reg = db.otps.find((x) => x.regToken === regToken);
    if (!reg || (reg.sessionExpires && Date.now() > reg.sessionExpires)) {
      return res.status(400).json({ error: 'Registration session expired. Start again.' });
    }
    if (reg.emailVerified) return res.status(400).json({ error: 'Email is already verified.' });
    if (Date.now() - (reg.emailSentAt || 0) < 25000) {
      return res.status(429).json({ error: 'Please wait 30 seconds before requesting another email OTP.' });
    }
    if (!mailer) return res.status(503).json({ error: 'Email SMTP is not configured.' });

    const code = String(crypto.randomInt(100000, 1000000));
    reg.emailOtpHash = sha256(code);
    reg.emailExpires = Date.now() + 10 * 60 * 1000;
    reg.emailAttempts = 0;
    reg.emailSentAt = Date.now();
    writeDb(db);

    await dispatchEmailOtp(reg.email, reg.name, reg.enrollRole, code);
    res.json({ message: 'A new 6-digit email verification code has been sent.' });
  } catch (err) {
    console.error('Resend email OTP error:', err.message);
    res.status(500).json({ error: 'Could not resend verification email.' });
  }
});

// Step 2: Verify Email OTP
app.post('/api/auth/register/verify-email', otpLimiter, (req, res) => {
  const regToken = String(req.body.regToken || '').trim();
  const code = String(req.body.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'Enter the 6-digit numeric email verification code.' });
  }

  const db = readDb();
  const reg = db.otps.find((x) => x.regToken === regToken);
  if (!reg || (reg.sessionExpires && Date.now() > reg.sessionExpires)) {
    if (reg) {
      db.otps = db.otps.filter((x) => x.regToken !== regToken);
      writeDb(db);
    }
    return res.status(400).json({ error: 'Registration session expired. Please start again.' });
  }
  if (reg.emailVerified) return res.json({ emailVerified: true, message: 'Email already verified.' });
  if (!reg.emailOtpHash || Date.now() > reg.emailExpires) {
    return res.status(400).json({ error: 'Email verification code expired. Please resend a new code.' });
  }

  reg.emailAttempts = (reg.emailAttempts || 0) + 1;
  if (reg.emailAttempts > 5) {
    reg.emailOtpHash = null;
    writeDb(db);
    return res.status(429).json({ error: 'Too many incorrect attempts. Please resend a new email code.' });
  }

  if (sha256(code) !== reg.emailOtpHash) {
    writeDb(db);
    return res.status(400).json({ error: 'Incorrect email verification code.' });
  }

  // Prevent OTP reuse
  reg.emailVerified = true;
  reg.emailOtpHash = null;
  writeDb(db);
  res.json({ emailVerified: true, message: 'Email verified! Create your password to activate your account.' });
});

// Step 3 & 4: Create password & activate account (only after Email OTP verified)
app.post('/api/auth/register/complete', otpLimiter, async (req, res) => {
  const regToken = String(req.body.regToken || '').trim();
  const password = String(req.body.password || '');
  const pwErr = validatePassword(password);
  if (pwErr) return res.status(400).json({ error: pwErr });

  const captchaCheck = await verifyRecaptchaToken(req.body.recaptchaToken, getClientIp(req));
  if (!captchaCheck.success) {
    return res.status(captchaCheck.status || 400).json({ error: captchaCheck.error });
  }

  const db = readDb();
  const reg = db.otps.find((x) => x.regToken === regToken);
  if (!reg || (reg.sessionExpires && Date.now() > reg.sessionExpires)) {
    if (reg) {
      db.otps = db.otps.filter((x) => x.regToken !== regToken);
      writeDb(db);
    }
    return res.status(400).json({ error: 'Registration session not found or expired. Please start again.' });
  }
  if (!reg.emailVerified) {
    return res.status(403).json({ error: 'Email verification must succeed before setting a password.' });
  }

  if (db.users.some((u) => u.email === reg.email && u.verified)) {
    db.otps = db.otps.filter((x) => x.regToken !== regToken);
    writeDb(db);
    return res.status(409).json({ error: 'An account with this email address already exists.' });
  }

  const role = reg.enrollRole === 'teacher' ? 'teacher' : 'student';
  const approvalStatus = role === 'teacher' ? 'pending' : 'approved';
  const passwordHash = await bcrypt.hash(password, 12);
  const now = new Date().toISOString();

  const user = {
    id: crypto.randomUUID(),
    name: reg.name,
    email: reg.email,
    phone: '',
    passwordHash,
    role,
    approvalStatus,
    institution: reg.institution || '',
    institutionId: reg.institutionId || '',
    institutionDetails: reg.institutionDetails || null,
    verified: true,
    emailVerified: true,
    active: true,
    provider: 'email',
    createdAt: now,
    lastLoginAt: null
  };

  db.users = db.users.filter((u) => u.email !== reg.email);
  db.users.push(user);
  db.otps = db.otps.filter((x) => x.regToken !== regToken);
  addAuditLog(db, {
    actorId: user.id,
    actorName: user.name,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'user_registered',
    targetType: 'user',
    targetId: user.id,
    institution: user.institution,
    details: `${user.role} account registered (${approvalStatus})`,
    ip: getClientIp(req)
  });
  addActivityLog(db, {
    userId: user.id,
    type: 'account',
    title: 'Account created',
    detail: `Registered as ${user.role} at ${user.institution || 'EduTrack'}`
  });
  writeDb(db);

  res.status(201).json({
    activated: true,
    pendingApproval: role === 'teacher',
    email: user.email,
    message:
      role === 'teacher'
        ? 'Account created! Your Teacher request is pending Admin approval before you can sign in.'
        : 'Account activated! Please sign in with your email address.'
  });
});

// Auth: Login with Email + Password (+ Remember Me)
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const email = emailNorm(req.body.identifier || req.body.email || '');
  const password = String(req.body.password || '');
  const rememberMe = Boolean(req.body.rememberMe);
  if (!email || !password) {
    return res.status(400).json({ error: 'Email address and password are required.' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const captchaCheck = await verifyRecaptchaToken(req.body.recaptchaToken, getClientIp(req));
  if (!captchaCheck.success) {
    return res.status(captchaCheck.status || 400).json({ error: captchaCheck.error });
  }

  const db = readDb();
  if (IS_VERCEL && email === emailNorm(cleanEnvSecretVal(process.env.SUPERADMIN_EMAIL))) {
    if (ensureBootstrapSuperAdmin(db)) {
      writeDb(db);
    }
  }
  const ip = getClientIp(req);
  const user = db.users.find((x) => emailNorm(x.email) === email);

  if (!user) {
    recordFailedLogin(db, email, ip, 'Account not found');
    writeDb(db);
    return res.status(401).json({ error: 'Invalid email address or password.' });
  }
  if (user.active === false) {
    recordFailedLogin(db, email, ip, 'Account suspended');
    writeDb(db);
    return res.status(403).json({ error: 'Your account is suspended. Please contact an administrator.' });
  }
  if (!user.verified) {
    return res.status(403).json({ error: 'Your account is not verified yet. Complete verification first.' });
  }
  if (!user.passwordHash) {
    return res.status(400).json({
      error: 'This account uses Google Sign-In and has no email password yet. Click Continue with Google, or use Forgot password? to set a password.'
    });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    recordFailedLogin(db, email, ip, 'Wrong password');
    writeDb(db);
    return res.status(401).json({ error: 'Invalid credentials.' });
  }

  if (user.role === 'teacher') {
    if (user.approvalStatus === 'pending') {
      return res.status(403).json({
        error: 'Your Teacher account is awaiting Administrator approval. Please sign in after an Admin accepts your request.'
      });
    }
    if (user.approvalStatus === 'rejected') {
      return res.status(403).json({
        error: 'Your Teacher enrollment request was declined by an Administrator.'
      });
    }
  }

  user.lastLoginAt = new Date().toISOString();
  addAuditLog(db, {
    actorId: user.id,
    actorName: user.name,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'user_login',
    targetType: 'auth',
    targetId: user.id,
    institution: user.institution,
    details: `Signed in (${rememberMe ? '30d' : '8h'})`,
    ip
  });
  writeDb(db);
  reqLogin(req, res, user, rememberMe);
});

// Auth: Forgot Password & Reset via Email OTP
app.post('/api/auth/forgot-password', otpLimiter, async (req, res) => {
  try {
    const email = emailNorm(req.body.email);
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!mailer) {
      return res.status(503).json({ error: 'Email SMTP is not configured in .env.' });
    }

    const db = readDb();
    const user = db.users.find((u) => u.email === email && u.verified && u.active !== false);
    if (user) {
      const code = String(crypto.randomInt(100000, 1000000));
      db.passwordResets = db.passwordResets.filter((r) => r.email !== email);
      db.passwordResets.push({
        email,
        hash: sha256(code),
        expires: Date.now() + 10 * 60 * 1000,
        attempts: 0
      });
      writeDb(db);

      await mailer.sendMail({
        from: process.env.EMAIL_FROM,
        to: email,
        subject: 'EduTrack password reset code',
        text: `Hi ${user.name},\n\nYour EduTrack password reset code is: ${code}\n\nThis code expires in 10 minutes. If you did not request this, ignore this email.`
      });
    }

    res.json({ message: 'If an active account exists for this email, a 6-digit reset code has been sent.' });
  } catch (err) {
    console.error('Forgot password error:', err.message);
    res.status(500).json({ error: 'Could not send reset email. Check SMTP settings.' });
  }
});

app.post('/api/auth/reset-password', otpLimiter, async (req, res) => {
  const email = emailNorm(req.body.email);
  const code = String(req.body.code || '').trim();
  const newPassword = String(req.body.newPassword || '');

  if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit reset code.' });
  const pwErr = validatePassword(newPassword);
  if (pwErr) return res.status(400).json({ error: pwErr });

  const db = readDb();
  const reset = db.passwordResets.find((r) => r.email === email);
  if (!reset) return res.status(400).json({ error: 'No active reset request found. Request a new code.' });
  if (Date.now() > reset.expires) {
    db.passwordResets = db.passwordResets.filter((r) => r.email !== email);
    writeDb(db);
    return res.status(400).json({ error: 'Reset code expired. Request a new code.' });
  }

  reset.attempts = (reset.attempts || 0) + 1;
  if (reset.attempts > 5) {
    db.passwordResets = db.passwordResets.filter((r) => r.email !== email);
    writeDb(db);
    return res.status(429).json({ error: 'Too many attempts. Request a new reset code.' });
  }

  if (sha256(code) !== reset.hash) {
    writeDb(db);
    return res.status(400).json({ error: 'Incorrect reset code.' });
  }

  const user = db.users.find((u) => u.email === email);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.updatedAt = new Date().toISOString();
  db.passwordResets = db.passwordResets.filter((r) => r.email !== email);
  addAuditLog(db, {
    actorId: user.id,
    actorName: user.name,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'password_reset_completed',
    targetType: 'user',
    targetId: user.id,
    institution: user.institution,
    details: 'Password reset via Email OTP',
    ip: getClientIp(req),
    severity: 'warn'
  });
  writeDb(db);
  res.json({ message: 'Password reset successful! You can now sign in.' });
});

// Auth: Google OAuth
if (googleReady()) {
  app.get('/auth/google', (req, res, next) => {
    const callbackURL = resolveGoogleCallbackUrl({ req, env: process.env, port: PORT });
    return passport.authenticate('google', {
      scope: ['profile', 'email'],
      callbackURL
    })(req, res, next);
  });

  app.get('/auth/google/callback', (req, res, next) => {
    const callbackURL = resolveGoogleCallbackUrl({ req, env: process.env, port: PORT });
    return passport.authenticate('google', { callbackURL }, (err, user, info) => {
      if (err || !user) {
        const msg = String(info?.message || err?.message || '').toLowerCase();
        if (msg.includes('suspended')) return res.redirect('/?authError=suspended');
        if (msg.includes('pending')) return res.redirect('/?authError=pending-teacher');
        return res.redirect('/?authError=google');
      }
      return req.logIn(user, (loginErr) => {
        if (loginErr) return res.redirect('/?authError=google');
        const ttlMs = 8 * 60 * 60 * 1000;
        if (req.session?.cookie) {
          req.session.cookie.maxAge = ttlMs;
        }
        setAuthFallbackCookie(req, res, user, ttlMs);
        if (typeof req.session?.save === 'function') {
          return req.session.save(() => res.redirect('/'));
        }
        return res.redirect('/');
      });
    })(req, res, next);
  });
} else {
  app.get('/auth/google', (req, res) => res.redirect('/?authError=google-config'));
  app.get('/auth/google/callback', (req, res) => res.redirect('/?authError=google-config'));
}

// Auth: Logout
app.post('/api/auth/logout', (req, res) => {
  const cookieOpts = getAuthCookieOptions(req, process.env);
  const clearOpts = {
    httpOnly: cookieOpts.httpOnly,
    sameSite: cookieOpts.sameSite,
    secure: cookieOpts.secure,
    path: cookieOpts.path
  };
  req.logout((err) => {
    if (err) return res.status(500).json({ error: 'Logout failed.' });
    const finish = () => {
      res.clearCookie('edutrack.sid', clearOpts);
      res.clearCookie(AUTH_COOKIE_NAME, clearOpts);
      res.json({ ok: true });
    };
    if (req.session) {
      return req.session.destroy(finish);
    }
    return finish();
  });
});

// Profile & Account Settings
app.get('/api/profile', auth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

app.patch('/api/profile', auth, (req, res) => {
  const db = readDb();
  const user = db.users.find((u) => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const name = String(req.body.name || '').trim();
  if (name.length < 2 || name.length > 80) {
    return res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
  }

  user.name = name;
  user.phone = String(req.body.phone || '').trim().slice(0, 30);
  user.residenceCountry = String(req.body.residenceCountry || '').trim().slice(0, 80);
  user.targetDegree = String(req.body.targetDegree || '').trim().slice(0, 60);
  user.targetField = String(req.body.targetField || '').trim().slice(0, 100);
  user.gpa = String(req.body.gpa || '').trim().slice(0, 30);
  user.preferredCountries = String(req.body.preferredCountries || '').trim().slice(0, 150);
  if (!['admin', 'superadmin'].includes(user.role)) {
    const instData = sanitizeInstitutionData(req.body.institutionData);
    if (instData) {
      const canonical = upsertCanonicalInstitution(db, instData);
      user.institution = canonical.name;
      user.institutionId = canonical.id;
      user.institutionDetails = canonical;
    }
  }
  user.bio = String(req.body.bio || '').trim().slice(0, 500);
  if (req.body.careerGoals !== undefined) {
    user.careerGoals = String(req.body.careerGoals || '').trim().slice(0, 500);
  }
  if (req.body.budgetRange !== undefined) {
    user.budgetRange = String(req.body.budgetRange || '').trim().slice(0, 80);
  }
  if (req.body.skills !== undefined) {
    user.skills = sanitizeList(req.body.skills, 25, 60);
  }
  if (req.body.interests !== undefined) {
    user.interests = sanitizeList(req.body.interests, 25, 60);
  }
  if (req.body.achievements !== undefined) {
    user.achievements = sanitizeList(req.body.achievements, 20, 120);
  }
  if (req.body.educationHistory !== undefined) {
    user.educationHistory = sanitizeEducationHistory(req.body.educationHistory);
  }
  if (req.body.notificationPrefs && typeof req.body.notificationPrefs === 'object') {
    user.notificationPrefs = {
      emailDeadlines: req.body.notificationPrefs.emailDeadlines !== false,
      emailStatus: req.body.notificationPrefs.emailStatus !== false,
      emailAnnouncements: req.body.notificationPrefs.emailAnnouncements !== false
    };
  }
  user.updatedAt = new Date().toISOString();

  db.applications.forEach((appItem) => {
    if (appItem.userId === user.id) {
      appItem.student = user.name;
    }
  });

  addActivityLog(db, {
    userId: user.id,
    type: 'profile',
    title: 'Updated academic profile',
    detail: [user.targetDegree, user.targetField].filter(Boolean).join(' · ') || 'Profile details saved'
  });

  writeDb(db);
  res.json({ user: publicUser(user), message: 'Profile updated successfully.' });
});

app.post('/api/profile/password', auth, async (req, res) => {
  const currentPassword = String(req.body.currentPassword || '');
  const newPassword = String(req.body.newPassword || '');

  const pwErr = validatePassword(newPassword);
  if (pwErr) return res.status(400).json({ error: pwErr });

  const db = readDb();
  const user = db.users.find((u) => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  if (user.passwordHash) {
    if (!currentPassword) {
      return res.status(400).json({ error: 'Enter your current password.' });
    }
    const matches = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!matches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.updatedAt = new Date().toISOString();
  writeDb(db);
  res.json({ message: 'Password updated successfully.' });
});

// Universities directory
app.get('/api/universities', auth, async (req, res) => {
  const db = readDb();
  const q = String(req.query.q || '');
  const country = String(req.query.country || '');
  const state = String(req.query.state || '');
  const city = String(req.query.city || '');
  const type = String(req.query.type || '');
  const course = String(req.query.course || '');
  const tuitionTier = String(req.query.tuitionTier || '');
  const universities = await searchUniversities({
    q,
    country,
    state,
    city,
    type,
    course,
    tuitionTier,
    storedInstitutions: db.institutions,
    includeRemote: true
  });
  res.json({
    countries: getCountries(),
    universities
  });
});

// Favourites
app.get('/api/favourites', auth, (req, res) => {
  const db = readDb();
  res.json(db.favourites.filter((f) => f.userId === req.user.id));
});

app.post('/api/favourites', auth, (req, res) => {
  if (req.user.role === 'superadmin') {
    return res.status(403).json({ error: 'Super Admin accounts supervise the platform and cannot save student favourites.' });
  }
  const name = String(req.body.name || '').trim();
  const country = String(req.body.country || '').trim();
  if (!name) return res.status(400).json({ error: 'University name is required.' });

  const db = readDb();
  const existing = db.favourites.find(
    (f) => f.userId === req.user.id && f.name.toLowerCase() === name.toLowerCase() && f.country.toLowerCase() === country.toLowerCase()
  );
  if (existing) return res.status(200).json(existing);

  const fav = {
    id: crypto.randomUUID(),
    userId: req.user.id,
    universityId: String(req.body.universityId || ''),
    name,
    country: country || 'International',
    city: String(req.body.city || '').trim(),
    website: safeWebsiteUrl(req.body.website),
    type: String(req.body.type || '').trim(),
    highlights: String(req.body.highlights || '').trim(),
    courses: Array.isArray(req.body.courses) ? req.body.courses.slice(0, 12).map((c) => String(c)) : [],
    createdAt: new Date().toISOString()
  };

  db.favourites.unshift(fav);
  addActivityLog(db, {
    userId: req.user.id,
    type: 'favourite',
    title: `Saved ${fav.name}`,
    detail: fav.country
  });
  writeDb(db);
  res.status(201).json(fav);
});

app.delete('/api/favourites/:id', auth, (req, res) => {
  if (req.user.role === 'superadmin') {
    return res.status(403).json({ error: 'Super Admin accounts supervise the platform.' });
  }
  const db = readDb();
  const idx = db.favourites.findIndex((f) => f.id === req.params.id && f.userId === req.user.id);
  if (idx === -1) return res.status(404).json({ error: 'Saved university not found.' });
  db.favourites.splice(idx, 1);
  writeDb(db);
  res.json({ ok: true });
});

// Applications routes handled cleanly by routes/applications.js

// Teacher / Staff Dashboard APIs
app.get('/api/students', auth, teacherAccess, (req, res) => {
  const db = readDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const verifiedFilter = String(req.query.verified || 'all');

  const appsByUser = new Map();
  for (const appItem of db.applications) {
    if (!appsByUser.has(appItem.userId)) appsByUser.set(appItem.userId, []);
    appsByUser.get(appItem.userId).push(appItem);
  }

  let students = db.users
    .filter((u) => {
      if (u.role !== 'student') return false;
      if (req.user.role === 'superadmin') return true;
      return sameInstitution(u.institution, req.user.institution);
    })
    .map((u) => {
      const userApps = appsByUser.get(u.id) || [];
      return {
        ...publicUser(u),
        applicationCount: userApps.length,
        acceptedCount: userApps.filter((a) => a.status === 'Accepted').length,
        underReviewCount: userApps.filter((a) => a.status === 'Under Review').length,
        applications: userApps
      };
    });

  if (verifiedFilter === 'verified') students = students.filter((s) => s.verified);
  if (verifiedFilter === 'unverified') students = students.filter((s) => !s.verified);

  if (q) {
    students = students.filter((s) =>
      [s.name, s.email, s.residenceCountry, s.targetField, s.targetDegree, s.institution, s.institutionDetails?.city, s.institutionDetails?.state, s.institutionDetails?.country]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }
  const instF = String(req.query.institution || '').trim().toLowerCase();
  const cityF = String(req.query.city || '').trim().toLowerCase();
  const stateF = String(req.query.state || '').trim().toLowerCase();
  const countryF = String(req.query.country || '').trim().toLowerCase();
  if (instF) students = students.filter((s) => String(s.institution || '').toLowerCase().includes(instF));
  if (cityF) students = students.filter((s) => String(s.institutionDetails?.city || '').toLowerCase().includes(cityF));
  if (stateF) students = students.filter((s) => String(s.institutionDetails?.state || '').toLowerCase().includes(stateF));
  if (countryF) students = students.filter((s) => String(s.institutionDetails?.country || s.residenceCountry || '').toLowerCase().includes(countryF));

  res.json(students);
});

// Admin & Super Admin APIs
function buildStageCounts(applications) {
  const counts = {};
  for (const stage of VALID_STAGES) counts[stage] = 0;
  for (const a of applications) {
    counts[a.status] = (counts[a.status] || 0) + 1;
  }
  return counts;
}

app.get('/api/admin/stats', auth, adminAccess, (req, res) => {
  const db = readDb();
  const isSuper = req.user.role === 'superadmin';
  const scopedUsers = isSuper
    ? db.users
    : db.users.filter((u) => ['student', 'teacher'].includes(u.role) && sameInstitution(u.institution, req.user.institution));
  const scopedUserIds = new Set(scopedUsers.map((u) => u.id));
  const scopedApps = isSuper ? db.applications : db.applications.filter((a) => scopedUserIds.has(a.userId));
  const scopedFavs = isSuper ? db.favourites : db.favourites.filter((f) => scopedUserIds.has(f.userId));

  const roleCounts = { student: 0, teacher: 0, admin: 0, superadmin: 0 };
  for (const u of scopedUsers) {
    const r = VALID_ROLES.includes(u.role) ? u.role : 'student';
    roleCounts[r] += 1;
  }

  const pendingTeachers = scopedUsers.filter((u) => u.role === 'teacher' && u.approvalStatus === 'pending').length;
  const stageCounts = buildStageCounts(scopedApps);
  const countryMap = {};
  for (const a of scopedApps) {
    const c = a.country || 'Unspecified';
    countryMap[c] = (countryMap[c] || 0) + 1;
  }

  const topCountries = Object.entries(countryMap)
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const decided = stageCounts.Accepted + stageCounts.Rejected;
  const acceptanceRate = decided > 0 ? Math.round((stageCounts.Accepted / decided) * 100) : 0;

  const uniMap = {};
  const courseMap = {};
  for (const a of scopedApps) {
    const u = a.university || 'Other';
    uniMap[u] = (uniMap[u] || 0) + 1;
    const c = a.course || 'General';
    courseMap[c] = (courseMap[c] || 0) + 1;
  }
  const topUniversities = Object.entries(uniMap)
    .map(([university, count]) => ({ university, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const topCourses = Object.entries(courseMap)
    .map(([course, count]) => ({ course, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const scopedDocs = isSuper
    ? db.documents || []
    : (db.documents || []).filter((d) => scopedUserIds.has(d.userId));
  const verifiedDocuments = scopedDocs.filter((d) => d.status === 'Verified').length;

  const scopedAudits = (db.auditLogs || []).filter((l) => isSuper || sameInstitution(l.institution, req.user.institution));
  const suspiciousAlertsCount = scopedAudits.filter((l) => l.severity === 'alert' || l.severity === 'warn').length;

  const collegeAdmins = isSuper ? db.users.filter((u) => u.role === 'admin').map((u) => publicUser(u)) : [];

  res.json({
    totalUsers: scopedUsers.length,
    verifiedUsers: scopedUsers.filter((u) => u.verified).length,
    activeUsers: scopedUsers.filter((u) => u.active !== false).length,
    pendingTeachers,
    roleCounts,
    collegeAdmins,
    totalApplications: scopedApps.length,
    totalFavourites: scopedFavs.length,
    totalDocuments: scopedDocs.length,
    verifiedDocuments,
    totalCommunityPosts: (db.communityPosts || []).filter((p) => !p.hidden).length,
    suspiciousAlertsCount,
    stageCounts,
    acceptanceRate,
    topCountries,
    topUniversities,
    topCourses
  });
});

app.get('/api/admin/export/analytics.csv', auth, adminAccess, (req, res) => {
  const db = readDb();
  const isSuper = req.user.role === 'superadmin';
  const scopedUsers = isSuper
    ? db.users
    : db.users.filter((u) => ['student', 'teacher'].includes(u.role) && sameInstitution(u.institution, req.user.institution));
  const scopedIds = new Set(scopedUsers.map((u) => u.id));
  const scopedApps = isSuper ? db.applications : db.applications.filter((a) => scopedIds.has(a.userId));

  const escCsv = (val) => {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const rows = [
    ['Section', 'Metric / Label', 'Count'].map(escCsv).join(','),
    ['Summary', 'Total Scoped Users', scopedUsers.length].map(escCsv).join(','),
    ['Summary', 'Verified Users', scopedUsers.filter((u) => u.verified).length].map(escCsv).join(','),
    ['Summary', 'Total Applications', scopedApps.length].map(escCsv).join(',')
  ];

  const stages = buildStageCounts(scopedApps);
  for (const [k, v] of Object.entries(stages)) {
    rows.push(['Stage Pipeline', k, v].map(escCsv).join(','));
  }

  const countries = {};
  const courses = {};
  for (const a of scopedApps) {
    const c = a.country || 'International';
    countries[c] = (countries[c] || 0) + 1;
    const course = a.course || 'General';
    courses[course] = (courses[course] || 0) + 1;
  }
  for (const [k, v] of Object.entries(countries).sort((a, b) => b[1] - a[1])) {
    rows.push(['Destination Country', k, v].map(escCsv).join(','));
  }
  for (const [k, v] of Object.entries(courses).sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    rows.push(['Top Course', k, v].map(escCsv).join(','));
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="edutrack-aggregate-analytics.csv"');
  res.send(rows.join('\r\n'));
});

app.get('/api/admin/users', auth, adminAccess, (req, res) => {
  const db = readDb();
  const isSuper = req.user.role === 'superadmin';
  const q = String(req.query.q || '').trim().toLowerCase();
  const roleFilter = String(req.query.role || 'all');
  const approvalFilter = String(req.query.approval || 'all');

  const appCounts = new Map();
  for (const a of db.applications) {
    appCounts.set(a.userId, (appCounts.get(a.userId) || 0) + 1);
  }

  let users = db.users
    .filter((u) => {
      if (isSuper) return true;
      return ['student', 'teacher'].includes(u.role) && sameInstitution(u.institution, req.user.institution);
    })
    .map((u) => ({
      ...publicUser(u),
      applicationCount: appCounts.get(u.id) || 0
    }));

  if (roleFilter && roleFilter !== 'all') {
    users = users.filter((u) => u.role === roleFilter);
  }
  if (approvalFilter && approvalFilter !== 'all') {
    users = users.filter((u) => u.approvalStatus === approvalFilter);
  }
  if (q) {
    users = users.filter((u) =>
      [u.name, u.email, u.role, u.institution, u.residenceCountry, u.institutionDetails?.city, u.institutionDetails?.state, u.institutionDetails?.country]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }
  const instF = String(req.query.institution || '').trim().toLowerCase();
  const cityF = String(req.query.city || '').trim().toLowerCase();
  const stateF = String(req.query.state || '').trim().toLowerCase();
  const countryF = String(req.query.country || '').trim().toLowerCase();
  if (instF) users = users.filter((u) => String(u.institution || '').toLowerCase().includes(instF));
  if (cityF) users = users.filter((u) => String(u.institutionDetails?.city || '').toLowerCase().includes(cityF));
  if (stateF) users = users.filter((u) => String(u.institutionDetails?.state || '').toLowerCase().includes(stateF));
  if (countryF) users = users.filter((u) => String(u.institutionDetails?.country || u.residenceCountry || '').toLowerCase().includes(countryF));

  res.json(users);
});

app.post('/api/admin/users', auth, adminAccess, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = emailNorm(req.body.email);
  const password = String(req.body.password || '');
  const requestedRole = req.body.role === 'staff' ? 'teacher' : String(req.body.role || 'teacher').trim();
  const rawInstData = sanitizeInstitutionData(req.body.institutionData);
  const rawInstText = String(req.body.institution || '').trim().slice(0, 140);

  if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!VALID_ROLES.includes(requestedRole)) return res.status(400).json({ error: 'Invalid role.' });

  // Only Super Admin can create College Admin or Super Admin accounts
  if (['admin', 'superadmin'].includes(requestedRole) && req.user.role !== 'superadmin') {
    return res.status(403).json({
      error: 'Only a Super Admin can create College Admin or Super Admin accounts.'
    });
  }

  const db = readDb();
  let finalInst = null;
  if (req.user.role === 'admin') {
    if (!String(req.user.institution || '').trim()) {
      return res.status(400).json({ error: 'Your College Admin account has no assigned college. Contact Super Admin.' });
    }
    finalInst = req.user.institutionDetails || {
      id: req.user.institutionId || `inst:${req.user.institution.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: req.user.institution
    };
  } else if (rawInstData) {
    finalInst = upsertCanonicalInstitution(db, rawInstData);
  } else if (requestedRole === 'admin') {
    return res.status(400).json({ error: 'Please select a verified College / Institution from the autocomplete list for College Admin.' });
  } else if (rawInstText) {
    finalInst = { id: '', name: rawInstText };
  }

  const pwErr = validatePassword(password);
  if (pwErr) return res.status(400).json({ error: pwErr });

  if (db.users.some((u) => u.email === email)) {
    return res.status(409).json({ error: 'A user with this email address already exists.' });
  }

  const user = {
    id: crypto.randomUUID(),
    name,
    email,
    passwordHash: await bcrypt.hash(password, 12),
    role: requestedRole,
    approvalStatus: 'approved',
    institution: finalInst?.name || '',
    institutionId: finalInst?.id || '',
    institutionDetails: finalInst?.city || finalInst?.country ? finalInst : null,
    createdBy: req.user.id,
    createdByName: req.user.name,
    verified: true,
    emailVerified: true,
    active: true,
    provider: 'email',
    createdAt: new Date().toISOString(),
    lastLoginAt: null
  };

  db.users.push(user);
  addAuditLog(db, {
    actorId: req.user.id,
    actorName: req.user.name,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'admin_user_created',
    targetType: 'user',
    targetId: user.id,
    institution: user.institution,
    details: `Created ${user.role} account for ${user.email}`,
    ip: getClientIp(req)
  });
  writeDb(db);
  res.status(201).json({ user: publicUser(user) });
});

app.patch('/api/admin/users/:id/approval', auth, adminAccess, (req, res) => {
  const nextApproval = String(req.body.approvalStatus || '').trim();
  if (!['approved', 'rejected'].includes(nextApproval)) {
    return res.status(400).json({ error: 'Approval status must be approved or rejected.' });
  }

  const db = readDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  if (req.user.role === 'admin' && !sameInstitution(user.institution, req.user.institution)) {
    return res.status(403).json({ error: 'You can only approve or decline teachers belonging to your own college.' });
  }

  user.approvalStatus = nextApproval;
  user.approvedBy = req.user.name;
  user.updatedAt = new Date().toISOString();
  addAuditLog(db, {
    actorId: req.user.id,
    actorName: req.user.name,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: `teacher_${nextApproval}`,
    targetType: 'user',
    targetId: user.id,
    institution: user.institution,
    details: `${nextApproval} teacher ${user.email}`,
    ip: getClientIp(req)
  });
  writeDb(db);
  res.json({ user: publicUser(user) });
});

app.patch('/api/admin/users/:id/role', auth, adminAccess, (req, res) => {
  const nextRole = req.body.role === 'staff' ? 'teacher' : String(req.body.role || '').trim();
  if (!VALID_ROLES.includes(nextRole)) {
    return res.status(400).json({ error: `Invalid role. Allowed: ${VALID_ROLES.join(', ')}` });
  }

  const db = readDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  if (user.id === req.user.id && nextRole !== req.user.role) {
    return res.status(400).json({ error: 'You cannot change your own role.' });
  }

  // Regular College Admin cannot touch admin/superadmin or users from other colleges
  if (req.user.role !== 'superadmin') {
    if (!sameInstitution(user.institution, req.user.institution)) {
      return res.status(403).json({ error: 'You can only manage users belonging to your own college.' });
    }
    if (['admin', 'superadmin'].includes(user.role) || ['admin', 'superadmin'].includes(nextRole)) {
      return res.status(403).json({
        error: 'Only a Super Admin can manage College Admin or Super Admin roles.'
      });
    }
  }

  const prevRole = user.role;
  user.role = nextRole;
  user.approvalStatus = 'approved';
  user.updatedAt = new Date().toISOString();
  addAuditLog(db, {
    actorId: req.user.id,
    actorName: req.user.name,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'user_role_changed',
    targetType: 'user',
    targetId: user.id,
    institution: user.institution,
    details: `Role changed ${prevRole} -> ${nextRole} for ${user.email}`,
    ip: getClientIp(req),
    severity: 'warn'
  });
  writeDb(db);
  res.json({ user: publicUser(user) });
});

app.patch('/api/admin/users/:id/status', auth, adminAccess, (req, res) => {
  const db = readDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  if (user.id === req.user.id && req.body.active === false) {
    return res.status(400).json({ error: 'You cannot suspend your own account.' });
  }

  if (req.user.role !== 'superadmin') {
    if (!sameInstitution(user.institution, req.user.institution) || ['admin', 'superadmin'].includes(user.role)) {
      return res.status(403).json({ error: 'You can only manage Student and Teacher accounts in your own college.' });
    }
  }

  if (req.body.active !== undefined) user.active = Boolean(req.body.active);
  if (req.body.verified !== undefined) user.verified = Boolean(req.body.verified);
  user.updatedAt = new Date().toISOString();
  addAuditLog(db, {
    actorId: req.user.id,
    actorName: req.user.name,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: user.active === false ? 'user_suspended' : 'user_status_updated',
    targetType: 'user',
    targetId: user.id,
    institution: user.institution,
    details: `Updated ${user.email} (active=${user.active}, verified=${user.verified})`,
    ip: getClientIp(req),
    severity: user.active === false ? 'warn' : 'info'
  });
  writeDb(db);
  res.json({ user: publicUser(user) });
});

app.delete('/api/admin/users/:id', auth, adminAccess, (req, res) => {
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }

  const db = readDb();
  const idx = db.users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });

  const target = db.users[idx];
  if (req.user.role !== 'superadmin') {
    if (!sameInstitution(target.institution, req.user.institution) || ['admin', 'superadmin'].includes(target.role)) {
      return res.status(403).json({ error: 'You can only delete Student and Teacher accounts in your own college.' });
    }
  }

  db.users.splice(idx, 1);
  db.applications = db.applications.filter((a) => a.userId !== req.params.id);
  db.favourites = db.favourites.filter((f) => f.userId !== req.params.id);
  addAuditLog(db, {
    actorId: req.user.id,
    actorName: req.user.name,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'user_deleted',
    targetType: 'user',
    targetId: target.id,
    institution: target.institution,
    details: `Deleted ${target.role} account ${target.email}`,
    ip: getClientIp(req),
    severity: 'alert'
  });
  writeDb(db);
  res.json({ ok: true });
});

// Gemini AI suite handled cleanly by routes/ai.js

// Announcements / Updates (Workshops, Hackathons, Opportunities, Notices)
const ANNOUNCEMENT_CATEGORIES = ['Workshop', 'Hackathon', 'Opportunity', 'Application Notice', 'General'];

app.get('/api/announcements', auth, (req, res) => {
  const db = readDb();
  const role = req.user.role;
  const userInst = req.user.institution;

  const list = db.announcements.filter((a) => {
    if (role === 'superadmin') return true;
    const isGlobal = a.authorRole === 'superadmin' && !a.institution;
    if (role === 'admin') {
      return isGlobal || sameInstitution(a.institution, userInst);
    }
    if (role === 'teacher') {
      if (isGlobal) return a.targetAudience === 'all' || a.targetAudience === 'teachers';
      return sameInstitution(a.institution, userInst);
    }
    // student
    if (isGlobal) return a.targetAudience === 'all' || a.targetAudience === 'students';
    return sameInstitution(a.institution, userInst) && (a.targetAudience === 'all' || a.targetAudience === 'students');
  });

  res.json(list);
});

app.post('/api/announcements', auth, (req, res) => {
  const role = req.user.role;
  if (!['superadmin', 'admin', 'teacher'].includes(role)) {
    return res.status(403).json({ error: 'Only Super Admin, College Admin, or Teacher can post updates.' });
  }

  const title = String(req.body.title || '').trim();
  const body = String(req.body.body || '').trim();
  const category = ANNOUNCEMENT_CATEGORIES.includes(req.body.category) ? req.body.category : 'General';
  const link = safeWebsiteUrl(req.body.link);
  const forwardedFromId = String(req.body.forwardedFromId || '').trim();

  if (title.length < 3 || title.length > 140) {
    return res.status(400).json({ error: 'Title must be between 3 and 140 characters.' });
  }
  if (body.length < 5 || body.length > 2000) {
    return res.status(400).json({ error: 'Message body must be between 5 and 2,000 characters.' });
  }

  let institution = '';
  let targetAudience = 'students';

  if (role === 'superadmin') {
    const reqTarget = String(req.body.targetAudience || 'all').trim();
    targetAudience = ['all', 'students', 'teachers'].includes(reqTarget) ? reqTarget : 'all';
    institution = '';
  } else if (role === 'admin') {
    if (!String(req.user.institution || '').trim()) {
      return res.status(400).json({ error: 'Your College Admin account must belong to a college to post updates.' });
    }
    institution = String(req.user.institution).trim();
    const reqTarget = String(req.body.targetAudience || 'students').trim();
    targetAudience = ['all', 'students', 'teachers'].includes(reqTarget) ? reqTarget : 'students';
  } else {
    // Teacher: strictly to students of their own college
    if (!String(req.user.institution || '').trim()) {
      return res.status(400).json({ error: 'Set your College / Institution in Profile before sending updates to students.' });
    }
    institution = String(req.user.institution).trim();
    targetAudience = 'students';
  }

  const db = readDb();
  const item = {
    id: crypto.randomUUID(),
    title,
    category,
    body,
    link,
    authorId: req.user.id,
    authorName: req.user.name,
    authorRole: role,
    institution,
    targetAudience,
    forwardedFromId: forwardedFromId || null,
    createdAt: new Date().toISOString()
  };

  db.announcements.unshift(item);

  // Dispatch in-app & optional email notifications to scoped recipients
  for (const targetUser of db.users) {
    if (targetUser.id === req.user.id || targetUser.active === false) continue;
    const isGlobal = role === 'superadmin' && !institution;
    let shouldNotify = false;
    if (isGlobal) {
      shouldNotify =
        targetAudience === 'all' ||
        (targetAudience === 'students' && targetUser.role === 'student') ||
        (targetAudience === 'teachers' && ['teacher', 'admin'].includes(targetUser.role));
    } else if (sameInstitution(targetUser.institution, institution)) {
      shouldNotify =
        (targetAudience === 'all' && ['student', 'teacher'].includes(targetUser.role)) ||
        (targetAudience === 'students' && targetUser.role === 'student') ||
        (targetAudience === 'teachers' && targetUser.role === 'teacher');
    }
    if (shouldNotify) {
      createNotification(db, {
        user: targetUser,
        type: isGlobal ? 'platform' : 'announcement',
        title: `[${category}] ${title}`,
        message: `${req.user.name}: ${body.slice(0, 220)}`,
        linkPage: 'updates',
        emailPrefKey: 'emailAnnouncements'
      });
    }
  }

  writeDb(db);
  res.status(201).json(item);
});

app.delete('/api/announcements/:id', auth, (req, res) => {
  const db = readDb();
  const idx = db.announcements.findIndex((a) => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Announcement not found.' });
  const item = db.announcements[idx];
  if (item.authorId !== req.user.id && req.user.role !== 'superadmin') {
    return res.status(403).json({ error: 'Not authorized to delete this announcement.' });
  }
  db.announcements.splice(idx, 1);
  writeDb(db);
  res.json({ ok: true });
});

// Teacher <-> Student Direct Contact Messaging (strictly same college)
app.get('/api/contacts', auth, (req, res) => {
  if (!['student', 'teacher'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Direct messaging is for Students and Teachers.' });
  }
  if (!String(req.user.institution || '').trim()) {
    return res.json([]);
  }

  const db = readDb();
  if (req.user.role === 'student') {
    const teachers = db.users
      .filter(
        (u) =>
          u.role === 'teacher' &&
          u.approvalStatus === 'approved' &&
          u.active !== false &&
          sameInstitution(u.institution, req.user.institution)
      )
      .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, institution: u.institution }));
    return res.json(teachers);
  }

  const students = db.users
    .filter(
      (u) =>
        u.role === 'student' &&
        u.verified &&
        u.active !== false &&
        sameInstitution(u.institution, req.user.institution)
    )
    .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, institution: u.institution }));
  res.json(students);
});

app.get('/api/messages', auth, (req, res) => {
  if (!['student', 'teacher'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Direct messaging is for Students and Teachers.' });
  }
  const peerId = String(req.query.peerId || '').trim();
  if (!peerId) return res.status(400).json({ error: 'peerId is required.' });

  const db = readDb();
  const peer = db.users.find((u) => u.id === peerId);
  if (!peer || peer.active === false) return res.status(404).json({ error: 'Contact not found.' });

  const validPair =
    (req.user.role === 'student' && peer.role === 'teacher' && peer.approvalStatus === 'approved') ||
    (req.user.role === 'teacher' && peer.role === 'student' && peer.verified);

  if (!validPair || !sameInstitution(req.user.institution, peer.institution)) {
    return res.status(403).json({ error: 'Messaging is strictly restricted to students and teachers of the same college.' });
  }

  const studentId = req.user.role === 'student' ? req.user.id : peer.id;
  const teacherId = req.user.role === 'teacher' ? req.user.id : peer.id;

  const thread = db.messages.filter((m) => m.studentId === studentId && m.teacherId === teacherId);
  res.json(thread);
});

app.post('/api/messages', auth, (req, res) => {
  if (!['student', 'teacher'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Direct messaging is for Students and Teachers.' });
  }
  const peerId = String(req.body.peerId || '').trim();
  const text = String(req.body.text || '').trim();
  if (!peerId) return res.status(400).json({ error: 'Select a recipient.' });
  if (!text || text.length > 2000) return res.status(400).json({ error: 'Message must be between 1 and 2,000 characters.' });

  const db = readDb();
  const peer = db.users.find((u) => u.id === peerId);
  if (!peer || peer.active === false) return res.status(404).json({ error: 'Recipient not found.' });

  const validPair =
    (req.user.role === 'student' && peer.role === 'teacher' && peer.approvalStatus === 'approved') ||
    (req.user.role === 'teacher' && peer.role === 'student' && peer.verified);

  if (!validPair || !sameInstitution(req.user.institution, peer.institution)) {
    return res.status(403).json({ error: 'You can only message verified contacts from your own college.' });
  }

  const msg = {
    id: crypto.randomUUID(),
    studentId: req.user.role === 'student' ? req.user.id : peer.id,
    teacherId: req.user.role === 'teacher' ? req.user.id : peer.id,
    institution: req.user.institution,
    senderId: req.user.id,
    senderRole: req.user.role,
    senderName: req.user.name,
    text,
    createdAt: new Date().toISOString()
  };

  db.messages.push(msg);
  writeDb(db);
  res.status(201).json(msg);
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const bcryptSyncBootstrap = (() => {
  try {
    const db = readDb();
    if (ensureBootstrapSuperAdmin(db)) {
      writeDb(db);
    }
  } catch (err) {
    console.warn('Super Admin env bootstrap skipped:', err.message);
  }
})();

if (require.main === module) {
  app.listen(PORT, () => console.log(`EduTrack Pro running at http://edutrack:${PORT}`));
}

module.exports = app;
