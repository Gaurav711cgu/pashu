'use strict';

const assert = require('node:assert/strict');
const { it } = require('node:test');
const {
  startIsolatedServer, httpJson, httpRaw, adminLogin, registerAndLoginFarmer,
  registerAndLoginVet, generateTotp, getVetIdForUser, createSyntheticPngBase64,
} = require('./_helpers');

it('The public app shell and manifest are served while API data is marked no-store', async (t) => {
  const server = await startIsolatedServer();
  t.after(() => server.stop());
  const [worker, manifest, health] = await Promise.all([
    httpRaw(server.baseUrl, '/sw.js'),
    httpJson(server.baseUrl, '/manifest.webmanifest'),
    httpJson(server.baseUrl, '/api/health'),
  ]);
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get('content-type'), /javascript/);
  assert.equal(manifest.body.display, 'standalone');
  assert.equal(health.headers.get('cache-control'), 'no-store');
});

it('JSON-backed sessions survive a clean restart and sign-out remains revoked', async (t) => {
  const server = await startIsolatedServer({ createAdmin: true });
  t.after(() => server.stop());
  const farmer = await registerAndLoginFarmer(server.baseUrl, { phone: '9861230026' });
  const admin = await adminLogin(server.baseUrl, server.adminCreds);
  const me = ({ token }) => httpJson(server.baseUrl, '/api/me', { token });
  assert.equal((await me(farmer)).body.user.id, farmer.user.id);
  await server.restart();
  assert.equal((await me(farmer)).body.user.id, farmer.user.id);
  assert.equal((await me(admin)).body.user.role, 'admin');
  const logout = await httpJson(server.baseUrl, '/api/auth/logout', { method: 'POST', token: farmer.token });
  assert.equal(logout.status, 200);
  await server.restart();
  assert.equal((await me(farmer)).status, 401);
  assert.equal((await me(admin)).status, 200);
  const { body } = await httpJson(server.baseUrl, '/api/admin/security-events', { token: admin.token });
  assert.ok(body.securityEvents.some((event) => event.type === 'logout' && event.identifier === farmer.user.phone));
});

it('Role-neutral SMS sign-in preserves the existing role and authenticator requirement', async (t) => {
  const server = await startIsolatedServer({ mode: 'demo' });
  t.after(() => server.stop());
  const phone = '9861230021';
  const requestCode = (candidate) => httpJson(server.baseUrl, '/api/auth/request-otp', {
    method: 'POST', body: { phone: candidate, intent: 'sign_in' },
  });
  assert.equal((await requestCode(phone)).status, 401);

  const registered = await httpJson(server.baseUrl, '/api/auth/register', {
    method: 'POST', body: { phone, name: 'Test Veterinarian', role: 'vet', password: 'Password@1234', enableTotp: true },
  });
  assert.equal(registered.status, 201);
  const sent = await requestCode(phone);
  assert.equal(sent.status, 200);
  const verify = (totpCode) => httpJson(server.baseUrl, '/api/auth/verify-otp', {
    method: 'POST', body: { phone, otp: sent.body.demoOtp, totpCode },
  });
  const missing = await verify();
  assert.equal(missing.status, 401);
  assert.equal(missing.body.mfaRequired, true);
  assert.equal(missing.body.token, undefined);

  const signedIn = await verify(generateTotp(registered.body.totpSecret));
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.user.id, registered.body.user.id);
  assert.equal(signedIn.body.user.role, 'vet');
  assert.equal(signedIn.body.user.verificationStatus, 'pending');
});

it('A report opens only for its farmer, an admin, or a verified vet after credential review', async (t) => {
  const server = await startIsolatedServer({ createAdmin: true });
  t.after(() => server.stop());
  const url = server.baseUrl;
  const admin = await adminLogin(url, server.adminCreds);
  const owner = await registerAndLoginFarmer(url, { phone: '9861230022' });
  const other = await registerAndLoginFarmer(url, { phone: '9861230023' });
  const applicant = await registerAndLoginVet(url, { phone: '9861230024' });
  const directory = await httpJson(url, '/api/admin/vets', { token: admin.token });
  const vetId = getVetIdForUser(directory.body.vets, applicant.user);
  const reviewPath = `/api/admin/vets/${vetId}`;

  const created = await httpJson(url, '/api/reports', {
    method: 'POST', token: owner.token,
    body: { animalType: 'cow', symptoms: ['fever'], village: 'Test Village' },
  });
  assert.equal(created.status, 201);
  const path = `/api/reports/${created.body.report.id}`;
  assert.equal((await httpJson(url, path, { token: owner.token })).status, 200);
  assert.equal((await httpJson(url, path, { token: other.token })).status, 404);
  assert.equal((await httpJson(url, path, { token: applicant.token })).status, 403);
  assert.equal((await httpJson(url, path, { token: admin.token })).status, 200);
  assert.equal((await httpJson(url, reviewPath, { token: applicant.token })).status, 403);
  assert.equal((await httpJson(url, reviewPath, { token: admin.token })).body.vet.id, vetId);

  const decision = (status, reason) => httpJson(url, reviewPath + '/status', {
    method: 'PATCH', token: admin.token, body: { status, reason },
  });
  assert.equal((await decision('rejected', 'Confirm the licence number.')).status, 200);
  const profile = await httpJson(url, '/api/vets/me/profile', { token: applicant.token });
  assert.equal(profile.body.vet.verificationReason, 'Confirm the licence number.');
  assert.equal((await httpJson(url, path, { token: applicant.token })).status, 403);
  const resubmitted = await httpJson(url, '/api/vets/me/profile', {
    method: 'PATCH', token: applicant.token,
    body: { qualification: 'BVSc', licenseNumber: 'FIELD-1', resubmit: true },
  });
  assert.equal(resubmitted.body.vet.verificationStatus, 'pending');
  assert.equal(resubmitted.body.vet.verificationReason, null);
  assert.equal((await decision('verified')).status, 200);
  assert.equal((await httpJson(url, path, { token: applicant.token })).status, 200);
  const located = [];
  for (const lat of [20.12, 20.14]) {
    const result = await httpJson(url, '/api/reports', {
      method: 'POST', token: owner.token,
      body: { animalType: 'cow', symptoms: ['fever'], village: 'Test Village', lat, lng: 85.8 },
    });
    assert.equal(result.status, 201);
    located.unshift(result.body.report.id);
  }
  const manualRoute = await httpJson(url, '/api/dispatch/optimize-route', {
    method: 'POST', token: applicant.token,
    body: { startLat: 20.1, startLng: 85.8, reportIds: located, optimize: false },
  });
  assert.equal(manualRoute.status, 200);
  assert.deepEqual(manualRoute.body.orderedIds, located);
  const history = (await httpJson(url, reviewPath, { token: admin.token })).body.vet.verificationHistory;
  assert.deepEqual(history.map(({ status }) => status), ['rejected', 'pending', 'verified']);
  const publicVets = await httpJson(url, '/api/vets', { token: owner.token });
  assert.equal(publicVets.body.vets.find((vet) => vet.id === vetId).verificationHistory, undefined);
});

it('Disabling optional keyless providers preserves the verified clinic catalog', async (t) => {
  const server = await startIsolatedServer({
    createAdmin: true,
    env: { NOMINATIM_URL: '', OPEN_METEO_ENABLED: 'false', OVERPASS_ENABLED: 'false' },
  });
  t.after(() => server.stop());
  const url = server.baseUrl;
  const admin = await adminLogin(url, server.adminCreds);
  const farmer = await registerAndLoginFarmer(url, { phone: '9861230025' });
  const facility = await httpJson(url, '/api/admin/facilities', {
    method: 'POST', token: admin.token,
    body: { name: 'Pilot Clinic', type: 'government', lat: 20.27, lng: 85.84 },
  });
  assert.equal(facility.status, 201);
  const coords = 'lat=20.27&lng=85.84';
  const get = (path) => httpJson(url, path, { token: farmer.token });
  assert.equal((await get('/api/weather/thi?' + coords)).status, 503);
  assert.equal((await get('/api/geo/search?q=Bhubaneswar')).status, 503);
  const nearby = await get('/api/facilities/nearby?' + coords);
  assert.equal(nearby.status, 200);
  assert.equal(nearby.body.overpassAvailable, false);
  assert.equal(nearby.body.facilities[0].id, facility.body.facility.id);
  const directory = await get('/api/facilities/nearby');
  assert.equal(directory.status, 200);
  assert.equal(directory.body.facilities[0].id, facility.body.facility.id);
  assert.equal(directory.body.facilities[0].distanceKm, null);
  assert.equal(directory.body.osmError, null);
});

it('Saved farm and verified clinic pins give zero distance at the same location and unknown without a pin', async (t) => {
  const server = await startIsolatedServer({ createAdmin:true });
  t.after(() => server.stop());
  const url=server.baseUrl;
  const pin={lat:20.182,lng:85.616};
  const signup={name:'Farm Owner',role:'farmer',password:'FarmPinPass123',phone:'9861197000'};
  const register = body => httpJson(url,'/api/auth/register',{method:'POST',body});
  const bad=await register({...signup,lat:20});
  assert.equal(bad.status,400);
  const farmer=(await register({...signup,...pin})).body;
  assert.deepEqual((await httpJson(url,'/api/me',{token:farmer.token})).body.user.location,pin);
  const admin=await adminLogin(url,server.adminCreds);
  for (const [i,coords] of [{lat:21.182,lng:85.616},pin,{lat:null,lng:null}].entries()) {
    const vet=await registerAndLoginVet(url,{phone:'986119700'+(i+1),...coords});
    const {vet: profile}=(await httpJson(url,'/api/vets/me/profile',{token:vet.token})).body;
    const response=await httpJson(url,'/api/admin/vets/'+profile.id+'/status',{method:'PATCH',token:admin.token,body:{status:'verified'}});
    assert.equal(response.status,200);
  }
  const list=(await httpJson(url,'/api/vets?lat=20.182&lng=85.616',{token:farmer.token})).body.vets;
  assert.equal(list[0].distanceKm,0);
  assert.ok(list[1].distanceKm>110 && list[1].distanceKm<112);
  assert.equal(list[2].distanceKm,null);
  assert.equal((await httpJson(url,'/api/vets?lng=85',{token:farmer.token})).status,400);
});

it('serves all 36 Stitch screens and their local script and stylesheet references', async (t) => {
  const server = await startIsolatedServer();
  t.after(() => server.stop());
  for (const [url, page] of [['/', '01'], ['/stitch', '01'], ['/index.html', '01'], ['/admin', '04'], ['/admin.html', '04']]) {
    const entry = await httpRaw(server.baseUrl, url);
    assert.equal(entry.status, 200, url);
    assert.match(entry.text, new RegExp('data-screen="' + page + '"'));
  }
  const assets = new Set();
  for (let number = 1; number <= 36; number++) {
    const id = String(number).padStart(2, '0');
    const response = await httpRaw(server.baseUrl, '/stitch/' + id + '.html');
    assert.equal(response.status, 200, 'Screen ' + id);
    assert.match(response.text, new RegExp('data-screen="' + id + '"'));
    for (const match of response.text.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)) assets.add(match[1]);
  }
  for (const asset of assets) assert.equal((await httpRaw(server.baseUrl, asset)).status, 200, asset);
});

it('keeps live photo suggestions disabled by default, while ordinary attachment remains available', async (t) => {
  const server = await startIsolatedServer({
    env: { OLLAMA_VISION_URL: 'http://127.0.0.1:1', ENABLE_LIVE_PHOTO_REVIEW: 'false' },
  });
  t.after(() => server.stop());
  const { token } = await registerAndLoginFarmer(server.baseUrl, { phone: '9861230027' });
  const health = await httpJson(server.baseUrl, '/api/health');
  assert.equal(health.body.photoReviewAvailable, false);
  const photoData = createSyntheticPngBase64();
  const { status } = await httpJson(server.baseUrl, '/api/ai/analyze-image', {
    method: 'POST', token, body: { photoData, shareForVision: true },
  });
  assert.equal(status, 503);
  const report = await httpJson(server.baseUrl, '/api/reports', {
    method: 'POST', token, body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', photoData },
  });
  assert.equal(report.status, 201);
});

it('restores a cold data-directory backup with accounts, sessions, reports, and protected photos', async (t) => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const { createApp } = require('../../server');
  const original = await startIsolatedServer();
  t.after(() => original.stop());
  const farmer = await registerAndLoginFarmer(original.baseUrl, { phone: '9861230028' });
  const photoData = createSyntheticPngBase64();
  const result = await httpJson(original.baseUrl, '/api/reports', {
    method: 'POST', token: farmer.token, body: { animalType: 'cow', symptoms: ['fever'], duration: 'today', photoData },
  });
  assert.equal(result.status, 201);
  const { id, photoUrl } = result.body.report;
  assert.match(photoUrl, /^\/uploads\//);
  await original.stop({ removeDir: false });
  const restoredData = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'pashu-restore-'));
  let restored;
  t.after(async () => {
    if (restored) await restored.stop();
    await fs.rm(restoredData, { recursive: true, force: true });
  });
  await fs.cp(original.tmpDir, restoredData, { recursive: true });
  restored = createApp({
    mode: 'live', dataDir: restoredData, dbFile: path.join(restoredData, 'db.json'), uploadsDir: path.join(restoredData, 'uploads'),
  });
  const { port } = await restored.start(0, '127.0.0.1');
  const baseUrl = 'http://127.0.0.1:' + port;
  assert.equal((await httpJson(baseUrl, '/api/me', { token: farmer.token })).body.user.id, farmer.user.id);
  assert.equal((await httpJson(baseUrl, '/api/reports/' + id, { token: farmer.token })).status, 200);
  assert.equal((await httpRaw(baseUrl, photoUrl)).status, 401);
  const photo = await httpRaw(baseUrl, photoUrl, { token: farmer.token });
  assert.equal(photo.status, 200);
  assert.deepEqual(photo.buffer, Buffer.from(photoData.split(',')[1], 'base64'));
});
