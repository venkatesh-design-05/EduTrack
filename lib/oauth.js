const crypto = require('crypto');

const PRODUCTION_BASE_URL = 'https://edutrack-alpha-ochre.vercel.app';
const AUTH_COOKIE_NAME = 'edutrack.tok';

function isVercelEnvironment(env = process.env) {
  return (
    env.VERCEL === '1' ||
    env.VERCEL === 'true' ||
    Boolean(env.VERCEL_ENV || env.VERCEL_URL || env.VERCEL_PROJECT_PRODUCTION_URL)
  );
}

function normalizeHttpUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${pathname}`;
  } catch {
    return '';
  }
}

function isLocalUrl(raw) {
  const normalized = normalizeHttpUrl(raw);
  if (!normalized) return false;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host === 'edutrack' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local')
    );
  } catch {
    return false;
  }
}

function getRequestOrigin(req, env = process.env) {
  if (!req || !req.headers) return '';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (!rawHost) return '';
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const forceHttps = isVercelEnvironment(env) || rawProto === 'https' || !isLocalUrl(`http://${rawHost}`);
  return normalizeHttpUrl(`${forceHttps ? 'https' : 'http'}://${rawHost}`);
}

function resolveAppBaseUrl({ req = null, env = process.env, port = 3000 } = {}) {
  const onVercel = isVercelEnvironment(env);
  const reqOrigin = getRequestOrigin(req, env);
  const nonLocalReq = Boolean(reqOrigin && !isLocalUrl(reqOrigin));
  const envBase = normalizeHttpUrl(env.APP_BASE_URL);

  if (onVercel || nonLocalReq) {
    if (envBase && !isLocalUrl(envBase)) {
      return onVercel ? envBase.replace(/^http:\/\//i, 'https://') : envBase;
    }
    const prodHostUrl = env.VERCEL_PROJECT_PRODUCTION_URL
      ? normalizeHttpUrl(`https://${String(env.VERCEL_PROJECT_PRODUCTION_URL).replace(/^https?:\/\//i, '')}`)
      : '';
    if (prodHostUrl && !isLocalUrl(prodHostUrl)) return prodHostUrl;
    if (nonLocalReq) return reqOrigin;
    const vercelUrl = env.VERCEL_URL
      ? normalizeHttpUrl(`https://${String(env.VERCEL_URL).replace(/^https?:\/\//i, '')}`)
      : '';
    if (vercelUrl && !isLocalUrl(vercelUrl)) return vercelUrl;
    return PRODUCTION_BASE_URL;
  }

  if (reqOrigin) return reqOrigin;
  if (envBase) return envBase;
  return `http://localhost:${Number(port || 3000)}`;
}

function resolveGoogleCallbackUrl({ req = null, env = process.env, port = 3000 } = {}) {
  const onVercel = isVercelEnvironment(env);
  const reqOrigin = getRequestOrigin(req, env);
  const nonLocalReq = Boolean(reqOrigin && !isLocalUrl(reqOrigin));
  const envCallback = normalizeHttpUrl(env.GOOGLE_CALLBACK_URL);

  if (onVercel || nonLocalReq) {
    if (envCallback && !isLocalUrl(envCallback)) {
      return onVercel ? envCallback.replace(/^http:\/\//i, 'https://') : envCallback;
    }
    return `${resolveAppBaseUrl({ req, env, port })}/auth/google/callback`;
  }

  if (envCallback) return envCallback;
  if (reqOrigin) return `${reqOrigin}/auth/google/callback`;
  const envBase = normalizeHttpUrl(env.APP_BASE_URL);
  if (envBase) return `${envBase}/auth/google/callback`;
  return `http://localhost:${Number(port || 3000)}/auth/google/callback`;
}

function getEffectiveSessionSecret(env = process.env) {
  const explicit = String(env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const seed = String(env.GOOGLE_CLIENT_SECRET || env.GEMINI_API_KEY || env.SMTP_PASS || '').trim();
  if (seed) {
    return crypto.createHash('sha256').update(`edutrack-session:${seed}`).digest('hex');
  }
  return 'change-this-development-secret';
}

function isRequestHttps(req, env = process.env) {
  if (String(env.COOKIE_SECURE || 'false').toLowerCase() === 'true') return true;
  if (req?.secure) return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (proto === 'https') return true;
  return false;
}

function getAuthCookieOptions(req, env = process.env, maxAgeMs = 8 * 60 * 60 * 1000) {
  const secure = isVercelEnvironment(env) ? true : isRequestHttps(req, env);
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: maxAgeMs
  };
}

function parseCookies(cookieHeader) {
  const out = {};
  const raw = String(cookieHeader || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function signAuthToken(user, secret, maxAgeMs = 8 * 60 * 60 * 1000) {
  const now = Date.now();
  const payloadObj = {
    uid: String(user.id || ''),
    email: String(user.email || ''),
    name: String(user.name || ''),
    role: String(user.role || 'student'),
    approvalStatus: String(user.approvalStatus || 'approved'),
    provider: String(user.provider || 'email'),
    institution: String(user.institution || ''),
    avatar: user.avatar || null,
    iat: now,
    exp: now + maxAgeMs
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(secret)).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyAuthToken(token, secret) {
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const payloadB64 = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!payloadB64 || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', String(secret)).update(payloadB64).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.uid || !parsed.email) return null;
    if (!Number.isFinite(parsed.exp) || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  PRODUCTION_BASE_URL,
  AUTH_COOKIE_NAME,
  isVercelEnvironment,
  normalizeHttpUrl,
  isLocalUrl,
  getRequestOrigin,
  resolveAppBaseUrl,
  resolveGoogleCallbackUrl,
  getEffectiveSessionSecret,
  isRequestHttps,
  getAuthCookieOptions,
  parseCookies,
  signAuthToken,
  verifyAuthToken
};
