'use strict';
/**
 * ai/liveContextService.js
 * Live keyless context: Open-Meteo weather + NRC Fahrenheit THI,
 * Agro-Climatic regime classification, Nominatim geocoding, and Overpass clinics.
 * Uses Node.js built-in http/https only.
 */

const https = require('https');
const http = require('http');

const R_EARTH_KM = 6371;

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function readResponse(res, finish) {
  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.resume();
    finish(new Error(`Upstream returned HTTP ${res.statusCode}`));
    return;
  }
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
  res.on('error', (err) => finish(err));
}

function parseJsonSafe(text, sourceLabel) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid JSON from ${sourceLabel}: ${err.message}`);
  }
}

function httpGet(url, headers = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const options = {
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
    };
    const req = lib.request(options, (res) => readResponse(res, finish));
    const timer = setTimeout(() => {
      req.destroy(new Error(`Upstream GET timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream GET socket timed out after ${timeoutMs}ms`));
    });
    req.on('error', (err) => finish(err));
    req.end();
  });
}

function httpPost(url, headers = {}, body = '', timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const bodyBuf = Buffer.from(body, 'utf8');
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const options = {
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': bodyBuf.length,
        ...headers,
      },
    };
    const req = lib.request(options, (res) => readResponse(res, finish));
    const timer = setTimeout(() => {
      req.destroy(new Error(`Upstream POST timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream POST socket timed out after ${timeoutMs}ms`));
    });
    req.on('error', (err) => finish(err));
    req.write(bodyBuf);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// NRC Fahrenheit THI calculation
// ---------------------------------------------------------------------------
function computeTHI(tempC, rhPct) {
  const t = Number(tempC);
  const rh = Number(rhPct);
  const thi = (1.8 * t + 32) - (0.55 - 0.0055 * rh) * (1.8 * t - 26);
  let level;
  if (thi < 72) level = 'normal';
  else if (thi < 80) level = 'alert';
  else if (thi < 89) level = 'danger';
  else level = 'emergency';
  const rounded = Number(thi.toFixed(2));
  return { thi: rounded, level, thiCategory: level };
}

// ---------------------------------------------------------------------------
// Agro-climatic regime classification
// ---------------------------------------------------------------------------
const REGIME_DETAILS = {
  arid: {
    label: 'Arid / Heat-Stressed Zone',
    summary: 'Low recent rainfall with elevated daytime temperatures; dehydration and vector pressure are elevated.',
  },
  semi_arid: {
    label: 'Semi-Arid Mixed Livestock Zone',
    summary: 'Warm seasonal conditions with moderate moisture; monitor vector-borne and transboundary infections.',
  },
  tropical: {
    label: 'Humid Tropical Coastal Zone',
    summary: 'High humidity and monsoon rainfall favour mastitis, liver fluke, and enteric infections.',
  },
  sub_tropical: {
    label: 'Sub-Tropical / Cool Highland Zone',
    summary: 'Cooler temperatures increase respiratory and perinatal risk when shelter ventilation is poor.',
  },
  humid: {
    label: 'Humid Monsoon Zone',
    summary: 'Persistent moisture and standing water elevate parasitic, foot-rot, and bacterial risks.',
  },
};

function classifyAgroClimaticRegime(lat, lng, tempC, rhPct, rainfall14d) {
  const la = Number.isFinite(Number(lat)) ? Number(lat) : 20;
  const temp = Number.isFinite(Number(tempC)) ? Number(tempC) : 28;
  const rh = Number.isFinite(Number(rhPct)) ? Number(rhPct) : 65;
  const rain = Number.isFinite(Number(rainfall14d)) ? Number(rainfall14d) : 0;

  let regime;
  let commonDiseases;

  if (rain < 20 && temp > 30) {
    regime = 'arid';
    commonDiseases = ['FMD', 'HS', 'BQ', 'Theileriosis'];
  } else if (rain < 80 && temp > 25) {
    regime = 'semi_arid';
    commonDiseases = ['FMD', 'Theileriosis', 'PPR', 'LSD'];
  } else if (la < 15 && rain > 60) {
    regime = 'tropical';
    commonDiseases = ['Mastitis', 'Fasciolosis', 'JD', 'Leptospirosis'];
  } else if (la > 25 && temp < 25) {
    regime = 'sub_tropical';
    commonDiseases = ['FMD', 'Brucellosis', 'IBR', 'HS'];
  } else {
    regime = 'humid';
    commonDiseases = ['Fasciolosis', 'Leptospirosis', 'JD', 'Mastitis'];
  }

  const seasonalRiskFactors = [];
  if (temp > 35) seasonalRiskFactors.push('extreme_heat');
  if (temp > 30) seasonalRiskFactors.push('heat_stress');
  if (temp <= 12) seasonalRiskFactors.push('cold_stress');
  if (rh > 80) seasonalRiskFactors.push('high_humidity');
  if (rain >= 60) seasonalRiskFactors.push('flood_risk');
  if (rain < 10) seasonalRiskFactors.push('drought_stress');

  const meta = REGIME_DETAILS[regime] || REGIME_DETAILS.semi_arid;
  return {
    id: regime,
    label: meta.label,
    summary: meta.summary,
    commonDiseasesHere: commonDiseases,
    regime,
    commonDiseases,
    seasonalRiskFactors,
  };
}

// ---------------------------------------------------------------------------
// Weather cache (15 minutes)
// ---------------------------------------------------------------------------
const weatherCache = new Map();
const WEATHER_TTL = 15 * 60 * 1000;

function getCachedWeather(lat, lng) {
  if (process.env.OPEN_METEO_ENABLED === 'false') return null;
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  const cached = weatherCache.get(`${nLat.toFixed(1)},${nLng.toFixed(1)}`);
  return cached && Date.now() - cached.ts < WEATHER_TTL ? cached.data : null;
}

function getCachedWeatherContext(lat, lng) {
  const data = getCachedWeather(lat, lng);
  if (!data) return null;
  return {
    tempC: data.tempC,
    rhPct: data.rhPct,
    thi: data.thi,
    thiCategory: data.thiCategory,
    elevationM: data.elevationM,
    past14dRainMm: data.past14dRainMm,
    monsoonRisk: data.monsoonRisk,
    coldStress: data.coldStress,
    agroClimaticRegime: data.agroClimaticRegime,
    source: 'open_meteo_cached',
  };
}

async function fetchWeather(lat, lng) {
  if (process.env.OPEN_METEO_ENABLED === 'false') {
    throw new Error('Weather API is disabled');
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
    throw new Error('Invalid coordinates for weather lookup');
  }

  const cached = getCachedWeather(nLat, nLng);
  if (cached) return cached;

  const latitude = nLat.toFixed(1);
  const longitude = nLng.toFixed(1);
  const key = `${latitude},${longitude}`;

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m&daily=precipitation_sum&past_days=14&timezone=auto`;
  const text = await httpGet(url, { 'User-Agent': process.env.GEO_USER_AGENT || 'PashuMitra/1.0' });
  const data = parseJsonSafe(text, 'Open-Meteo');
  const current = data?.current;
  if (!Number.isFinite(current?.temperature_2m) || !Number.isFinite(current?.relative_humidity_2m)) {
    throw new Error('Weather observations unavailable');
  }

  const elevationM = typeof data.elevation === 'number' && Number.isFinite(data.elevation) ? data.elevation : 0;
  const dailyRain = Array.isArray(data.daily?.precipitation_sum) ? data.daily.precipitation_sum.slice(0, 14) : [];
  const past14dRainMm = Number(
    dailyRain.reduce((sum, mm) => sum + (Number.isFinite(mm) && mm >= 0 ? mm : 0), 0).toFixed(2)
  );

  const tempC = current.temperature_2m;
  const rhPct = current.relative_humidity_2m;
  const thiResult = computeTHI(tempC, rhPct);
  const agroClimaticRegime = classifyAgroClimaticRegime(nLat, nLng, tempC, rhPct, past14dRainMm);
  const monsoonRisk = past14dRainMm >= 60 || agroClimaticRegime.seasonalRiskFactors.includes('flood_risk');
  const coldStress = tempC <= 12;

  const enriched = {
    ...data,
    source: 'open_meteo_live',
    elevationM,
    past14dRainMm,
    tempC,
    rhPct,
    thi: thiResult.thi,
    thiCategory: thiResult.thiCategory,
    monsoonRisk,
    coldStress,
    agroClimaticRegime,
  };

  if (weatherCache.size >= 256) weatherCache.delete(weatherCache.keys().next().value);
  weatherCache.set(key, { ts: Date.now(), data: enriched });
  return enriched;
}

// ---------------------------------------------------------------------------
// Geocoding (Nominatim) with cache and rate limit
// ---------------------------------------------------------------------------
const geoReverseCache = new Map();
const geoSearchCache = new Map();
const GEO_CACHE_TTL = 24 * 60 * 60 * 1000;
let lastNominatimCall = 0;
const NOMINATIM_RATE_MS = 1000;

async function requestNominatim(path, params, cache, key) {
  const base = process.env.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org';
  if (!base) throw new Error('Geocoder is disabled');
  const url = new URL(path, base.endsWith('/') ? base : base + '/');
  url.search = new URLSearchParams(params);
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && now - cached.ts < GEO_CACHE_TTL) return cached.data;

  const scheduled = Math.max(now, lastNominatimCall + NOMINATIM_RATE_MS);
  if (scheduled - now > 4000) throw new Error('Geocoder is busy');
  lastNominatimCall = scheduled;
  if (scheduled > now) await new Promise((resolve) => setTimeout(resolve, scheduled - now));

  const text = await httpGet(url.toString(), {
    'User-Agent': process.env.GEO_USER_AGENT || 'PashuMitra/1.0 (livestock-surveillance)',
  });
  const data = parseJsonSafe(text, 'Nominatim');
  if (data?.error) throw new Error('Location unavailable');
  if (cache.size >= 256) cache.delete(cache.keys().next().value);
  cache.set(key, { ts: Date.now(), data });
  return data;
}

async function reverseGeocode(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  const latitude = nLat.toFixed(4);
  const longitude = nLng.toFixed(4);
  const data = await requestNominatim(
    'reverse',
    {
      lat: latitude,
      lon: longitude,
      format: 'json',
      zoom: '12',
      addressdetails: '1',
      'accept-language': 'en',
    },
    geoReverseCache,
    `${nLat.toFixed(2)},${nLng.toFixed(2)}`
  );
  if (!data?.address && !data?.display_name) throw new Error('No address found');
  const addr = data.address || {};
  return {
    ...data,
    ok: true,
    source: 'nominatim_live',
    lat: nLat,
    lng: nLng,
    displayName: data.display_name || '',
    address: addr,
    village: addr.village || addr.town || addr.hamlet || addr.suburb || addr.city || '',
    district: addr.state_district || addr.county || addr.city_district || '',
    state: addr.state || '',
  };
}

async function forwardGeocode(query) {
  const q = String(query || '').trim();
  const rows = await requestNominatim(
    'search',
    {
      q,
      format: 'json',
      limit: '5',
      addressdetails: '1',
      countrycodes: 'in',
      'accept-language': 'en',
    },
    geoSearchCache,
    q.toLowerCase().replace(/\s+/g, ' ')
  );
  if (!Array.isArray(rows)) throw new Error('Invalid geocoder response');
  return rows
    .map((r) => {
      const lat = parseFloat(r.lat);
      const lng = parseFloat(r.lon);
      return {
        ...r,
        name: r.display_name || '',
        displayName: r.display_name || '',
        lat,
        lng,
        lon: r.lon,
        type: r.type || '',
        address: r.address || {},
      };
    })
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
}

// ---------------------------------------------------------------------------
// Nearby vet clinics via Overpass API (30min cache)
// ---------------------------------------------------------------------------
const overpassCache = new Map();
const OVERPASS_TTL = 30 * 60 * 1000;

async function fetchNearbyVetClinics(lat, lng, radiusKm = 25) {
  if (process.env.OVERPASS_ENABLED === 'false') {
    throw new Error('Public clinic discovery is disabled');
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  const rKm = Number.isFinite(Number(radiusKm)) ? Number(radiusKm) : 25;
  const key = `${nLat.toFixed(2)},${nLng.toFixed(2)},${rKm}`;
  const cached = overpassCache.get(key);
  if (cached && Date.now() - cached.ts < OVERPASS_TTL) return cached.data;

  const radiusMeters = Math.max(500, Math.round(rKm * 1000));
  const query = `[out:json][timeout:10];nwr["amenity"="veterinary"](around:${radiusMeters},${nLat.toFixed(4)},${nLng.toFixed(4)});out center;`;

  const text = await httpPost(
    'https://overpass-api.de/api/interpreter',
    {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': process.env.GEO_USER_AGENT || 'PashuMitra/1.0',
    },
    `data=${encodeURIComponent(query)}`,
    8000
  );
  const json = parseJsonSafe(text, 'Overpass');
  if (!Array.isArray(json?.elements)) throw new Error('Invalid facilities response');

  const results = json.elements
    .map((el) => {
      const elLat = Number(el.lat ?? el.center?.lat);
      const elLng = Number(el.lon ?? el.center?.lon);
      if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) return null;
      const tags = el.tags || {};
      const distanceKm = Number(haversineKm(nLat, nLng, elLat, elLng).toFixed(2));
      const address =
        tags['addr:full'] ||
        [tags['addr:street'], tags['addr:suburb'], tags['addr:city'], tags['addr:district'], tags['addr:state']]
          .filter(Boolean)
          .join(', ') ||
        '';
      return {
        id: `osm_${el.type}_${el.id}`,
        name: tags.name || tags['name:en'] || 'Veterinary Clinic',
        lat: elLat,
        lng: elLng,
        distanceKm,
        source: 'osm_live',
        phone: tags.phone || tags['contact:phone'] || '',
        address,
        tags,
      };
    })
    .filter((item) => item && item.distanceKm <= rKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);

  if (overpassCache.size >= 256) overpassCache.delete(overpassCache.keys().next().value);
  overpassCache.set(key, { ts: Date.now(), data: results });
  return results;
}

module.exports = {
  fetchWeather,
  getCachedWeather,
  getCachedWeatherContext,
  computeTHI,
  classifyAgroClimaticRegime,
  reverseGeocode,
  forwardGeocode,
  fetchNearbyVetClinics,
};
