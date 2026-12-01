'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  REPO_ROOT,
  startIsolatedServer,
  ensureDataDirIsolationSupported,
  runCliScript,
  httpJson,
  httpRaw,
  generateTotp,
  createSyntheticPngBase64,
  createSyntheticWavBase64,
  registerAndLoginFarmer,
  registerAndLoginVet,
  adminLogin,
  verifyVetViaAdmin,
  generateVerhoeffTag,
  getVetIdForUser,
} = require('./_helpers');

describe('Tier 3 — Cross-Feature Combinations & Lifecycle Persistence', () => {
  it('T3-C1: Full Farmer -> Vet -> Notification -> Admin Export Lifecycle', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863100001', name: 'Lifecycle Farmer' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9863100002', name: 'Dr. Lifecycle', lat: 20.22, lng: 85.88 });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      const vetId = getVetIdForUser(vetsRes.body.vets, vet.user);
      await verifyVetViaAdmin(srv.baseUrl, adminToken, vetId, 'verified');

      const tag = generateVerhoeffTag('51234567891');
      const animalRes = await httpJson(srv.baseUrl, '/api/animals', {
        method: 'POST',
        token: farmer.token,
        body: { pashuAadhaarTag: tag, animalType: 'cow', animalName: 'Laxmi', gender: 'female' },
      });
      assert.equal(animalRes.status, 201);

      const repRes = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalId: animalRes.body.animal.id,
          pashuAadhaarTag: tag,
          animalType: 'cow',
          symptoms: ['fever', 'cannot_walk', 'mouth_blisters'],
          duration: '2_3_days',
          photoData: createSyntheticPngBase64(),
          village: 'Balianta',
          district: 'Khordha',
          lat: 20.21,
          lng: 85.88,
        },
      });
      assert.equal(repRes.status, 201);
      const reportId = repRes.body.report.id;
      const photoUrl = repRes.body.report.photoUrl || repRes.body.report.photoData;
      assert.match(String(photoUrl), /^\/uploads\//);

      const vetNotifs = await httpJson(srv.baseUrl, '/api/notifications', { token: vet.token });
      assert.ok(vetNotifs.body.notifications.some((n) => n.type === 'new_case'));

      await httpJson(srv.baseUrl, `/api/reports/${reportId}`, { method: 'PATCH', token: vet.token, body: { status: 'under_review' } });
      await httpJson(srv.baseUrl, `/api/reports/${reportId}/assign`, { method: 'PATCH', token: vet.token, body: { vetId } });
      await httpJson(srv.baseUrl, `/api/reports/${reportId}`, { method: 'PATCH', token: vet.token, body: { status: 'visited' } });
      await httpJson(srv.baseUrl, `/api/reports/${reportId}`, { method: 'PATCH', token: vet.token, body: { status: 'resolved' } });

      const fNotifs = await httpJson(srv.baseUrl, '/api/notifications', { token: farmer.token });
      const statusNotif = fNotifs.body.notifications.find((n) => n.type === 'status_update');
      assert.ok(statusNotif);
      const readRes = await httpJson(srv.baseUrl, `/api/notifications/${statusNotif.id}/read`, { method: 'PATCH', token: farmer.token });
      assert.equal(readRes.status, 200);
      assert.equal(readRes.body.notification.isRead, true);

      const adminStats = await httpJson(srv.baseUrl, '/api/admin/stats', { token: adminToken });
      assert.equal(adminStats.status, 200);
      assert.ok((adminStats.body.stats || adminStats.body).totalReports >= 1);

      const adminRep = await httpJson(srv.baseUrl, `/api/admin/reports/${reportId}`, { token: adminToken });
      assert.equal(adminRep.status, 200);
      assert.ok(adminRep.body.report.statusHistory.length >= 5);
      assert.equal(adminRep.body.report.photoUrl || adminRep.body.report.photoData, photoUrl);

      for (const type of ['reports', 'bharat_pashudhan', 'nadres']) {
        const exp = await httpRaw(srv.baseUrl, `/api/admin/export?type=${type}`, { token: adminToken });
        assert.equal(exp.status, 200);
        assert.ok(exp.text.length > 20);
        if (type === 'nadres') {
          const hdr = exp.text.split(/\r?\n/)[0] || '';
          assert.match(hdr, /agroClimaticZone/i);
          assert.match(hdr, /climateFit/i);
        }
      }
      assert.ok(repRes.body.report.climateContext || (repRes.body.report.aiTriage && repRes.body.report.aiTriage.climateContext), 'Report must expose climateContext');
    } finally {
      await srv.stop();
    }
  });

  it('T3-C2: Pending Vet -> Profile -> Admin Verify -> Alert -> Farmer Fetch & Nearby', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863200001' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9863200002', lat: null, lng: null });

      assert.equal((await httpJson(srv.baseUrl, '/api/reports', { token: vet.token })).status, 403);
      assert.equal((await httpJson(srv.baseUrl, '/api/alerts', { method: 'POST', token: vet.token, body: { title: 'A', disease: 'FMD', area: 'B' } })).status, 403);

      const prof = await httpJson(srv.baseUrl, '/api/vets/me/profile', {
        method: 'PATCH',
        token: vet.token,
        body: { licenseNumber: 'OSVC-5511', clinic: 'Pipili Vet Center', govOrPrivate: 'government', address: 'Pipili, Puri', lat: 20.112, lng: 85.833 },
      });
      assert.equal(prof.status, 200);
      const vetId = prof.body.vet.id;

      const vetsBefore = await httpJson(srv.baseUrl, '/api/vets', { token: farmer.token });
      assert.equal(vetsBefore.body.vets.some((v) => v.id === vetId), false);

      await verifyVetViaAdmin(srv.baseUrl, adminToken, vetId, 'verified');

      const alertRes = await httpJson(srv.baseUrl, '/api/alerts', {
        method: 'POST',
        token: vet.token,
        body: { title: 'FMD Ring Vaccination', disease: 'FMD', area: 'Pipili', precautions: ['Isolate'], avoid: ['Cattle fair'] },
      });
      assert.equal(alertRes.status, 201);

      const farmerAlerts = await httpJson(srv.baseUrl, '/api/alerts', { token: farmer.token });
      assert.ok(farmerAlerts.body.alerts.some((a) => a.id === alertRes.body.alert.id));

      const vetsAfter = await httpJson(srv.baseUrl, '/api/vets', { token: farmer.token });
      assert.ok(vetsAfter.body.vets.some((v) => v.id === vetId));

      const nearby = await httpJson(srv.baseUrl, '/api/facilities/nearby?lat=20.112&lng=85.833&radiusKm=25', {
        token: farmer.token,
        timeoutMs: 12000,
      });
      assert.equal(nearby.status, 200, nearby.text);
      assert.equal(nearby.body.ok, true);
      assert.ok(Array.isArray(nearby.body.facilities), 'Expected facilities array in /api/facilities/nearby');
    } finally {
      await srv.stop();
    }
  });

  it('T3-C3: APP_MODE=live Empty Cold Start vs seed.js --demo Sandbox Separation', async () => {
    const liveSrv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const h = await httpJson(liveSrv.baseUrl, '/api/health');
      assert.equal(h.status, 200);
      assert.equal(h.headers.get('x-app-mode'), 'live');
      assert.equal(h.body.appMode, 'live');

      const adminToken = (await adminLogin(liveSrv.baseUrl, liveSrv.adminCreds)).token;
      const stats = await httpJson(liveSrv.baseUrl, '/api/admin/stats', { token: adminToken });
      const s = stats.body.stats || stats.body;
      assert.equal(s.totalReports, 0);
      assert.equal(s.verifiedVets, 0);

      const otp = await httpJson(liveSrv.baseUrl, '/api/auth/request-otp', {
        method: 'POST',
        body: { name: 'F', phone: '9863300001', role: 'farmer' },
      });
      assert.equal(otp.status, 503);
      assert.equal('demoOtp' in otp.body, false);

      // Running seed.js WITHOUT --demo on existing live DB must refuse to overwrite
      assert.throws(() => {
        runCliScript('seed.js', [], { ...process.env, DATA_DIR: liveSrv.tmpDir, APP_MODE: 'live' });
      }, 'seed.js without --demo must refuse to run on live DB');
    } finally {
      await liveSrv.stop();
    }

    const demoSrv = await startIsolatedServer({ mode: 'demo', seedDemo: true, seedForce: true, createAdmin: true });
    try {
      const h = await httpJson(demoSrv.baseUrl, '/api/health');
      assert.equal(h.status, 200);
      assert.equal(h.headers.get('x-app-mode'), 'demo');
      assert.equal(h.body.appMode, 'demo');

      const adminToken = (await adminLogin(demoSrv.baseUrl, demoSrv.adminCreds)).token;
      const stats = await httpJson(demoSrv.baseUrl, '/api/admin/stats', { token: adminToken });
      const s = stats.body.stats || stats.body;
      assert.ok(s.totalReports > 0 && s.verifiedVets > 0, 'Demo mode must contain deterministic seeded data');

      const otp = await httpJson(demoSrv.baseUrl, '/api/auth/request-otp', {
        method: 'POST',
        body: { name: 'Demo', phone: '9863300002', role: 'farmer' },
      });
      assert.equal(otp.status, 200);
      assert.match(String(otp.body.demoOtp || ''), /^\d{6}$/);
    } finally {
      await demoSrv.stop();
    }
  });

  it('T3-C4: Admin Disables Active Farmer & Active Vet Mid-Session', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863400001' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9863400002', lat: 20.25, lng: 85.85 });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      const vetId = getVetIdForUser(vetsRes.body.vets, vet.user);
      await verifyVetViaAdmin(srv.baseUrl, adminToken, vetId, 'verified');

      const rep = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.25, lng: 85.85 },
      });

      await httpJson(srv.baseUrl, `/api/admin/users/${farmer.user.id}/disable`, { method: 'PATCH', token: adminToken });
      await httpJson(srv.baseUrl, `/api/admin/users/${vet.user.id}/disable`, { method: 'PATCH', token: adminToken });

      const fNext = await httpJson(srv.baseUrl, '/api/reports', { token: farmer.token });
      assert.ok([401, 403].includes(fNext.status), `Disabled farmer token must fail, got ${fNext.status}`);

      const vNext = await httpJson(srv.baseUrl, '/api/reports', { token: vet.token });
      assert.ok([401, 403].includes(vNext.status), `Disabled vet token must fail, got ${vNext.status}`);

      const fReLogin = await httpJson(srv.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { phone: '9863400001', password: 'FarmerPass@123' },
      });
      assert.equal(fReLogin.status, 403);

      // Active farmer checks disabled vet is hidden
      const farmer2 = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863400003' });
      const publicVets = await httpJson(srv.baseUrl, '/api/vets', { token: farmer2.token });
      assert.equal(publicVets.body.vets.some((v) => v.id === vetId), false);

      // Verified vet2 checks dispatch recommendations exclude disabled vet
      const vet2 = await registerAndLoginVet(srv.baseUrl, { phone: '9863400004', lat: 20.25, lng: 85.85 });
      const vetsRes2 = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes2.body.vets, vet2.user), 'verified');
      const recs = await httpJson(srv.baseUrl, `/api/dispatch/recommendations/${rep.body.report.id}`, { token: vet2.token });
      assert.equal(recs.body.recommendations.some((r) => r.id === vetId || r.vetId === vetId), false);
    } finally {
      await srv.stop();
    }
  });

  it('T3-C5: Admin Reactivates User & Audit/Security Trail Consistency', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863500001', password: 'ReactPassword@1' });

      await httpJson(srv.baseUrl, `/api/admin/users/${farmer.user.id}/disable`, { method: 'PATCH', token: adminToken });
      const blockedLogin = await httpJson(srv.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { phone: '9863500001', password: 'ReactPassword@1' },
      });
      assert.equal(blockedLogin.status, 403);

      await httpJson(srv.baseUrl, `/api/admin/users/${farmer.user.id}/reactivate`, { method: 'PATCH', token: adminToken });
      const okLogin = await httpJson(srv.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { phone: '9863500001', password: 'ReactPassword@1' },
      });
      assert.equal(okLogin.status, 200);

      const audit = await httpJson(srv.baseUrl, '/api/admin/audit-log', { token: adminToken });
      assert.ok(audit.body.auditLog.some((e) => e.action === 'user_disabled' && e.targetId === farmer.user.id));
      assert.ok(audit.body.auditLog.some((e) => e.action === 'user_reactivated' && e.targetId === farmer.user.id));

      const sec = await httpJson(srv.baseUrl, '/api/admin/security-events', { token: adminToken });
      const events = sec.body.securityEvents || sec.body.events || [];
      assert.ok(events.length >= 2);
    } finally {
      await srv.stop();
    }
  });

  it('T3-C6: Cross-Role Isolation Matrix (farmer vs vet vs admin)', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863600001' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9863600002' });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes.body.vets, vet.user), 'verified');

      const rep = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.25, lng: 85.85 },
      });
      const repId = rep.body.report.id;

      // Farmer denied vet & admin endpoints
      for (const ep of ['/api/hotspots', `/api/ai/vet-copilot/${repId}`, '/api/dispatch/queue', '/api/admin/stats', '/api/admin/users']) {
        assert.equal((await httpJson(srv.baseUrl, ep, { token: farmer.token })).status, 403, `Farmer must get 403 on ${ep}`);
      }

      // Vet denied farmer-only climate-chat & admin endpoints
      assert.equal((await httpJson(srv.baseUrl, '/api/ai/climate-chat', { method: 'POST', token: vet.token, body: { message: 'heat', animalType: 'cow' } })).status, 403);
      for (const ep of ['/api/admin/stats', '/api/admin/users', '/api/admin/audit-log']) {
        assert.equal((await httpJson(srv.baseUrl, ep, { token: vet.token })).status, 403, `Vet must get 403 on ${ep}`);
      }

      // Admin allowed on clinical/admin routes, denied on farmer-only climate-chat
      assert.equal((await httpJson(srv.baseUrl, '/api/stats', { token: adminToken })).status, 200);
      assert.equal((await httpJson(srv.baseUrl, '/api/reports', { token: adminToken })).status, 200);
      assert.equal((await httpJson(srv.baseUrl, '/api/admin/stats', { token: adminToken })).status, 200);
      assert.equal((await httpJson(srv.baseUrl, '/api/ai/climate-chat', { method: 'POST', token: adminToken, body: { message: 'heat', animalType: 'cow' } })).status, 403);
    } finally {
      await srv.stop();
    }
  });

  it('T3-C7: IVR Phone-In + Existing Farmer Phone Deduplication', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9861100555', name: 'App Farmer' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9863700002' });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes.body.vets, vet.user), 'verified');

      await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.22, lng: 85.81 },
      });

      const ivr = await httpJson(srv.baseUrl, '/api/reports/phone-in', {
        method: 'POST',
        token: vet.token,
        body: {
          farmerName: 'App Farmer',
          farmerPhone: '+91 98611-00555',
          animalType: 'goat',
          symptoms: ['diarrhea'],
          lat: 20.22,
          lng: 85.81,
        },
      });
      assert.equal(ivr.status, 201);
      assert.equal(ivr.body.report.farmerId, farmer.user.id, 'IVR must link to existing farmerId');

      const users = await httpJson(srv.baseUrl, '/api/admin/users?search=9861100555', { token: adminToken });
      assert.equal(users.body.users.length, 1, 'No duplicate user should be created');

      const history = await httpJson(srv.baseUrl, '/api/reports', { token: farmer.token });
      assert.equal(history.body.reports.length, 2, 'Farmer must see both app and IVR reports');
    } finally {
      await srv.stop();
    }
  });

  it('T3-C8: Vet Reassignment + MVU Workload Penalty', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863800001' });
      const vetA = await registerAndLoginVet(srv.baseUrl, { phone: '9863800002', name: 'Dr. Busy', lat: 20.27, lng: 85.84 });
      const vetB = await registerAndLoginVet(srv.baseUrl, { phone: '9863800003', name: 'Dr. Free', lat: 20.27, lng: 85.84 });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      const vetAId = getVetIdForUser(vetsRes.body.vets, vetA.user);
      const vetBId = getVetIdForUser(vetsRes.body.vets, vetB.user);
      await verifyVetViaAdmin(srv.baseUrl, adminToken, vetAId, 'verified');
      await verifyVetViaAdmin(srv.baseUrl, adminToken, vetBId, 'verified');

      let reassignedRepId = null;
      for (let i = 0; i < 3; i++) {
        const r = await httpJson(srv.baseUrl, '/api/reports', {
          method: 'POST',
          token: farmer.token,
          body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', lat: 20.27, lng: 85.84 },
        });
        if (!reassignedRepId) reassignedRepId = r.body.report.id;
        await httpJson(srv.baseUrl, `/api/reports/${r.body.report.id}/assign`, {
          method: 'PATCH',
          token: vetA.token,
          body: { vetId: vetAId },
        });
      }

      const newRep = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever', 'cannot_walk'], duration: 'today', lat: 20.271, lng: 85.841 },
      });

      const recs = await httpJson(srv.baseUrl, `/api/dispatch/recommendations/${newRep.body.report.id}`, { token: vetB.token });
      assert.equal(recs.status, 200);
      assert.ok(recs.body.recommendations.length >= 2);
      const topId = recs.body.recommendations[0].id || recs.body.recommendations[0].vetId;
      assert.equal(topId, vetBId, 'Vet B with 0 active cases must rank ahead of overloaded Vet A at equal distance');

      const reassign = await httpJson(srv.baseUrl, `/api/reports/${reassignedRepId}/assign`, {
        method: 'PATCH',
        token: vetA.token,
        body: { vetId: vetBId },
      });
      assert.equal(reassign.status, 200, reassign.text);
      assert.equal(reassign.body.report.assignedVetId, vetBId, 'Reassigned report must update assignedVetId to Vet B');
      assert.equal(reassign.body.report.status, 'vet_assigned');
      const assignedHistory = (reassign.body.report.statusHistory || []).filter((h) => h.status === 'vet_assigned');
      assert.ok(assignedHistory.length >= 2, 'statusHistory must record reassignment from Vet A to Vet B');
    } finally {
      await srv.stop();
    }
  });

  it('T3-C9: Atomic Persistence Across SIGTERM Restart + Photo Upload', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863900001', password: 'PersistPass@1' });
      const rep = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalType: 'cow',
          symptoms: ['fever', 'skin_lumps'],
          duration: '2_3_days',
          photoData: createSyntheticPngBase64(),
          village: 'Jatni',
          lat: 20.16,
          lng: 85.70,
        },
      });
      assert.equal(rep.status, 201);
      const reportId = rep.body.report.id;
      const photoUrl = rep.body.report.photoUrl || rep.body.report.photoData;

      const stopRes = await srv.restart();
      assert.equal(stopRes.exitCode, 0, `Server should exit 0 cleanly on SIGTERM, got code=${stopRes.exitCode} signal=${stopRes.signal}`);

      const dbFiles = fs.readdirSync(srv.tmpDir).filter((f) => f.endsWith('.json'));
      assert.ok(dbFiles.length >= 1, 'Expected persisted JSON DB file in tmpDir');
      for (const f of dbFiles) {
        JSON.parse(fs.readFileSync(path.join(srv.tmpDir, f), 'utf8'));
      }

      const relogin = await httpJson(srv.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { phone: '9863900001', password: 'PersistPass@1' },
      });
      assert.equal(relogin.status, 200);

      const reportsAfter = await httpJson(srv.baseUrl, '/api/reports', { token: relogin.body.token });
      const found = reportsAfter.body.reports.find((r) => r.id === reportId);
      assert.ok(found, 'Report must survive SIGTERM restart');
      assert.ok(Array.isArray(found.statusHistory) && found.statusHistory.length >= 1);

      const imgAfter = await httpRaw(srv.baseUrl, photoUrl, { token: relogin.body.token });
      assert.equal(imgAfter.status, 200);
    } finally {
      await srv.stop();
    }
  });

  it('T3-C10: create-admin.js Compatibility with Store Schema', async () => {
    const srv = await startIsolatedServer({ mode: 'live' });
    try {
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863950001' });
      assert.ok(farmer.user.id);

      await srv.stop({ removeDir: false });

      const caOut = runCliScript('create-admin.js', ['Field Admin', 'field@pashu.in', '--mfa'], {
        ...process.env,
        DATA_DIR: srv.tmpDir,
        DB_FILE: path.join(srv.tmpDir, 'db.json'),
        DB_PATH: path.join(srv.tmpDir, 'db.json'),
        UPLOAD_DIR: srv.uploadsDir,
        UPLOADS_DIR: srv.uploadsDir,
        APP_MODE: 'live',
      });
      const pw = /Password:\s+(\S+)/.exec(caOut)[1];
      const sec = /MFA secret[^:]*:\s+([A-Z2-7]+)/i.exec(caOut)[1];

      await srv.restart();

      const login = await httpJson(srv.baseUrl, '/api/admin/login', {
        method: 'POST',
        body: { email: 'field@pashu.in', password: pw, mfaCode: generateTotp(sec) },
      });
      assert.equal(login.status, 200, login.text);

      const users = await httpJson(srv.baseUrl, '/api/admin/users', { token: login.body.token });
      assert.equal(users.status, 200);
      assert.ok(users.body.users.some((u) => u.phone === '9863950001'), 'Existing farmer must remain intact');

      const health = await httpJson(srv.baseUrl, '/api/health');
      assert.equal(health.body.appMode, 'live');
    } finally {
      await srv.stop();
    }
  });

  it('T3-C11: Multimodal Fusion Consistency (voice -> image -> audio -> triage-preview -> report)', async () => {
    const srv = await startIsolatedServer({ mode: 'live' });
    try {
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863960001' });

      const voice = await httpJson(srv.baseUrl, '/api/ai/voice-intake', {
        method: 'POST',
        token: farmer.token,
        body: { text: 'मेरी गाय को बुखार और खांसी है', language: 'hi' },
      });
      assert.equal(voice.status, 200);
      assert.ok(voice.body.provenance && typeof voice.body.confidence === 'number');

      const img = await httpJson(srv.baseUrl, '/api/ai/analyze-image', {
        method: 'POST',
        token: farmer.token,
        body: { photoData: createSyntheticPngBase64(), animalType: voice.body.animalType || 'cow', symptoms: voice.body.symptoms },
      });
      assert.equal(img.status, 200);
      assert.equal(img.body.quality, 'format_checked');
      assert.ok(img.body.provenance?.disclaimer);

      const aud = await httpJson(srv.baseUrl, '/api/ai/analyze-audio', {
        method: 'POST',
        token: farmer.token,
        body: { audioData: createSyntheticWavBase64({ bursts: 3 }), animalType: voice.body.animalType || 'cow' },
      });
      assert.equal(aud.status, 200);
      assert.ok(aud.body.provenance && typeof aud.body.confidence === 'number');

      const preview = await httpJson(srv.baseUrl, '/api/ai/triage-preview', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalType: voice.body.animalType || 'cow',
          symptoms: voice.body.symptoms.length ? voice.body.symptoms : ['fever', 'breathing_problem'],
          duration: voice.body.duration || 'today',
        },
      });
      assert.equal(preview.status, 200);
      assert.ok(preview.body.provenance && typeof preview.body.confidence === 'number');

      const saved = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalType: voice.body.animalType || 'cow',
          symptoms: voice.body.symptoms.length ? voice.body.symptoms : ['fever', 'breathing_problem'],
          duration: voice.body.duration || 'today',
          photoData: createSyntheticPngBase64(),
          imageScreening: img.body,
          audioScreening: aud.body,
        },
      });
      assert.equal(saved.status, 201);
      assert.ok(saved.body.report.aiTriage && saved.body.report.aiTriage.provenance);
      const cc = saved.body.report.climateContext || saved.body.report.aiTriage.climateContext;
      assert.ok(cc && ['endemic_seasonal', 'climate_anomaly_critical', 'unknown_offline'].includes(cc.caseClimateFit));
    } finally {
      await srv.stop();
    }
  });

  it('T3-C12: Unlocated Manual Report vs Geolocated Report in Hotspots & Dispatch', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9863970001' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9863970002', lat: 20.27, lng: 85.84 });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes.body.vets, vet.user), 'verified');

      const u1 = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', village: 'Unlocated1', district: 'Khordha', lat: null, lng: null },
      });
      const u2 = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', village: 'Unlocated2', district: 'Khordha', lat: null, lng: null },
      });

      await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever', 'cannot_walk'], duration: 'today', lat: 20.270, lng: 85.840 },
      });
      await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: { animalType: 'cow', symptoms: ['fever', 'cannot_walk'], duration: 'today', lat: 20.273, lng: 85.843 },
      });

      const hs = await httpJson(srv.baseUrl, '/api/hotspots', { token: vet.token });
      assert.equal(hs.status, 200);
      for (const c of hs.body.hotspots || []) {
        assert.ok(!(Math.abs(c.lat) < 0.1 && Math.abs(c.lng) < 0.1), 'Null coords must never cluster at (0,0)');
      }

      const queue = await httpJson(srv.baseUrl, '/api/dispatch/queue', { token: vet.token });
      assert.ok(queue.body.queue.some((q) => (q.reportId || q.id) === u1.body.report.id));
      assert.ok(queue.body.queue.some((q) => (q.reportId || q.id) === u2.body.report.id));
    } finally {
      await srv.stop();
    }
  });

  it('T3-C13: Seeded Demo Data Deterministic & Zero-Math.random Coords Check', async () => {
    ensureDataDirIsolationSupported({ requireSeed: true });
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-e2e-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-e2e-'));
    try {
      runCliScript('seed.js', ['--demo'], { ...process.env, DATA_DIR: dirA, APP_MODE: 'demo' });
      runCliScript('seed.js', ['--demo'], { ...process.env, DATA_DIR: dirB, APP_MODE: 'demo' });

      const jsonAName = fs.readdirSync(dirA).find((f) => f.endsWith('.json'));
      const jsonBName = fs.readdirSync(dirB).find((f) => f.endsWith('.json'));
      assert.ok(jsonAName && jsonBName, 'seed.js --demo must write DB JSON into DATA_DIR');

      const dbA = JSON.parse(fs.readFileSync(path.join(dirA, jsonAName), 'utf8'));
      const dbB = JSON.parse(fs.readFileSync(path.join(dirB, jsonBName), 'utf8'));

      assert.equal(dbA.meta && dbA.meta.mode, 'demo');
      assert.deepEqual(
        dbA.vets.map((v) => [v.lat, v.lng]),
        dbB.vets.map((v) => [v.lat, v.lng]),
        'Seeded vet coords must be 100% deterministic'
      );
      assert.deepEqual(
        dbA.reports.map((r) => [r.lat, r.lng, r.diseasePrediction]),
        dbB.reports.map((r) => [r.lat, r.lng, r.diseasePrediction]),
        'Seeded report coords and predictions must be 100% deterministic'
      );
      for (const r of dbA.reports) {
        assert.ok(Array.isArray(r.statusHistory) && r.statusHistory.length >= 1, 'Seeded reports must have populated statusHistory');
      }
    } finally {
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
    }
  });
});
