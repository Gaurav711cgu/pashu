'use strict';
/**
 * ai/triageEngine.js
 * Synchronous species-conditioned Bayesian triage engine across 6 species
 * and 16 diseases (including poultry-specific diseases), NLP symptom
 * extraction, red-flag invariant, biological plausibility check, and climate context.
 */

const fs = require('fs');
const path = require('path');
const nlpParser = require('./nlpSymptomParser');
const liveContextService = require('./liveContextService');

// Red-flag symptoms that ALWAYS force 'critical' and vetRequired: true
const RED_FLAG_SYMPTOMS = ['died', 'bleeding', 'breathing_problem', 'cannot_walk'];

// Canonical alias pairs that should NOT double-score the same clinical observation
const ALIAS_GROUPS = [
  ['mouth_blisters', 'blisters_mouth', 'mouth_sores'],
  ['skin_lumps', 'skin_nodules'],
  ['breathing_problem', 'difficulty_breathing'],
  ['less_milk', 'milk_changes'],
  ['salivation', 'drooling'],
];

const DISEASE_WEIGHTS = {
  FMD: {
    fever: 0.75,
    mouth_blisters: 0.95,
    blisters_mouth: 0.95,
    limping: 0.85,
    cannot_walk: 0.75,
    not_eating: 0.6,
    salivation: 0.9,
    drooling: 0.85,
    less_milk: 0.4,
  },
  HS: {
    fever: 0.9,
    swelling_jaw: 0.95,
    swelling_body: 0.8,
    breathing_problem: 0.9,
    difficulty_breathing: 0.9,
    died: 0.7,
    sudden_death: 0.95,
    drooling: 0.7,
    salivation: 0.65,
  },
  BQ: {
    sudden_death: 0.9,
    swelling_body: 0.9,
    died: 0.8,
    limping: 0.8,
    cannot_walk: 0.75,
    fever: 0.6,
  },
  'Anthrax (Sudden Death — Zoonotic Risk)': {
    sudden_death: 0.95,
    bleeding: 0.95,
    died: 0.95,
    blood_from_orifices: 0.95,
    bloating: 0.7,
    cannot_walk: 0.85,
    fever: 0.5,
  },
  Brucellosis: {
    abortion: 0.95,
    infertility: 0.9,
    retained_placenta: 0.9,
    weak_calf: 0.8,
    pregnant: 0.35,
  },
  Mastitis: {
    swollen_udder: 1.0,
    hard_udder: 0.95,
    milk_changes: 0.9,
    less_milk: 0.9,
    fever: 0.25,
    not_eating: 0.3,
  },
  PPR: {
    fever: 0.8,
    nasal_discharge: 0.9,
    coughing: 0.8,
    diarrhea: 0.8,
    mouth_sores: 0.85,
    mouth_blisters: 0.85,
    blisters_mouth: 0.85,
    breathing_problem: 0.75,
  },
  Theileriosis: {
    fever: 0.9,
    pale_gums: 0.9,
    weakness: 0.8,
    swollen_lymph: 0.85,
    not_eating: 0.6,
  },
  Fasciolosis: {
    weight_loss: 0.9,
    diarrhea: 0.7,
    bottle_jaw: 0.9,
    anemia: 0.85,
    weakness: 0.7,
  },
  JD: {
    chronic_diarrhea: 0.95,
    weight_loss: 0.9,
    weakness: 0.8,
    not_eating: 0.6,
    diarrhea: 0.75,
  },
  IBR: {
    fever: 0.75,
    nasal_discharge: 0.8,
    eye_discharge: 0.85,
    coughing: 0.7,
    breathing_problem: 0.65,
    difficulty_breathing: 0.65,
  },
  LSD: {
    skin_nodules: 0.95,
    skin_lumps: 0.95,
    fever: 0.6,
    nasal_discharge: 0.5,
    swelling_body: 0.6,
  },
  'HPAI (Avian Influenza)': {
    fever: 0.95,
    breathing_problem: 0.95,
    difficulty_breathing: 0.95,
    died: 0.95,
    bleeding: 0.85,
    swelling_body: 0.7,
    diarrhea: 0.6,
    not_eating: 0.6,
  },
  'Newcastle Disease (Ranikhet)': {
    breathing_problem: 0.9,
    difficulty_breathing: 0.9,
    coughing: 0.85,
    diarrhea: 0.8,
    cannot_walk: 0.85,
    weakness: 0.75,
    fever: 0.75,
    died: 0.85,
  },
  'Avian Respiratory Disease (CRD / Infectious Coryza)': {
    breathing_problem: 0.85,
    nasal_discharge: 0.85,
    coughing: 0.8,
    not_eating: 0.6,
    fever: 0.6,
    weakness: 0.5,
  },
  'Poultry Coccidiosis': {
    diarrhea: 0.95,
    bleeding: 0.9,
    weakness: 0.8,
    not_eating: 0.7,
    fever: 0.45,
  },
};

const SPECIES_GATE = {
  FMD: ['cow', 'cattle', 'buffalo', 'goat', 'sheep', 'pig'],
  Mastitis: ['cow', 'buffalo', 'goat', 'sheep'],
  PPR: ['goat', 'sheep'],
  BQ: ['cow', 'cattle', 'buffalo'],
  HS: ['cow', 'cattle', 'buffalo'],
  IBR: ['cow', 'cattle', 'buffalo'],
  LSD: ['cow', 'cattle', 'buffalo'],
  Theileriosis: ['cow', 'cattle', 'buffalo', 'goat', 'sheep'],
  Fasciolosis: ['cow', 'cattle', 'buffalo', 'goat', 'sheep'],
  JD: ['cow', 'cattle', 'buffalo', 'goat', 'sheep'],
  Brucellosis: ['cow', 'cattle', 'buffalo', 'goat', 'sheep', 'pig'],
  'Anthrax (Sudden Death — Zoonotic Risk)': ['cow', 'cattle', 'buffalo', 'goat', 'sheep', 'pig'],
  'HPAI (Avian Influenza)': ['poultry'],
  'Newcastle Disease (Ranikhet)': ['poultry'],
  'Avian Respiratory Disease (CRD / Infectious Coryza)': ['poultry'],
  'Poultry Coccidiosis': ['poultry'],
};

const NOTIFIABLE = new Set([
  'Anthrax (Sudden Death — Zoonotic Risk)',
  'FMD',
  'BQ',
  'HS',
  'PPR',
  'LSD',
  'HPAI (Avian Influenza)',
  'Newcastle Disease (Ranikhet)',
]);

const ZOONOTIC = new Set([
  'Brucellosis',
  'Leptospirosis',
  'Anthrax (Sudden Death — Zoonotic Risk)',
  'HPAI (Avian Influenza)',
]);

function diseaseMatchesClimateList(diseaseName, list) {
  if (!Array.isArray(list) || list.length === 0) return false;
  const upper = String(diseaseName || '').toUpperCase();
  return list.some((item) => {
    const code = String(item).toUpperCase();
    return upper === code || upper.includes(code);
  });
}

function dedupeAliasGroupForDisease(syms, weights) {
  const usedGroups = new Set();
  const effective = [];
  for (const s of syms) {
    if (weights[s] === undefined) continue;
    const grpIdx = ALIAS_GROUPS.findIndex((g) => g.includes(s));
    if (grpIdx !== -1) {
      if (usedGroups.has(grpIdx)) continue;
      usedGroups.add(grpIdx);
    }
    effective.push(s);
  }
  return effective;
}

function assessRisk(symptoms = [], duration = 'today', context = {}) {
  const baseSyms = Array.isArray(symptoms)
    ? symptoms.map((s) => String(s).toLowerCase().trim()).filter(Boolean)
    : [];
  const {
    animalType,
    pregnant,
    otherSymptomText,
    climateRegime,
    agroCommonDiseases,
    weatherContext,
    lat,
    lng,
  } = context || {};

  const species = animalType ? String(animalType).toLowerCase().trim() : null;

  // Extract NLP tokens from free-text symptom notes
  let extractedTokens = [];
  const syms = [...baseSyms];
  if (otherSymptomText && typeof otherSymptomText === 'string' && otherSymptomText.trim()) {
    const parsed = nlpParser.parseInput(otherSymptomText);
    if (Array.isArray(parsed.symptoms) && parsed.symptoms.length > 0) {
      extractedTokens = [...new Set(parsed.extractedTokens || parsed.symptoms)];
      for (const s of parsed.symptoms) {
        if (!syms.includes(s)) syms.push(s);
      }
    }
  }

  // Biological plausibility guard for poultry lactation / mammalian pregnancy symptoms
  let plausibilityWarning = null;
  if (species === 'poultry') {
    const implausible = syms.filter((s) => ['less_milk', 'swollen_udder', 'milk_changes', 'pregnant'].includes(s));
    if (implausible.length > 0 || pregnant) {
      plausibilityWarning =
        `Biological plausibility warning: poultry cannot exhibit mammalian lactation or pregnancy symptoms (${implausible.join(', ') || 'pregnant'}); excluded from mastitis/mammalian scoring.`;
    }
  }

  // Resolve weather / agro-climatic context synchronously
  const numLat = lat !== null && lat !== undefined && lat !== '' ? Number(lat) : NaN;
  const numLng = lng !== null && lng !== undefined && lng !== '' ? Number(lng) : NaN;
  const hasCoords = Number.isFinite(numLat) && Number.isFinite(numLng) && !(Math.abs(numLat) < 0.1 && Math.abs(numLng) < 0.1);

  const liveOrCachedWeather =
    weatherContext ||
    (hasCoords ? liveContextService.getCachedWeatherContext(numLat, numLng) : null);

  const regimeObj = liveOrCachedWeather?.agroClimaticRegime || null;
  const commonDiseases = Array.isArray(agroCommonDiseases) && agroCommonDiseases.length
    ? agroCommonDiseases
    : Array.isArray(regimeObj?.commonDiseasesHere)
      ? regimeObj.commonDiseasesHere
      : [];

  // CRITICAL INVARIANT — never break
  const redFlag = syms.some((s) => RED_FLAG_SYMPTOMS.includes(s));

  const scores = {};
  const matchedMap = {};
  const hasMammarySignal = syms.some((s) => ['swollen_udder', 'hard_udder', 'less_milk', 'milk_changes'].includes(s));

  for (const [disease, weights] of Object.entries(ACTIVE_WEIGHTS)) {
    const gate = SPECIES_GATE[disease];
    if (gate && species && !gate.includes(species)) {
      scores[disease] = 0;
      matchedMap[disease] = [];
      continue;
    }

    // Fever-only non-mastitis invariant: Mastitis requires an udder or milk signal
    if (disease === 'Mastitis' && !hasMammarySignal) {
      scores[disease] = 0;
      matchedMap[disease] = [];
      continue;
    }

    const effectiveSyms = dedupeAliasGroupForDisease(syms, weights);
    let score = 0;
    const matched = [];
    for (const sym of effectiveSyms) {
      score += weights[sym];
      matched.push(sym);
    }

    // Sudden death tie-break: Anthrax outscores BQ when died is present in mammals
    if (disease === 'Anthrax (Sudden Death — Zoonotic Risk)' && syms.includes('died')) {
      score += 0.25;
    }

    if (score > 0 && diseaseMatchesClimateList(disease, commonDiseases)) {
      score *= 1.2;
    }

    scores[disease] = score;
    matchedMap[disease] = matched;
  }

  const sorted = Object.entries(scores)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);

  const topScore = sorted.length > 0 ? sorted[0][1] : 0;
  const diseasePrediction = sorted.length > 0 ? sorted[0][0] : 'Non-specific Syndromic Illness';

  const topList = sorted.length > 0 ? sorted.slice(0, 3) : [[diseasePrediction, 0.1]];
  const totalScore = topList.reduce((acc, [, s]) => acc + Math.max(s, 0.05), 0);
  const topDifferentials = topList.map(([disease, score]) => {
    const prob = Number((Math.max(score, 0.05) / totalScore).toFixed(4));
    return {
      disease,
      name: disease,
      score: Number(score.toFixed(2)),
      probability: prob,
      confidence: prob,
      matchedSymptoms: matchedMap[disease] || [],
    };
  });
  const probSum = topDifferentials.reduce((acc, d) => acc + d.probability, 0);
  if (topDifferentials.length > 0) {
    topDifferentials[0].probability = Number((topDifferentials[0].probability + (1.0 - probSum)).toFixed(4));
    topDifferentials[0].confidence = topDifferentials[0].probability;
  }

  // Risk level determination (red-flag invariant NEVER downgraded by climate or duration)
  let riskLevel;
  if (redFlag || topScore >= 2.4) {
    riskLevel = 'critical';
  } else if (topScore >= 1.4) {
    riskLevel = 'high';
  } else if (topScore >= 0.75) {
    riskLevel = 'moderate';
  } else {
    riskLevel = 'low';
  }

  if (duration === 'more_than_week' && riskLevel === 'low') riskLevel = 'moderate';
  if (redFlag) riskLevel = 'critical';

  const vetRequired = riskLevel === 'high' || riskLevel === 'critical';

  const precautions = [];
  if (riskLevel === 'critical') {
    precautions.push('Isolate the animal immediately — quarantine the entire shed');
    precautions.push('Do NOT sell, slaughter, or move any animal from the premises');
    precautions.push('Contact a veterinarian or emergency helpline immediately');
  } else if (riskLevel === 'high') {
    precautions.push('Isolate the animal from the herd immediately');
    precautions.push('Consult a registered veterinarian today');
    precautions.push('Do not move the animal to markets or common grazing');
  } else if (riskLevel === 'moderate') {
    precautions.push('Monitor temperature, feed intake, and hydration for 24 hours');
    precautions.push('Provide clean drinking water and shade');
    precautions.push('Contact a veterinarian if symptoms persist or worsen');
  } else {
    precautions.push('Monitor the animal closely for 24–48 hours');
    precautions.push('Ensure fresh water, shade, and clean bedding');
  }

  if (NOTIFIABLE.has(diseasePrediction)) {
    precautions.push('Report immediately to State Animal Husbandry Department — Notifiable Disease');
  }
  if (ZOONOTIC.has(diseasePrediction)) {
    precautions.push('Zoonotic risk — wear gloves, mask, and protective PPE when handling');
  }
  if ((pregnant || syms.includes('pregnant')) && species !== 'poultry') {
    precautions.push('Pregnant animal — avoid stressful restraint or abortion-inducing drugs');
  }
  if (plausibilityWarning) {
    precautions.push(plausibilityWarning);
  }

  // Climate fit & agro-climatic zone metadata (matches NADRES export & E2E contract)
  let caseClimateFit = 'unknown_offline';
  let agroClimaticZone = climateRegime || 'unclassified';
  let climateProvenance = 'Local syndromic triage without live weather observations';

  if (regimeObj) {
    agroClimaticZone = regimeObj.id || regimeObj.regime || 'unclassified';
    caseClimateFit = diseaseMatchesClimateList(diseasePrediction, commonDiseases)
      ? 'endemic_seasonal'
      : 'climate_anomaly_critical';
    climateProvenance =
      liveOrCachedWeather?.source === 'open_meteo_live'
        ? 'Open-Meteo live + AgroClimatic/v2'
        : 'Open-Meteo cached + AgroClimatic/v2';
  } else if (commonDiseases.length > 0 && sorted.length > 0) {
    caseClimateFit = diseaseMatchesClimateList(diseasePrediction, commonDiseases)
      ? 'endemic_seasonal'
      : 'climate_anomaly_critical';
    climateProvenance = 'AgroClimatic baseline';
  } else if (hasCoords) {
    agroClimaticZone = numLat < 15 ? 'tropical' : numLat > 25 ? 'sub_tropical' : 'semi_arid';
  }

  let escalationReason = null;
  if (redFlag) {
    const flags = syms.filter((s) => RED_FLAG_SYMPTOMS.includes(s));
    escalationReason = `Red-flag symptom(s) detected: ${flags.join(', ')}`;
  } else if (riskLevel === 'critical') {
    escalationReason = `High syndromic likelihood score (${topScore.toFixed(2)}) for ${diseasePrediction}`;
  }

  const confidence = topDifferentials.length > 0 ? topDifferentials[0].probability : 0.5;
  const severityScore =
    riskLevel === 'critical' ? 95 : riskLevel === 'high' ? 75 : riskLevel === 'moderate' ? 50 : 25;

  const result = {
    riskLevel,
    risk: riskLevel,
    diseasePrediction,
    topDifferentials,
    top3Differentials: topDifferentials,
    confidence,
    severityScore,
    extractedTokens,
    vetRequired,
    notifiableFlag: NOTIFIABLE.has(diseasePrediction),
    precautions,
    climateFit: caseClimateFit,
    escalationReason,
    climateContext: {
      caseClimateFit,
      climateFit: caseClimateFit,
      agroClimaticZone,
      thi: liveOrCachedWeather?.thi ?? null,
      provenance: climateProvenance,
    },
    provenance: {
      mode: 'local_model',
      engine: 'BayesianTriage/v2',
      disclaimer: 'Provisional syndromic triage only — consult a registered veterinarian.',
    },
  };

  if (plausibilityWarning) {
    result.plausibilityWarning = plausibilityWarning;
  }

  return result;
}

let ACTIVE_WEIGHTS = DISEASE_WEIGHTS;

function loadCalibratedWeights(customWeightsOrPath) {
  try {
    if (customWeightsOrPath && typeof customWeightsOrPath === 'object') {
      ACTIVE_WEIGHTS = customWeightsOrPath;
      return true;
    }
    const calPath = path.resolve(
      typeof customWeightsOrPath === 'string'
        ? customWeightsOrPath
        : path.join(__dirname, '..', 'data', 'triage_calibration.json')
    );
    if (!fs.existsSync(calPath)) {
      ACTIVE_WEIGHTS = DISEASE_WEIGHTS;
      return false;
    }
    const parsed = JSON.parse(fs.readFileSync(calPath, 'utf8'));
    if (parsed && parsed.weights && typeof parsed.weights === 'object') {
      ACTIVE_WEIGHTS = parsed.weights;
      return true;
    }
  } catch {
    ACTIVE_WEIGHTS = DISEASE_WEIGHTS;
  }
  return false;
}

loadCalibratedWeights();

module.exports = { assessRisk, DISEASE_WEIGHTS, loadCalibratedWeights };
