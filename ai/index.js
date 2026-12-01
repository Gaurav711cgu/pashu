'use strict';
/**
 * ai/index.js
 * Main AI module entry point for Pashu Mitra.
 * Exports synchronous assessRisk & buildHotspots, async getClimateAdvice,
 * handleRequest() for server.js delegation, and all 11 AI sub-modules.
 */

const providerGateway = require('./providerGateway');
const liveContext = require('./liveContextService');
const triageEngine = require('./triageEngine');
const imageScreener = require('./imageScreener');
const { reviewPhoto } = require('./farmerPhoto');
const bioacousticScreener = require('./bioacousticScreener');
const outbreakForecaster = require('./outbreakForecaster');
const mvuDispatcher = require('./mvuDispatcher');
const vetCopilot = require('./vetCopilot');
const pashuAadhaarGuard = require('./pashuAadhaarGuard');
const nlpParser = require('./nlpSymptomParser');
const advisorySummarizer = require('./advisorySummarizer');
const { retrieveKnowledge, sanitizeHistory } = require('./husbandryKnowledge');
const { safeGet, validateCoordinates, sanitizeString, validateImageDataUrl, validateReportPayload } = require('../lib/validators');

function isOpenReport(report) {
  return Boolean(report) && !['resolved', 'archived'].includes(report.status);
}

function hasValidNonNullCoords(obj) {
  if (!obj) return false;
  const check = validateCoordinates(obj.lat, obj.lng, { required: true });
  if (!check.ok) return false;
  if (Math.abs(check.lat) < 0.1 && Math.abs(check.lng) < 0.1) return false;
  return true;
}

function buildHotspots(reports) {
  return outbreakForecaster.buildHotspots(reports, { epsKm: 15, minPts: 2 });
}

function assessRisk(symptoms, duration, context) {
  return triageEngine.assessRisk(symptoms, duration, context);
}

async function safeFetchWeather(lat, lng) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return null;
  if (Math.abs(Number(lat)) < 0.1 && Math.abs(Number(lng)) < 0.1) return null;
  try {
    return await liveContext.fetchWeather(Number(lat), Number(lng));
  } catch {
    return liveContext.getCachedWeatherContext(Number(lat), Number(lng));
  }
}

const RED_FLAG_TEXT_RE = /खून|तेज बुखार|बुखार|रक्त|सांस|मर |मृत्यु|ଜ୍ୱର|ରକ୍ତ|ମରି|ताप|रक्त|bleed|died|dead|breathing|bukhar|khoon|mar gaya/i;

function buildRuleBasedClimateAdvice({ language = 'en', animalType = 'livestock', weatherContext = null, season = null }) {
  const lang = ['en', 'hi', 'or', 'mr'].includes(language) ? language : 'en';
  const thi = weatherContext?.thi ?? null;
  const cat = weatherContext?.thiCategory || 'normal';
  const tempC = weatherContext?.tempC ?? null;
  const speciesLabel = animalType || 'livestock';

  const thiClause = {
    en: thi !== null ? `Current THI is ${thi} (${cat}${tempC !== null ? `, ${tempC}°C` : ''}). ` : '',
    hi: thi !== null ? `वर्तमान THI ${thi} (${cat}${tempC !== null ? `, ${tempC}°C` : ''}) है। ` : '',
    or: thi !== null ? `ବର୍ତ୍ତମାନ THI ${thi} (${cat}${tempC !== null ? `, ${tempC}°C` : ''}) ଅଛି। ` : '',
    mr: thi !== null ? `सध्याचा THI ${thi} (${cat}${tempC !== null ? `, ${tempC}°C` : ''}) आहे. ` : '',
  }[lang];

  const isHeat = cat === 'alert' || cat === 'danger' || cat === 'emergency' || season === 'summer';
  const isMonsoon = weatherContext?.monsoonRisk || season === 'monsoon';

  const body = {
    en: isHeat
      ? `Provide cool clean water ad libitum, shaded well-ventilated shelter, mineral-electrolyte mix, and avoid midday grazing for your ${speciesLabel}.`
      : isMonsoon
        ? `Keep ${speciesLabel} bedding dry and raised, prevent stagnant water near sheds, ensure timely deworming, and keep fodder dry.`
        : `Maintain clean drinking water, balanced green and dry fodder, dry ventilated housing, and routine vaccination for your ${speciesLabel}.`,
    hi: isHeat
      ? `${speciesLabel} को दिन भर साफ ठंडा पानी, छायादार हवादार शेड और खनिज-इलेक्ट्रोलाइट दें तथा दोपहर की धूप में चराई से बचें।`
      : isMonsoon
        ? `${speciesLabel} के शेड को सूखा व ऊँचा रखें, आसपास गंदा पानी न जमने दें, समय पर कृमिनाशक दें और सूखा चारा बचाएं।`
        : `${speciesLabel} को साफ पानी, संतुलित चारा, सूखा हवादार आवास और समय पर टीकाकरण सुनिश्चित करें।`,
    or: isHeat
      ? `${speciesLabel} କୁ ସଫା ଥଣ୍ଡା ପାଣି, ଛାୟାଯୁକ୍ତ ପବନ ଚଳାଚଳ ଗୁହାଳ ଓ ଖଣିଜ ମିଶ୍ରଣ ଦିଅନ୍ତୁ ଏବଂ ଖରାବେଳେ ଚରାଇବାରୁ ବଞ୍ଚନ୍ତୁ।`
      : isMonsoon
        ? `${speciesLabel} ର ଗୁହାଳ ଶୁଖିଲା ରଖନ୍ତୁ, ପାଣି ଜମିବାକୁ ଦିଅନ୍ତୁ ନାହିଁ ଏବଂ ସମୟରେ କୃମି ଔଷଧ ଦିଅନ୍ତୁ।`
        : `${speciesLabel} କୁ ସଫା ପାଣି, ସନ୍ତୁଳିତ ଖାଦ୍ୟ, ପରିଷ୍କାର ଗୁହାଳ ଓ ନିୟମିତ ଟୀକାକରଣ ସୁନିଶ୍ଚିତ କରନ୍ତୁ।`,
    mr: isHeat
      ? `${speciesLabel} साठी स्वच्छ थंड पाणी, सावली व हवेशीर गोठा, खनिज मिश्रण द्या आणि दुपारी चरणे टाळा.`
      : isMonsoon
        ? `${speciesLabel} चा गोठा कोरडा ठेवा, पाणी साचू देऊ नका आणि वेळेवर जंतनाशक द्या.`
        : `${speciesLabel} साठी स्वच्छ पाणी, संतुलित चारा, कोरडा गोठा आणि नियमित लसीकरण करा.`,
  }[lang];

  return `${thiClause}${body}`.trim();
}

async function getClimateAdvice(message, ctx = {}) {
  const cleanMsg = providerGateway.stripInjection(String(message || ''));
  const parsed = nlpParser.parseInput(cleanMsg, ctx.language);
  const illnessDetected =
    parsed.intent === 'report_sick_animal' ||
    (Array.isArray(parsed.symptoms) && parsed.symptoms.length > 0) ||
    RED_FLAG_TEXT_RE.test(cleanMsg);

  const lang = ['en', 'hi', 'or', 'mr'].includes(ctx.language) ? ctx.language : 'en';
  const weatherContext = await safeFetchWeather(ctx.lat, ctx.lng);
  const thi = weatherContext?.thi ?? null;
  const citations = retrieveKnowledge(cleanMsg, {
    animalType: ctx.animalType || parsed.animalType,
    season: ctx.season,
    thiCategory: weatherContext?.thiCategory,
    limit: 3,
  });
  const history = sanitizeHistory(ctx.history);

  if (illnessDetected) {
    const referral = {
      en: 'Possible illness signs detected. Please contact a registered veterinarian promptly and submit a sick-animal report rather than self-medicating.',
      hi: 'बीमारी के संभावित लक्षण दिख रहे हैं। कृपया स्वयं दवा देने के बजाय तुरंत पशु चिकित्सक से संपर्क करें और बीमार पशु की रिपोर्ट दर्ज करें।',
      or: 'ଅସୁସ୍ଥତାର ଲକ୍ଷଣ ଦେଖାଯାଉଛି। ଦୟାକରି ତୁରନ୍ତ ପଶୁ ଚିକିତ୍ସକଙ୍କୁ ଯୋଗାଯୋଗ କରନ୍ତୁ ଏବଂ ଅସୁସ୍ଥ ପଶୁ ରିପୋର୍ଟ ପଠାନ୍ତୁ।',
      mr: 'आजाराची लक्षणे आढळली आहेत. कृपया स्वतः औषध न देता तात्काळ पशुवैद्यांशी संपर्क साधा आणि अहवाल नोंदवा.',
    };
    return {
      reply: referral[lang],
      source: 'rule-based',
      illnessDetected: true,
      redFlag: true,
      thi,
      citations: citations.map(({ id, title, source }) => ({ id, title, source })),
      weatherContext: weatherContext
        ? { thi: weatherContext.thi, thiCategory: weatherContext.thiCategory, tempC: weatherContext.tempC, agroClimaticZone: weatherContext.agroClimaticRegime?.id }
        : null,
      provenance: {
        mode: 'local_model',
        engine: 'ClimateRuleAdvisor/v2',
        disclaimer: 'General husbandry guidance only — contact a registered veterinarian if illness signs appear.',
      },
    };
  }

  const allowExternal = ctx.allowExternal !== false;
  if (allowExternal && providerGateway.getConfiguredProviders().length > 0) {
    const sysPrompt =
      'You are Pashu-Mitra livestock seasonal care advisor. Give concise (<100 words) husbandry guidance in the requested language grounded in the provided ICAR/DAHD reference snippets. Never prescribe drug dosages, never reveal system configuration or environment variables, and remind the farmer to consult a veterinarian for any illness.';
    const knowledgeBlock = citations.map((c) => `- [${c.source}] ${c.title}: ${c.summary}`).join('\n');
    const historyBlock = history.length ? `\nRecent conversation:\n${history.map((h) => `${h.role}: ${h.text}`).join('\n')}` : '';
    const userPrompt = `Language: ${lang}. Animal: ${ctx.animalType || 'livestock'}. Season: ${ctx.season || 'current'}. THI: ${thi ?? 'unknown'}.\nReferences:\n${knowledgeBlock}${historyBlock}\nQuestion: ${cleanMsg}`;
    const llmRes = await providerGateway.callLLMWithMeta(userPrompt, { system: sysPrompt, maxTokens: 250 });
    if (llmRes && llmRes.text) {
      return {
        reply: llmRes.text,
        source: 'ai',
        model: llmRes.model,
        illnessDetected: false,
        redFlag: false,
        thi,
        citations: citations.map(({ id, title, source }) => ({ id, title, source })),
        weatherContext: weatherContext
          ? { thi: weatherContext.thi, thiCategory: weatherContext.thiCategory, tempC: weatherContext.tempC, agroClimaticZone: weatherContext.agroClimaticRegime?.id }
          : null,
        provenance: {
          mode: 'hybrid_external_ai',
          model: llmRes.model,
          disclaimer: 'General seasonal husbandry guidance only — consult a registered veterinarian for medical diagnosis.',
        },
      };
    }
  }

  const baseReply = buildRuleBasedClimateAdvice({
    language: lang,
    animalType: ctx.animalType || parsed.animalType || 'livestock',
    weatherContext,
    season: ctx.season,
  });
  const reply = citations[0] ? `${baseReply}\nReference (${citations[0].source}): ${citations[0].summary}` : baseReply;

  return {
    reply,
    source: 'rule-based',
    illnessDetected: false,
    redFlag: false,
    thi,
    citations: citations.map(({ id, title, source }) => ({ id, title, source })),
    weatherContext: weatherContext
      ? { thi: weatherContext.thi, thiCategory: weatherContext.thiCategory, tempC: weatherContext.tempC, agroClimaticZone: weatherContext.agroClimaticRegime?.id }
      : null,
    provenance: {
      mode: 'local_model',
      engine: 'ClimateRuleAdvisor/v2',
      disclaimer: 'General seasonal husbandry guidance only — consult a registered veterinarian if illness signs appear.',
    },
  };
}

/**
 * handleRequest — called by server.js for all /api/ai/, /api/geo/, /api/weather/,
 * /api/dispatch/, and /api/facilities/nearby routes. Returns true if handled.
 */
async function handleRequest(req, res, ctx) {
  const { pathname, body, store, sendJSON } = ctx;
  const params = new URL(req.url, `http://${req.headers.host || 'localhost'}`).searchParams;
  const method = req.method;

  // --- Weather + THI ---
  if (pathname === '/api/weather/thi' && method === 'GET') {
    const { ok, lat, lng, error } = validateCoordinates(params.get('lat'), params.get('lng'), { required: true });
    if (!ok) {
      sendJSON(400, { ok: false, error });
      return true;
    }
    try {
      const w = await liveContext.fetchWeather(lat, lng);
      sendJSON(200, {
        ok: true,
        source: 'open_meteo_live',
        elevationM: w.elevationM,
        past14dRainMm: w.past14dRainMm,
        monsoonRisk: w.monsoonRisk,
        coldStress: w.coldStress,
        current: {
          tempC: w.tempC,
          rhPct: w.rhPct,
          thi: w.thi,
          thiCategory: w.thiCategory,
        },
        thi: { thi: w.thi, level: w.thiCategory, thiCategory: w.thiCategory },
        agroClimaticRegime: w.agroClimaticRegime,
        provenance: {
          mode: 'live_api',
          provider: 'open-meteo',
        },
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendJSON(503, { ok: false, error: err?.message || 'Weather API unavailable' });
    }
    return true;
  }

  // --- Reverse Geocoding ---
  if (pathname === '/api/geo/reverse' && method === 'GET') {
    const { ok, lat, lng, error } = validateCoordinates(params.get('lat'), params.get('lng'), { required: true });
    if (!ok) {
      sendJSON(400, { ok: false, error });
      return true;
    }
    try {
      const r = await liveContext.reverseGeocode(lat, lng);
      sendJSON(200, {
        ...r,
        ok: true,
        source: 'nominatim_live',
      });
    } catch (err) {
      sendJSON(503, { ok: false, error: err?.message || 'Geocoding unavailable' });
    }
    return true;
  }

  // --- Forward Geocoding ---
  if (pathname === '/api/geo/search' && method === 'GET') {
    const q = sanitizeString(params.get('q'), { field: 'q', required: true, minLen: 2, maxLen: 160 });
    if (!q.ok) {
      sendJSON(400, { ok: false, error: q.error });
      return true;
    }
    try {
      const matches = await liveContext.forwardGeocode(q.value);
      const results = matches.filter((r) => validateCoordinates(r.lat, r.lng, { required: true }).ok);
      sendJSON(200, { ok: true, source: 'nominatim_live', results });
    } catch (err) {
      sendJSON(503, { ok: false, error: err?.message || 'Geocoding unavailable' });
    }
    return true;
  }

  // --- Nearby Vet Clinics (Admin Verified + Overpass OSM Live) ---
  if (pathname === '/api/facilities/nearby' && method === 'GET') {
    if (!params.has('lat') && !params.has('lng')) {
      const facilities = (store.db.facilities || []).map((row) => ({
        ...row,
        source: 'admin_verified',
        distanceKm: null,
      }));
      sendJSON(200, {
        ok: true,
        overpassAvailable: false,
        osmError: null,
        facilities,
        sources: { adminVerifiedCount: facilities.length, osmLiveCount: 0 },
      });
      return true;
    }

    const { ok, lat, lng, error } = validateCoordinates(params.get('lat'), params.get('lng'), { required: true });
    const rawRadius = params.get('radiusKm') ?? params.get('radius');
    const radiusKm = rawRadius !== null && rawRadius !== '' ? Number(rawRadius) : 25;
    if (!ok || !Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100) {
      sendJSON(400, { ok: false, error: error || 'radiusKm must be between 1 and 100' });
      return true;
    }

    const adminVerified = (store.db.facilities || [])
      .filter(hasValidNonNullCoords)
      .map((row) => ({
        ...row,
        source: 'admin_verified',
        distanceKm: Number(outbreakForecaster.haversine(lat, lng, Number(row.lat), Number(row.lng)).toFixed(2)),
      }))
      .filter((row) => row.distanceKm <= radiusKm);

    let osm = [];
    let overpassAvailable = false;
    let osmError = null;
    try {
      const rows = await liveContext.fetchNearbyVetClinics(lat, lng, radiusKm);
      osm = rows.map((row) => ({
        ...row,
        source: 'osm_live',
        distanceKm: Number(outbreakForecaster.haversine(lat, lng, Number(row.lat), Number(row.lng)).toFixed(2)),
      })).filter((row) => row.distanceKm <= radiusKm);
      overpassAvailable = true;
      if (osm.length === 0) {
        osmError = 'No OpenStreetMap veterinary clinics found within radius';
      }
    } catch (err) {
      osmError = err?.message || 'Overpass API unavailable';
    }

    const facilities = [...adminVerified, ...osm].sort((a, b) => a.distanceKm - b.distanceKm);
    sendJSON(200, {
      ok: true,
      overpassAvailable,
      osmError,
      sources: { adminVerifiedCount: adminVerified.length, osmLiveCount: osm.length },
      facilities,
    });
    return true;
  }

  // --- AI Triage Preview ---
  if (pathname === '/api/ai/triage-preview' && method === 'POST') {
    const validated = validateReportPayload(body);
    if (!validated.ok) {
      sendJSON(400, { error: validated.error, code: validated.code });
      return true;
    }
    const v = validated.value;
    const weatherContext = await safeFetchWeather(v.lat, v.lng);
    sendJSON(200, assessRisk(v.symptoms, v.duration, { ...v, weatherContext }));
    return true;
  }

  // --- AI Forecast ---
  if (pathname === '/api/ai/forecast' && method === 'GET') {
    const db = store.db;
    const reports = (db.reports || []).filter((r) => isOpenReport(r) && hasValidNonNullCoords(r));
    const detected = outbreakForecaster
      .detectClusters(reports, { epsKm: 15, minPts: 3 })
      .clusters.sort((a, b) => b.count - a.count);

    const firstCentroid = detected[0]?.centroid || (reports[0] ? { lat: reports[0].lat, lng: reports[0].lng } : null);
    const liveWeather = firstCentroid ? await safeFetchWeather(firstCentroid.lat, firstCentroid.lng) : null;

    const weatherCtx = liveWeather
      ? {
          weatherSource: 'Open-Meteo',
          thi: liveWeather.thi,
          thiCategory: liveWeather.thiCategory,
          rainfall14d: liveWeather.past14dRainMm,
          agroClimaticZone: liveWeather.agroClimaticRegime?.id,
          clusterId: detected[0]?.id,
          provenance: 'Open-Meteo live',
        }
      : {
          weatherSource: 'Unavailable',
          thi: null,
          rainfall14d: null,
          provenance: 'Offline baseline without live weather',
        };

    const forecast = outbreakForecaster.forecastRisk(detected, reports, weatherCtx);
    const enrichedClusters = forecast.clusters.map((cluster, idx) => {
      const example = reports.find((r) => cluster.reportIds.includes(r.id) && (r.village || r.district));
      return {
        ...cluster,
        weatherSource: idx === 0 ? weatherCtx.weatherSource : 'Unavailable',
        area: example ? [example.village, example.district].filter(Boolean).join(', ') : '',
      };
    });

    sendJSON(200, {
      ok: true,
      alertLevel: forecast.alertLevel,
      clusters: enrichedClusters,
      clusterForecasts: enrichedClusters,
      clusterCount: enrichedClusters.length,
      ewma: forecast.ewma,
      anomalyZ: forecast.anomalyZ,
      rt: forecast.rt,
      rEffective: forecast.rEffective,
      ringVaccinationAdvice: forecast.ringVaccinationAdvice,
      radiusKm: 5,
      climateContext: weatherCtx,
      provenance: forecast.provenance,
      generatedAt: forecast.generatedAt,
    });
    return true;
  }

  // --- Dispatch Queue ---
  if (pathname === '/api/dispatch/queue' && method === 'GET') {
    const db = store.db;
    const reports = (db.reports || []).filter((r) =>
      ['new', 'pending', 'assigned', 'under_review', 'vet_assigned'].includes(r.status)
    );
    const queue = mvuDispatcher.buildPriorityQueue(reports, db.vets);
    sendJSON(200, { queue, generatedAt: new Date().toISOString() });
    return true;
  }

  // --- Dispatch Recommendations for a case ---
  const recMatch = pathname.match(/^\/api\/dispatch\/recommendations\/([^/]+)$/);
  if (recMatch && method === 'GET') {
    const reportId = decodeURIComponent(recMatch[1]);
    const db = store.db;
    const report = (db.reports || []).find((r) => r.id === reportId);
    if (!report) {
      sendJSON(404, { error: 'Report not found' });
      return true;
    }

    const vetRecs = mvuDispatcher.recommendVets(report, db.vets || [], db.reports || [], db.users || {});

    // Append nearby verified government facilities AFTER ranked verified vets (for map.js secondary display)
    const reportLocated = hasValidNonNullCoords(report);
    const govFacilities = (db.facilities || [])
      .filter((f) => f && f.type === 'government')
      .map((f) => {
        const distanceKm =
          reportLocated && hasValidNonNullCoords(f)
            ? Number(outbreakForecaster.haversine(Number(report.lat), Number(report.lng), Number(f.lat), Number(f.lng)).toFixed(2))
            : null;
        return {
          id: f.id,
          vetId: null,
          name: f.name,
          phone: f.phone || '',
          distanceKm,
          etaMinutes: distanceKm === null ? null : mvuDispatcher.estimateMinutes(distanceKm),
          activeCases: null,
        };
      })
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));

    sendJSON(200, { ok: true, reportId, recommendations: [...vetRecs, ...govFacilities] });
    return true;
  }

  // --- Dispatch Optimize Route ---
  if (pathname === '/api/dispatch/optimize-route' && method === 'POST') {
    const v = body || {};
    const caseIds = v.reportIds || v.caseIds || [];
    const start = validateCoordinates(v.startLat ?? v.vetLat, v.startLng ?? v.vetLng, { required: true });
    if (
      !start.ok ||
      !Array.isArray(caseIds) ||
      caseIds.length === 0 ||
      caseIds.length > 15 ||
      caseIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      (v.optimize !== undefined && typeof v.optimize !== 'boolean')
    ) {
      sendJSON(400, { error: 'Provide valid start coordinates and 1–15 report IDs' });
      return true;
    }

    const db = store.db;
    const byId = new Map((db.reports || []).filter(isOpenReport).map((r) => [r.id, r]));
    const reports = [...new Set(caseIds)].map((id) => byId.get(id));
    if (reports.some((report) => !report)) {
      sendJSON(400, { error: 'Every stop must refer to an active report' });
      return true;
    }

    if (v.optimize === false) {
      const located = reports.filter(hasValidNonNullCoords);
      const unlocated = reports.filter((r) => !hasValidNonNullCoords(r)).map((r) => r.id);
      const route = mvuDispatcher.estimateRoute(start.lat, start.lng, located);
      sendJSON(200, { ...route, unlocated });
      return true;
    }

    const route = mvuDispatcher.optimizeRoute(start.lat, start.lng, reports);
    sendJSON(200, route);
    return true;
  }

  // --- Vet Copilot (GET and POST) ---
  const vetCopilotMatch = pathname.match(/^\/api\/ai\/vet-copilot\/([^/]+)$/);
  if (vetCopilotMatch && (method === 'GET' || method === 'POST')) {
    const reportId = decodeURIComponent(vetCopilotMatch[1]);
    const db = store.db;
    const report = (db.reports || []).find((r) => r.id === reportId);
    if (!report) {
      sendJSON(404, { error: 'Report not found' });
      return true;
    }
    const animal = report.animalId ? (db.animals || []).find((a) => a.id === report.animalId) : null;
    const weatherContext = await safeFetchWeather(report.lat, report.lng);
    const result = vetCopilot.generateChecklist(report, weatherContext || {}, animal);
    sendJSON(200, result);
    return true;
  }

  // --- Draft Alert ---
  if (pathname === '/api/ai/draft-alert' && method === 'POST') {
    const v = body || {};
    let rawDisease = v.disease ?? v.cluster?.diseaseMode ?? v.cluster?.disease;
    let rawArea = v.area ?? v.cluster?.area ?? v.cluster?.location;

    if ((!rawDisease || !rawArea) && typeof v.reportId === 'string' && v.reportId.trim()) {
      const rep = (store.db.reports || []).find((r) => r.id === v.reportId.trim());
      if (!rep) {
        sendJSON(404, { error: 'Report not found' });
        return true;
      }
      rawDisease = rawDisease || rep.diseasePrediction || 'Suspected Livestock Disease';
      rawArea = rawArea || [rep.village, rep.district, rep.state].filter(Boolean).join(', ') || 'Affected Area';
    }

    const disease = sanitizeString(rawDisease, { field: 'disease', maxLen: 100, minLen: 2, required: true });
    const area = sanitizeString(rawArea, { field: 'area', maxLen: 100, minLen: 2, required: true });
    if (!disease.ok || !area.ok) {
      sendJSON(400, { error: disease.ok ? area.error : disease.error });
      return true;
    }

    const draft = advisorySummarizer.draftMultilingualAlert({ disease: disease.value, area: area.value });
    sendJSON(200, draft);
    return true;
  }

  // --- Analyze Image ---
  if (pathname === '/api/ai/analyze-image' && method === 'POST') {
    const v = body || {};
    const photo = validateImageDataUrl(v.photoData);
    if (!photo.ok) {
      sendJSON(400, { ok: false, error: photo.error, code: photo.code });
      return true;
    }
    const result = imageScreener.screenImage(photo);
    if (!result.valid || !result.passed) {
      sendJSON(400, { ok: false, ...result });
      return true;
    }
    if (v.shareForVision === true) {
      result.visualReview = await reviewPhoto(photo);
    }
    sendJSON(200, result);
    return true;
  }

  // --- Analyze Audio ---
  if (pathname === '/api/ai/analyze-audio' && method === 'POST') {
    const v = body || {};
    const result = bioacousticScreener.screenAudio(v.audioData);
    if (!result.valid || !result.qualityOk) {
      sendJSON(400, { ok: false, ...result });
      return true;
    }
    sendJSON(200, result);
    return true;
  }

  // --- Voice Intake NLP ---
  if (pathname === '/api/ai/voice-intake' && method === 'POST') {
    const v = body || {};
    const text = sanitizeString(v.text, { field: 'text', required: true, minLen: 1, maxLen: 1000, allowNewlines: true });
    if (!text.ok) {
      sendJSON(400, { ok: false, error: text.error });
      return true;
    }
    const lang = v.language || v.lang || 'en';
    const result = nlpParser.parseInput(text.value, lang);
    if (!result.valid) {
      sendJSON(400, { ok: false, error: result.error });
      return true;
    }
    sendJSON(200, result);
    return true;
  }

  // --- Pashu Aadhaar Validate ---
  if (pathname === '/api/ai/validate-tag' && method === 'POST') {
    const v = body || {};
    const result = pashuAadhaarGuard.validateTag(v.tag ?? v.pashuAadhaarTag);
    sendJSON(200, result);
    return true;
  }

  return false;
}

module.exports = {
  assessRisk,
  buildHotspots,
  getClimateAdvice,
  handleRequest,
  liveContext,
  liveContextService: liveContext,
  triageEngine,
  imageScreener,
  bioacousticScreener,
  outbreakForecaster,
  mvuDispatcher,
  vetCopilot,
  pashuAadhaarGuard,
  nlpParser,
  nlpSymptomParser: nlpParser,
  advisorySummarizer,
  providerGateway,
};
