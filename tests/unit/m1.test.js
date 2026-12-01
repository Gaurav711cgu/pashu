const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const validators = require('../../lib/validators');
const security = require('../../lib/security');
const storeMod = require('../../lib/store');
const { createApp, assessRisk } = require('../../server');

// Valid 1x1 transparent PNG
const VALID_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_B64}`;

// Minimal valid JPEG & WebP magic headers for validator tests
const VALID_JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64')}`;
const VALID_WEBP_DATA_URL = `data:image/webp;base64,${Buffer.from('RIFF\x12\x00\x00\x00WEBPVP8 ', 'latin1').toString('base64')}`;

function makeTempDir(prefix = 'pashu-m1-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rawHttpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: reqPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// ============================================================================
// Suite 1: validators.normalizeIndianPhone
// ============================================================================
describe('Suite 1: validators.normalizeIndianPhone', () => {
  it('1.1 accepts valid 10-digit Indian mobile numbers starting with 6-9', () => {
    assert.deepEqual(validators.normalizeIndianPhone('9861100001'), {
      ok: true,
      phone: '9861100001',
      e164: '+919861100001',
    });
    assert.deepEqual(validators.normalizeIndianPhone('6000000000'), {
      ok: true,
      phone: '6000000000',
      e164: '+916000000000',
    });
  });

  it('1.2 normalizes +91, 91, 0 prefixes and strips spaces/hyphens', () => {
    for (const input of ['+91 98611-00001', '919861100001', '09861100001', '  98611 00001  ']) {
      const res = validators.normalizeIndianPhone(input);
      assert.equal(res.ok, true, `Expected valid for ${input}`);
      assert.equal(res.phone, '9861100001');
      assert.equal(res.e164, '+919861100001');
    }
  });

  it('1.3 rejects 11-digit numbers not starting with 0', () => {
    for (const bad of ['98611000011', '19861100001']) {
      const res = validators.normalizeIndianPhone(bad);
      assert.equal(res.ok, false);
      assert.equal(res.code, 'invalid_phone');
    }
  });

  it('1.4 rejects numbers starting with 0-5 after prefix stripping', () => {
    for (const bad of ['5861100001', '0000000000', '+915861100001', '01234567890']) {
      const res = validators.normalizeIndianPhone(bad);
      assert.equal(res.ok, false);
      assert.equal(res.code, 'invalid_phone');
    }
  });

  it('1.5 rejects wrong lengths, letters, and non-strings', () => {
    for (const bad of ['98611', '9861100001234', '98611abcde', 9861100001, null, {}]) {
      const res = validators.normalizeIndianPhone(bad);
      assert.equal(res.ok, false);
      assert.equal(res.code, 'invalid_phone');
    }
  });
});

// ============================================================================
// Suite 2: validators Guards, Images, Coords, Enums
// ============================================================================
describe('Suite 2: validators guards, images, coordinates, and enums', () => {
  it('2.1 safeKey and safeGet reject prototype pollution keys and non-strings', () => {
    const map = Object.create(null);
    validators.safeSet(map, '9861100001', { id: 'u1' });
    assert.equal(validators.safeGet(map, '9861100001').id, 'u1');

    for (const k of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', '', 123]) {
      assert.equal(validators.safeKey(k), false);
      assert.equal(validators.safeGet(map, k), undefined);
      assert.equal(validators.safeSet(map, k, 'evil'), false);
    }
    assert.equal(Object.prototype.evil, undefined);
  });

  it('2.2 validateImageDataUrl validates MIME, magic bytes, and 2MB cap', () => {
    assert.equal(validators.validateImageDataUrl(VALID_PNG_DATA_URL).ok, true);
    assert.equal(validators.validateImageDataUrl(VALID_JPEG_DATA_URL).ok, true);
    assert.equal(validators.validateImageDataUrl(VALID_WEBP_DATA_URL).ok, true);

    assert.equal(validators.validateImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').ok, false);
    assert.equal(validators.validateImageDataUrl('data:text/html;base64,PGgxPmg8L2gxPg==').ok, false);
    assert.equal(validators.validateImageDataUrl('not-an-image').ok, false);

    // Spoofed magic bytes (SVG disguised as PNG)
    const spoofed = `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`;
    const spoofRes = validators.validateImageDataUrl(spoofed);
    assert.equal(spoofRes.ok, false);
    assert.equal(spoofRes.code, 'invalid_image_magic');

    // >2MB payload
    const oversizedBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024 + 10)]);
    const oversized = `data:image/png;base64,${oversizedBuf.toString('base64')}`;
    const overRes = validators.validateImageDataUrl(oversized);
    assert.equal(overRes.ok, false);
    assert.equal(overRes.code, 'image_too_large');
  });

  it('2.3 validateCoordinates validates bounds and rejects partial/non-numeric inputs', () => {
    assert.deepEqual(validators.validateCoordinates(20.27, 85.84), { ok: true, lat: 20.27, lng: 85.84 });
    assert.deepEqual(validators.validateCoordinates(null, null), { ok: true, lat: null, lng: null });

    assert.equal(validators.validateCoordinates(91, 0).ok, false);
    assert.equal(validators.validateCoordinates(0, -181).ok, false);
    assert.equal(validators.validateCoordinates(20.2, null).ok, false);
    assert.equal(validators.validateCoordinates('abc', 85).ok, false);
    assert.equal(validators.validateCoordinates(true, false).ok, false);
  });

  it('2.4 payload validators reject invalid enums and admin role', () => {
    assert.equal(validators.validateEnum('dragon', validators.ANIMAL_TYPES, 'animalType').ok, false);
    assert.equal(validators.validateSymptoms(['unknown_sym']).ok, false);
    assert.equal(validators.validateEnum('100_years', validators.DURATIONS, 'duration').ok, false);
    assert.equal(validators.validateEnum('admin', validators.PUBLIC_ROLES, 'role').ok, false);
  });
});

// ============================================================================
// Suite 3: security Crypto, Sessions, Rate Limit, CSV
// ============================================================================
describe('Suite 3: security crypto, sessions, rate limiter, and CSV neutralization', () => {
  it('3.1 hashPassword and verifyPassword support async scrypt & legacy formats', async () => {
    const hash = await security.hashPassword('StrongPass!23');
    assert.equal(await security.verifyPassword('StrongPass!23', hash), true);
    assert.equal(await security.verifyPassword('WrongPass', hash), false);

    const [salt, hex] = hash.split(':');
    assert.equal(await security.verifyPassword('StrongPass!23', { salt, hash: hex }), true);
    assert.equal(await security.verifyPassword('StrongPass!23', `scrypt:${salt}:${hex}`), true);
    assert.equal(await security.verifyPassword('', hash), false);
    assert.equal(await security.verifyPassword(null, hash), false);
  });

  it('3.2 generateOtp, createOtpRecord, and verifyOtpHash use salted HMAC', () => {
    const otp = security.generateOtp();
    assert.match(otp, /^\d{6}$/);
    const r1 = security.createOtpRecord('9861100001', otp);
    const r2 = security.createOtpRecord('9861100001', otp);
    assert.notEqual(r1.hash, r2.hash);
    assert.equal(security.verifyOtpHash('9861100001', otp, r1), true);
    assert.equal(security.verifyOtpHash('9861100001', '000000', r1), otp === '000000');
    assert.equal(security.verifyOtpHash('9861100002', otp, r1), false);
  });

  it('3.3 RFC 6238 TOTP verifies current window and rejects invalid codes', () => {
    const secret = security.generateTotpSecret();
    const now = 1_700_000_000_000;
    const counter = Math.floor(now / 1000 / 30);
    const validCode = security.totpAt(secret, counter);
    const oldCode = security.totpAt(secret, counter - 10);

    assert.equal(security.verifyTotp(secret, validCode, 1, now), true);
    assert.equal(security.verifyTotp(secret, oldCode, 1, now), false);
    assert.equal(security.verifyTotp(secret, 'abc', 1, now), false);
    assert.equal(security.verifyTotp(secret, 123, 1, now), false);
  });

  it('3.4 sessions store SHA-256 hashes, enforce expiry, and support revocation', () => {
    const sessions = Object.create(null);
    const now = 1000;
    const { token, tokenHash } = security.createSession(
      sessions,
      { subjectKey: '9861100001', role: 'farmer', userId: 'u1' },
      5000,
      now
    );
    assert.ok(token.length >= 40);
    assert.equal(Object.hasOwn(sessions, token), false);
    assert.equal(Object.hasOwn(sessions, tokenHash), true);

    assert.equal(security.lookupSession(sessions, token, 2000).subjectKey, '9861100001');
    assert.equal(security.lookupSession(sessions, token, 7000), null);
    assert.equal(Object.hasOwn(sessions, tokenHash), false);

    const s2 = security.createSession(sessions, { subjectKey: '9861100001', role: 'farmer', userId: 'u1' }, 5000, now);
    const s3 = security.createSession(sessions, { subjectKey: '9861100001', role: 'farmer', userId: 'u1' }, 5000, now);
    assert.equal(security.revokeSessionsForSubject(sessions, '9861100001'), 2);
    assert.equal(security.lookupSession(sessions, s2.token, 2000), null);
    assert.equal(security.lookupSession(sessions, s3.token, 2000), null);
  });

  it('3.5 rate limiter & exponential backoff lockout work and clear cleanly', () => {
    const rl = security.createRateLimiter();
    assert.equal(rl.checkRateLimit('b', 'k', 2, 60000, 1000).allowed, true);
    assert.equal(rl.checkRateLimit('b', 'k', 2, 60000, 1000).allowed, true);
    const blocked = rl.checkRateLimit('b', 'k', 2, 60000, 1000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec > 0);

    for (let i = 0; i < 4; i++) {
      assert.equal(rl.recordAuthFailure('admin_login', 'a@b.com', {}, 1000).lockedUntil, 0);
    }
    const fifth = rl.recordAuthFailure('admin_login', 'a@b.com', {}, 1000);
    assert.ok(fifth.lockedUntil > 1000);
    assert.equal(rl.checkAuthLockout('admin_login', 'a@b.com', 2000).locked, true);
    rl.clearAuthFailures('admin_login', 'a@b.com');
    assert.equal(rl.checkAuthLockout('admin_login', 'a@b.com', 2000).locked, false);
  });

  it('3.6 sanitizeCsvCell neutralizes formula prefixes and preserves safe text', () => {
    assert.equal(security.sanitizeCsvCell('=CMD("calc")'), "'=CMD(\"calc\")");
    assert.equal(security.sanitizeCsvCell('+1+1'), "'+1+1");
    assert.equal(security.sanitizeCsvCell('-1+1'), "'-1+1");
    assert.equal(security.sanitizeCsvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(security.sanitizeCsvCell('\t=1'), "'\t=1");
    assert.equal(security.sanitizeCsvCell('\r=1'), "'\r=1");
    assert.equal(security.sanitizeCsvCell('  =1'), "'  =1");
    assert.equal(security.sanitizeCsvCell('Balianta'), 'Balianta');
  });
});

// ============================================================================
// Suite 4: store Atomic Persistence & Isolation
// ============================================================================
describe('Suite 4: store atomic persistence, recovery, uploads, and pruning', () => {
  let tmpDir;
  beforeEach(() => {
    tmpDir = makeTempDir();
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('4.1 live cold start creates empty DB and isolates from demo DB', () => {
    const liveDb = storeMod.initStore({ mode: 'live', dataDir: tmpDir, registerSignals: false });
    assert.equal(liveDb.meta.mode, 'live');
    assert.equal(Object.keys(liveDb.users).length, 0);
    assert.equal(Object.keys(liveDb.admins).length, 0);
    assert.equal(liveDb.reports.length, 0);
    assert.equal(fs.existsSync(path.join(tmpDir, 'db.json')), true);

    const demoHandle = storeMod.createStore({ mode: 'demo', dataDir: tmpDir, registerSignals: false });
    assert.equal(demoHandle.db.meta.mode, 'demo');
    assert.equal(fs.existsSync(path.join(tmpDir, 'db.demo.json')), true);
  });

  it('4.2 saveSync writes atomically (0o600), creates .bak, and recovers from corrupt JSON', () => {
    const handle = storeMod.createStore({ mode: 'live', dataDir: tmpDir, registerSignals: false });
    handle.db.reports.push({ id: 'rep_keep', animalType: 'cow' });
    handle.saveSync();
    handle.db.reports.push({ id: 'rep_second', animalType: 'goat' });
    handle.saveSync();

    const modeBits = fs.statSync(handle.dbPath).mode & 0o777;
    assert.equal(modeBits, 0o600);
    assert.equal(fs.existsSync(`${handle.dbPath}.bak`), true);

    // Corrupt primary db.json
    fs.writeFileSync(handle.dbPath, '{broken json!!!', 'utf8');
    const recovered = storeMod.createStore({ mode: 'live', dataDir: tmpDir, registerSignals: false });
    assert.equal(recovered.db.reports.length, 1);
    assert.equal(recovered.db.reports[0].id, 'rep_keep');
  });

  it('4.3 saveUploadedPhoto saves valid PNG to uploads dir and rejects SVG', () => {
    const handle = storeMod.createStore({ mode: 'live', dataDir: tmpDir, registerSignals: false });
    const urlPath = handle.saveUploadedPhoto(VALID_PNG_DATA_URL, 'rep_photo_1');
    assert.equal(urlPath, '/uploads/rep_photo_1.png');
    assert.equal(fs.existsSync(path.join(handle.uploadsDir, 'rep_photo_1.png')), true);

    assert.throws(
      () => handle.saveUploadedPhoto('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'rep_bad'),
      /JPEG, PNG, or WebP/
    );
  });

  it('4.4 pruneStore removes expired OTPs/sessions and caps logs', () => {
    const handle = storeMod.createStore({ mode: 'live', dataDir: tmpDir, registerSignals: false });
    const now = Date.now();
    handle.db.otps['9861100001'] = { expiresAt: now - 1000, lastSentAt: now - 20 * 60 * 1000 };
    handle.db.sessions['tok_old'] = { expiresAt: now - 1000 };
    for (let i = 0; i < 2050; i++) handle.db.auditLog.push({ id: `a_${i}` });
    handle.pruneStore();
    assert.equal(Object.hasOwn(handle.db.otps, '9861100001'), false);
    assert.equal(Object.hasOwn(handle.db.sessions, 'tok_old'), false);
    assert.ok(handle.db.auditLog.length <= 2000);
  });

  it('4.5 create-admin.js CLI creates scrypt + MFA admin atomically on temp DB_FILE', async () => {
    const cliDb = path.join(tmpDir, 'cli-admin-db.json');
    const cliScript = path.resolve(__dirname, '../../create-admin.js');
    const stdout = execFileSync(
      process.execPath,
      [cliScript, 'CLI Admin', 'cli.admin@example.com', '--mfa'],
      { env: { ...process.env, DB_FILE: cliDb }, encoding: 'utf8' }
    );
    assert.match(stdout, /Admin account created/);
    assert.match(stdout, /MFA secret/);

    const pwMatch = stdout.match(/Password:\s+(\S+)/);
    assert.ok(pwMatch, 'Expected generated password in CLI stdout');

    assert.equal(fs.statSync(cliDb).mode & 0o777, 0o600);
    const parsed = JSON.parse(fs.readFileSync(cliDb, 'utf8'));
    const admin = parsed.admins['cli.admin@example.com'];
    assert.ok(admin);
    assert.equal(admin.mfaEnabled, true);
    assert.ok(admin.mfaSecret);
    assert.equal(await security.verifyPassword(pwMatch[1], admin.passwordHash), true);
  });
});

// ============================================================================
// Suite 5: Auth, Fail-Closed OTP, Password/TOTP & Lockout API
// ============================================================================
describe('Suite 5: Auth, fail-closed OTP, password/TOTP & lockout API', () => {
  let tmpDir;
  let publicDir;
  let app;
  let baseUrl;

  beforeEach(async () => {
    tmpDir = makeTempDir('pashu-api5-');
    publicDir = makeTempDir('pashu-pub5-');
    fs.writeFileSync(path.join(publicDir, 'index.html'), '<html><body>Home</body></html>');
    fs.writeFileSync(path.join(publicDir, 'admin.html'), '<html><body>Admin</body></html>');
    app = createApp({ dataDir: tmpDir, publicDir, mode: 'live', allowDemoOtp: false, port: 0 });
    const { port } = await app.start(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await app.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(publicDir, { recursive: true, force: true });
  });

  it('5.1 GET /api/health reports live mode and X-App-Mode header', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-app-mode'), 'live');
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.appMode, 'live');
    assert.equal(data.smsConfigured, false);
  });

  it('5.2 POST /api/auth/request-otp in live mode without SMS fails closed (503, no demoOtp)', async () => {
    const res = await fetch(`${baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Suresh', phone: '9861100001', role: 'farmer' }),
    });
    assert.equal(res.status, 503);
    const data = await res.json();
    assert.equal(data.error, 'sms_not_configured');
    assert.equal(data.smsAvailable, false);
    assert.equal(data.demoOtp, undefined);
  });

  it('5.3 POST /api/auth/request-otp in demo mode returns demoOtp, enforces cooldown & phone rules', async () => {
    const demoDir = makeTempDir('pashu-demo-');
    const demoApp = createApp({ dataDir: demoDir, publicDir, mode: 'demo', port: 0 });
    const { port } = await demoApp.start(0, '127.0.0.1');
    const demoUrl = `http://127.0.0.1:${port}`;

    try {
      const okRes = await fetch(`${demoUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Suresh', phone: '+91 98611-00001', role: 'farmer' }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('x-app-mode'), 'demo');
      const okData = await okRes.json();
      assert.match(okData.demoOtp, /^\d{6}$/);

      // 30s cooldown
      const coolRes = await fetch(`${demoUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Suresh', phone: '9861100001', role: 'farmer' }),
      });
      assert.equal(coolRes.status, 429);

      // Invalid 11-digit phone
      const badPhone = await fetch(`${demoUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Suresh', phone: '98611000011', role: 'farmer' }),
      });
      assert.equal(badPhone.status, 400);

      // Admin role rejected
      const badRole = await fetch(`${demoUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Admin', phone: '9861100002', role: 'admin' }),
      });
      assert.equal(badRole.status, 400);
    } finally {
      await demoApp.stop();
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
  });

  it('5.4 verify-otp blocks prototype pollution, enforces 5-attempt cap, and issues token', async () => {
    const demoDir = makeTempDir('pashu-otp-');
    const demoApp = createApp({ dataDir: demoDir, publicDir, mode: 'demo', port: 0 });
    const { port } = await demoApp.start(0, '127.0.0.1');
    const demoUrl = `http://127.0.0.1:${port}`;

    try {
      const protoRes = await fetch(`${demoUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: 'toString', otp: '123456' }),
      });
      assert.equal(protoRes.status, 400);
      assert.equal(Object.prototype.attempts, undefined);

      const reqOtp = await fetch(`${demoUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Farmer One', phone: '9861100003', role: 'farmer' }),
      });
      const { demoOtp } = await reqOtp.json();

      for (let i = 0; i < 5; i++) {
        const wrong = await fetch(`${demoUrl}/api/auth/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '9861100003', otp: demoOtp === '000000' ? '111111' : '000000' }),
        });
        assert.equal(wrong.status, 401);
      }

      const sixth = await fetch(`${demoUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '9861100003', otp: demoOtp }),
      });
      assert.equal(sixth.status, 429);
    } finally {
      await demoApp.stop();
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
  });

  it('5.5 password + TOTP register/login works zero-SMS, sets null vet coords, and revokes on logout', async () => {
    const regFarmer = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ramesh',
        phone: '+91 98611-00009',
        password: 'MyStrongPassword1',
        role: 'farmer',
        enableTotp: true,
      }),
    });
    assert.equal(regFarmer.status, 201);
    const fData = await regFarmer.json();
    assert.ok(fData.token);
    assert.ok(fData.totpSecret);
    assert.equal(fData.user.passwordHash, undefined);

    const regVet = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dr. Kavita',
        phone: '9861200009',
        password: 'VetStrongPassword1',
        role: 'vet',
      }),
    });
    assert.equal(regVet.status, 201);
    const vetRow = app.store.db.vets.find((v) => v.phone === '9861200009');
    assert.equal(vetRow.lat, null);
    assert.equal(vetRow.lng, null);
    assert.equal(vetRow.verificationStatus, 'pending');

    // Login requires TOTP when enabled
    const noTotp = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9861100009', password: 'MyStrongPassword1' }),
    });
    assert.equal(noTotp.status, 401);
    assert.equal((await noTotp.json()).mfaRequired, true);

    const code = security.totpAt(fData.totpSecret, Math.floor(Date.now() / 1000 / 30));
    const okLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9861100009', password: 'MyStrongPassword1', totpCode: code }),
    });
    assert.equal(okLogin.status, 200);
    const loginToken = (await okLogin.json()).token;

    const meRes = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user.passwordHash, undefined);
    assert.equal(meJson.user.totpSecret, undefined);

    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    const afterLogout = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('5.6 admin login handles non-string email, enforces lockout on password & MFA, and user disable revokes token', async () => {
    const mfaSecret = security.generateTotpSecret();
    const adminHash = await security.hashPassword('AdminSecret!23');
    app.store.db.admins['admin@test.local'] = {
      id: 'admin_1',
      name: 'Test Admin',
      email: 'admin@test.local',
      passwordHash: adminHash,
      mfaEnabled: true,
      mfaSecret,
      disabled: false,
      createdAt: new Date().toISOString(),
    };
    app.store.saveSync();

    // Non-string email does not crash 500
    const badType = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 123, password: 'x' }),
    });
    assert.equal(badType.status, 400);

    // 5 failed MFA attempts trigger 429 lockout
    for (let i = 0; i < 5; i++) {
      const mfaFail = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@test.local', password: 'AdminSecret!23', mfaCode: '000000' }),
      });
      assert.equal(mfaFail.status, 401);
    }
    const locked = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'AdminSecret!23', mfaCode: '000000' }),
    });
    assert.equal(locked.status, 429);
    assert.ok(locked.headers.get('retry-after'));

    // Reset limiter to verify admin login + user disable token revocation
    app.limiter.reset();
    const mfaCode = security.totpAt(mfaSecret, Math.floor(Date.now() / 1000 / 30));
    const adminOk = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'AdminSecret!23', mfaCode }),
    });
    assert.equal(adminOk.status, 200);
    const { token: adminToken } = await adminOk.json();

    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Farmer X', phone: '9861100055', password: 'Password123', role: 'farmer' }),
    });
    const { token: farmerToken, user: farmerUser } = await reg.json();

    const disRes = await fetch(`${baseUrl}/api/admin/users/${farmerUser.id}/disable`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(disRes.status, 200);

    const revokedCheck = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    assert.equal(revokedCheck.status, 401);
  });
});

// ============================================================================
// Suite 6: Verified-Vet RBAC, Vet Profile, Reports, Risk & Animals
// ============================================================================
describe('Suite 6: Verified-vet RBAC, vet profile, reports, risk engine, and animals', () => {
  let tmpDir;
  let publicDir;
  let app;
  let baseUrl;
  let adminToken;
  let farmerToken;
  let vetToken;
  let vetId;

  beforeEach(async () => {
    tmpDir = makeTempDir('pashu-api6-');
    publicDir = makeTempDir('pashu-pub6-');
    fs.writeFileSync(path.join(publicDir, 'index.html'), '<html><body>Home</body></html>');
    app = createApp({ dataDir: tmpDir, publicDir, mode: 'live', port: 0 });
    const { port } = await app.start(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${port}`;

    app.store.db.admins['admin@test.local'] = {
      id: 'admin_1',
      name: 'Admin',
      email: 'admin@test.local',
      passwordHash: await security.hashPassword('AdminPass!23'),
      mfaEnabled: false,
      mfaSecret: null,
      disabled: false,
      createdAt: new Date().toISOString(),
    };
    app.store.saveSync();

    const adminLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'AdminPass!23' }),
    });
    adminToken = (await adminLogin.json()).token;

    const fReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Farmer A', phone: '9861100010', password: 'Password123', role: 'farmer' }),
    });
    farmerToken = (await fReg.json()).token;

    const vReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dr. Pending', phone: '9861200010', password: 'Password123', role: 'vet' }),
    });
    vetToken = (await vReg.json()).token;
    vetId = app.store.db.vets.find((v) => v.phone === '9861200010').id;
  });

  afterEach(async () => {
    await app.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(publicDir, { recursive: true, force: true });
  });

  it('6.1-6.3 pending/rejected vet gets 403 vet_verification_required; verified vet succeeds; profile ignores status tamper', async () => {
    // Pending vet blocked on all clinical endpoints
    for (const [method, endpoint, body] of [
      ['GET', '/api/reports', null],
      ['PATCH', '/api/reports/rep_1', { status: 'visited' }],
      ['PATCH', '/api/reports/rep_1/assign', { vetId }],
      ['POST', '/api/reports/phone-in', { farmerName: 'X', farmerPhone: '9861100099', animalType: 'cow', symptoms: ['fever'] }],
      ['GET', '/api/hotspots', null],
      ['POST', '/api/alerts', { title: 'A', disease: 'FMD', area: 'Khordha' }],
      ['GET', '/api/stats', null],
      ['GET', '/api/animals', null],
    ]) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${vetToken}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 403, `Expected 403 on ${method} ${endpoint}`);
      const d = await res.json();
      assert.equal(d.error, 'vet_verification_required');
      assert.equal(d.verificationStatus, 'pending');
    }

    // Vet can update own profile, but verificationStatus cannot be self-elevated
    const profRes = await fetch(`${baseUrl}/api/vets/me/profile`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${vetToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        qualification: 'BVSc & AH',
        licenseNumber: 'OD-VET-999',
        clinic: 'Balianta Clinic',
        govOrPrivate: 'government',
        lat: 20.191,
        lng: 85.716,
        verificationStatus: 'verified',
      }),
    });
    assert.equal(profRes.status, 200);
    const profData = await profRes.json();
    assert.equal(profData.vet.verificationStatus, 'pending');
    assert.equal(profData.vet.qualification, 'BVSc & AH');

    // Admin verifies vet -> clinical endpoints succeed
    const verRes = await fetch(`${baseUrl}/api/admin/vets/${vetId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified' }),
    });
    assert.equal(verRes.status, 200);

    assert.equal((await fetch(`${baseUrl}/api/reports`, { headers: { Authorization: `Bearer ${vetToken}` } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/hotspots`, { headers: { Authorization: `Bearer ${vetToken}` } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/stats`, { headers: { Authorization: `Bearer ${vetToken}` } })).status, 200);
    const alertRes = await fetch(`${baseUrl}/api/alerts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${vetToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'FMD Warning', disease: 'FMD', area: 'Balianta' }),
    });
    assert.equal(alertRes.status, 201);

    // Admin rejects vet -> blocked again
    await fetch(`${baseUrl}/api/admin/vets/${vetId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'rejected' }),
    });
    const rejCheck = await fetch(`${baseUrl}/api/reports`, { headers: { Authorization: `Bearer ${vetToken}` } });
    assert.equal(rejCheck.status, 403);
    assert.equal((await rejCheck.json()).verificationStatus, 'rejected');
  });

  it('6.4 GET /api/vets hides unverified and disabled vets from farmers', async () => {
    const farmerSeePending = await fetch(`${baseUrl}/api/vets`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    assert.equal((await farmerSeePending.json()).vets.length, 0);

    await fetch(`${baseUrl}/api/admin/vets/${vetId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified' }),
    });
    const farmerSeeVerified = await fetch(`${baseUrl}/api/vets`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    assert.equal((await farmerSeeVerified.json()).vets.length, 1);

    const vetUserId = app.store.db.vets.find((v) => v.id === vetId).userId;
    await fetch(`${baseUrl}/api/admin/users/${vetUserId}/disable`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const farmerAfterDisable = await fetch(`${baseUrl}/api/vets`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    assert.equal((await farmerAfterDisable.json()).vets.length, 0);
  });

  it('6.5 POST /api/reports stores PNG upload on disk, rejects SVG, and fixes assessRisk tie-breaks', async () => {
    const svgReport = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        animalType: 'cow',
        symptoms: ['fever'],
        photoData: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      }),
    });
    assert.equal(svgReport.status, 400);

    const okReport = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        animalType: 'cow',
        symptoms: ['died', 'cannot_walk'],
        photoData: VALID_PNG_DATA_URL,
        lat: 20.191,
        lng: 85.716,
        village: 'Balianta',
        district: 'Khordha',
      }),
    });
    assert.equal(okReport.status, 201);
    const { report } = await okReport.json();
    assert.match(report.photoUrl, /^\/uploads\/rep_.*\.png$/);
    assert.equal(report.photoData, report.photoUrl);
    assert.match(report.diseasePrediction, /anthrax|Sudden death/i);

    const feverOnly = assessRisk(['fever'], 'today');
    assert.equal(/Mastitis/i.test(feverOnly.diseasePrediction), false);
    const diedTie = assessRisk(['died', 'cannot_walk'], 'today');
    assert.match(diedTie.diseasePrediction, /anthrax|Sudden death/i);
  });

  it('6.6-6.8 phone-in normalizes phone, alerts validate required fields, and animals isolate herds', async () => {
    const badPhoneIn = await fetch(`${baseUrl}/api/reports/phone-in`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        farmerName: 'IVR Farmer',
        farmerPhone: '98611000011',
        animalType: 'goat',
        symptoms: ['fever'],
      }),
    });
    assert.equal(badPhoneIn.status, 400);

    const okPhoneIn = await fetch(`${baseUrl}/api/reports/phone-in`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        farmerName: 'IVR Farmer',
        farmerPhone: '+91 98611-00088',
        animalType: 'goat',
        symptoms: ['fever'],
      }),
    });
    assert.equal(okPhoneIn.status, 201);
    assert.equal((await okPhoneIn.json()).report.farmerPhone, '9861100088');

    const badAlert = await fetch(`${baseUrl}/api/alerts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Missing disease' }),
    });
    assert.equal(badAlert.status, 400);

    const createAnimal = await fetch(`${baseUrl}/api/animals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        animalType: 'cow',
        animalName: 'Gauri',
        age: 4,
        gender: 'female',
        pashuAadhaarTag: '295304781622',
      }),
    });
    assert.equal(createAnimal.status, 201);

    const listAnimals = await fetch(`${baseUrl}/api/animals`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    assert.equal((await listAnimals.json()).animals.length, 1);

    // Other farmer cannot see Farmer A's herd
    const f2Reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Farmer B', phone: '9861100011', password: 'Password123', role: 'farmer' }),
    });
    const f2Token = (await f2Reg.json()).token;
    const f2List = await fetch(`${baseUrl}/api/animals`, {
      headers: { Authorization: `Bearer ${f2Token}` },
    });
    assert.equal((await f2List.json()).animals.length, 0);
  });
});

// ============================================================================
// Suite 7: Headers, CORS, Malformed Input, Static Media & CSV
// ============================================================================
describe('Suite 7: Security headers, CORS, malformed input, static media, and CSV', () => {
  let tmpDir;
  let publicDir;
  let app;
  let port;
  let baseUrl;

  beforeEach(async () => {
    tmpDir = makeTempDir('pashu-api7-');
    publicDir = makeTempDir('pashu-pub7-');
    fs.writeFileSync(path.join(publicDir, 'index.html'), '<html><body>Home</body></html>');
    fs.writeFileSync(path.join(publicDir, 'admin.html'), '<html><body>Admin</body></html>');
    fs.mkdirSync(path.join(publicDir, 'audio', 'animals'), { recursive: true });
    fs.writeFileSync(path.join(publicDir, 'audio', 'animals', 'cow.mp3'), Buffer.from('ID3-FAKE-MP3-BYTES'));
    fs.writeFileSync(path.join(publicDir, 'logo.svg'), '<svg/>');
    fs.writeFileSync(path.join(publicDir, 'manifest.webmanifest'), '{"name":"Pashu"}');

    app = createApp({
      dataDir: tmpDir,
      publicDir,
      mode: 'live',
      allowedOrigins: ['https://trusted.example'],
      port: 0,
    });
    ({ port } = await app.start(0, '127.0.0.1'));
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await app.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(publicDir, { recursive: true, force: true });
  });

  it('7.1-7.2 sets security headers and enforces strict CORS', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const csp = health.headers.get('content-security-policy');
    assert.match(csp, /img-src 'self' data: blob: https:/);

    const evilCors = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.test' },
    });
    assert.equal(evilCors.status, 403);
    assert.equal(evilCors.headers.get('access-control-allow-origin'), null);

    const okCors = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://trusted.example' },
    });
    assert.equal(okCors.status, 204);
    assert.equal(okCors.headers.get('access-control-allow-origin'), 'https://trusted.example');
  });

  it('7.3 rejects malformed JSON (400) and malformed Host header safely', async () => {
    const badJson = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"bad":',
    });
    assert.equal(badJson.status, 400);

    const badHost = await rawHttpRequest({
      port,
      method: 'GET',
      reqPath: '/api/health',
      headers: { Host: 'bad host with spaces' },
    });
    assert.equal(badHost.status, 400);
  });

  it('7.4 serves .mp3 with audio/mpeg + 206 Range, returns 404 for missing assets, and protects /uploads', async () => {
    const mp3Full = await fetch(`${baseUrl}/audio/animals/cow.mp3`);
    assert.equal(mp3Full.status, 200);
    assert.equal(mp3Full.headers.get('content-type'), 'audio/mpeg');
    assert.equal(mp3Full.headers.get('accept-ranges'), 'bytes');

    const mp3Range = await fetch(`${baseUrl}/audio/animals/cow.mp3`, {
      headers: { Range: 'bytes=0-2' },
    });
    assert.equal(mp3Range.status, 206);
    assert.equal(mp3Range.headers.get('content-range'), 'bytes 0-2/18');
    assert.equal(await mp3Range.text(), 'ID3');

    const badRange = await fetch(`${baseUrl}/audio/animals/cow.mp3`, {
      headers: { Range: 'bytes=999-1000' },
    });
    assert.equal(badRange.status, 416);

    const svgRes = await fetch(`${baseUrl}/logo.svg`);
    assert.equal(svgRes.headers.get('content-type'), 'image/svg+xml');
    const manRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manRes.headers.get('content-type'), 'application/manifest+json');

    assert.equal((await fetch(`${baseUrl}/audio/none.mp3`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/js/missing.js`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/admin`)).status, 200);

    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Photo Owner', phone: '9861100042', password: 'Password123', role: 'farmer' }),
    });
    const { token } = await registration.json();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const payload = {
      animalType: 'cow', symptoms: ['fever'], photoData: VALID_PNG_DATA_URL,
      clientRequestId: 'f9e127aa-d068-4a49-b201-29527fb55b38',
    };
    const first = await fetch(`${baseUrl}/api/reports`, { method: 'POST', headers, body: JSON.stringify(payload) });
    assert.equal(first.status, 201);
    const { report } = await first.json();
    const replay = await fetch(`${baseUrl}/api/reports`, { method: 'POST', headers, body: JSON.stringify(payload) });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).report.id, report.id);
    assert.equal((await fetch(`${baseUrl}${report.photoUrl}`)).status, 401);
    const upRes = await fetch(`${baseUrl}${report.photoUrl}`, { headers });
    assert.equal(upRes.status, 200);
    assert.equal(upRes.headers.get('x-content-type-options'), 'nosniff');

    const travRes = await rawHttpRequest({ port, reqPath: '/uploads/%2e%2e/db.json' });
    assert.ok([400, 403, 404].includes(travRes.status));
  });

  it('7.5 CSV exports neutralize formula injection across reports, bharat_pashudhan, and nadres', async () => {
    app.store.db.admins['admin@test.local'] = {
      id: 'admin_1',
      name: 'Admin',
      email: 'admin@test.local',
      passwordHash: await security.hashPassword('AdminPass!23'),
      mfaEnabled: false,
      mfaSecret: null,
      disabled: false,
      createdAt: new Date().toISOString(),
    };
    app.store.db.reports.push(
      {
        id: 'rep_csv_1',
        farmerName: '=CMD|"/C calc"!A0',
        farmerPhone: '9861100001',
        animalType: 'cow',
        symptoms: ['fever'],
        duration: 'today',
        village: '+EVIL',
        district: '-BAD',
        state: '@SUM',
        lat: 20.1,
        lng: 85.7,
        riskLevel: 'moderate',
        diseasePrediction: 'Febrile illness',
        status: 'new',
        assignedVetName: null,
        reportedAt: new Date().toISOString(),
      },
      {
        id: 'rep_csv_2',
        farmerName: 'Safe Farmer',
        farmerPhone: '9861100002',
        animalType: 'goat',
        symptoms: ['fever'],
        duration: 'today',
        village: 'Balianta',
        district: 'Khordha',
        state: 'Odisha',
        lat: 20.2,
        lng: 85.8,
        riskLevel: 'high',
        diseasePrediction: 'Suspected PPR',
        climateContext: {
          agroClimaticZone: 'East Coastal Plain',
          climateFit: 'climate_anomaly_amplified',
        },
        status: 'new',
        assignedVetName: null,
        reportedAt: new Date().toISOString(),
      }
    );
    app.store.saveSync();

    const adminLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'AdminPass!23' }),
    });
    const { token } = await adminLogin.json();

    for (const exportType of ['reports', 'bharat_pashudhan', 'nadres']) {
      const res = await fetch(`${baseUrl}/api/admin/export?type=${exportType}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const csv = await res.text();
      assert.equal(/(?:^|,|=|\r|\n)[=+\-@](?!')/.test(csv), false, `Unescaped formula in ${exportType}`);
      if (exportType === 'reports') {
        assert.match(csv, /'=CMD/);
        assert.match(csv, /'\+EVIL/);
      } else if (exportType === 'bharat_pashudhan') {
        assert.match(csv, /'\+EVIL/);
        assert.match(csv, /'-BAD/);
        assert.match(csv, /'@SUM/);
      } else if (exportType === 'nadres') {
        assert.match(csv, /agroClimaticZone,climateFit/);
        assert.match(csv, /unclassified,unclassified/);
        assert.match(csv, /East Coastal Plain,climate_anomaly_amplified/);
      }
    }
  });
});
