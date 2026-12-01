'use strict';
/**
 * ai/liveContextService.js
 * Live context: weather, geocoding, vet clinic discovery.
 * Uses Node.js https module only (no fetch).
 */

const https = require('https');
const http = require('http');

function readResponse(res, resolve, reject) {
  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.resume();
    reject(new Error(`Upstream returned HTTP ${res.statusCode}`));
    return;
  }
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  res.on('error', reject);
}

// Generic HTTP GET helper
function httpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const isHttps = u.protocol === 'https:';
    const lib = isHttps ? https : http;
    const options = {
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: 'GET',
      headers: { 'Accept': 'application/json', ...headers },
    };
    const req = lib.request(options, (res) => readResponse(res, resolve, reject));
    req.setTimeout(5000, () => req.destroy(new Error('Upstream request timed out')));
    req.on('error', reject);
    req.end();
  });
}

// Generic HTTP POST helper
function httpPost(url, headers = {}, body = '') {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const isHttps = u.protocol === 'https:';
    const lib = isHttps ? https : http;
    const bodyBuf = Buffer.from(body, 'utf8');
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
    const req = lib.request(options, (res) => readResponse(res, resolve, reject));
    req.setTimeout(5000, () => req.destroy(new Error('Upstream request timed out')));
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Weather cache (15 minutes)
// ---------------------------------------------------------------------------
const weatherCache = new Map();
const WEATHER_TTL = 15 * 60 * 1000;

function getCachedWeather(lat, lng) {
  if (process.env.OPEN_METEO_ENABLED === 'false' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const cached = weatherCache.get(`${lat.toFixed(1)},${lng.toFixed(1)}`);
  return cached && Date.now() - cached.ts < WEATHER_TTL ? cached.data : null;
}

async function fetchWeather(lat, lng) {
  if (process.env.OPEN_METEO_ENABLED === 'false') throw new Error('Weather is disabled');
  const cached = getCachedWeather(lat, lng);
  if (cached) return cached;
  const latitude = lat.toFixed(1);
  const longitude = lng.toFixed(1);
  const key = `${latitude},${longitude}`;

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m&daily=precipitation_sum&past_days=14&timezone=auto`;
  const text = await httpGet(url);
  const data = JSON.parse(text);
  const current = data.current;
  if (!Number.isFinite(current?.temperature_2m) || !Number.isFinite(current.relative_humidity_2m)) {
    throw new Error('Weather observations unavailable');
  }
  if (weatherCache.size >= 256) weatherCache.delete(weatherCache.keys().next().value);
  weatherCache.set(key, { ts: Date.now(), data });
  return data;
}

// ---------------------------------------------------------------------------
// THI calculation
// ---------------------------------------------------------------------------
function computeTHI(temp, rh) {
  const fahrenheit = 1.8 * temp + 32;
  const thi = fahrenheit - (0.55 - 0.0055 * rh) * (fahrenheit - 58);
  let level;
  if (thi < 72) level = 'normal';
  else if (thi < 80) level = 'alert';
  else if (thi < 90) level = 'danger';
  else level = 'emergency';
  return { thi: parseFloat(thi.toFixed(2)), level };
}

// ---------------------------------------------------------------------------
// Agro-climatic regime classification
// ---------------------------------------------------------------------------
function classifyAgroClimaticRegime(lat, lng, temp, rh, rainfall14d) {
  let regime, commonDiseases;

  if (rainfall14d < 20 && temp > 30) {
    regime = 'arid';
    commonDiseases = ['FMD', 'HS', 'BQ', 'Theileriosis'];
  } else if (rainfall14d < 80 && temp > 25) {
    regime = 'semi_arid';
    commonDiseases = ['FMD', 'Theileriosis', 'PPR', 'LSD'];
  } else if (lat < 15 && rainfall14d > 60) {
    regime = 'tropical';
    commonDiseases = ['Mastitis', 'Fasciolosis', 'JD', 'Leptospirosis'];
  } else if (lat > 25 && temp < 25) {
    regime = 'sub_tropical';
    commonDiseases = ['FMD', 'Brucellosis', 'IBR', 'HS'];
  } else {
    regime = 'humid';
    commonDiseases = ['Fasciolosis', 'Leptospirosis', 'JD', 'Mastitis'];
  }

  const seasonalRiskFactors = [];
  if (temp > 35) seasonalRiskFactors.push('extreme_heat');
  if (temp > 30) seasonalRiskFactors.push('heat_stress');
  if (rh > 80) seasonalRiskFactors.push('high_humidity');
  if (rainfall14d > 100) seasonalRiskFactors.push('flood_risk');
  if (rainfall14d < 10) seasonalRiskFactors.push('drought_stress');

  return { regime, commonDiseases, seasonalRiskFactors };
}

// ---------------------------------------------------------------------------
// Reverse geocoding (Nominatim) with 5min cache and 1 req/s rate limit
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
  const data = JSON.parse(await httpGet(url, { 'User-Agent': process.env.GEO_USER_AGENT || 'PashuMitra/1.0' }));
  if (data?.error) throw new Error('Location unavailable');
  if (cache.size >= 256) cache.delete(cache.keys().next().value);
  cache.set(key, { ts: Date.now(), data });
  return data;
}

async function reverseGeocode(lat, lng) {
  const latitude = lat.toFixed(2);
  const longitude = lng.toFixed(2);
  const data = await requestNominatim('reverse', {
    lat: latitude, lon: longitude, format: 'json', zoom: '12', 'accept-language': 'en',
  }, geoReverseCache, `${latitude},${longitude}`);
  if (!data?.address) throw new Error('No address found');
  return data;
}

// ---------------------------------------------------------------------------
// Forward geocoding (Nominatim)
// ---------------------------------------------------------------------------
async function forwardGeocode(query) {
  const rows = await requestNominatim('search', {
    q: query, format: 'json', limit: '5', addressdetails: '1', countrycodes: 'in', 'accept-language': 'en',
  }, geoSearchCache, query.toLowerCase().replace(/\s+/g, ' '));
  if (!Array.isArray(rows)) throw new Error('Invalid geocoder response');
  return rows;
}

// ---------------------------------------------------------------------------
// Nearby vet clinics via Overpass API (30min cache)
// ---------------------------------------------------------------------------
const overpassCache = new Map();
const OVERPASS_TTL = 30 * 60 * 1000;

async function fetchNearbyVetClinics(lat, lng, radiusKm = 10) {
  if (process.env.OVERPASS_ENABLED === 'false') throw new Error('Public clinic discovery is disabled');
  const key = `${lat.toFixed(2)},${lng.toFixed(2)},${radiusKm}`;
  const cached = overpassCache.get(key);
  if (cached && Date.now() - cached.ts < OVERPASS_TTL) return cached.data;

  const radiusMeters = (radiusKm + 1) * 1000;
  const query = `[out:json][timeout:5];node["amenity"="veterinary"](around:${radiusMeters},${lat.toFixed(2)},${lng.toFixed(2)});out body;`;

  const text = await httpPost(
    'https://overpass-api.de/api/interpreter',
    { 'Content-Type': 'application/x-www-form-urlencoded' },
    `data=${encodeURIComponent(query)}`
  );
  const json = JSON.parse(text);
  if (!Array.isArray(json.elements)) throw new Error('Invalid facilities response');
  const results = json.elements.map((el) => ({
    name: el.tags && el.tags.name ? el.tags.name : 'Unnamed Vet Clinic',
    lat: el.lat,
    lng: el.lon,
    tags: el.tags || {},
  }));
  if (overpassCache.size >= 256) overpassCache.delete(overpassCache.keys().next().value);
  overpassCache.set(key, { ts: Date.now(), data: results });
  return results;
}

module.exports = {
  fetchWeather,
  getCachedWeather,
  computeTHI,
  classifyAgroClimaticRegime,
  reverseGeocode,
  forwardGeocode,
  fetchNearbyVetClinics,
};
