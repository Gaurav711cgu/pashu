'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  REPO_ROOT,
  PUBLIC_DIR,
  startIsolatedServer,
  httpJson,
  httpRaw,
  createSyntheticWavBase64,
  probeLiveOrUnavailable,
  registerAndLoginFarmer,
  registerAndLoginVet,
  adminLogin,
  verifyVetViaAdmin,
  haversineKm,
  generateVerhoeffTag,
  getVetIdForUser,
} = require('./_helpers');

describe('Tier 4 — Real-World Rural & SIH End-to-End Scenarios', () => {
  it('T4-S1: Odisha FMD Outbreak Cluster -> DBSCAN -> OUTBREAK_WARNING -> MVU 2-Opt -> Multilingual Alert', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9864100001', lat: 20.27, lng: 85.84 });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes.body.vets, vet.user), 'verified');

      const clusterPoints = [
        [20.220, 85.880, 'Balianta'],
        [20.224, 85.884, 'Balianta-East'],
        [20.217, 85.877, 'Pipili-North'],
        [20.228, 85.888, 'Tangi-Road'],
      ];
      const repIds = [];
      for (let i = 0; i < clusterPoints.length; i++) {
        const f = await registerAndLoginFarmer(srv.baseUrl, { phone: `986410010${i}`, name: `Odisha Farmer ${i}` });
        const r = await httpJson(srv.baseUrl, '/api/reports', {
          method: 'POST',
          token: f.token,
          body: {
            animalType: i % 2 === 0 ? 'cow' : 'buffalo',
            symptoms: ['fever', 'cannot_walk'],
            otherSymptomText: 'muh mein chhale',
            duration: '2_3_days',
            village: clusterPoints[i][2],
            district: 'Khordha',
            lat: clusterPoints[i][0],
            lng: clusterPoints[i][1],
          },
        });
        assert.equal(r.status, 201);
        repIds.push(r.body.report.id);
      }

      const hotspots = await httpJson(srv.baseUrl, '/api/hotspots', { token: vet.token });
      assert.equal(hotspots.status, 200);
      assert.equal(hotspots.body.hotspots.length, 1, 'Proximate reports within 4 km must form 1 unified DBSCAN cluster, not split by grid');
      assert.ok(hotspots.body.hotspots[0].count >= 4);

      const forecast = await httpJson(srv.baseUrl, '/api/ai/forecast', { token: vet.token });
      assert.equal(forecast.status, 200);
      assert.ok(forecast.body.climateContext, 'Outbreak forecast must include climateContext');
      const fStr = JSON.stringify(forecast.body);
      assert.match(fStr, /OUTBREAK_WARNING|OUTBREAK_WATCH/);
      assert.match(fStr, /ring|5\s*km|vaccin/i);

      const queue = await httpJson(srv.baseUrl, '/api/dispatch/queue', { token: vet.token });
      assert.equal(queue.status, 200);
      assert.ok(queue.body.queue.length >= 4);

      const start = { lat: 20.27, lng: 85.84 };
      const reversedIds = [...repIds].reverse();
      const route = await httpJson(srv.baseUrl, '/api/dispatch/optimize-route', {
        method: 'POST',
        token: vet.token,
        body: { reportIds: reversedIds, startLat: start.lat, startLng: start.lng },
      });
      assert.equal(route.status, 200);
      let naiveKm = 0;
      let prev = start;
      for (const p of [...clusterPoints].reverse()) {
        naiveKm += haversineKm(prev.lat, prev.lng, p[0], p[1]);
        prev = { lat: p[0], lng: p[1] };
      }
      assert.ok(route.body.totalDistanceKm <= naiveKm + 0.05);

      const draft = await httpJson(srv.baseUrl, '/api/ai/draft-alert', {
        method: 'POST',
        token: vet.token,
        body: { disease: 'FMD', area: 'Balianta, Khordha' },
      });
      assert.equal(draft.status, 200);
      const pub = await httpJson(srv.baseUrl, '/api/alerts', {
        method: 'POST',
        token: vet.token,
        body: {
          title: draft.body.title_i18n.en,
          disease: 'FMD',
          area: 'Balianta, Khordha',
          precautions: draft.body.precautions_i18n.en || ['Quarantine affected cattle'],
          avoid: draft.body.avoid_i18n.en || ['Do not share water troughs'],
          title_i18n: draft.body.title_i18n,
          precautions_i18n: draft.body.precautions_i18n,
          avoid_i18n: draft.body.avoid_i18n,
        },
      });
      assert.equal(pub.status, 201);

      const fCheck = await registerAndLoginFarmer(srv.baseUrl, { phone: '9864100999' });
      const alerts = await httpJson(srv.baseUrl, '/api/alerts', { token: fCheck.token });
      const created = alerts.body.alerts.find((a) => a.id === pub.body.alert.id);
      assert.ok(created && created.title_i18n && created.title_i18n.hi && created.title_i18n.or && created.title_i18n.mr);
    } finally {
      await srv.stop();
    }
  });

  it('T4-S2: Sudden Death Anthrax / Zoonotic PPE + Pregnancy Guardrail', async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9864200001' });
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9864200002' });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes.body.vets, vet.user), 'verified');

      const rep = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalType: 'cow',
          symptoms: ['died', 'bleeding', 'pregnant'],
          duration: 'today',
          village: 'Satyabadi',
          district: 'Puri',
          lat: 19.95,
          lng: 85.81,
        },
      });
      assert.equal(rep.status, 201);
      assert.equal(rep.body.report.riskLevel, 'critical');
      assert.equal(rep.body.report.vetRequired, true);
      assert.match(rep.body.report.diseasePrediction, /anthrax|sudden\s*death|zoonotic/i);

      const copilot = await httpJson(srv.baseUrl, `/api/ai/vet-copilot/${rep.body.report.id}`, { token: vet.token });
      assert.equal(copilot.status, 200);
      assert.ok(copilot.body.climateContext, 'Vet Copilot must include climateContext');
      assert.ok(
        ['endemic_seasonal', 'climate_anomaly_critical', 'unknown_offline'].includes(copilot.body.climateContext.caseClimateFit)
      );
      const txt = JSON.stringify(copilot.body).toLowerCase();
      assert.match(txt, /ppe|carcass|burial|lime|zoonotic/);
      assert.match(txt, /milk|meat|withdrawal/);
      assert.match(txt, /pregnan/);
    } finally {
      await srv.stop();
    }
  });

  it('T4-S3: Poultry Respiratory Distress + Bioacoustic 16kHz WAV Burst Screening', async () => {
    const srv = await startIsolatedServer({ mode: 'live' });
    try {
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9864300001' });
      const rep = await httpJson(srv.baseUrl, '/api/reports', {
        method: 'POST',
        token: farmer.token,
        body: {
          animalType: 'poultry',
          symptoms: ['breathing_problem', 'fever'],
          duration: 'today',
          village: 'Nimapada',
          district: 'Puri',
        },
      });
      assert.equal(rep.status, 201);
      const predStr = JSON.stringify(rep.body.report.aiTriage || rep.body.report.diseasePrediction).toLowerCase();
      assert.equal(/foot\s*&?\s*mouth|\bfmd\b|mastitis/.test(predStr), false);
      assert.match(predStr, /avian|poultry|hpai|newcastle|respiratory/);

      const quietWav = createSyntheticWavBase64({ bursts: 0, durationSec: 1.2, sampleRate: 16000 });
      const coughWav = createSyntheticWavBase64({ bursts: 4, durationSec: 1.2, sampleRate: 16000 });

      const baseRes = await httpJson(srv.baseUrl, '/api/ai/analyze-audio', {
        method: 'POST',
        token: farmer.token,
        body: { audioData: quietWav, animalType: 'poultry' },
      });
      const coughRes = await httpJson(srv.baseUrl, '/api/ai/analyze-audio', {
        method: 'POST',
        token: farmer.token,
        body: { audioData: coughWav, animalType: 'poultry' },
      });

      assert.equal(baseRes.status, 200);
      assert.equal(coughRes.status, 200);
      assert.ok(coughRes.body.burstCount >= 3, `Expected burstCount >= 3, got ${coughRes.body.burstCount}`);
      assert.ok(coughRes.body.burstCount > baseRes.body.burstCount);
      const feat = coughRes.body.features || coughRes.body;
      assert.ok(feat.spectralCentroidHz > 400);
      assert.match(String(coughRes.body.screeningFlag).toLowerCase(), /cough|distress|impulsive|abnormal/);
      assert.equal(coughRes.body.provenance.mode, 'local_model');
    } finally {
      await srv.stop();
    }
  });

  it('T4-S4: Multilingual Hindi/Odia/Marathi Voice-Intake -> Open-Meteo THI + Illness Red-Flag', { timeout: 20000 }, async () => {
    const srv = await startIsolatedServer({ mode: 'live' });
    try {
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9864400001' });

      const utterances = [
        { text: 'मेरी गाय को बुखार है और पेट फूला है', language: 'hi', animal: 'cow', sym: 'fever' },
        { text: 'ମୋ ଗାଈକୁ ଜ୍ୱର ହୋଇଛି', language: 'or', animal: 'cow', sym: 'fever' },
        { text: 'माझ्या म्हशीला ताप आहे', language: 'mr', animal: 'buffalo', sym: 'fever' },
        { text: 'gaay ko bukhar aur khansi hai', language: 'hi', animal: 'cow', sym: 'fever' },
      ];
      for (const u of utterances) {
        const res = await httpJson(srv.baseUrl, '/api/ai/voice-intake', {
          method: 'POST',
          token: farmer.token,
          body: { text: u.text, language: u.language },
        });
        assert.equal(res.status, 200, res.text);
        assert.equal(res.body.intent, 'report_sick_animal');
        assert.equal(res.body.animalType, u.animal, `Failed animal extraction for ${u.text}`);
        assert.ok(res.body.symptoms.includes(u.sym), `Failed symptom extraction for ${u.text}`);
      }

      const climate = await httpJson(srv.baseUrl, '/api/ai/climate-chat', {
        method: 'POST',
        token: farmer.token,
        body: { lat: 20.27, lng: 85.84, message: 'गर्मी में गाय की देखभाल कैसे करें', language: 'hi', animalType: 'cow' },
        timeoutMs: 15000,
      });
      assert.equal(climate.status, 200);
      assert.doesNotMatch(JSON.stringify(climate.body), /demo mode/i);
      assert.ok(climate.body.provenance && climate.body.provenance.disclaimer);

      const redFlag = await httpJson(srv.baseUrl, '/api/ai/climate-chat', {
        method: 'POST',
        token: farmer.token,
        body: { lat: 20.27, lng: 85.84, message: 'गाय को खून और तेज बुखार है', language: 'hi', animalType: 'cow' },
      });
      assert.equal(redFlag.status, 200);
      assert.equal(redFlag.body.illnessDetected, true, `Expected illnessDetected: true red-flag interception, got ${redFlag.text}`);
    } finally {
      await srv.stop();
    }
  });

  it('T4-S5: Rural 1962 IVR Phone-In + Nominatim + Duplicate Burst Guard + Bharat Pashudhan/NADRES Export', { timeout: 20000 }, async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const vet = await registerAndLoginVet(srv.baseUrl, { phone: '9864500001' });
      const vetsRes = await httpJson(srv.baseUrl, '/api/admin/vets', { token: adminToken });
      await verifyVetViaAdmin(srv.baseUrl, adminToken, getVetIdForUser(vetsRes.body.vets, vet.user), 'verified');

      const ivr1 = await httpJson(srv.baseUrl, '/api/reports/phone-in', {
        method: 'POST',
        token: vet.token,
        body: {
          farmerName: 'Kailash Rout',
          farmerPhone: '+919864500099',
          animalType: 'cow',
          symptoms: ['fever', 'cannot_walk'],
          village: 'Pipili',
          district: 'Puri',
        },
        timeoutMs: 15000,
      });
      assert.equal(ivr1.status, 201, ivr1.text);
      assert.equal(ivr1.body.report.farmerPhone, '9864500099');
      assert.equal(ivr1.body.report.source, 'ivr');
      if (ivr1.body.report.lat !== null) {
        assert.ok(ivr1.body.report.lat >= 6 && ivr1.body.report.lat <= 38 && ivr1.body.report.lng >= 68 && ivr1.body.report.lng <= 98);
      }

      // Immediate duplicate burst from same farmer/species/coords
      const dup = await httpJson(srv.baseUrl, '/api/reports/phone-in', {
        method: 'POST',
        token: vet.token,
        body: {
          farmerName: 'Kailash Rout',
          farmerPhone: '9864500099',
          animalType: 'cow',
          symptoms: ['fever', 'cannot_walk'],
          village: 'Pipili',
          district: 'Puri',
          lat: 20.11,
          lng: 85.83,
        },
      });
      assert.equal(dup.status, 201);
      assert.match(JSON.stringify(dup.body.report), /possible_duplicate|duplicate/i);

      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9864500088' });
      const tag = generateVerhoeffTag('52918473621');
      const ani = await httpJson(srv.baseUrl, '/api/animals', {
        method: 'POST',
        token: farmer.token,
        body: { pashuAadhaarTag: tag, animalType: 'cow', animalName: 'Radha', gender: 'female' },
      });
      assert.equal(ani.status, 201);

      const bpCsv = await httpRaw(srv.baseUrl, '/api/admin/export?type=bharat_pashudhan', { token: adminToken });
      const nadresCsv = await httpRaw(srv.baseUrl, '/api/admin/export?type=nadres', { token: adminToken });
      assert.equal(bpCsv.status, 200);
      assert.equal(nadresCsv.status, 200);
      assert.ok(bpCsv.text.length > 20 && nadresCsv.text.length > 20);
      const nadresHdr = nadresCsv.text.split(/\r?\n/)[0] || '';
      assert.match(nadresHdr, /agroClimaticZone/i);
      assert.match(nadresHdr, /climateFit/i);
    } finally {
      await srv.stop();
    }
  });

  it('T4-S6: Live THI + OSM/Admin Facilities + 6 Animal .mp3 206 Range Streaming', { timeout: 20000 }, async () => {
    const srv = await startIsolatedServer({ mode: 'live', createAdmin: true });
    try {
      const adminToken = (await adminLogin(srv.baseUrl, srv.adminCreds)).token;
      const farmer = await registerAndLoginFarmer(srv.baseUrl, { phone: '9864600001' });

      await httpJson(srv.baseUrl, '/api/admin/facilities', {
        method: 'POST',
        token: adminToken,
        body: { name: 'OUAT Veterinary Clinical Complex', type: 'government', address: 'Siripur, Bhubaneswar', lat: 20.264, lng: 85.812, phone: '0674-2397732' },
      });

      const thi = await httpJson(srv.baseUrl, '/api/weather/thi?lat=20.27&lng=85.84', { token: farmer.token, timeoutMs: 15000 });
      await probeLiveOrUnavailable(thi, (r) => {
        assert.equal(r.body.source, 'open_meteo_live');
        assert.equal(typeof r.body.elevationM, 'number');
        assert.equal(typeof r.body.past14dRainMm, 'number');
        assert.ok(r.body.agroClimaticRegime && r.body.agroClimaticRegime.id && Array.isArray(r.body.agroClimaticRegime.commonDiseasesHere));
        assert.ok(r.body.current && r.body.current.thi > 20);
      });

      const fac = await httpJson(srv.baseUrl, '/api/facilities/nearby?lat=20.27&lng=85.84&radiusKm=25', { token: farmer.token, timeoutMs: 15000 });
      assert.equal(fac.status, 200);
      assert.ok(fac.body.sources.adminVerifiedCount >= 1);

      for (const animal of ['cow', 'buffalo', 'goat', 'sheep', 'pig', 'hen']) {
        const full = await httpRaw(srv.baseUrl, `/audio/animals/${animal}.mp3`);
        assert.equal(full.status, 200);
        assert.match(full.headers.get('content-type') || '', /audio\/mpeg/i);

        const part = await httpRaw(srv.baseUrl, `/audio/animals/${animal}.mp3`, { headers: { Range: 'bytes=0-511' } });
        assert.equal(part.status, 206);
        assert.equal(part.buffer.length, 512);
      }
    } finally {
      await srv.stop();
    }
  });

  it('T4-S7: Static Frontend HTML/JS/CSS, Zero Math.random() Coords, Dark Mode, i18n & Docs Integrity', async () => {
    const srv = await startIsolatedServer({ mode: 'live' });
    try {
      // (1) Every local <script src> and <link href> in index.html & admin.html resolves HTTP 200
      for (const page of ['index.html', 'admin.html']) {
        const html = fs.readFileSync(path.join(PUBLIC_DIR, page), 'utf8');
        const assetRefs = [
          ...html.matchAll(/<script[^>]+src="([^"]+)"/gi),
          ...html.matchAll(/<link[^>]+href="([^"]+)"/gi),
        ]
          .map((m) => m[1])
          .filter((u) => !/^https?:\/\//i.test(u));
        assert.ok(assetRefs.length > 0, `Expected local asset refs in ${page}`);
        for (const ref of assetRefs) {
          const urlPath = ref.startsWith('/') ? ref : `/${ref}`;
          const res = await httpRaw(srv.baseUrl, urlPath);
          assert.equal(res.status, 200, `Asset ${urlPath} referenced in ${page} returned HTTP ${res.status}`);
        }
      }

      // (2) Zero Math.random() in server.js, seed.js, lib/*.js, ai/*.js, public/js/*.js
      const jsTargets = [
        path.join(REPO_ROOT, 'server.js'),
        path.join(REPO_ROOT, 'seed.js'),
      ];
      for (const dir of [path.join(REPO_ROOT, 'lib'), path.join(REPO_ROOT, 'ai'), path.join(PUBLIC_DIR, 'js')]) {
        if (fs.existsSync(dir)) {
          for (const f of fs.readdirSync(dir)) {
            if (f.endsWith('.js')) jsTargets.push(path.join(dir, f));
          }
        }
      }
      for (const filePath of jsTargets) {
        const content = fs.readFileSync(filePath, 'utf8');
        assert.equal(/Math\.random\s*\(/.test(content), false, `Math.random() found in ${path.relative(REPO_ROOT, filePath)}`);
      }

      // (3) escapeHtml & safePhotoSrc present and used across app.js, map.js, admin.js
      const apiJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'api.js'), 'utf8');
      assert.match(apiJs, /function\s+escapeHtml\b/);
      assert.match(apiJs, /function\s+safePhotoSrc\b/);
      const appJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'app.js'), 'utf8');
      const mapJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'map.js'), 'utf8');
      const adminJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'admin.js'), 'utf8');
      for (const [name, src] of [['app.js', appJs], ['map.js', mapJs], ['admin.js', adminJs]]) {
        assert.match(src, /\bescapeHtml\(/, `${name} must use escapeHtml()`);
      }

      // The design places both controls in a single farmer accessibility dock.
      const css = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'style.css'), 'utf8');
      assert.match(css, /\.pm-accessibility-dock\b/);

      // (5) Voice accessibility hooks & wired toggleVoice()
      const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
      assert.equal((indexHtml.match(/id="pm-accessibility-dock"/g) || []).length, 1);
      assert.doesNotMatch(indexHtml, /class="[^"]*\b(?:voice-fab|pm-voice-controls)\b/);
      assert.match(indexHtml, /voice-accessibility\.js/);
      assert.match(appJs, /data-speak/);
      assert.doesNotMatch(appJs, /function\s+toggleVoice\(\)\s*\{\s*toast\(/, 'toggleVoice() must not be a stub toast');

      // (6) Dark-mode foreground contrast overrides
      const darkCssMatch = /html\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css);
      assert.ok(darkCssMatch, 'html[data-theme="dark"] rule required');
      assert.match(darkCssMatch[1], /--heading\s*:/, 'Dark mode must override the semantic heading color');
      assert.match(darkCssMatch[1], /--input-ink\s*:/, 'Dark mode must override the semantic input text color');

      // (7) i18n.js fixes "reported reported" and preserves <b> tags across en, hi, or, mr
      const i18nJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'i18n.js'), 'utf8');
      assert.doesNotMatch(i18nJs, /\breported reported\b/i);
      for (const lang of ['en', 'hi', 'or', 'mr']) {
        assert.match(i18nJs, new RegExp(`["']${lang}["']\\s*:\\s*\\{`));
      }

      const design = fs.readFileSync(path.join(REPO_ROOT, 'DESIGN.md'), 'utf8');
      for (const role of ['Farmer', 'Veterinarian', 'Admin']) {
        assert.match(design, new RegExp(`${role} Mode`));
      }

      // (9) .pm-accessibility-dock in style.css (non-overlapping bottom vs .voice-fab), index.html & voice-accessibility.js
      const voiceAccJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'voice-accessibility.js'), 'utf8');
      assert.match(voiceAccJs, /pm-accessibility-dock/);
      const dockCssMatch = /\.pm-accessibility-dock\s*\{([^}]*)\}/.exec(css);
      assert.ok(dockCssMatch && /\bbottom\s*:/.test(dockCssMatch[1]), 'style.css .pm-accessibility-dock must define bottom:');
      const fabCssMatch = /\.voice-fab\s*\{([^}]*)\}/.exec(css);
      if (fabCssMatch) {
        const dockBottom = /\bbottom\s*:\s*([^;]+)/.exec(dockCssMatch[1])?.[1]?.trim();
        const fabBottom = /\bbottom\s*:\s*([^;]+)/.exec(fabCssMatch[1])?.[1]?.trim();
        if (dockBottom && fabBottom) {
          assert.notEqual(dockBottom, fabBottom, '.pm-accessibility-dock and .voice-fab must not share identical bottom offset');
        }
      }

      // (10) safePhotoSrc() usage in map.js & admin.js, and admin.html loading js/api.js before js/admin.js
      assert.match(mapJs, /\bsafePhotoSrc\(/, 'public/js/map.js must call safePhotoSrc()');
      assert.match(adminJs, /\bsafePhotoSrc\(/, 'public/js/admin.js must call safePhotoSrc()');
      const adminHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'admin.html'), 'utf8');
      assert.match(
        adminHtml,
        /<script[^>]+src="\/?js\/api\.js"[^>]*>[\s\S]*<script[^>]+src="\/?js\/admin\.js"/i,
        'admin.html must load js/api.js before js/admin.js'
      );

      // (11) index.html DESIGN.md shell elements & no maximum-scale=1
      assert.doesNotMatch(indexHtml, /maximum-scale=1/i, 'index.html must not lock pinch-to-zoom with maximum-scale=1');
      assert.match(indexHtml, /id="sandbox-banner"/, 'index.html must include #sandbox-banner');
      assert.match(indexHtml, /id="offline-sync-pill"/, 'index.html must include #offline-sync-pill');
      assert.match(indexHtml, /id="(?:thi-strip|weather-thi-strip)"/, 'index.html must include #thi-strip or #weather-thi-strip');
      assert.match(indexHtml, /id="farmer-page-herd"/, 'index.html must include #farmer-page-herd');
      assert.match(indexHtml, /id="input-password"/, 'index.html must include password login/register input');

      // (12) admin.html & admin.js dark mode, #sandbox-banner, #tab-security & bharat_pashudhan/nadres exports
      assert.match(adminHtml, /data-theme|pm_theme/, 'admin.html must initialize theme from pm_theme / data-theme');
      assert.match(adminHtml + '\n' + adminJs, /\btoggle(?:Admin)?Theme\b/, 'admin UI must support theme toggle');
      assert.match(adminHtml, /id="sandbox-banner"/, 'admin.html must include #sandbox-banner');
      assert.match(adminHtml, /id="tab-security"/, 'admin.html must include #tab-security');
      assert.match(adminHtml, /id="security-events-table"/, 'admin.html must include #security-events-table');
      assert.match(adminHtml + '\n' + adminJs, /bharat_pashudhan/, 'admin UI must trigger bharat_pashudhan export');
      assert.match(adminHtml + '\n' + adminJs, /\bnadres\b/, 'admin UI must trigger nadres export');

      // (13) i18n.js <b> tag preservation & zero anti-AI-slop across public/
      assert.match(i18nJs, /innerHTML|<b>/, 'i18n.js must preserve <b> tags in localized strings');
      const slopTargets = [
        path.join(PUBLIC_DIR, 'index.html'),
        path.join(PUBLIC_DIR, 'admin.html'),
        path.join(PUBLIC_DIR, 'css', 'style.css'),
      ];
      for (const f of fs.readdirSync(path.join(PUBLIC_DIR, 'js'))) {
        if (f.endsWith('.js')) slopTargets.push(path.join(PUBLIC_DIR, 'js', f));
      }
      for (const filePath of slopTargets) {
        const src = fs.readFileSync(filePath, 'utf8');
        const rel = path.relative(REPO_ROOT, filePath);
        assert.doesNotMatch(src, /🤖|✨/, `Anti-slop violation (emoji) in ${rel}`);
        assert.doesNotMatch(src, /backdrop-filter\s*:\s*blur\(/i, `Anti-slop violation (blur glassmorphism) in ${rel}`);
        assert.doesNotMatch(src, /Ask Climate Care AI|Climate Care AI|AI-Drafted Alert/i, `Anti-slop violation (legacy AI label) in ${rel}`);
      }

      // (14) public/assets/ presence & every local <img> src in index.html & admin.html resolves HTTP 200
      const assetsDir = path.join(PUBLIC_DIR, 'assets');
      assert.equal(fs.existsSync(assetsDir), true, 'public/assets/ directory must exist');
      for (const sub of ['brand', 'species', 'icons']) {
        const subDir = path.join(assetsDir, sub);
        assert.equal(fs.existsSync(subDir) && fs.readdirSync(subDir).length > 0, true, `public/assets/${sub} must be non-empty`);
      }
      for (const [page, html] of [['index.html', indexHtml], ['admin.html', adminHtml]]) {
        const imgRefs = [...html.matchAll(/<img[^>]+src="([^"]+)"/gi)]
          .map((m) => m[1])
          .filter((u) => !/^https?:\/\//i.test(u) && !/^data:/i.test(u));
        for (const ref of imgRefs) {
          const urlPath = ref.startsWith('/') ? ref : `/${ref}`;
          const imgRes = await httpRaw(srv.baseUrl, urlPath);
          assert.equal(imgRes.status, 200, `Image ${urlPath} in ${page} returned HTTP ${imgRes.status}`);
          assert.ok(imgRes.buffer.length > 0, `Image ${urlPath} in ${page} is empty`);
        }
      }

      // (15) README.md (F14) documents modes, CLIs & live/AI APIs accurately
      const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
      assert.match(readme, /\bAPP_MODE\b/, 'README.md must document APP_MODE');
      assert.match(readme, /seed\.js\s+--demo/, 'README.md must document seed.js --demo');
      assert.match(readme, /create-admin\.js/, 'README.md must document create-admin.js');
      for (const routePrefix of ['/api/weather/thi', '/api/geo/', '/api/facilities/nearby', '/api/ai/']) {
        assert.ok(readme.includes(routePrefix), `README.md must document ${routePrefix}`);
      }
      assert.doesNotMatch(readme, /currently,\s*OTPs\s+are\s+returned\s+in\s+the\s+API\s+response/i, 'README.md must not claim OTP returns demoOtp unconditionally');
    } finally {
      await srv.stop();
    }
  });
});
