const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

const USED_TOKEN_TTL_MS = 5 * 60 * 1000;
const usedTokens = new Map();

function pruneUsedTokens(now = Date.now()) {
  if (usedTokens.size < 500) {
    for (const [hash, exp] of usedTokens.entries()) {
      if (exp <= now) usedTokens.delete(hash);
    }
    return;
  }
  for (const [hash, exp] of usedTokens.entries()) {
    if (exp <= now) usedTokens.delete(hash);
  }
  while (usedTokens.size > 2000) {
    const oldestKey = usedTokens.keys().next().value;
    if (!oldestKey) break;
    usedTokens.delete(oldestKey);
  }
}

function getLiveRecaptchaConfig() {
  let siteKey = String(process.env.RECAPTCHA_SITE_KEY || '').trim();
  let secretKey = String(process.env.RECAPTCHA_SECRET_KEY || '').trim();
  if (!process.env.VERCEL && process.env.RECAPTCHA_TEST_OVERRIDE !== '1') {
    try {
      const envPath = path.join(__dirname, '..', '.env');
      if (fs.existsSync(envPath)) {
        const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
        if (parsed.RECAPTCHA_SITE_KEY !== undefined) {
          siteKey = String(parsed.RECAPTCHA_SITE_KEY || '').trim();
        }
        if (parsed.RECAPTCHA_SECRET_KEY !== undefined) {
          secretKey = String(parsed.RECAPTCHA_SECRET_KEY || '').trim();
        }
      }
    } catch {
      // keep process.env values on parse failure
    }
  }
  return { siteKey, secretKey };
}

function isRecaptchaConfigured() {
  const { siteKey, secretKey } = getLiveRecaptchaConfig();
  return Boolean(siteKey && secretKey);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function verifyRecaptchaToken(token, remoteIp = '') {
  const { siteKey, secretKey } = getLiveRecaptchaConfig();
  if (!siteKey || !secretKey) {
    return { success: true, skipped: true };
  }

  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanToken || cleanToken.length < 10 || cleanToken.length > 4096) {
    return {
      success: false,
      status: 400,
      error: 'Please complete the "I\'m not a robot" CAPTCHA verification before continuing.'
    };
  }

  const now = Date.now();
  pruneUsedTokens(now);
  const digest = hashToken(cleanToken);
  if (usedTokens.has(digest)) {
    return {
      success: false,
      status: 400,
      error: 'CAPTCHA verification already used or expired. Please verify the checkbox again.'
    };
  }

  const body = new URLSearchParams({
    secret: secretKey,
    response: cleanToken
  });
  if (remoteIp) {
    body.set('remoteip', String(remoteIp));
  }

  let data;
  try {
    const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(8000)
    });
    if (!resp.ok) {
      return {
        success: false,
        status: 503,
        error: 'CAPTCHA verification service returned an error. Please try again.'
      };
    }
    data = await resp.json();
  } catch {
    return {
      success: false,
      status: 503,
      error: 'Unable to contact Google reCAPTCHA verification service. Please check internet connection and retry.'
    };
  }

  usedTokens.set(digest, now + USED_TOKEN_TTL_MS);

  if (!data || data.success !== true) {
    const codes = Array.isArray(data?.['error-codes']) ? data['error-codes'] : [];
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
      return {
        success: false,
        status: 500,
        error: 'Server CAPTCHA configuration error. Verify RECAPTCHA_SECRET_KEY in .env.'
      };
    }
    if (codes.includes('timeout-or-duplicate')) {
      return {
        success: false,
        status: 400,
        error: 'CAPTCHA token expired or was already used. Please verify the checkbox again.'
      };
    }
    return {
      success: false,
      status: 400,
      error: 'CAPTCHA verification failed. Please complete the "I\'m not a robot" check again.'
    };
  }

  return { success: true, hostname: data.hostname || '' };
}

function clearUsedTokenCacheForTests() {
  usedTokens.clear();
}

module.exports = {
  getLiveRecaptchaConfig,
  isRecaptchaConfigured,
  verifyRecaptchaToken,
  clearUsedTokenCacheForTests
};
