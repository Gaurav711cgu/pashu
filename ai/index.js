'use strict';
/**
 * ai/index.js
 * Main AI module entry point for Pashu Mitra.
 * Exports all sub-modules and implements handleRequest() for server.js delegation.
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
const { safeGet, validateCoordinates, sanitizeString, validateImageDataUrl, validateReportPayload } = require('../lib/validators');

function isOpenReport(report) {
  return !['resolved', 'archived'].includes(report.status);
}

function hasCoordinates({ lat, lng }) {
  return validateCoordinates(lat, lng, { required: true }).ok;
}

function buildHotspots(reports) {
  const active = reports.filter(r => isOpenReport(r) && hasCoordinates(r));
  const reportsById = new Map(active.map(r => [r.id, r]));
  return outbreakForecaster.detectClusters(active, 2).clusters.map(cluster => {
    const members = cluster.reportIds.map(id => reportsById.get(id));
    const dates = members.map(r => r.reportedAt).filter(Boolean).sort();
    return {
      ...cluster.centroid,
      count: members.length,
      villages: [...new Set(members.map(r => r.village).filter(Boolean))],
      topDisease: cluster.diseaseMode,
      riskLevel: ['critical', 'high', 'moderate'].find(risk => members.some(r => r.riskLevel === risk)) || 'low',
      dateRange: { from: dates[0], to: dates.at(-1) },
    };
  });
}

async function surveillanceWeather(point) {
  if (point && hasCoordinates(point)) {
    try {
      const weather = await liveContext.fetchWeather(Number(Number(point.lat).toFixed(1)), Number(Number(point.lng).toFixed(1)));
      const { temperature_2m: temperature, relative_humidity_2m: humidity, time } = weather.current || {};
      if (Number.isFinite(temperature) && Number.isFinite(humidity)) {
        const todayIndex = weather.daily?.time?.indexOf(time?.slice(0, 10));
        const recentRain = todayIndex >= 14 ? weather.daily.precipitation_sum?.slice(todayIndex - 14, todayIndex) : null;
        const rainfall14d = recentRain?.length === 14 && recentRain.every(Number.isFinite)
          ? recentRain.reduce((total, mm) => total + mm, 0) : null;
        const { thi } = liveContext.computeTHI(temperature, humidity);
        return { weatherSource: 'Open-Meteo', thi, rainfall14d };
      }
    } catch {}
  }
  return { weatherSource: 'Unavailable', thi: null, rainfall14d: null };
}

// Main assessRisk export (wraps triageEngine for server.js compatibility)
function assessRisk(symptoms, duration, context) {
  const result = triageEngine.assessRisk(symptoms, duration, context);
  const current = liveContext.getCachedWeather(context?.lat, context?.lng)?.current;
  const observed = current ? liveContext.computeTHI(current.temperature_2m, current.relative_humidity_2m) : null;
  return {
    ...result,
    climateContext: {
      ...result.climateContext,
      caseClimateFit: 'unknown_offline',
      provenance: observed ? 'Open-Meteo (cached observation)' : 'Local triage without weather observations',
      thi: observed?.thi ?? null,
    },
  };
}

/**
 * handleRequest — called by server.js for all /api/ai/, /api/geo/, /api/weather/, etc. routes.
 * Returns true if handled, false to fall through.
 */
async function handleRequest(req, res, ctx) {
  const { pathname, body, auth, store, sendJSON } = ctx;
  const params = new URL(req.url, `http://${req.headers.host || 'localhost'}`).searchParams;
  const method = req.method;

  // --- Weather + THI ---
  if (pathname === '/api/weather/thi' && method === 'GET') {
    const { ok, lat, lng, error } = validateCoordinates(params.get('lat'), params.get('lng'), { required: true });
    if (!ok) {
      sendJSON(400, { error });
      return true;
    }
    try {
      const w = await liveContext.fetchWeather(lat, lng);
      const c = w.current;
      const { temperature_2m: tempC, relative_humidity_2m: rhPct } = c;
      const thi = liveContext.computeTHI(tempC, rhPct);
      const todayIndex = w.daily?.time?.indexOf(c.time?.slice(0, 10));
      const rain = todayIndex >= 14 ? w.daily.precipitation_sum?.slice(todayIndex - 14, todayIndex) : null;
      const past14dRainMm = rain?.length === 14 && rain.every(Number.isFinite) ? rain.reduce((a, b) => a + b, 0) : null;
      const regime = past14dRainMm == null ? null : liveContext.classifyAgroClimaticRegime(lat, lng, tempC, rhPct, past14dRainMm);
      sendJSON(200, {
        ok: true, source: 'open_meteo_live', thi, regime, weather: c,
        elevationM: w.elevation ?? null, past14dRainMm,
        current: { tempC, rhPct, thi: thi.thi, thiCategory: thi.level },
        monsoonRisk: regime?.seasonalRiskFactors.includes('flood_risk') ?? null,
        coldStress: tempC < 10,
        agroClimaticRegime: regime && {
          id: regime.regime, label: regime.regime.replaceAll('_', ' '),
          summary: `Local weather classification based on temperature and 14-day rainfall.`,
          commonDiseasesHere: regime.commonDiseases,
        },
        generatedAt: new Date().toISOString(),
      });
    } catch {
      sendJSON(503, { ok: false, error: 'Weather API unavailable' });
    }
    return true;
  }

  // --- Reverse Geocoding ---
  if (pathname === '/api/geo/reverse' && method === 'GET') {
    const { ok, lat, lng, error } = validateCoordinates(params.get('lat'), params.get('lng'), { required: true });
    if (!ok) {
      sendJSON(400, { error });
      return true;
    }
    try {
      const r = await liveContext.reverseGeocode(lat, lng);
      sendJSON(200, { ...r, ok: true, source: 'nominatim_live', displayName: r.display_name });
    } catch {
      sendJSON(503, { ok: false, error: 'Geocoding unavailable' });
    }
    return true;
  }

  // --- Forward Geocoding ---
  if (pathname === '/api/geo/search' && method === 'GET') {
    const q = sanitizeString(params.get('q'), { field: 'q', required: true, minLen: 3, maxLen: 160 });
    if (!q.ok) {
      sendJSON(400, { error: q.error });
      return true;
    }
    try {
      const matches = await liveContext.forwardGeocode(q.value);
      const results = matches.filter((r) => hasCoordinates({ lat: r.lat, lng: r.lon })).map((r) => ({
        lat: Number(r.lat), lng: Number(r.lon), lon: r.lon,
        displayName: r.display_name, display_name: r.display_name, address: r.address,
      }));
      sendJSON(200, { ok: true, source: 'nominatim_live', results });
    } catch {
      sendJSON(503, { ok: false, error: 'Geocoding unavailable' });
    }
    return true;
  }

  // --- Nearby Vet Clinics ---
  if (pathname === '/api/facilities/nearby' && method === 'GET') {
    if (!params.has('lat') && !params.has('lng')) {
      const facilities = store.db.facilities.map((row) => ({ ...row, source: 'admin_verified', distanceKm: null }));
      sendJSON(200, {
        ok: true, overpassAvailable: false, osmError: null, facilities,
        sources: { adminVerifiedCount: facilities.length, osmLiveCount: 0 },
      });
      return true;
    }
    const { ok, lat, lng, error } = validateCoordinates(params.get('lat'), params.get('lng'), { required: true });
    const radiusKm = Number(params.get('radiusKm') ?? params.get('radius') ?? 10);
    if (!ok || !Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 50) {
      sendJSON(400, { error: error || 'radiusKm must be greater than 0 and at most 50' });
      return true;
    }
    const withinRadius = (rows, source) => rows.filter(hasCoordinates).map((row) => ({
      ...row, source, distanceKm: outbreakForecaster.haversine(lat, lng, Number(row.lat), Number(row.lng)),
    })).filter((row) => row.distanceKm <= radiusKm);
    const adminVerified = [
      ...withinRadius(store.db.facilities, 'admin_verified'),
      ...store.db.facilities.filter((row) => !hasCoordinates(row)).map((row) => ({ ...row, source: 'admin_verified', distanceKm: null })),
    ];
    let osm = [];
    let overpassAvailable = false;
    let osmError = 'Overpass unavailable';
    try {
      const rows = await liveContext.fetchNearbyVetClinics(lat, lng, radiusKm);
      osm = withinRadius(rows, 'osm_live');
      overpassAvailable = true;
      osmError = osm.length ? null : 'No OpenStreetMap clinics in range';
    } catch {}
    sendJSON(200, {
      ok: true, overpassAvailable, osmError,
      sources: { adminVerifiedCount: adminVerified.length, osmLiveCount: osm.length },
      facilities: [...adminVerified, ...osm].sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)),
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
    sendJSON(200, assessRisk(v.symptoms, v.duration, v));
    return true;
  }

  // --- AI Forecast ---
  if (pathname === '/api/ai/forecast' && method === 'GET') {
    const db = store.db;
    const reports = (db.reports || []).filter(r => isOpenReport(r) && hasCoordinates(r));
    const detected = outbreakForecaster.detectClusters(reports).clusters.sort((a, b) => b.reportCount - a.reportCount);
    const climateContext = await surveillanceWeather(detected[0]?.centroid);
    const forecast = outbreakForecaster.forecastRisk(detected, reports, {
      ...climateContext, clusterId: detected[0]?.id,
    }).clusterForecasts;
    const clusters = detected.map((cluster, i) => {
      const example = reports.find(r => cluster.reportIds.includes(r.id) && (r.village || r.district));
      const { hazardLevel, trend, rt, ewma, anomalyZ, projectedReports14d } = forecast[i];
      return {
        ...cluster,
        hazardLevel, trend, rt, ewma, anomalyZ, projectedReports14d,
        weatherSource: i === 0 ? climateContext.weatherSource : 'Unavailable',
        topDisease: cluster.diseaseMode,
        area: example ? [example.village, example.district].filter(Boolean).join(', ') : '',
        alertLevel: hazardLevel === 'critical' ? 'OUTBREAK_WARNING' : 'OUTBREAK_WATCH',
      };
    });
    sendJSON(200, {
      ok: true,
      clusters,
      clusterCount: clusters.length,
      alertLevel: clusters.some(c => c.alertLevel === 'OUTBREAK_WARNING') ? 'OUTBREAK_WARNING' : clusters[0]?.alertLevel || 'low',
      radiusKm: 5,
      climateContext,
      provenance: {
        mode: 'report_clusters_local',
        engine: 'OutbreakForecaster/v1',
        method: 'Report clusters use a 5 km Haversine neighbourhood.',
        generatedAt: new Date().toISOString(),
      },
    });
    return true;
  }

  // --- Dispatch Queue ---
  if (pathname === '/api/dispatch/queue' && method === 'GET') {
    const db = store.db;
    const reports = (db.reports || []).filter((r) => ['new', 'pending', 'assigned', 'under_review', 'vet_assigned'].includes(r.status));
    const queue = mvuDispatcher.buildPriorityQueue(reports);
    sendJSON(200, { queue, generatedAt: new Date().toISOString() });
    return true;
  }

  // --- Dispatch Recommendations for a case ---
  const recMatch = pathname.match(/^\/api\/dispatch\/recommendations\/([^/]+)$/);
  if (recMatch && method === 'GET') {
    const reportId = recMatch[1];
    const db = store.db;
    const report = (db.reports || []).find((r) => r.id === reportId);
    if (!report) {
      sendJSON(404, { error: 'Report not found' });
      return true;
    }
    const vets = (db.vets || []).filter(v => v.verificationStatus === 'verified' && !safeGet(db.users, v.phone)?.disabled);
    const hubs = (db.facilities || []).filter(f => f.type === 'government');
    const caseload = new Map();
    for (const item of db.reports) {
      if (isOpenReport(item) && item.assignedVetId) {
        caseload.set(item.assignedVetId, (caseload.get(item.assignedVetId) || 0) + 1);
      }
    }
    const located = hasCoordinates(report);
    const recommendations = [...vets, ...hubs].map((candidate, index) => {
      const assignable = index < vets.length;
      const distanceKm = located && hasCoordinates(candidate)
        ? Number(outbreakForecaster.haversine(report.lat, report.lng, candidate.lat, candidate.lng).toFixed(2)) : null;
      return {
        id: candidate.id,
        vetId: assignable ? candidate.id : null,
        name: candidate.name,
        phone: candidate.phone,
        distanceKm,
        etaMinutes: distanceKm === null ? null : mvuDispatcher.estimateMinutes(distanceKm),
        activeCases: assignable ? caseload.get(candidate.id) || 0 : null,
      };
    }).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || (a.activeCases ?? 0) - (b.activeCases ?? 0));
    sendJSON(200, { ok: true, reportId, recommendations });
    return true;
  }

  // --- Dispatch Optimize Route ---
  if (pathname === '/api/dispatch/optimize-route' && method === 'POST') {
    const v = body || {};
    const caseIds = v.reportIds || v.caseIds || [];
    const start = validateCoordinates(v.startLat ?? v.vetLat, v.startLng ?? v.vetLng, { required: true });
    if (!start.ok || !Array.isArray(caseIds) || !caseIds.length || caseIds.length > 15 ||
        caseIds.some(id => typeof id !== 'string') || (v.optimize !== undefined && typeof v.optimize !== 'boolean')) {
      sendJSON(400, { error: 'Provide valid start coordinates and 1–15 report IDs' });
      return true;
    }
    const db = store.db;
    const byId = new Map((db.reports || []).filter(isOpenReport).map(r => [r.id, r]));
    const reports = [...new Set(caseIds)].map(id => byId.get(id));
    if (reports.some(report => !report)) {
      sendJSON(400, { error: 'Every stop must refer to an active report' });
      return true;
    }
    const caseCoords = reports.filter(hasCoordinates);
    const calculate = v.optimize === false ? mvuDispatcher.estimateRoute : mvuDispatcher.optimizeRoute;
    const route = calculate(start.lat, start.lng, caseCoords);
    sendJSON(200, {
      ...route,
      stops: route.orderedIds,
      unlocated: reports.filter(r => !hasCoordinates(r)).map(r => r.id),
    });
    return true;
  }

  // --- Vet Copilot ---
  const vetCopilotMatch = pathname.match(/^\/api\/ai\/vet-copilot\/([^/]+)$/);
  if (vetCopilotMatch && (method === 'GET' || method === 'POST')) {
    const reportId = vetCopilotMatch[1];
    const db = store.db;
    const report = (db.reports || []).find((r) => r.id === reportId);
    if (!report) {
      sendJSON(404, { error: 'Report not found' });
      return true;
    }
    const climateContext = await surveillanceWeather(report);
    const checklist = vetCopilot.generateChecklist(report, climateContext);
    sendJSON(200, {
      ...checklist,
      climateContext: { ...climateContext, caseClimateFit: report.climateFit || 'unknown_offline' },
    });
    return true;
  }

  // --- Draft Alert ---
  if (pathname === '/api/ai/draft-alert' && method === 'POST') {
    const v = body || {};
    const disease = sanitizeString(v.disease ?? v.cluster?.disease, { field: 'disease', maxLen: 100, minLen: 2, required: true });
    const area = sanitizeString(v.area ?? v.cluster?.location, { field: 'area', maxLen: 100, minLen: 2, required: true });
    if (!disease.ok || !area.ok) {
      sendJSON(400, { error: disease.error || area.error });
      return true;
    }
    const draft = advisorySummarizer.draftAlert(disease.value, area.value);
    draft.disease_i18n = { en: disease.value };
    draft.provenance = { mode: 'cluster_template' };
    sendJSON(200, draft);
    return true;
  }

  // --- Analyze Image ---
  if (pathname === '/api/ai/analyze-image' && method === 'POST') {
    const v = body || {};
    const photo = validateImageDataUrl(v.photoData);
    if (!photo.ok) {
      sendJSON(400, { error: photo.error, code: photo.code });
      return true;
    }
    const result = imageScreener.screenImage(photo);
    if (v.shareForVision === true) {
      result.visualReview = await reviewPhoto(photo);
    }
    sendJSON(200, result);
    return true;
  }

  // --- Analyze Audio ---
  if (pathname === '/api/ai/analyze-audio' && method === 'POST') {
    const v = body || {};
    const raw = typeof v.audioData === 'string' ? v.audioData.replace(/^data:audio\/(?:wav|wave|x-wav);base64,/, '') : '';
    if (!raw || raw.length > 2_800_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
      sendJSON(400, { error: 'Provide a WAV recording of at most 2 MB' });
      return true;
    }
    const buf = Buffer.from(raw, 'base64');
    const result = bioacousticScreener.screenAudio(buf);
    sendJSON(result.qualityOk ? 200 : 400, result);
    return true;
  }

  // --- Voice Intake NLP ---
  if (pathname === '/api/ai/voice-intake' && method === 'POST') {
    const v = body || {};
    const text = sanitizeString(v.text, { field: 'text', required: true, maxLen: 1000, allowNewlines: true });
    if (!text.ok) {
      sendJSON(400, { error: text.error });
      return true;
    }
    const result = nlpParser.parseInput(text.value);
    sendJSON(200, result);
    return true;
  }

  // --- Pashu Aadhaar Validate ---
  if (pathname === '/api/ai/validate-tag' && method === 'POST') {
    const v = body || {};
    const result = pashuAadhaarGuard.validateTag(v.tag);
    sendJSON(200, result);
    return true;
  }

  // Not handled by this module
  return false;
}

module.exports = {
  assessRisk,
  buildHotspots,
  handleRequest,
  liveContext,
  triageEngine,
  imageScreener,
  bioacousticScreener,
  outbreakForecaster,
  mvuDispatcher,
  vetCopilot,
  pashuAadhaarGuard,
  nlpParser,
  advisorySummarizer,
  providerGateway,
};
