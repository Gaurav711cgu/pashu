'use strict';
/**
 * ai/vetCopilot.js
 * Veterinary field copilot — generates action checklists and warnings.
 */

const NOTIFIABLE_DISEASES = new Set(['Anthrax', 'FMD', 'BQ', 'HS', 'PPR', 'LSD']);
const ZOONOTIC_DISEASES = new Set(['Brucellosis', 'Leptospirosis', 'Anthrax']);

function generateChecklist(report, weatherContext = {}) {
  const { riskLevel, diseasePrediction, animalType, pregnant, symptoms } = report || {};
  const thi = weatherContext && weatherContext.thi;

  const actions = [];
  const warnings = [];
  let climateFlag = false;
  let escalate = false;

  // Core actions based on risk level
  if (riskLevel === 'critical') {
    actions.push('IMMEDIATE: Isolate the animal and quarantine the whole shed');
    actions.push('Call emergency veterinary helpline or State Animal Husbandry Department NOW');
    actions.push('Do NOT sell, slaughter, or move any animal from the farm');
    escalate = true;
  } else if (riskLevel === 'high') {
    actions.push('Isolate the animal from the rest of the herd immediately');
    actions.push('Contact a veterinarian within the next few hours');
    actions.push('Withhold milk if Mastitis is suspected');
  } else if (riskLevel === 'moderate') {
    actions.push('Monitor the animal closely every 4–6 hours');
    actions.push('Ensure access to clean water and adequate nutrition');
    actions.push('Schedule a veterinary consultation if no improvement in 24 hours');
  } else {
    actions.push('Monitor the animal for 24–48 hours');
    actions.push('Ensure clean water and nutrition');
  }

  // Disease-specific actions
  if (diseasePrediction === 'FMD') {
    actions.push('Clean and disinfect hooves with antiseptic solution');
    actions.push('Apply topical treatment to oral blisters if present');
    warnings.push('FMD is highly contagious — disinfect all equipment and footwear');
  }

  if (diseasePrediction === 'Mastitis') {
    actions.push('Perform California Mastitis Test (CMT) on all quarters');
    actions.push('Do NOT discard milk near water sources — proper disposal required');
    actions.push('Collect milk sample for bacterial culture before antibiotic treatment');
  }

  // Notifiable disease check
  if (diseasePrediction && NOTIFIABLE_DISEASES.has(diseasePrediction)) {
    warnings.push(`Report immediately to State Animal Husbandry Department — Notifiable Disease (${diseasePrediction})`);
  }

  // Zoonotic risk check
  if (diseasePrediction && ZOONOTIC_DISEASES.has(diseasePrediction)) {
    warnings.push('Zoonotic risk — wear gloves, mask, and PPE when handling this animal');
    warnings.push('Wash hands thoroughly after any contact');
  }

  // Pregnancy check
  if (pregnant || (symptoms && symptoms.includes('pregnant'))) {
    warnings.push('Pregnant animal — avoid abortion-inducing drugs like prostaglandins or dexamethasone');
    actions.push('Avoid stress, restraint, or any sudden movements with this animal');
  }

  // Zoonotic and carcass biosecurity
  warnings.push('Wear full PPE (gloves, N95 mask, gumboots) — strict biosecurity and safe carcass disposal');
  warnings.push('Observe mandatory milk and meat withdrawal periods after antimicrobial therapy');

  // Heat stress / climate check
  if (thi !== undefined && thi > 80) {
    climateFlag = true;
    warnings.push('Heat stress conditions detected (THI > 80) — ensure shade and plenty of water');
    actions.push('Provide electrolyte supplementation and mist/fan cooling if available');
  }

  // Build checklist summary
  const checklist = {
    priority: riskLevel || 'low',
    disease: diseasePrediction || 'Unknown',
    animalType: animalType || 'Unknown',
    itemCount: actions.length + warnings.length,
  };

  return {
    actions,
    warnings,
    climateFlag,
    escalate,
    checklist,
    provenance: { mode: 'clinical_decision_tree', engine: 'VetCopilot/v1' },
    confidence: 0.92,
  };
}

module.exports = { generateChecklist };
