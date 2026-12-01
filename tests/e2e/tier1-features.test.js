'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, before, after } = require('node:test');

const {
  REPO_ROOT,
  PUBLIC_DIR,
  startIsolatedServer,
  httpJson,
  httpRaw,
  generateTotp,
  createSyntheticPngBase64,
  createSyntheticJpegBase64,
  createSyntheticWebpBase64,
  createSyntheticWavBase64,
  decodeDataUrl,
  probeLiveOrUnavailable,
  registerAndLoginFarmer,
  registerAndLoginVet,
  adminLogin,
  verifyVetViaAdmin,
  haversineKm,
  generateVerhoeffTag,
  getVetIdForUser,
} = require('./_helpers');

describe('Tier 1 — Area 1: Auth, Metadata & Phone Validation', () => {
  it('T1-A0: Project metadata, zero runtime deps, .gitignore & .env.example', () => {
    const pkgPath = path.join(REPO_ROOT, 'package.json');
    assert.ok(fs.existsSync(pkgPath), 'package.json must exist');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'package.json must have zero external runtime dependencies');
    assert.ok(pkg.scripts && pkg.scripts.start, 'package.json scripts.start required');
    assert.ok(pkg.scripts['seed:demo'], 'package.json scripts["seed:demo"] required');
    assert.ok(pkg.scripts.test, 'package.json scripts.test required');

    const gitignorePath = path.join(REPO_ROOT, '.gitignore');
    assert.ok(fs.existsSync(gitignorePath), '.gitignore must exist');
    const gi = fs.readFileSync(gitignorePath, 'utf8');
    assert.match(gi, /(^|\n)\s*data\/?/m, '.gitignore must exclude data/');
    assert.match(gi, /(^|\n)\s*\.env\b/m, '.gitignore must exclude .env');

    const envExamplePath = path.join(REPO_ROOT, '.env.example');
    assert.ok(fs.existsSync(envExamplePath), '.env.example must exist');
    const envEx = fs.readFileSync(envExamplePath, 'utf8');
    assert.match(envEx, /\bAPP_MODE\b/, '.env.example must document APP_MODE');
    assert.match(envEx, /\bAI_PROVIDER\b|\bOPENAI_API_KEY\b|\bGEMINI_API_KEY\b/, '.env.example must document AI provider config');
    assert.match(envEx, /\bSMS_PROVIDER\b/, '.env.example must document SMS_PROVIDER');
  });

  describe('Auth HTTP endpoints', () => {
    let srv;

    before(async () => {
      srv = await startIsolatedServer({ mode: 'live', createAdmin: true, adminEmail: 'sec@pashu.test' });
    });

    after(async () => {
      if (srv) await srv.stop();
    });

  it('T1-A1: Farmer password registration & login (zero-SMS)', async () => {
    const reg = await httpJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Ramesh Swain', phone: '9861100099', password: 'StrongPassword@1', role: 'farmer' },
    });
    assert.ok([200, 201].includes(reg.status), `Expected 200/201, got ${reg.status}: ${reg.text}`);
    assert.ok(reg.body.token && reg.body.token.length >= 32, 'Token must be >= 32 chars');
    assert.equal(reg.body.user.role, 'farmer');
    assert.equal(reg.body.user.passwordHash, undefined);
    assert.equal(reg.body.user.hash, undefined);
    assert.equal(reg.body.user.salt, undefined);

    const login = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9861100099', password: 'StrongPassword@1' },
    });
    assert.equal(login.status, 200, `Login failed: ${login.text}`);
    assert.ok(login.body.token && login.body.token.length >= 32);
    assert.notEqual(login.body.token, reg.body.token, 'Login must issue a fresh session token');

    const me = await httpJson(srv.baseUrl, '/api/me', { token: login.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.phone, '9861100099');
  });

  it('T1-A2: Phone normalization across 10-digit, +91, 91, 0-prefix & formatting', async () => {
    const inputs = [
      { raw: '9861100011', expected: '9861100011' },
      { raw: '+919861100012', expected: '9861100012' },
      { raw: '919861100013', expected: '9861100013' },
      { raw: '09861100014', expected: '9861100014' },
      { raw: ' 98611-00015 ', expected: '9861100015' },
    ];
    for (let i = 0; i < inputs.length; i++) {
      const reg = await httpJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { name: `Norm Farmer ${i}`, phone: inputs[i].raw, password: 'PassWord@123', role: 'farmer' },
      });
      assert.ok([200, 201].includes(reg.status), `Failed for ${inputs[i].raw}: ${reg.text}`);
      assert.equal(reg.body.user.phone, inputs[i].expected, `Expected normalized phone for ${inputs[i].raw}`);
    }

    const loginAlias = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '+919861100011', password: 'PassWord@123' },
    });
    assert.equal(loginAlias.status, 200, `Alias login failed: ${loginAlias.text}`);
    assert.equal(loginAlias.body.user.phone, '9861100011');
  });

  it('T1-A3: Vet password registration enters pending status without random coords', async () => {
    const reg = await httpJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Dr. Ananya Panda',
        phone: '9861100021',
        password: 'VetPassword@1',
        role: 'vet',
        qualification: 'BVSc & AH',
        licenseNumber: 'OSVC-9901',
        clinic: 'Cuttack Vet Hospital',
      },
    });
    assert.ok([200, 201].includes(reg.status), `Vet register failed: ${reg.text}`);
    assert.equal(reg.body.user.role, 'vet');
    const vetProfile = reg.body.vet || reg.body.user;
    assert.equal(vetProfile.verificationStatus, 'pending');
    if (vetProfile.lat !== undefined && vetProfile.lat !== null) {
      assert.fail(`Vet registered without coords should not have fabricated lat/lng, got (${vetProfile.lat}, ${vetProfile.lng})`);
    }
  });

  it('T1-A4: Admin CLI creation + RFC 6238 TOTP MFA login', async () => {
    assert.ok(srv.adminCreds && srv.adminCreds.password && srv.adminCreds.mfaSecret, 'create-admin.js must output password & MFA secret');

    const step1 = await httpJson(srv.baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: srv.adminCreds.email, password: srv.adminCreds.password },
    });
    assert.equal(step1.status, 401, `Expected 401 mfaRequired without code, got ${step1.status}: ${step1.text}`);
    assert.equal(step1.body.mfaRequired, true);

    const code = generateTotp(srv.adminCreds.mfaSecret);
    const step2 = await httpJson(srv.baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: srv.adminCreds.email, password: srv.adminCreds.password, mfaCode: code },
    });
    assert.equal(step2.status, 200, `Admin MFA login failed: ${step2.text}`);
    assert.ok(step2.body.token);
    assert.equal(step2.body.user.role, 'admin');
  });

  it('T1-A5: APP_MODE=live OTP fail-closed behavior (no demoOtp leak)', async () => {
    const res = await httpJson(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { name: 'Live Farmer', phone: '9861100031', role: 'farmer' },
    });
    assert.equal(res.status, 503, `Expected 503 sms_not_configured in live mode, got ${res.status}: ${res.text}`);
    assert.equal(res.body.error, 'sms_not_configured');
    assert.equal(res.body.smsAvailable, false);
    assert.equal('demoOtp' in res.body, false, 'demoOtp MUST NOT be present in live mode');
  });

  it('T1-A6: APP_MODE=demo OTP flow + logout invalidates session', async () => {
    const demoSrv = await startIsolatedServer({ mode: 'demo', seedDemo: true });
    try {
      const otpReq = await httpJson(demoSrv.baseUrl, '/api/auth/request-otp', {
        method: 'POST',
        body: { name: 'Demo Farmer', phone: '9861100041', role: 'farmer' },
      });
      assert.equal(otpReq.status, 200, `Expected 200 in demo mode, got ${otpReq.status}: ${otpReq.text}`);
      assert.match(String(otpReq.body.demoOtp || ''), /^\d{6}$/, 'demoOtp must be 6 digits in demo mode');

      const verify = await httpJson(demoSrv.baseUrl, '/api/auth/verify-otp', {
        method: 'POST',
        body: { phone: '9861100041', otp: otpReq.body.demoOtp },
      });
      assert.equal(verify.status, 200, `Verify OTP failed: ${verify.text}`);
      assert.ok(verify.body.token);

      const logout = await httpJson(demoSrv.baseUrl, '/api/auth/logout', {
        method: 'POST',
        token: verify.body.token,
      });
      assert.equal(logout.status, 200);

      const afterLogout = await httpJson(demoSrv.baseUrl, '/api/me', { token: verify.body.token });
      assert.equal(afterLogout.status, 401, 'Token must be invalid after logout');
    } finally {
      await demoSrv.stop();
    }
  });

  it('T1-A7: Farmer & Vet TOTP MFA setup and login enforcement', async () => {
    const fReg = await httpJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'MFA Farmer', phone: '9861100071', password: 'MfaPassword@1', role: 'farmer', enableTotp: true },
    });
    assert.equal(fReg.status, 201, fReg.text);
    assert.ok(fReg.body.totpSecret && fReg.body.totpSecret.length >= 16, 'Expected totpSecret on enableTotp: true');
    assert.match(String(fReg.body.otpauthUri || ''), /^otpauth:\/\/totp\//, 'Expected otpauthUri');

    const missingCode = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9861100071', password: 'MfaPassword@1' },
    });
    assert.equal(missingCode.status, 401, `Expected 401 mfaRequired without TOTP, got ${missingCode.status}`);
    assert.equal(missingCode.body.mfaRequired, true);

    const validFarmer = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9861100071', password: 'MfaPassword@1', totpCode: generateTotp(fReg.body.totpSecret) },
    });
    assert.equal(validFarmer.status, 200, `Farmer TOTP login failed: ${validFarmer.text}`);
    assert.ok(validFarmer.body.token);

    const vReg = await httpJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Dr. MFA Vet', phone: '9861100072', password: 'VetMfaPassword@1', role: 'vet', enableTotp: true },
    });
    assert.equal(vReg.status, 201, vReg.text);
    assert.ok(vReg.body.totpSecret && vReg.body.otpauthUri);

    const vetMissing = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9861100072', password: 'VetMfaPassword@1' },
    });
    assert.equal(vetMissing.status, 401);
    assert.equal(vetMissing.body.mfaRequired, true);

    const vetOk = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9861100072', password: 'VetMfaPassword@1', totpCode: generateTotp(vReg.body.totpSecret) },
    });
    assert.equal(vetOk.status, 200, vetOk.text);
    assert.ok(vetOk.body.token);
  });
  });
});

describe('Tier 1 — Area 2: Farmer Reporting, Species-Aware Triage & Pashu Aadhaar', () => {
  let srv;
  let adminToken;
  let vetToken;

  before(async () => {
    srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    const adminSession = await adminLogin(srv.baseUrl, srv.adminCreds);
    adminToken = adminSession.token;
    const vetSession = await registerAndLoginVet(srv.baseUrl, { phone: '9861200001' });
    vetToken = vetSession.token;
    const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
    const vetId = getVetIdForUser(vetsRes.body.vets, vetSession.user);
    await verifyVetViaAdmin(srv.baseUrl, adminToken, vetId, 'verified');
  });

  after(async () => {
    if (srv) await srv.stop();
  });

  it('T1-B1: All 6 species accepted with species-aware differentials', async () => {
    const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200010' });
    const cases = [
      { animalType: 'cow', symptoms: ['fever', 'cannot_walk'] },
      { animalType: 'buffalo', symptoms: ['fever', 'cannot_walk'] },
      { animalType: 'goat', symptoms: ['fever', 'diarrhea', 'breathing_problem'] },
      { animalType: 'sheep', symptoms: ['fever', 'diarrhea'] },
      { animalType: 'pig', symptoms: ['fever', 'bleeding'] },
      { animalType: 'poultry', symptoms: ['breathing_problem', 'fever'] },
    ];

    for (const c of cases) {
      const res = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalType: c.animalType,
          symptoms: c.symptoms,
          duration: '2_3_days',
          village: 'Balianta',
          district: 'Khordha',
          lat: 20.21,
          lng: 85.88,
        },
      });
      assert.equal(res.status, 201, `Failed for ${c.animalType}: ${res.text}`);
      const rep = res.body.report;
      assert.equal(rep.animalType, c.animalType);
      assert.ok(rep.diseasePrediction, `Missing diseasePrediction for ${c.animalType}`);

      if (c.animalType === 'poultry') {
        const predStr = JSON.stringify(rep.aiTriage || rep.diseasePrediction).toLowerCase();
        assert.equal(/foot\s*&?\s*mouth|fmd|mastitis/.test(predStr), false, `Poultry must NOT predict bovine FMD/Mastitis: ${predStr}`);
        assert.match(predStr, /hpai|avian|newcastle|respiratory|coccidiosis|poultry/i, `Poultry prediction must use avian/poultry domain terms: ${predStr}`);
      }
    }
  });

  it('T1-B2: Multilingual otherSymptomText NLP extraction & top-3 differentials', async () => {
    const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200011' });
    const res = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: {
        animalType: 'cow',
        symptoms: ['fever'],
        otherSymptomText: 'मुंह में छाले और लार टपक रही है',
        duration: '2_3_days',
        village: 'Pipili',
        district: 'Puri',
      },
    });
    assert.equal(res.status, 201, res.text);
    const triage = res.body.report.aiTriage;
    assert.ok(triage, 'Expected report.aiTriage');
    assert.ok(Array.isArray(triage.extractedTokens) && triage.extractedTokens.length > 0, 'Expected extractedTokens from Hindi symptom description');
    assert.ok(Array.isArray(triage.topDifferentials) && triage.topDifferentials.length >= 1 && triage.topDifferentials.length <= 3, 'Expected 1..3 topDifferentials');
    const sum = triage.topDifferentials.reduce((acc, d) => acc + (Number(d.probability ?? d.score ?? 0)), 0);
    assert.ok(sum > 0.9 && sum <= 1.05, `Expected probabilities summing near 1.0, got ${sum}`);
    assert.ok(triage.provenance && triage.provenance.mode, 'Expected provenance');
    assert.ok(typeof triage.confidence === 'number', 'Expected numeric confidence');
  });

  it('T1-B3: Tie-break correctness (died+cannot_walk -> Anthrax/Sudden Death; fever-only -> no Mastitis)', async () => {
    const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200012' });
    const repA = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['died', 'cannot_walk'], duration: 'today', village: 'Tangi', district: 'Khordha' },
    });
    assert.equal(repA.status, 201, repA.text);
    assert.equal(repA.body.report.riskLevel, 'critical');
    assert.equal(repA.body.report.vetRequired, true);
    assert.match(repA.body.report.diseasePrediction, /anthrax|sudden\s*death|zoonotic/i);

    const repB = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'goat', symptoms: ['fever'], duration: 'today', village: 'Tangi', district: 'Khordha' },
    });
    assert.equal(repB.status, 201, repB.text);
    assert.doesNotMatch(repB.body.report.diseasePrediction, /mastitis/i);
  });

  it('T1-B4: Valid PNG photo upload stored in /uploads/ and served with exact bytes', async () => {
    const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200013' });
    const pngDataUrl = createSyntheticPngBase64({ width: 24, height: 24 });
    const expectedBytes = decodeDataUrl(pngDataUrl).buffer;

    const res = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: {
        animalType: 'cow',
        symptoms: ['skin_lumps', 'fever'],
        duration: '2_3_days',
        photoData: pngDataUrl,
        village: 'Jatni',
        district: 'Khordha',
      },
    });
    assert.equal(res.status, 201, res.text);
    const rep = res.body.report;
    const photoUrl = rep.photoUrl || rep.photoData;
    assert.match(String(photoUrl), /^\/uploads\/.+\.png$/i, `Expected /uploads/<id>.png, got ${photoUrl}`);

    const other = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200019' });
    assert.equal((await httpRaw(srv.baseUrl, photoUrl)).status, 401);
    assert.equal((await httpRaw(srv.baseUrl, photoUrl, { token: other.token })).status, 404);
    const imgRes = await httpRaw(srv.baseUrl, photoUrl, { token: farmer.token });
    assert.equal(imgRes.status, 200);
    assert.match(imgRes.headers.get('content-type') || '', /image\/png/i);
    assert.equal(Buffer.compare(imgRes.buffer, expectedBytes), 0, 'Downloaded image bytes must match uploaded PNG');
  });

  it('T1-B5: Pashu Aadhaar /api/animals registration, isolation & report linkage', async () => {
    const farmerA = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200014' });
    const farmerB = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200015' });
    const tag = generateVerhoeffTag('52918473625');

    const postAnimal = await httpJson(srv.baseUrl, '/api/animals', {
      method: 'POST',
      token: farmerA.token,
      body: {
        pashuAadhaarTag: tag,
        animalType: 'cow',
        animalName: 'Gauri',
        age: 4,
        gender: 'female',
        pregnancyStatus: true,
        milkProduction: 8,
      },
    });
    assert.equal(postAnimal.status, 201, postAnimal.text);
    const animal = postAnimal.body.animal;
    assert.equal(animal.pashuAadhaarTag, tag);

    const listA = await httpJson(srv.baseUrl, '/api/animals', { token: farmerA.token });
    assert.equal(listA.status, 200);
    assert.equal(listA.body.animals.length, 1);

    const listB = await httpJson(srv.baseUrl, '/api/animals', { token: farmerB.token });
    assert.equal(listB.status, 200);
    assert.equal(listB.body.animals.length, 0, 'Farmer B must not see Farmer A animals');

    const rep = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmerA.token,
      body: {
        animalId: animal.id,
        pashuAadhaarTag: tag,
        animalType: 'cow',
        symptoms: ['fever', 'less_milk'],
        duration: 'today',
      },
    });
    assert.equal(rep.status, 201, rep.text);
    assert.equal(rep.body.report.animalId, animal.id);
    assert.equal(rep.body.report.pashuAadhaarTag, tag);
  });

  it('T1-B6: Farmer report isolation & vet-update notification lifecycle', async () => {
    const farmerA = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200016' });
    const farmerB = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861200017' });

    const repA = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmerA.token,
      body: { animalType: 'buffalo', symptoms: ['fever'], duration: 'today', village: 'A-Village', lat: 20.22, lng: 85.81 },
    });
    const repB = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmerB.token,
      body: { animalType: 'goat', symptoms: ['diarrhea'], duration: 'today', village: 'B-Village', lat: 20.25, lng: 85.85 },
    });
    assert.equal(repA.status, 201);
    assert.equal(repB.status, 201);

    const listA = await httpJson(srv.baseUrl, '/api/reports', { token: farmerA.token });
    assert.equal(listA.status, 200);
    assert.ok(listA.body.reports.every((r) => r.farmerId === farmerA.user.id));
    assert.equal(listA.body.reports.some((r) => r.id === repB.body.report.id), false);

    const upd = await httpJson(srv.baseUrl, `/api/reports/${repA.body.report.id}`, {
      method: 'PATCH',
      token: vetToken,
      body: { status: 'visited' },
    });
    assert.equal(upd.status, 200, upd.text);

    const notifs = await httpJson(srv.baseUrl, '/api/notifications', { token: farmerA.token });
    assert.equal(notifs.status, 200);
    const statusNotif = notifs.body.notifications.find((n) => n.type === 'status_update');
    assert.ok(statusNotif, `Expected status_update notification, got ${notifs.text}`);

    const mark = await httpJson(srv.baseUrl, `/api/notifications/${statusNotif.id}/read`, {
      method: 'PATCH',
      token: farmerA.token,
    });
    assert.equal(mark.status, 200);
    assert.equal(mark.body.notification.isRead, true);
  });
});

describe('Tier 1 — Area 3: Vet Surveillance, RBAC, Outbreak & MVU Workflow', () => {
  let srv;
  let adminToken;
  let farmer;
  let pendingVet;
  let verifiedVet;
  let verifiedVetId;

  before(async () => {
    srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
    farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861300001' });
    pendingVet = await registerAndLoginVet(srv.baseUrl, { phone: '9861300002', name: 'Dr. Pending' });
    verifiedVet = await registerAndLoginVet(srv.baseUrl, { phone: '9861300003', name: 'Dr. Verified', lat: 20.22, lng: 85.88 });
    const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
    verifiedVetId = getVetIdForUser(vetsRes.body.vets, verifiedVet.user);
    await verifyVetViaAdmin(srv.baseUrl, adminToken, verifiedVetId, 'verified');
  });

  after(async () => {
    if (srv) await srv.stop();
  });

  it('T1-C1: Pending vet blocked (403) on all clinical & surveillance routes', async () => {
    const sampleRep = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.21, lng: 85.87 },
    });
    const repId = sampleRep.body.report.id;

    const checks = [
      ['GET', '/api/reports'],
      ['PATCH', `/api/reports/${repId}`, { status: 'under_review' }],
      ['PATCH', `/api/reports/${repId}/assign`, { vetId: verifiedVetId }],
      ['POST', '/api/reports/phone-in', { farmerName: 'X', farmerPhone: '9861300099', animalType: 'cow', symptoms: ['fever'] }],
      ['GET', '/api/hotspots'],
      ['POST', '/api/alerts', { title: 'Test', disease: 'FMD', area: 'Khordha' }],
      ['GET', '/api/ai/forecast'],
      ['GET', `/api/ai/vet-copilot/${repId}`],
      ['GET', '/api/dispatch/queue'],
    ];

    for (const [method, urlPath, body] of checks) {
      const res = await httpJson(srv.baseUrl, urlPath, { method, token: pendingVet.token, body });
      assert.equal(res.status, 403, `Pending vet should get 403 on ${method} ${urlPath}, got ${res.status}: ${res.text}`);
    }
  });

  it('T1-C2: Pending vet updates profile via PATCH /api/vets/me/profile & admin verifies', async () => {
    const newVet = await registerAndLoginVet(srv.baseUrl, { phone: '9861300004', name: 'Dr. Profile Update', lat: null, lng: null });
    const patch = await httpJson(srv.baseUrl, '/api/vets/me/profile', {
      method: 'PATCH',
      token: newVet.token,
      body: {
        qualification: 'BVSc & AH, MVSc',
        licenseNumber: 'OSVC-1234',
        clinic: 'Khordha Vet Clinic',
        govOrPrivate: 'government',
        address: 'Balianta, Khordha',
        lat: 20.21,
        lng: 85.88,
      },
    });
    assert.equal(patch.status, 200, patch.text);
    assert.equal(patch.body.vet.licenseNumber, 'OSVC-1234');
    assert.equal(patch.body.vet.lat, 20.21);

    const vetsBefore = await httpJson(srv.baseUrl, '/api/vets', { token: farmer.token });
    assert.equal(vetsBefore.body.vets.some((v) => v.id === patch.body.vet.id), false, 'Unverified vet must not appear in farmer /api/vets');

    await verifyVetViaAdmin(srv.baseUrl, adminToken, patch.body.vet.id, 'verified');

    const audit = await httpJson(srv.baseUrl, '/api/admin/audit-log', { token: adminToken });
    assert.ok(audit.body.auditLog.some((e) => e.action === 'vet_verified' && e.targetId === patch.body.vet.id));

    const vetsAfter = await httpJson(srv.baseUrl, '/api/vets', { token: farmer.token });
    assert.equal(vetsAfter.body.vets.some((v) => v.id === patch.body.vet.id), true, 'Verified vet must appear in farmer /api/vets');
  });

  it('T1-C3: Verified vet report filtering & full status lifecycle', async () => {
    const rep = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['fever', 'cannot_walk', 'mouth_blisters'], duration: '2_3_days', village: 'Balianta' },
    });
    const repId = rep.body.report.id;

    const filtered = await httpJson(srv.baseUrl, `/api/reports?risk=${rep.body.report.riskLevel}&animalType=cow&status=new`, {
      token: verifiedVet.token,
    });
    assert.equal(filtered.status, 200);
    assert.ok(filtered.body.reports.some((r) => r.id === repId));

    for (const nextStatus of ['under_review', 'visited', 'resolved']) {
      const p = await httpJson(srv.baseUrl, `/api/reports/${repId}`, {
        method: 'PATCH',
        token: verifiedVet.token,
        body: { status: nextStatus },
      });
      assert.equal(p.status, 200, `Status update to ${nextStatus} failed: ${p.text}`);
      assert.equal(p.body.report.status, nextStatus);
    }

    const finalGet = await httpJson(srv.baseUrl, `/api/reports?status=resolved`, { token: verifiedVet.token });
    const updated = finalGet.body.reports.find((r) => r.id === repId);
    assert.ok(updated && updated.statusHistory.length >= 4, 'Expected ordered statusHistory entries');
    assert.deepEqual(updated.statusHistory.map((h) => h.status).slice(-3), ['under_review', 'visited', 'resolved']);
  });

  it('T1-C4: Verified vet case assignment & IVR phone-in (normalized phone, no random coords)', async () => {
    const rep = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.20, lng: 85.85 },
    });
    const assign = await httpJson(srv.baseUrl, `/api/reports/${rep.body.report.id}/assign`, {
      method: 'PATCH',
      token: verifiedVet.token,
      body: { vetId: verifiedVetId },
    });
    assert.equal(assign.status, 200, assign.text);
    assert.equal(assign.body.report.status, 'vet_assigned');
    assert.equal(assign.body.report.assignedVetId, verifiedVetId);

    const ivr = await httpJson(srv.baseUrl, '/api/reports/phone-in', {
      method: 'POST',
      token: verifiedVet.token,
      body: {
        farmerName: 'IVR Caller',
        farmerPhone: '+919861100888',
        animalType: 'goat',
        symptoms: ['fever', 'diarrhea'],
        village: 'Pipili',
        district: 'Puri',
        lat: 20.11,
        lng: 85.83,
      },
    });
    assert.equal(ivr.status, 201, ivr.text);
    assert.equal(ivr.body.report.farmerPhone, '9861100888');
    assert.equal(ivr.body.report.source, 'ivr');
    assert.equal(ivr.body.report.lat, 20.11);
    assert.equal(ivr.body.report.lng, 85.83);
  });

  it('T1-C5: Verified vet hotspots & outbreak forecast (DBSCAN + EWMA + Rt)', async () => {
    const clusterCoords = [
      [20.220, 85.880],
      [20.225, 85.884],
      [20.218, 85.878],
    ];
    for (let i = 0; i < clusterCoords.length; i++) {
      const f = await registerAndLoginFarmer(srv.baseUrl, { phone: `986130010${i}`, name: `Cluster Farmer ${i}` });
      const r = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: f.token,
        body: {
          animalType: 'cow',
          symptoms: ['fever', 'cannot_walk', 'mouth_blisters'],
          duration: '2_3_days',
          village: 'Balianta',
          district: 'Khordha',
          lat: clusterCoords[i][0],
          lng: clusterCoords[i][1],
        },
      });
      assert.equal(r.status, 201);
    }

    const hotspots = await httpJson(srv.baseUrl, '/api/hotspots', { token: verifiedVet.token });
    assert.equal(hotspots.status, 200, hotspots.text);
    assert.ok(Array.isArray(hotspots.body.hotspots) && hotspots.body.hotspots.length >= 1, 'Expected >=1 hotspot cluster');
    const cl = hotspots.body.hotspots[0];
    assert.ok(cl.count >= 3, `Expected cluster count >= 3, got ${cl.count}`);
    assert.ok(typeof cl.lat === 'number' && typeof cl.lng === 'number');

    const forecast = await httpJson(srv.baseUrl, '/api/ai/forecast', { token: verifiedVet.token });
    assert.equal(forecast.status, 200, forecast.text);
    assert.ok(forecast.body.clusters && forecast.body.clusters.length >= 1);
    assert.ok('anomalyZ' in forecast.body || 'ewma' in forecast.body || 'alertLevel' in forecast.body);
    assert.ok('rt' in forecast.body || 'rEffective' in forecast.body || forecast.body.clusters[0].rt !== undefined);
    assert.ok(forecast.body.provenance);
  });

  it('T1-C6: MVU priority dispatch queue, vet recommendations & 2-opt route', async () => {
    const repIds = [];
    const pts = [
      [20.270, 85.840],
      [20.210, 85.880],
      [20.320, 85.810],
      [20.150, 85.790],
    ];
    for (let i = 0; i < pts.length; i++) {
      const f = await registerAndLoginFarmer(srv.baseUrl, { phone: `986130020${i}` });
      const r = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: f.token,
        body: {
          animalType: 'cow',
          symptoms: i === 0 ? ['died', 'bleeding'] : ['fever', 'cannot_walk'],
          duration: 'today',
          lat: pts[i][0],
          lng: pts[i][1],
        },
      });
      repIds.push(r.body.report.id);
    }

    const queue = await httpJson(srv.baseUrl, '/api/dispatch/queue', { token: verifiedVet.token });
    assert.equal(queue.status, 200, queue.text);
    assert.ok(Array.isArray(queue.body.queue) && queue.body.queue.length >= 4);
    for (let i = 1; i < queue.body.queue.length; i++) {
      assert.ok(queue.body.queue[i - 1].priorityScore >= queue.body.queue[i].priorityScore, 'Queue must be sorted descending by priorityScore');
    }

    const recs = await httpJson(srv.baseUrl, `/api/dispatch/recommendations/${repIds[0]}`, { token: verifiedVet.token });
    assert.equal(recs.status, 200, recs.text);
    assert.ok(Array.isArray(recs.body.recommendations) && recs.body.recommendations.length >= 1);
    assert.ok(typeof recs.body.recommendations[0].distanceKm === 'number');

    const start = { lat: 20.27, lng: 85.84 };
    const route = await httpJson(srv.baseUrl, '/api/dispatch/optimize-route', {
      method: 'POST',
      token: verifiedVet.token,
      body: { reportIds: repIds, startLat: start.lat, startLng: start.lng },
    });
    assert.equal(route.status, 200, route.text);
    assert.ok(Array.isArray(route.body.stops) && route.body.stops.length === 4);
    assert.ok(typeof route.body.totalDistanceKm === 'number');
    // Compute naive input order distance to verify 2-opt is <= naive
    let naiveKm = 0;
    let prev = start;
    for (const p of pts) {
      naiveKm += haversineKm(prev.lat, prev.lng, p[0], p[1]);
      prev = { lat: p[0], lng: p[1] };
    }
    assert.ok(route.body.totalDistanceKm <= naiveKm + 0.05, `2-opt distance ${route.body.totalDistanceKm} must be <= naive ${naiveKm}`);
  });

  it('T1-C7: Vet Clinical Copilot safety, pregnancy & zoonotic PPE checklist', async () => {
    const rep = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['died', 'bleeding', 'pregnant'], duration: 'today', lat: 20.23, lng: 85.86 },
    });
    const copilot = await httpJson(srv.baseUrl, `/api/ai/vet-copilot/${rep.body.report.id}`, {
      token: verifiedVet.token,
    });
    assert.equal(copilot.status, 200, copilot.text);
    const serialized = JSON.stringify(copilot.body).toLowerCase();
    assert.match(serialized, /ppe|zoonotic|carcass|biosecurity/);
    assert.match(serialized, /pregnan/);
    assert.match(serialized, /milk|meat|withdrawal/);
    assert.ok(copilot.body.provenance);
    assert.ok(typeof copilot.body.confidence === 'number');
  });

  it('T1-C8: Verified vet multilingual alert draft & publish', async () => {
    const draft = await httpJson(srv.baseUrl, '/api/ai/draft-alert', {
      method: 'POST',
      token: verifiedVet.token,
      body: { disease: 'FMD', area: 'Balianta' },
    });
    assert.equal(draft.status, 200, draft.text);
    assert.ok(draft.body.title_i18n && draft.body.title_i18n.en && draft.body.title_i18n.hi && draft.body.title_i18n.or && draft.body.title_i18n.mr);
    assert.ok(draft.body.precautions_i18n && draft.body.avoid_i18n);

    const publish = await httpJson(srv.baseUrl, '/api/alerts', {
      method: 'POST',
      token: verifiedVet.token,
      body: {
        title: draft.body.title_i18n.en,
        disease: 'FMD',
        area: 'Balianta',
        precautions: draft.body.precautions_i18n.en || ['Isolate sick cattle'],
        avoid: draft.body.avoid_i18n.en || ['Do not move cattle'],
        title_i18n: draft.body.title_i18n,
        precautions_i18n: draft.body.precautions_i18n,
        avoid_i18n: draft.body.avoid_i18n,
      },
    });
    assert.equal(publish.status, 201, publish.text);

    const farmerAlerts = await httpJson(srv.baseUrl, '/api/alerts', { token: farmer.token });
    assert.equal(farmerAlerts.status, 200);
    const savedAlert = farmerAlerts.body.alerts.find((a) => a.id === publish.body.alert.id);
    assert.ok(savedAlert, 'Published alert must appear in GET /api/alerts');
    for (const lang of ['en', 'hi', 'or', 'mr']) {
      assert.ok(savedAlert.title_i18n && savedAlert.title_i18n[lang], `Saved alert missing title_i18n.${lang}`);
      assert.ok(savedAlert.precautions_i18n && Array.isArray(savedAlert.precautions_i18n[lang]) && savedAlert.precautions_i18n[lang].length > 0, `Saved alert missing precautions_i18n.${lang}`);
      assert.ok(savedAlert.avoid_i18n && Array.isArray(savedAlert.avoid_i18n[lang]) && savedAlert.avoid_i18n[lang].length > 0, `Saved alert missing avoid_i18n.${lang}`);
    }
  });

  it('T1-C9: GET /api/dispatch/queue includes under_review and excludes resolved', async () => {
    const repReview = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.24, lng: 85.82 },
    });
    assert.equal(repReview.status, 201);
    const repResolved = await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'goat', symptoms: ['diarrhea'], duration: 'today', lat: 20.25, lng: 85.83 },
    });
    assert.equal(repResolved.status, 201);

    const reviewId = repReview.body.report.id;
    const resolvedId = repResolved.body.report.id;
    assert.equal((await httpJson(srv.baseUrl, `/api/reports/${reviewId}`, { method: 'PATCH', token: verifiedVet.token, body: { status: 'under_review' } })).status, 200);
    assert.equal((await httpJson(srv.baseUrl, `/api/reports/${resolvedId}`, { method: 'PATCH', token: verifiedVet.token, body: { status: 'resolved' } })).status, 200);

    const queue = await httpJson(srv.baseUrl, '/api/dispatch/queue', { token: verifiedVet.token });
    assert.equal(queue.status, 200, queue.text);
    const ids = queue.body.queue.map((q) => q.reportId || q.id);
    assert.equal(ids.includes(reviewId), true, 'Dispatch queue must include under_review reports');
    assert.equal(ids.includes(resolvedId), false, 'Dispatch queue must exclude resolved reports');
  });
});

describe('Tier 1 — Area 4: Live Keyless Context & AI Endpoints', () => {
  let srv;
  let adminToken;
  let farmer;

  before(async () => {
    srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
    farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861400001' });
  });

  after(async () => {
    if (srv) await srv.stop();
  });

  it('T1-D1: Public /api/health contract & X-App-Mode header', async () => {
    const res = await httpJson(srv.baseUrl, '/api/health');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers.get('x-app-mode'), 'live');
    assert.equal(res.body.ok, true);
    assert.equal(res.body.appMode, 'live');
    assert.ok(Array.isArray(res.body.configuredProviders));
    assert.ok(Array.isArray(res.body.liveApis));
    for (const api of ['open-meteo', 'nominatim', 'overpass']) {
      assert.ok(res.body.liveApis.includes(api), `liveApis missing ${api}`);
    }
    assert.equal(res.body.smsConfigured, false);
  });

  it('T1-D2: Climate Care AI (/api/ai/climate-chat) w/ THI & honest provenance', async () => {
    const res = await httpJson(srv.baseUrl, '/api/ai/climate-chat', {
      method: 'POST',
      token: farmer.token,
      body: {
        message: 'Heat stress advice for dairy cow',
        animalType: 'cow',
        lat: 20.27,
        lng: 85.84,
        language: 'en',
      },
    });
    assert.equal(res.status, 200, res.text);
    assert.ok(typeof (res.body.reply || res.body.advice) === 'string' && (res.body.reply || res.body.advice).length > 20);
    assert.ok(res.body.provenance && ['local_model', 'hybrid_external_ai'].includes(res.body.provenance.mode));
    assert.ok(res.body.provenance.disclaimer);
    if (res.body.provenance.mode === 'local_model') {
      assert.doesNotMatch(JSON.stringify(res.body), /Generative AI/i);
    }
  });

  it('T1-D3: Multilingual Voice-Intake parser (/api/ai/voice-intake)', async () => {
    const res = await httpJson(srv.baseUrl, '/api/ai/voice-intake', {
      method: 'POST',
      token: farmer.token,
      body: { text: 'मेरी बकरी को बुखार और दस्त है कल से', language: 'hi' },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.intent, 'report_sick_animal');
    assert.equal(res.body.animalType, 'goat');
    assert.ok(res.body.symptoms.includes('fever'));
    assert.ok(res.body.symptoms.includes('diarrhea'));
    assert.equal(res.body.duration, '2_3_days');
    assert.ok(typeof res.body.confidence === 'number');
    assert.ok(res.body.provenance);
  });

  it('T1-D4: Visual lesion pre-screener (/api/ai/analyze-image)', async () => {
    const png = createSyntheticPngBase64({ width: 32, height: 32 });
    const res = await httpJson(srv.baseUrl, '/api/ai/analyze-image', {
      method: 'POST',
      token: farmer.token,
      body: { photoData: png, animalType: 'cow', symptoms: ['fever'] },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.qualityOk, true);
    assert.ok(res.body.provenance && res.body.provenance.disclaimer);
    assert.equal(res.body.quality, 'format_checked');
    assert.equal(res.body.bytes, decodeDataUrl(png).buffer.length);
  });

  it('T1-D5: Bioacoustic WAV screener (/api/ai/analyze-audio) impulsive bursts vs baseline', async () => {
    const baselineWav = createSyntheticWavBase64({ bursts: 0, durationSec: 1.2, sampleRate: 16000 });
    const baseline = await httpJson(srv.baseUrl, '/api/ai/analyze-audio', {
      method: 'POST',
      token: farmer.token,
      body: { audioData: baselineWav, animalType: 'goat' },
    });
    assert.equal(baseline.status, 200, baseline.text);
    assert.equal(baseline.body.qualityOk, true);

    const coughWav = createSyntheticWavBase64({ bursts: 3, durationSec: 1.2, sampleRate: 16000 });
    const res = await httpJson(srv.baseUrl, '/api/ai/analyze-audio', {
      method: 'POST',
      token: farmer.token,
      body: { audioData: coughWav, animalType: 'goat' },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.qualityOk, true);
    assert.ok(res.body.burstCount >= 2, `Expected burstCount >= 2, got ${res.body.burstCount}`);
    assert.ok(baseline.body.burstCount < res.body.burstCount, `Expected quiet baseline burstCount (${baseline.body.burstCount}) < cough burstCount (${res.body.burstCount})`);
    const features = res.body.features || res.body;
    for (const k of ['rmsDb', 'crestFactor', 'zcr', 'spectralCentroidHz', 'spectralFlatness']) {
      assert.equal(typeof features[k], 'number', `Missing numeric DSP feature ${k}`);
    }
    assert.ok(res.body.screeningFlag);
    assert.equal(res.body.provenance.mode, 'local_model');
  });

  it('T1-D6: Real-time wizard preview (/api/ai/triage-preview)', async () => {
    const preview = await httpJson(srv.baseUrl, '/api/ai/triage-preview', {
      method: 'POST',
      token: farmer.token,
      body: {
        animalType: 'buffalo',
        symptoms: ['fever', 'less_milk'],
        otherSymptomText: 'udder swollen and hot',
        duration: '2_3_days',
        lat: 20.27,
        lng: 85.84,
      },
    });
    assert.equal(preview.status, 200, preview.text);
    assert.ok(['moderate', 'high', 'critical'].includes(preview.body.riskLevel));
    assert.ok(Array.isArray(preview.body.topDifferentials) && preview.body.topDifferentials.length > 0);
    assert.match(JSON.stringify(preview.body.topDifferentials[0]), /mastitis/i);
    assert.ok(Array.isArray(preview.body.extractedTokens) && preview.body.extractedTokens.length > 0);
    assert.ok(typeof preview.body.severityScore === 'number');
    assert.ok(preview.body.provenance && typeof preview.body.confidence === 'number');
    assert.ok(preview.body.climateContext, 'Expected climateContext on triage-preview');
    assert.ok(
      ['endemic_seasonal', 'climate_anomaly_critical', 'unknown_offline'].includes(preview.body.climateContext.caseClimateFit),
      `Unexpected caseClimateFit: ${preview.body.climateContext.caseClimateFit}`
    );
    assert.ok(preview.body.climateContext.provenance, 'Expected climateContext.provenance');
  });

  it('T1-D7: Live Nominatim Geocoding Proxy (/api/geo/search & /api/geo/reverse)', { timeout: 35000 }, async () => {
    const search = await httpJson(srv.baseUrl, '/api/geo/search?q=Bhubaneswar,Odisha', { token: farmer.token, timeoutMs: 12000 });
    await probeLiveOrUnavailable(search, (res) => {
      assert.equal(res.body.ok, true);
      assert.equal(res.body.source, 'nominatim_live');
      assert.ok(Array.isArray(res.body.results) && res.body.results.length > 0);
      const first = res.body.results[0];
      assert.ok(first.lat >= 6 && first.lat <= 38 && first.lng >= 68 && first.lng <= 98, 'Coords must fall in India bounds');
    });

    const rev = await httpJson(srv.baseUrl, '/api/geo/reverse?lat=20.2961&lng=85.8245', { token: farmer.token, timeoutMs: 12000 });
    await probeLiveOrUnavailable(rev, (res) => {
      assert.equal(res.body.ok, true);
      assert.equal(res.body.source, 'nominatim_live');
      assert.ok(res.body.address || res.body.displayName);
    });
  });

  it('T1-D8: Live Open-Meteo Weather & NRC THI (/api/weather/thi)', { timeout: 20000 }, async () => {
    const res = await httpJson(srv.baseUrl, '/api/weather/thi?lat=20.27&lng=85.84', { token: farmer.token, timeoutMs: 15000 });
    await probeLiveOrUnavailable(res, (r) => {
      assert.equal(r.body.ok, true);
      assert.equal(r.body.source, 'open_meteo_live');
      assert.equal(typeof r.body.elevationM, 'number', 'Expected numeric elevationM');
      assert.ok(typeof r.body.past14dRainMm === 'number' && r.body.past14dRainMm >= 0, 'Expected non-negative past14dRainMm');
      const c = r.body.current;
      assert.ok(c && typeof c.tempC === 'number' && typeof c.rhPct === 'number' && typeof c.thi === 'number');
      const nrcThi = (1.8 * c.tempC + 32) - (0.55 - 0.0055 * c.rhPct) * (1.8 * c.tempC - 26);
      assert.ok(Math.abs(c.thi - nrcThi) <= 0.6, `Computed THI ${c.thi} diverges from NRC formula ${nrcThi.toFixed(2)}`);
      assert.ok(c.thiCategory);
      assert.ok('monsoonRisk' in r.body && 'coldStress' in r.body);
      const reg = r.body.agroClimaticRegime;
      assert.ok(reg && reg.id && reg.label && reg.summary && Array.isArray(reg.commonDiseasesHere), 'Expected agroClimaticRegime contract');
    });
  });

  it('T1-D9: Live Nearby Facilities (Admin Verified + OSM Live)', { timeout: 20000 }, async () => {
    const fac = await httpJson(srv.baseUrl, '/api/admin/facilities', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Saheed Nagar Vet Polyclinic', type: 'government', address: 'Bhubaneswar', lat: 20.275, lng: 85.842, phone: '0674-2540001' },
    });
    assert.equal(fac.status, 201, fac.text);

    const nearby = await httpJson(srv.baseUrl, '/api/facilities/nearby?lat=20.27&lng=85.84&radiusKm=25', {
      token: farmer.token,
      timeoutMs: 15000,
    });
    assert.equal(nearby.status, 200, nearby.text);
    assert.equal(nearby.body.ok, true);
    assert.ok(nearby.body.sources && nearby.body.sources.adminVerifiedCount >= 1);
    assert.ok(nearby.body.facilities.some((f) => f.source === 'admin_verified'));
    for (let i = 1; i < nearby.body.facilities.length; i++) {
      const prevD = nearby.body.facilities[i - 1].distanceKm ?? nearby.body.facilities[i - 1].km;
      const curD = nearby.body.facilities[i].distanceKm ?? nearby.body.facilities[i].km;
      assert.ok(prevD <= curD, 'Facilities must be sorted ascending by distance');
    }
    if (nearby.body.sources.osmLiveCount > 0) {
      for (const f of nearby.body.facilities.filter((x) => x.source === 'osm_live')) {
        assert.ok(Number.isFinite(f.lat) && Number.isFinite(f.lng) && f.name);
      }
    } else {
      assert.ok(typeof nearby.body.osmError === 'string' && nearby.body.osmError.length > 0, 'Expected explicit osmError when osmLiveCount === 0');
    }
  });

  it('T1-D10: Validate-tag Verhoeff, WebP/JPEG image screening & Odia/Marathi/Romanized voice-intake', async () => {
    const tag = generateVerhoeffTag('52918473625');
    const tagRes = await httpJson(srv.baseUrl, '/api/ai/validate-tag', {
      method: 'POST',
      token: farmer.token,
      body: { tag },
    });
    assert.equal(tagRes.status, 200, tagRes.text);
    assert.equal(tagRes.body.valid, true);

    for (const [label, payload] of [
      ['webp', createSyntheticWebpBase64()],
      ['jpeg', createSyntheticJpegBase64()],
    ]) {
      const imgRes = await httpJson(srv.baseUrl, '/api/ai/analyze-image', {
        method: 'POST',
        token: farmer.token,
        body: { photoData: payload, animalType: 'cow', symptoms: ['skin_lumps'] },
      });
      assert.equal(imgRes.status, 200, `analyze-image failed for ${label}: ${imgRes.text}`);
      assert.equal(imgRes.body.qualityOk, true, `Expected qualityOk: true for ${label}`);
      assert.ok(imgRes.body.provenance && imgRes.body.provenance.disclaimer, `Expected disclaimer for ${label}`);
    }

    const cases = [
      { text: 'ମୋ ଗାଈକୁ ଜ୍ୱର ହୋଇଛି', language: 'or', expectedAnimal: 'cow', expectedSymptoms: ['fever'] },
      { text: 'माझ्या म्हशीला ताप आहे', language: 'mr', expectedAnimal: 'buffalo', expectedSymptoms: ['fever'] },
      { text: 'meri bakri ko bukhar aur dast hai', language: 'hi', expectedAnimal: 'goat', expectedSymptoms: ['fever', 'diarrhea'] },
    ];
    for (const c of cases) {
      const vRes = await httpJson(srv.baseUrl, '/api/ai/voice-intake', {
        method: 'POST',
        token: farmer.token,
        body: { text: c.text, language: c.language },
      });
      assert.equal(vRes.status, 200, vRes.text);
      assert.equal(vRes.body.intent, 'report_sick_animal', `Expected report_sick_animal for "${c.text}"`);
      assert.equal(vRes.body.animalType, c.expectedAnimal, `Expected ${c.expectedAnimal} for "${c.text}"`);
      for (const sym of c.expectedSymptoms) {
        assert.ok(vRes.body.symptoms.includes(sym), `Expected symptom ${sym} in ${JSON.stringify(vRes.body.symptoms)} for "${c.text}"`);
      }
    }
  });

  it('T1-D11: Climate-chat illness red-flag detection & verified vet /api/stats', async () => {
    const redFlag = await httpJson(srv.baseUrl, '/api/ai/climate-chat', {
      method: 'POST',
      token: farmer.token,
      body: { message: 'my cow has fever and bleeding today', animalType: 'cow', language: 'en' },
    });
    assert.equal(redFlag.status, 200, redFlag.text);
    assert.equal(redFlag.body.illnessDetected, true, `Expected illnessDetected: true, got ${redFlag.text}`);
    assert.ok(redFlag.body.provenance && redFlag.body.provenance.disclaimer);

    const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9861400099', name: 'Dr. Stats Vet' });
    const vets = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
    await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vets.body.vets, vet.user), 'verified');

    await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer.token,
      body: { animalType: 'cow', symptoms: ['died', 'bleeding'], duration: 'today' },
    });

    const stats = await httpJson(srv.baseUrl, '/api/stats', { token: vet.token });
    assert.equal(stats.status, 200, stats.text);
    for (const k of ['total', 'critical', 'high', 'moderate', 'low']) {
      assert.equal(typeof stats.body[k], 'number', `Expected numeric ${k} in /api/stats`);
    }
    assert.ok(stats.body.total >= 1 && stats.body.critical >= 1);
  });
});

describe('Tier 1 — Area 5: Admin Console, Media & Exports', () => {
  let srv;
  let adminToken;
  let farmer1;
  let farmer2;

  before(async () => {
    srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
    farmer1 = await registerAndLoginFarmer(srv.baseUrl, { name: 'Suresh Nayak', phone: '9861500001' });
    farmer2 = await registerAndLoginFarmer(srv.baseUrl, { name: 'Mamata Behera', phone: '9861500002' });
    const vet1 = await registerAndLoginVet(srv.baseUrl, { name: 'Dr. One', phone: '9861500003', lat: 20.27, lng: 85.84 });
    await registerAndLoginVet(srv.baseUrl, { name: 'Dr. Two', phone: '9861500004' });
    const vets = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
    await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vets.body.vets, vet1.user), 'verified');

    const tag = generateVerhoeffTag('71234567890');
    await httpJson(srv.baseUrl, '/api/animals', {
      method: 'POST',
      token: farmer1.token,
      body: { pashuAadhaarTag: tag, animalType: 'cow', animalName: 'Kamdhenu', gender: 'female' },
    });
    await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer1.token,
      body: { animalType: 'cow', pashuAadhaarTag: tag, symptoms: ['fever', 'cannot_walk'], duration: '2_3_days', village: 'Pipili', district: 'Puri', lat: 20.11, lng: 85.83 },
    });
    await httpJson(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: farmer2.token,
      body: { animalType: 'goat', symptoms: ['diarrhea'], duration: 'today', village: 'Tangi', district: 'Khordha', lat: 20.05, lng: 85.60 },
    });
  });

  after(async () => {
    if (srv) await srv.stop();
  });

  it('T1-E1: Admin overview stats & chart distributions', async () => {
    const res = await httpJson(srv.baseUrl, '/api/admin/stats', { token: adminToken });
    assert.equal(res.status, 200, res.text);
    const s = res.body.stats || res.body;
    assert.ok(s.totalFarmers >= 2);
    assert.ok(s.verifiedVets >= 1);
    assert.ok(s.pendingVets >= 1);
    assert.ok(s.totalReports >= 2);
    assert.ok('activeCases' in s && 'diseaseClusters' in s);
    assert.ok(s.charts && Object.keys(s.charts).length >= 4);
  });

  it('T1-E2: Admin user search, disable & reactivate (no secret leakage)', async () => {
    const search = await httpJson(srv.baseUrl, '/api/admin/users?role=farmer&search=Suresh', { token: adminToken });
    assert.equal(search.status, 200, search.text);
    assert.equal(search.body.users.length, 1);
    const u = search.body.users[0];
    assert.equal(u.passwordHash, undefined);
    assert.equal(u.hash, undefined);
    assert.equal(u.salt, undefined);

    const dis = await httpJson(srv.baseUrl, `/api/admin/users/${u.id}/disable`, { method: 'PATCH', token: adminToken });
    assert.equal(dis.status, 200);
    assert.equal(dis.body.user.disabled, true);

    const react = await httpJson(srv.baseUrl, `/api/admin/users/${u.id}/reactivate`, { method: 'PATCH', token: adminToken });
    assert.equal(react.status, 200);
    assert.equal(react.body.user.disabled, false);

    const audit = await httpJson(srv.baseUrl, '/api/admin/audit-log', { token: adminToken });
    assert.ok(audit.body.auditLog.some((e) => e.action === 'user_disabled'));
    assert.ok(audit.body.auditLog.some((e) => e.action === 'user_reactivated'));
  });

  it('T1-E3: Admin facility creation w/ coords, security-events & audit-log ordering', async () => {
    const fac = await httpJson(srv.baseUrl, '/api/admin/facilities', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Khordha Govt Vet', type: 'government', address: 'Main Road', lat: 20.28, lng: 85.85, phone: '9861599999' },
    });
    assert.equal(fac.status, 201, fac.text);
    assert.equal(fac.body.facility.lat, 20.28);
    assert.equal(fac.body.facility.lng, 85.85);

    const sec = await httpJson(srv.baseUrl, '/api/admin/security-events', { token: adminToken });
    assert.equal(sec.status, 200, sec.text);
    const events = sec.body.securityEvents || sec.body.events || [];
    assert.ok(Array.isArray(events) && events.length >= 1);

    const audit = await httpJson(srv.baseUrl, '/api/admin/audit-log', { token: adminToken });
    assert.equal(audit.status, 200);
    const logs = audit.body.auditLog;
    assert.ok(logs.length >= 2);
    assert.ok(new Date(logs[0].at).getTime() >= new Date(logs[1].at).getTime(), 'Audit log must be newest-first');
  });

  it('T1-E4: Admin CSV, Bharat Pashudhan & NADRES exports', async () => {
    for (const type of ['reports', 'users', 'bharat_pashudhan', 'nadres']) {
      const res = await httpRaw(srv.baseUrl, `/api/admin/export?type=${type}`, { token: adminToken });
      assert.equal(res.status, 200, `Export ${type} failed (${res.status}): ${res.text}`);
      assert.ok(res.text.length > 10, `Export ${type} body empty`);
      if (type === 'bharat_pashudhan' || type === 'nadres') {
        assert.match(res.text.toLowerCase(), /species|animal_type/);
        assert.match(res.text.toLowerCase(), /district/);
      }
      if (type === 'nadres') {
        const headerLine = res.text.split(/\r?\n/)[0] || '';
        assert.match(headerLine, /agroClimaticZone/i, 'NADRES export must include agroClimaticZone column');
        assert.match(headerLine, /climateFit/i, 'NADRES export must include climateFit column');
      }
    }

    const audit = await httpJson(srv.baseUrl, '/api/admin/audit-log', { token: adminToken });
    assert.ok(audit.body.auditLog.some((e) => e.action === 'data_exported'));
  });

  it('T1-E5: Animal .mp3 MIME type & HTTP 206 Partial Content streaming', async () => {
    for (const animal of ['cow', 'buffalo', 'goat', 'sheep', 'pig', 'hen']) {
      const full = await httpRaw(srv.baseUrl, `/audio/animals/${animal}.mp3`);
      assert.equal(full.status, 200, `Missing ${animal}.mp3`);
      assert.match(full.headers.get('content-type') || '', /audio\/mpeg/i);
      assert.equal((full.headers.get('accept-ranges') || '').toLowerCase(), 'bytes');
      const b0 = full.buffer[0];
      const b1 = full.buffer[1];
      const b2 = full.buffer[2];
      const isId3 = b0 === 0x49 && b1 === 0x44 && b2 === 0x33;
      const isMpegSync = b0 === 0xff && (b1 & 0xe0) === 0xe0;
      assert.ok(isId3 || isMpegSync, `${animal}.mp3 lacks valid ID3 or MPEG sync header`);

      const partial = await httpRaw(srv.baseUrl, `/audio/animals/${animal}.mp3`, {
        headers: { Range: 'bytes=0-1023' },
      });
      assert.equal(partial.status, 206, `Expected 206 Partial Content for ${animal}.mp3`);
      assert.equal(partial.buffer.length, 1024);
      assert.equal(partial.headers.get('content-range'), `bytes 0-1023/${full.buffer.length}`);
    }
  });

  it('T1-E6: Security response headers & CORS restriction on untrusted origin', async () => {
    const health = await httpRaw(srv.baseUrl, '/api/health', {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal((health.headers.get('x-content-type-options') || '').toLowerCase(), 'nosniff');
    const csp = health.headers.get('content-security-policy') || '';
    const xfo = health.headers.get('x-frame-options') || '';
    assert.ok(csp.length > 0, 'Content-Security-Policy header required');
    assert.ok(xfo.length > 0 || /frame-ancestors/i.test(csp), 'Clickjacking protection header required');

    const acao = health.headers.get('access-control-allow-origin') || '';
    assert.notEqual(acao, '*', 'CORS must not return wildcard *');
    assert.notEqual(acao, 'https://evil.example', 'CORS must not reflect untrusted Origin');
  });

  it('T1-E7: Admin report detail/assign, facilities list, vet reject+resubmit & vets CSV export', async () => {
    const reportsRes = await httpJson(srv.baseUrl, '/api/reports', { token: adminToken });
    assert.equal(reportsRes.status, 200);
    const reportId = reportsRes.body.reports[0].id;

    const detail = await httpJson(srv.baseUrl, `/api/admin/reports/${reportId}`, { token: adminToken });
    assert.equal(detail.status, 200, detail.text);
    assert.equal(detail.body.report.id, reportId);

    const facs = await httpJson(srv.baseUrl, '/api/admin/facilities', { token: adminToken });
    assert.equal(facs.status, 200, facs.text);
    assert.ok(Array.isArray(facs.body.facilities) && facs.body.facilities.length >= 1);

    const vetsList = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
    const verifiedVet = vetsList.body.vets.find((v) => v.verificationStatus === 'verified');
    assert.ok(verifiedVet, 'Expected a verified vet');

    const assigned = await httpJson(srv.baseUrl, `/api/reports/${reportId}/assign`, {
      method: 'PATCH',
      token: adminToken,
      body: { vetId: verifiedVet.id },
    });
    assert.equal(assigned.status, 200, assigned.text);
    assert.equal(assigned.body.report.assignedVetId, verifiedVet.id);
    assert.equal(assigned.body.report.status, 'vet_assigned');

    const rejVet = await registerAndLoginVet(srv.baseUrl, { phone: '9861500088', name: 'Dr. Resubmit' });
    const allVets = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
    const rejVetId = getVetIdForUser(allVets.body.vets, rejVet.user);

    const rejectRes = await httpJson(srv.baseUrl, `/api/admin/vets/${rejVetId}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'rejected', reason: 'License scan unclear' },
    });
    assert.equal(rejectRes.status, 200, rejectRes.text);
    assert.equal(rejectRes.body.vet.verificationStatus, 'rejected');

    const auditAfterReject = await httpJson(srv.baseUrl, '/api/admin/audit-log', { token: adminToken });
    assert.ok(auditAfterReject.body.auditLog.some((e) => e.action === 'vet_rejected' && e.targetId === rejVetId));

    const resubmit = await httpJson(srv.baseUrl, '/api/vets/me/profile', {
      method: 'PATCH',
      token: rejVet.token,
      body: { qualification: 'BVSc & AH', licenseNumber: 'OSVC-8888', resubmit: true },
    });
    assert.equal(resubmit.status, 200, resubmit.text);
    assert.equal(resubmit.body.vet.verificationStatus, 'pending');

    await verifyVetViaAdmin(srv.baseUrl, adminToken, rejVetId, 'verified');

    const vetsCsv = await httpRaw(srv.baseUrl, '/api/admin/export?type=vets', { token: adminToken });
    assert.equal(vetsCsv.status, 200, vetsCsv.text);
    assert.match(vetsCsv.text, /licenseNumber/i);
    assert.match(vetsCsv.text, /OSVC-8888/);
  });

  it('T1-E8: Frontend HTML shell contract (GET / & /admin, views, 7 admin tabs, no viewport lock or slop)', async () => {
    const homeRes = await httpRaw(srv.baseUrl, '/');
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.headers.get('content-type') || '', /text\/html/i);
    assert.doesNotMatch(homeRes.text, /maximum-scale=1/i);
    assert.doesNotMatch(homeRes.text, /🤖|✨/);

    const adminRes = await httpRaw(srv.baseUrl, '/admin');
    assert.equal(adminRes.status, 200);
    assert.match(adminRes.headers.get('content-type') || '', /text\/html/i);
    assert.doesNotMatch(adminRes.text, /maximum-scale=1/i);
    assert.doesNotMatch(adminRes.text, /🤖|✨/);

    const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    assert.doesNotMatch(indexHtml, /maximum-scale=1/i);
    assert.doesNotMatch(indexHtml, /🤖|✨/);
    for (const viewId of ['view-auth', 'view-farmer', 'view-vet-pending', 'view-vet', 'farmer-page-home', 'farmer-page-herd']) {
      assert.match(indexHtml, new RegExp(`id="${viewId}"`), `index.html missing #${viewId}`);
    }

    const adminHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'admin.html'), 'utf8');
    assert.doesNotMatch(adminHtml, /maximum-scale=1/i);
    assert.doesNotMatch(adminHtml, /🤖|✨/);
    for (const tabId of ['tab-overview', 'tab-vets', 'tab-users', 'tab-reports', 'tab-facilities', 'tab-audit', 'tab-security']) {
      assert.match(adminHtml, new RegExp(`id="${tabId}"`), `admin.html missing #${tabId}`);
    }
  });
});
