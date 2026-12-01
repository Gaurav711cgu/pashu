'use strict';
/**
 * scripts/import-facilities.js
 * Zero-dependency bulk importer for veterinary hospitals/dispensaries from:
 *   1. Overpass Turbo GeoJSON / JSON (https://overpass-turbo.eu)
 *   2. data.gov.in / Overpass Turbo CSV
 *
 * Usage:
 *   node scripts/import-facilities.js path/to/clinics.csv [--type government|private] [--demo]
 *   node scripts/import-facilities.js path/to/export.geojson [--type government]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadEnvSafe, initStore, saveSync, resolveDbPath, resolveMode, isServerRunning } = require('../lib/store');
const { validateFacilityPayload } = require('../lib/validators');

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i += 1; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsvRecords(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
    return obj;
  });
}

function pick(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && String(obj[k]).trim() !== '') return String(obj[k]).trim();
  }
  return '';
}

function parseInputFile(filePath, defaultType = 'government') {
  const raw = fs.readFileSync(filePath, 'utf8');
  const trimmed = raw.trim();
  const rows = [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const data = JSON.parse(trimmed);
    const items = Array.isArray(data) ? data : (data.features || data.elements || []);
    for (const item of items) {
      const props = item.properties || item.tags || item;
      let lat = props.lat ?? props.latitude ?? item.lat ?? item.center?.lat;
      let lng = props.lng ?? props.lon ?? props.longitude ?? item.lon ?? item.center?.lon;
      if (item.geometry && Array.isArray(item.geometry.coordinates)) {
        const coords = item.geometry.type === 'Point'
          ? item.geometry.coordinates
          : item.geometry.coordinates?.[0]?.[0];
        if (Array.isArray(coords) && coords.length >= 2) {
          lng = coords[0];
          lat = coords[1];
        }
      }
      rows.push({
        name: pick(props, ['name', 'facility_name', 'hospital_name', 'clinic', 'operator']) || 'Veterinary Clinic',
        address: [pick(props, ['address', 'addr:full', 'addr:street', 'block', 'district', 'addr:city', 'state'])].filter(Boolean).join(', ') || 'India',
        phone: pick(props, ['phone', 'contact:phone', 'mobile']),
        lat: Number(lat),
        lng: Number(lng),
        type: /private|clinic/i.test(pick(props, ['type', 'ownership', 'operator:type'])) ? 'private' : defaultType,
      });
    }
    return rows;
  }

  for (const rec of parseCsvRecords(raw)) {
    const lat = Number(pick(rec, ['lat', 'latitude', '@lat', 'y']));
    const lng = Number(pick(rec, ['lng', 'lon', 'longitude', '@lon', 'x']));
    const addr = [
      pick(rec, ['address', 'addr:full', 'location', 'village']),
      pick(rec, ['block', 'taluk', 'tehsil']),
      pick(rec, ['district', 'city']),
      pick(rec, ['state']),
    ].filter(Boolean).join(', ');
    rows.push({
      name: pick(rec, ['name', 'facility_name', 'hospital_name', 'dispensary_name', 'institution_name']) || 'Veterinary Dispensary',
      address: addr || 'India',
      phone: pick(rec, ['phone', 'contact', 'mobile', 'contact:phone']),
      lat,
      lng,
      type: /private/i.test(pick(rec, ['type', 'ownership', 'category'])) ? 'private' : defaultType,
    });
  }
  return rows;
}

function importFacilitiesIntoDb(db, records) {
  db.facilities = db.facilities || [];
  const existingKeys = new Set(
    db.facilities.map((f) => `${String(f.name).toLowerCase()}|${Number(f.lat).toFixed(4)}|${Number(f.lng).toFixed(4)}`)
  );
  let added = 0;
  let skipped = 0;
  for (const rec of records) {
    const res = validateFacilityPayload(rec);
    if (!res.ok) { skipped += 1; continue; }
    const key = `${res.value.name.toLowerCase()}|${res.value.lat.toFixed(4)}|${res.value.lng.toFixed(4)}`;
    if (existingKeys.has(key)) { skipped += 1; continue; }
    existingKeys.add(key);
    db.facilities.push({
      id: `fac_${crypto.randomBytes(8).toString('hex')}`,
      ...res.value,
      createdAt: new Date().toISOString(),
    });
    added += 1;
  }
  return { added, skipped, total: db.facilities.length };
}

if (require.main === module) {
  loadEnvSafe();
  const args = process.argv.slice(2);
  const fileArg = args.find((a) => !a.startsWith('--'));
  if (!fileArg) {
    console.error('Usage: node scripts/import-facilities.js <file.csv|file.geojson> [--type government|private] [--demo]');
    process.exit(1);
  }
  const typeIdx = args.indexOf('--type');
  const defaultType = typeIdx >= 0 && args[typeIdx + 1] === 'private' ? 'private' : 'government';
  const mode = args.includes('--demo') ? 'demo' : resolveMode();
  const dbPath = resolveDbPath(mode);

  if (isServerRunning(dbPath).running) {
    console.error('Stop the running server (Ctrl+C) before bulk-importing into data/db.json so changes are not overwritten.');
    process.exit(1);
  }

  const parsed = parseInputFile(path.resolve(fileArg), defaultType);
  const db = initStore({ mode, dbFile: dbPath, registerSignals: false });
  const summary = importFacilitiesIntoDb(db, parsed);
  saveSync(db, dbPath);
  console.log(`Imported ${summary.added} facilities (${summary.skipped} skipped/duplicate). Total in DB: ${summary.total}`);
}

module.exports = { parseInputFile, importFacilitiesIntoDb };
