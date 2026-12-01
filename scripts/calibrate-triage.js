'use strict';
/**
 * scripts/calibrate-triage.js
 * Empirical calibration of ai/triageEngine.js symptom weights from vet-recorded
 * `confirmedDiagnosis` outcomes in data/db.json.
 *
 * Usage: node scripts/calibrate-triage.js [dbPath] [outPath]
 */

const fs = require('fs');
const path = require('path');

const DIAGNOSIS_ALIASES = Object.freeze([
  [/foot[- ]and[- ]mouth|\bfmd\b/i, 'FMD'],
  [/lumpy skin|\blsd\b/i, 'LSD'],
  [/mastitis|udder infection/i, 'Mastitis'],
  [/hemorrhagic septicemia|\bhs\b/i, 'HS'],
  [/black quarter|\bbq\b/i, 'BQ'],
  [/\bppr\b|peste des petits/i, 'PPR'],
  [/anthrax/i, 'Anthrax (Sudden Death — Zoonotic Risk)'],
  [/bloat|tympany/i, 'Bloat / Ruminal Tympany'],
  [/heat stress/i, 'Heat Stress'],
]);

function mapDiagnosisToDisease(diagnosis, knownDiseases) {
  const text = String(diagnosis || '').trim();
  if (!text) return null;
  if (knownDiseases.includes(text)) return text;
  for (const [re, target] of DIAGNOSIS_ALIASES) {
    if (re.test(text) && knownDiseases.includes(target)) return target;
  }
  const lower = text.toLowerCase();
  return knownDiseases.find((d) => d.toLowerCase().includes(lower) || lower.includes(d.toLowerCase())) || null;
}

function calibrateFromReports(reports, baseWeights) {
  const knownDiseases = Object.keys(baseWeights);
  const grouped = new Map();

  for (const r of reports || []) {
    if (!r || !r.confirmedDiagnosis || !Array.isArray(r.symptoms) || !r.symptoms.length) continue;
    const disease = mapDiagnosisToDisease(r.confirmedDiagnosis, knownDiseases);
    if (!disease) continue;
    if (!grouped.has(disease)) grouped.set(disease, []);
    grouped.get(disease).push(r.symptoms);
  }

  const calibrated = {};
  let totalCases = 0;

  for (const [disease, base] of Object.entries(baseWeights)) {
    const cases = grouped.get(disease) || [];
    calibrated[disease] = { ...base };
    if (cases.length === 0) continue;

    totalCases += cases.length;
    // Smoothly blend empirical Laplace-smoothed frequency with prior weights as cases accumulate
    const alpha = Math.min(0.5, cases.length / (cases.length + 10));
    const counts = new Map();
    for (const syms of cases) {
      for (const s of new Set(syms)) {
        counts.set(s, (counts.get(s) || 0) + 1);
      }
    }
    const allSyms = new Set([...Object.keys(base), ...counts.keys()]);
    for (const sym of allSyms) {
      const prior = Number.isFinite(base[sym]) ? base[sym] : 0.25;
      const empirical = ((counts.get(sym) || 0) + 1) / (cases.length + 2);
      calibrated[disease][sym] = Number(((1 - alpha) * prior + alpha * empirical).toFixed(4));
    }
  }

  return {
    updatedAt: new Date().toISOString(),
    sampleCount: totalCases,
    diseasesCalibrated: Array.from(grouped.keys()),
    weights: calibrated,
  };
}

if (require.main === module) {
  const repoRoot = path.resolve(__dirname, '..');
  const dbPath = path.resolve(process.argv[2] || path.join(repoRoot, 'data', 'db.json'));
  const outPath = path.resolve(process.argv[3] || path.join(repoRoot, 'data', 'triage_calibration.json'));
  const { DISEASE_WEIGHTS } = require('../ai/triageEngine');

  if (!fs.existsSync(dbPath)) {
    console.error(`DB file not found: ${dbPath}`);
    process.exit(1);
  }
  const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const result = calibrateFromReports(db.reports || [], DISEASE_WEIGHTS);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(`Calibrated ${result.diseasesCalibrated.length} disease(s) from ${result.sampleCount} confirmed case(s) -> ${outPath}`);
}

module.exports = { calibrateFromReports, mapDiagnosisToDisease };
