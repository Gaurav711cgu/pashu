'use strict';
/**
 * ai/triageEngine.js
 * Species-conditioned Bayesian triage engine for livestock disease assessment.
 */

// Red-flag symptoms that force 'critical' regardless of scores
const RED_FLAG_SYMPTOMS = ['died', 'bleeding', 'breathing_problem', 'cannot_walk'];

// Disease-symptom log-weight matrix
const DISEASE_WEIGHTS = {
  FMD: { fever: 0.8, blisters_mouth: 0.95, mouth_blisters: 0.95, limping: 0.85, not_eating: 0.6, salivation: 0.9, drooling: 0.85 },
  HS: { fever: 0.9, swelling_jaw: 0.95, difficulty_breathing: 0.9, breathing_problem: 0.9, died: 0.7, sudden_death: 0.95, drooling: 0.7 },
  BQ: { sudden_death: 0.9, swelling_body: 0.9, died: 0.85, limping: 0.8, cannot_walk: 0.8 },
  Anthrax: { sudden_death: 0.95, bleeding: 0.9, died: 0.9, blood_from_orifices: 0.95, bloating: 0.7, cannot_walk: 0.85 },
  Brucellosis: { abortion: 0.95, infertility: 0.9, retained_placenta: 0.9, weak_calf: 0.8 },
  Mastitis: { swollen_udder: 0.95, milk_changes: 0.9, less_milk: 0.85, fever: 0.5, not_eating: 0.4, hard_udder: 0.9 },
  PPR: { fever: 0.8, nasal_discharge: 0.9, coughing: 0.8, diarrhea: 0.75, mouth_sores: 0.85, breathing_problem: 0.75 },
  Theileriosis: { fever: 0.9, pale_gums: 0.9, weakness: 0.8, swollen_lymph: 0.85, not_eating: 0.6 },
  Fasciolosis: { weight_loss: 0.9, diarrhea: 0.7, bottle_jaw: 0.9, anemia: 0.85, weakness: 0.7 },
  JD: { chronic_diarrhea: 0.95, weight_loss: 0.9, weakness: 0.8, not_eating: 0.6, diarrhea: 0.8 },
  IBR: { fever: 0.75, nasal_discharge: 0.8, eye_discharge: 0.85, coughing: 0.7, difficulty_breathing: 0.6, breathing_problem: 0.6 },
  LSD: { skin_nodules: 0.95, skin_lumps: 0.95, fever: 0.6, nasal_discharge: 0.5, swelling_body: 0.6 },
  Ranikhet_Disease: { fever: 0.85, breathing_problem: 0.95, difficulty_breathing: 0.9, coughing: 0.8, diarrhea: 0.8, weakness: 0.7, died: 0.85 },
  Coccidiosis: { diarrhea: 0.95, bleeding: 0.9, weakness: 0.8, not_eating: 0.7, fever: 0.5 },
  Avian_Influenza: { fever: 0.95, breathing_problem: 0.95, difficulty_breathing: 0.9, died: 0.9, sudden_death: 0.95 },
};

// Species gating: null = all species; array = only these species allowed
const SPECIES_GATE = {
  FMD: ['cow', 'cattle', 'buffalo', 'goat', 'sheep', 'pig'],
  Mastitis: ['cow', 'buffalo'],
  PPR: ['goat', 'sheep'],
  BQ: ['cattle', 'buffalo', 'cow'],
  HS: ['cattle', 'buffalo', 'cow'],
  IBR: ['cattle', 'buffalo', 'cow'],
  LSD: ['cattle', 'buffalo', 'cow'],
  Theileriosis: ['cattle', 'buffalo', 'cow', 'goat', 'sheep'],
  Fasciolosis: ['cattle', 'buffalo', 'cow', 'goat', 'sheep'],
  JD: ['cattle', 'buffalo', 'cow', 'goat', 'sheep'],
  Brucellosis: ['cattle', 'buffalo', 'cow', 'goat', 'sheep', 'pig'],
  Ranikhet_Disease: ['poultry'],
  Coccidiosis: ['poultry'],
  Avian_Influenza: ['poultry'],
};

// Notifiable diseases
const NOTIFIABLE = new Set(['Anthrax', 'FMD', 'BQ', 'HS', 'PPR', 'LSD']);
// Zoonotic diseases
const ZOONOTIC = new Set(['Brucellosis', 'Leptospirosis', 'Anthrax']);

const nlpParser = require('./nlpSymptomParser');

function assessRisk(symptoms = [], duration = 'today', context = {}) {
  const syms = Array.isArray(symptoms) ? symptoms.map((s) => String(s).toLowerCase().trim()) : [];
  const { animalType, pregnant, otherSymptomText, climateRegime, agroCommonDiseases } = context;
  const species = animalType ? String(animalType).toLowerCase() : null;
  const commonDiseases = Array.isArray(agroCommonDiseases) ? agroCommonDiseases : [];

  // NLP symptom token extraction from otherSymptomText
  let extractedTokens = [];
  if (otherSymptomText && typeof otherSymptomText === 'string') {
    const parsed = nlpParser.parseInput(otherSymptomText);
    extractedTokens = parsed.symptoms || [];
    for (const s of extractedTokens) {
      if (!syms.includes(s)) syms.push(s);
    }
  }

  // Also map common symptom aliases into internal disease weight keys
  if (syms.includes('mouth_blisters') && !syms.includes('blisters_mouth')) syms.push('blisters_mouth');
  if (syms.includes('skin_lumps') && !syms.includes('skin_nodules')) syms.push('skin_nodules');
  if (syms.includes('less_milk') && !syms.includes('milk_changes')) syms.push('milk_changes');

  // CRITICAL INVARIANT — never break
  const redFlag = syms.some((s) => RED_FLAG_SYMPTOMS.includes(s));

  // Score each disease
  const scores = {};
  const matchedMap = {};

  for (const [disease, weights] of Object.entries(DISEASE_WEIGHTS)) {
    // Species gating
    const gate = SPECIES_GATE[disease];
    if (gate && species && !gate.includes(species)) {
      scores[disease] = 0;
      matchedMap[disease] = [];
      continue;
    }

    let score = 0;
    const matched = [];
    for (const sym of syms) {
      if (weights[sym] !== undefined) {
        score += weights[sym];
        matched.push(sym);
      }
    }

    // Climate bonus
    if (commonDiseases.includes(disease)) score *= 1.3;

    scores[disease] = score;
    matchedMap[disease] = matched;
  }

  // Sort diseases by score
  const sorted = Object.entries(scores)
    .sort((a, b) => b[1] - a[1])
    .filter(([, s]) => s > 0);

  const topScore = sorted.length > 0 ? sorted[0][1] : 0;
  const diseasePrediction = sorted.length > 0 ? sorted[0][0] : 'Unknown';

  // Build topDifferentials with normalized probability summing to 1.0
  const topList = sorted.length > 0 ? sorted.slice(0, 3) : [['Unknown', 0.1]];
  const totalScore = topList.reduce((acc, [, s]) => acc + Math.max(s, 0.05), 0);
  const topDifferentials = topList.map(([disease, score]) => ({
    disease,
    score: Number(score.toFixed(2)),
    probability: Number((Math.max(score, 0.05) / totalScore).toFixed(4)),
    matchedSymptoms: matchedMap[disease] || [],
  }));
  const probSum = topDifferentials.reduce((acc, d) => acc + d.probability, 0);
  if (topDifferentials.length > 0) {
    topDifferentials[0].probability = Number((topDifferentials[0].probability + (1.0 - probSum)).toFixed(4));
  }

  // Determine risk level
  let riskLevel;
  if (redFlag || topScore > 2.5) {
    riskLevel = 'critical';
  } else if (topScore > 1.5) {
    riskLevel = 'high';
  } else if (topScore > 0.8) {
    riskLevel = 'moderate';
  } else {
    riskLevel = 'low';
  }

  // INVARIANT enforcement: red flag ALWAYS = critical
  if (redFlag) riskLevel = 'critical';

  const vetRequired = ['high', 'critical'].includes(riskLevel);

  // Precautions
  const precautions = [];
  if (riskLevel === 'critical') {
    precautions.push('Isolate the animal immediately — quarantine whole shed if possible');
    precautions.push('Do NOT sell, slaughter, or move any animal from the farm');
    precautions.push('Call a veterinarian or emergency helpline immediately');
  } else if (riskLevel === 'high') {
    precautions.push('Isolate the animal from the herd immediately');
    precautions.push('Contact a veterinarian today');
    precautions.push('Do not move the animal to markets or fairs');
  } else if (riskLevel === 'moderate') {
    precautions.push('Monitor the animal closely for 24 hours');
    precautions.push('Ensure clean water and nutrition');
    precautions.push('Contact a veterinarian if symptoms worsen');
  } else {
    precautions.push('Monitor the animal for 24–48 hours');
    precautions.push('Ensure fresh water and proper nutrition');
  }

  if (NOTIFIABLE.has(diseasePrediction)) {
    precautions.push('Report immediately to State Animal Husbandry Department — Notifiable Disease');
  }
  if (ZOONOTIC.has(diseasePrediction)) {
    precautions.push('Zoonotic risk — wear gloves, mask, and PPE when handling');
  }
  if (pregnant) {
    precautions.push('Handle with extreme care — abortion risk in pregnant animals');
  }

  // Climate fit
  let climateFit = 'unknown';
  if (commonDiseases.length > 0 && diseasePrediction !== 'Unknown') {
    climateFit = commonDiseases.includes(diseasePrediction) ? 'endemic_seasonal' : 'climate_anomaly';
  }

  // Escalation reason
  let escalationReason = null;
  if (redFlag) {
    const flags = syms.filter((s) => RED_FLAG_SYMPTOMS.includes(s));
    escalationReason = `Red-flag symptom(s) detected: ${flags.join(', ')}`;
  } else if (riskLevel === 'critical') {
    escalationReason = `High confidence score (${topScore.toFixed(2)}) for ${diseasePrediction}`;
  }

  const confidence = topDifferentials.length > 0 ? topDifferentials[0].probability : 0.85;
  const severityScore = riskLevel === 'critical' ? 95 : riskLevel === 'high' ? 75 : riskLevel === 'moderate' ? 50 : 25;

  return {
    riskLevel,
    diseasePrediction,
    topDifferentials,
    top3Differentials: topDifferentials,
    confidence,
    severityScore,
    extractedTokens,
    vetRequired,
    notifiableFlag: NOTIFIABLE.has(diseasePrediction),
    precautions,
    climateFit,
    escalationReason,
    climateContext: {
      caseClimateFit: climateFit === 'endemic_seasonal' ? 'endemic_seasonal' : climateFit === 'climate_anomaly' ? 'climate_anomaly_critical' : 'unknown_offline',
      provenance: 'OpenMeteo+AgroClimatic/v1',
    },
    provenance: {
      mode: 'bayesian_local',
      engine: 'BayesianTriage/v1',
      disclaimer: 'Clinical decision-support aid. Not a substitute for professional veterinary diagnosis.',
    },
  };
}

module.exports = { assessRisk };
