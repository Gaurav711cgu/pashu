/**
 * Cryptographic helpers, session management, rate limiting, CSV neutralization,
 * security headers, and strict CORS enforcement.
 */
const crypto = require('crypto');
const util = require('util');
const { safeGet, safeSet, safeDelete } = require('./validators');

const scryptAsync = util.promisify(crypto.scrypt);
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

const SESSION_TTL_USER_MS = 24 * 60 * 60 * 1000;
const SESSION_TTL_ADMIN_MS = 8 * 60 * 60 * 1000;

function resolveSessionTtlMs(defaultMs) {
  const raw = process.env.SESSION_TTL_MS;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return defaultMs;
}

function getSessionTtlUserMs() {
  return resolveSessionTtlMs(SESSION_TTL_USER_MS);
}

function getSessionTtlAdminMs() {
  return resolveSessionTtlMs(SESSION_TTL_ADMIN_MS);
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64, SCRYPT_PARAMS);
  return `${salt}:${derived.toString('hex')}`;
}

async function verifyPassword(password, stored, legacySalt) {
  if (typeof password !== 'string' || password.length === 0 || !stored) {
    return false;
  }

  let salt = '';
  let hashHex = '';
  if (typeof stored === 'object' && typeof stored.salt === 'string' && typeof stored.hash === 'string') {
    salt = stored.salt;
    hashHex = stored.hash;
  } else if (typeof stored === 'string') {
    if (stored.startsWith('scrypt:')) {
      const parts = stored.split(':');
      if (parts.length !== 3) return false;
      [, salt, hashHex] = parts;
    } else if (stored.includes(':')) {
      const parts = stored.split(':');
      if (parts.length !== 2) return false;
      [salt, hashHex] = parts;
    } else if (typeof legacySalt === 'string') {
      salt = legacySalt;
      hashHex = stored;
    }
  }

  if (
    typeof salt !== 'string' ||
    salt.length === 0 ||
    typeof hashHex !== 'string' ||
    hashHex.length === 0 ||
    hashHex.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(hashHex)
  ) {
    return false;
  }

  try {
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length === 0) return false;
    const derived = await scryptAsync(password, salt, expected.length, SCRYPT_PARAMS);
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function createOtpRecord(phone, otp, { name = '', role = 'farmer', ttlMs = 5 * 60 * 1000, now = Date.now() } = {}) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHmac('sha256', salt)
    .update(`${phone}:${String(otp).trim()}`)
    .digest('hex');
  return {
    salt,
    hash,
    expiresAt: now + ttlMs,
    name,
    role,
    attempts: 0,
    lastSentAt: now,
  };
}

function verifyOtpHash(phone, otp, record) {
  if (typeof phone !== 'string' || typeof otp !== 'string') return false;
  const cleanOtp = otp.trim();
  if (!/^\d{6}$/.test(cleanOtp)) return false;
  if (
    !record ||
    typeof record !== 'object' ||
    typeof record.salt !== 'string' ||
    typeof record.hash !== 'string' ||
    record.hash.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(record.hash)
  ) {
    return false;
  }

  const actualHex = crypto
    .createHmac('sha256', record.salt)
    .update(`${phone}:${cleanOtp}`)
    .digest('hex');
  const actual = Buffer.from(actualHex, 'hex');
  const expected = Buffer.from(record.hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function base32Encode(buf) {
  let bits = '';
  let out = '';
  for (const byte of buf) bits += byte.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, '0');
    out += BASE32_ALPHABET[parseInt(chunk, 2)];
  }
  return out;
}

function base32Decode(str) {
  if (typeof str !== 'string') return Buffer.alloc(0);
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function totpAt(secretBase32, counter) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

function verifyTotp(secretBase32, code, windowSteps = 1, nowMs = Date.now()) {
  if (typeof secretBase32 !== 'string' || secretBase32.length < 16) return false;
  const clean = typeof code === 'string' || typeof code === 'number' ? String(code).trim() : '';
  if (!/^\d{6}$/.test(clean)) return false;

  const cleanBuf = Buffer.from(clean, 'utf8');
  const counter = Math.floor(nowMs / 1000 / 30);
  let matched = false;
  for (let w = -windowSteps; w <= windowSteps; w++) {
    const candidate = Buffer.from(totpAt(secretBase32, counter + w), 'utf8');
    if (candidate.length === cleanBuf.length && crypto.timingSafeEqual(candidate, cleanBuf)) {
      matched = true;
    }
  }
  return matched;
}

function buildOtpAuthUri(accountName, secret, issuer = 'PashuMitra') {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
}

function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function createSession(sessionsMap, { subjectKey, role, userId }, ttlMs, now = Date.now()) {
  const effectiveTtl = ttlMs !== undefined
    ? ttlMs
    : (role === 'admin' ? getSessionTtlAdminMs() : getSessionTtlUserMs());
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = now + effectiveTtl;
  safeSet(sessionsMap, tokenHash, {
    subjectKey,
    role,
    userId: userId || null,
    createdAt: now,
    expiresAt,
  });
  return { token, tokenHash, expiresAt };
}

function lookupSession(sessionsMap, rawToken, now = Date.now()) {
  if (typeof rawToken !== 'string' || rawToken.length < 20 || rawToken.length > 256) {
    return null;
  }
  const tokenHash = hashSessionToken(rawToken);
  const entry = safeGet(sessionsMap, tokenHash);
  if (!entry || typeof entry !== 'object' || typeof entry.subjectKey !== 'string') {
    return null;
  }
  if (typeof entry.expiresAt !== 'number' || now > entry.expiresAt) {
    safeDelete(sessionsMap, tokenHash);
    return null;
  }
  return { tokenHash, ...entry };
}

function revokeSession(sessionsMap, rawToken) {
  if (typeof rawToken !== 'string' || rawToken.length === 0) return false;
  const tokenHash = hashSessionToken(rawToken);
  return safeDelete(sessionsMap, tokenHash);
}

function revokeSessionsForSubject(sessionsMap, subjectKey) {
  if (!sessionsMap || typeof sessionsMap !== 'object' || typeof subjectKey !== 'string') return 0;
  let removed = 0;
  for (const key of Object.keys(sessionsMap)) {
    const entry = safeGet(sessionsMap, key);
    if (entry && typeof entry === 'object' && entry.subjectKey === subjectKey) {
      if (safeDelete(sessionsMap, key)) removed += 1;
    }
  }
  return removed;
}

function createRateLimiter({ maxEntries = 10000 } = {}) {
  const windows = new Map();
  const failures = new Map();

  function sweepOldest(map) {
    if (map.size < maxEntries) return;
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }

  function checkRateLimit(bucket, key, limit, windowMs, now = Date.now()) {
    const composite = `${bucket}:${key}`;
    let entry = windows.get(composite);
    if (!entry || now >= entry.resetAt) {
      sweepOldest(windows);
      entry = { count: 0, resetAt: now + windowMs };
      windows.set(composite, entry);
    }
    if (entry.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    entry.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, limit - entry.count),
      retryAfterSec: 0,
    };
  }

  function checkAuthLockout(scope, identifier, now = Date.now()) {
    const composite = `${scope}:${identifier}`;
    const entry = failures.get(composite);
    if (!entry) return { locked: false, retryAfterSec: 0, failures: 0 };
    if (entry.lockedUntil && now < entry.lockedUntil) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
        failures: entry.count,
      };
    }
    return { locked: false, retryAfterSec: 0, failures: entry.count };
  }

  function recordAuthFailure(
    scope,
    identifier,
    { maxBeforeLock = 5, baseLockMs = 30 * 1000, maxLockMs = 15 * 60 * 1000, decayMs = 15 * 60 * 1000 } = {},
    now = Date.now()
  ) {
    const composite = `${scope}:${identifier}`;
    let entry = failures.get(composite);
    if (!entry || now - entry.lastFailureAt > decayMs) {
      sweepOldest(failures);
      entry = { count: 0, lastFailureAt: now, lockedUntil: 0 };
    }
    entry.count += 1;
    entry.lastFailureAt = now;
    if (entry.count >= maxBeforeLock) {
      const exponent = entry.count - maxBeforeLock;
      const lockMs = Math.min(maxLockMs, baseLockMs * 2 ** exponent);
      entry.lockedUntil = now + lockMs;
    }
    failures.set(composite, entry);
    return {
      count: entry.count,
      lockedUntil: entry.lockedUntil,
      retryAfterSec: entry.lockedUntil > now ? Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)) : 0,
    };
  }

  function clearAuthFailures(scope, identifier) {
    failures.delete(`${scope}:${identifier}`);
  }

  function reset() {
    windows.clear();
    failures.clear();
  }

  return {
    checkRateLimit,
    checkAuthLockout,
    recordAuthFailure,
    clearAuthFailures,
    reset,
  };
}

function getClientIp(req, { trustProxy = process.env.TRUST_PROXY === 'true' } = {}) {
  if (trustProxy && req?.headers?.['x-forwarded-for']) {
    const first = String(req.headers['x-forwarded-for']).split(',')[0].trim();
    if (first) return first;
  }
  return req?.socket?.remoteAddress || 'unknown';
}

function sanitizeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  const trimmed = s.replace(/^[\s\u0000-\u001f]+/, '');
  if (/^[=+\-@\t\r]/.test(s) || /^[=+\-@]/.test(trimmed)) {
    return "'" + s;
  }
  return s;
}

function formatCsvCell(val) {
  const safe = sanitizeCsvCell(val);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function getSecurityHeaders() {
  const frameAncestors = (process.env.EMBED_FRAME_ANCESTORS || '').trim();
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://unpkg.com https://cdn.tailwindcss.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: data:",
      "connect-src 'self' https://api.open-meteo.com https://nominatim.openstreetmap.org https://overpass-api.de https://overpass.kumi.systems",
      "object-src 'none'",
      "base-uri 'self'",
      frameAncestors ? `frame-ancestors 'self' ${frameAncestors}` : "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
  };
  if (!frameAncestors) {
    headers['X-Frame-Options'] = 'DENY';
  }
  return headers;
}

function getCorsHeaders(req, allowedOriginsInput = []) {
  const origin = req?.headers?.origin;
  if (!origin) {
    return { headers: {}, originAllowed: true };
  }

  const allowedOrigins = Array.isArray(allowedOriginsInput)
    ? allowedOriginsInput
    : String(allowedOriginsInput || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && s !== '*');

  let allowed = false;
  if (allowedOrigins.length > 0) {
    allowed = allowedOrigins.includes(origin);
  } else {
    const host = req?.headers?.host;
    allowed = !!host && (origin === `http://${host}` || origin === `https://${host}`);
  }

  if (!allowed) {
    return { headers: { Vary: 'Origin' }, originAllowed: false };
  }

  return {
    headers: {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
    originAllowed: true,
  };
}

module.exports = {
  SESSION_TTL_USER_MS,
  SESSION_TTL_ADMIN_MS,
  getSessionTtlUserMs,
  getSessionTtlAdminMs,
  hashPassword,
  verifyPassword,
  generateOtp,
  createOtpRecord,
  verifyOtpHash,
  base32Encode,
  base32Decode,
  generateTotpSecret,
  totpAt,
  verifyTotp,
  buildOtpAuthUri,
  hashSessionToken,
  createSession,
  lookupSession,
  revokeSession,
  revokeSessionsForSubject,
  createRateLimiter,
  getClientIp,
  sanitizeCsvCell,
  formatCsvCell,
  getSecurityHeaders,
  getCorsHeaders,
};
