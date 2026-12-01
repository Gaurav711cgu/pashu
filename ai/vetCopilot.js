'use strict';
/**
 * ai/vetCopilot.js
 * Veterinary clinical decision-support copilot — action checklists,
 * pregnancy guardrails, zoonotic PPE, carcass disposal, withdrawal periods,
 * and climate context integration.
 */

const NOTIFIABLE_DISEASES = new Set([
  'Anthrax',
  'Anthrax (Sudden Death — Zoonotic Risk)',
  'FMD',
  'BQ',
  'HS',
  'PPR',
  'LSD',
  'HPAI (Avian Influenza)',
  'Newcastle Disease (Ranikhet)',
]);

const ZOONOTIC_DISEASES = new Set([
  'Brucellosis',
  'Leptospirosis',
  'Anthrax',
  'Anthrax (Sudden Death — Zoonotic Risk)',
  'HPAI (Avian Influenza)',
]);

function generateChecklist(report = {}, weatherContext = {}, animal = null) {
  const { riskLevel = 'low', diseasePrediction = 'Unknown', animalType = 'Unknown', pregnant, pregnancyStatus } = report || {};
  const symptoms = Array.isArray(report?.symptoms) ? report.symptoms : [];
  const thi = weatherContext?.thi ?? weatherContext?.current?.thi ?? null;

  const isPregnant = Boolean(
    pregnant ||
      pregnancyStatus ||
      symptoms.includes('pregnant') ||
      animal?.pregnancyStatus
  );
  const isSuddenDeathOrBleeding =
    symptoms.includes('died') ||
    symptoms.includes('bleeding') ||
    String(diseasePrediction).toLowerCase().includes('anthrax');
  const isZoonotic = ZOONOTIC_DISEASES.has(diseasePrediction) || isSuddenDeathOrBleeding;
  const isNotifiable = NOTIFIABLE_DISEASES.has(diseasePrediction);

  const actions = [];
  const warnings = [];
  const pregnancyWarnings = [];
  let climateFlag = false;
  let escalate = false;

  if (riskLevel === 'critical') {
    actions.push('IMMEDIATE: Isolate the animal and quarantine the affected shed');
    actions.push('Notify emergency veterinary helpline and District Animal Husbandry Officer');
    actions.push('Prohibit movement, sale, or slaughter of animals and products from premises');
    escalate = true;
  } else if (riskLevel === 'high') {
    actions.push('Isolate the animal from the herd immediately');
    actions.push('Perform full clinical examination and collect diagnostic samples today');
    actions.push('Restrict movement to markets or shared pastures');
  } else if (riskLevel === 'moderate') {
    actions.push('Monitor temperature, hydration, and appetite every 4–6 hours');
    actions.push('Provide clean drinking water, shade, and supportive electrolytes');
    actions.push('Re-evaluate within 24 hours if no clinical improvement');
  } else {
    actions.push('Monitor animal for 24–48 hours and maintain clean bedding and water');
  }

  const dLower = String(diseasePrediction || '').toLowerCase();
  if (dLower.includes('fmd')) {
    actions.push('Clean and disinfect oral lesions and hooves with mild antiseptic');
    warnings.push('FMD is highly contagious — disinfect boots, tools, and vehicles');
  } else if (dLower.includes('mastitis')) {
    actions.push('Perform California Mastitis Test (CMT) on all four quarters');
    actions.push('Collect aseptic milk sample for culture/sensitivity prior to intramammary therapy');
  } else if (dLower.includes('anthrax') || symptoms.includes('died')) {
    actions.push('Do NOT perform necropsy or open carcass on farm');
    actions.push('Collect peripheral blood smear cautiously ONLY if trained and wearing full PPE');
  } else if (dLower.includes('hpai') || dLower.includes('newcastle') || dLower.includes('avian')) {
    actions.push('Segregate flock immediately and collect cloacal/tracheal swabs in VTM');
    warnings.push('Strict poultry biosecurity — restrict farm entry and sanitize footwear');
  }

  if (isNotifiable) {
    warnings.push(`Notifiable disease alert (${diseasePrediction}) — report to State Animal Husbandry Department`);
  }

  const zoonoticPPE = isZoonotic
    ? [
        'Wear double disposable nitrile gloves, N95 respirator, protective goggles, and impermeable apron',
        'Disinfect boots and reusable instruments immediately with sodium hypochlorite or phenolic disinfectant',
      ]
    : [
        'Wear examination gloves, mask, and washable gumboots during clinical handling',
      ];
  warnings.push(...zoonoticPPE);

  const carcassDisposal = isSuddenDeathOrBleeding
    ? 'BIOSECURITY CRITICAL: Do NOT open, skin, or drag carcass. Cover natural orifices with disinfectant-soaked cotton and supervise deep burial (>=2 meters) with quicklime or incineration.'
    : 'If mortality occurs, follow safe deep burial with quicklime away from water sources.';
  if (isSuddenDeathOrBleeding) {
    warnings.push(carcassDisposal);
  }

  const milkWithdrawal =
    'Milk withdrawal: Withhold milk from treated or febrile animals for 72–96 hours post-antimicrobial therapy (or until clinical clearance); do not sell or feed raw milk.';
  const meatWithdrawal =
    'Meat withdrawal: Enforce mandatory 14–28 day slaughter withdrawal post-treatment; slaughter is strictly prohibited for suspected notifiable or zoonotic cases.';
  warnings.push(milkWithdrawal, meatWithdrawal);

  if (isPregnant) {
    const pw1 = 'Pregnancy guardrail: Avoid abortion-inducing drugs (prostaglandins, dexamethasone, high-dose estrogens) and stressful casting/restraint.';
    const pw2 = 'Select pregnancy-safe antimicrobials and supportive therapy only.';
    pregnancyWarnings.push(pw1, pw2);
    warnings.push(pw1);
    actions.push('Minimize physical restraint stress — pregnant animal');
  }

  if (thi !== null && thi !== undefined && Number(thi) > 80) {
    climateFlag = true;
    warnings.push(`Heat stress detected (THI ${thi} > 80) — provide shade, cooling, and electrolyte hydration`);
    actions.push('Administer oral electrolytes and mist/fan cooling');
  }

  const caseClimateFit =
    report?.climateContext?.caseClimateFit ||
    report?.climateFit ||
    (weatherContext?.agroClimaticRegime ? 'endemic_seasonal' : 'unknown_offline');

  const agroClimaticZone =
    report?.climateContext?.agroClimaticZone ||
    weatherContext?.agroClimaticRegime?.id ||
    'unclassified';

  const climateContext = {
    caseClimateFit,
    climateFit: caseClimateFit,
    thi: thi ?? null,
    agroClimaticZone,
    provenance: weatherContext?.source === 'open_meteo_live'
      ? 'Open-Meteo live + VetClinicalCopilot/v2'
      : weatherContext?.source === 'open_meteo_cached'
        ? 'Open-Meteo cached + VetClinicalCopilot/v2'
        : 'Local clinical copilot without live weather observations',
  };

  const checklist = {
    priority: riskLevel,
    disease: diseasePrediction,
    animalType,
    isPregnant,
    itemCount: actions.length + warnings.length,
    items: actions,
  };

  const confidence = symptoms.length >= 2 ? 0.92 : 0.82;

  return {
    actions,
    warnings,
    pregnancyWarnings,
    zoonoticPPE,
    carcassDisposal,
    milkWithdrawal,
    meatWithdrawal,
    climateFlag,
    escalate,
    climateContext,
    checklist,
    provenance: {
      mode: 'local_model',
      engine: 'VetClinicalCopilot/v2',
      disclaimer: 'Clinical decision-support checklist only — final diagnosis and prescription rest with the licensed veterinarian.',
    },
    confidence,
  };
}

module.exports = { generateChecklist };
