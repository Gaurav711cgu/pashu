'use strict';
/**
 * ai/nlpSymptomParser.js
 * Multilingual symptom and species parser for livestock health reports.
 * Supports English, Hindi, Marathi, Punjabi, Bengali, Odia.
 */

const SPECIES_MAP = {
  cow: ['cow', 'gaay', 'gai', 'गाय', 'ਗਾਂ', 'गाई', 'গাই', 'ଗାଈ'],
  buffalo: ['buffalo', 'bhains', 'भैंस', 'म्हैस', 'म्हशी', 'ভैস', 'ਮੱਝ', 'ମଇଁଷି'],
  goat: ['goat', 'bakri', 'बकरी', 'बकरा', 'ছাগল', 'ਬੱਕਰੀ', 'ଛେଳି'],
  sheep: ['sheep', 'भेड़', 'मेंढी', 'ভেড়া', 'ਭੇਡ', 'ମେଣ୍ଢା'],
  pig: ['pig', 'सूअर', 'डुक्कर', 'শূকর', 'ਸੂਰ', 'ଘୁଷୁରି'],
  poultry: ['poultry', 'chicken', 'hen', 'मुर्गी', 'कोंबडी', 'মুরগি', 'ਮੁਰਗੀ', 'କୁକୁଡ଼ା'],
};

const SYMPTOM_MAP = {
  fever: ['fever', 'bukhar', 'jwar', 'बुखार', 'ताप', 'ਬੁਖਾਰ', 'জ্বর', 'ਜਰ', 'জর', 'ଜ୍ୱର'],
  not_eating: ['not eating', 'खाना नहीं', 'चारा नहीं', 'खात नाही', 'ਖਾਣਾ ਨਹੀਂ'],
  diarrhea: ['diarrhea', 'diarrhoea', 'dast', 'दस्त', 'अतिसार', 'ਦਸਤ', 'পাতলা পায়খানা'],
  coughing: ['cough', 'coughing', 'khansi', 'खांसी', 'खाँसी', 'खोकला', 'ਖੰਘ', 'কাশি', 'କାଶ'],
  limping: ['limp', 'limping', 'लंगड़ाना', 'लंगडणे', 'ਲੜਖੜਾਉਣਾ'],
  died: ['died', 'dead', 'मर गया', 'मृत्यु', 'मेला', 'ਮਰ ਗਿਆ', 'মরে গেছে'],
  bleeding: ['bleeding', 'blood', 'खून', 'रक्त', 'ਖੂਨ', 'রক্ত'],
  swollen_udder: ['swollen udder', 'udder swollen', 'hot udder', 'थन सूजन', 'कास सूज', 'थान सूजा'],
  nasal_discharge: ['nasal discharge', 'runny nose', 'नाक से पानी', 'नाकातून पाणी', 'ਨੱਕ ਵਿੱਚੋਂ ਪਾਣੀ'],
  abortion: ['abortion', 'miscarriage', 'गर्भपात', 'ਗਰਭਪਾਤ', 'গর্ভপাত'],
  weight_loss: ['weight loss', 'thin', 'वजन कम', 'दुबला', 'ਭਾਰ ਘੱਟ', 'ওজন কমা'],
  weakness: ['weak', 'weakness', 'कमजोर', 'अशक्त', 'ਕਮਜ਼ੋਰ', 'দুর্বল'],
  skin_nodules: ['skin nodule', 'nodule', 'lump', 'गांठ', 'गाठ', 'ਗੰਢ', 'গিঁট'],
  salivation: ['saliva', 'drooling', 'salivation', 'लार', 'लाळ', 'लाळ गळणे', 'ਲਾਰ'],
  blisters_mouth: ['blister', 'blisters', 'mouth blister', 'छाले', 'मुंह में छाले', 'तोंडातील फोड', 'ঘা', 'ਛਾਲੇ'],
  mouth_blisters: ['blister', 'blisters', 'mouth blister', 'छाले', 'मुंह में छाले', 'तोंडातील फोड', 'ঘা', 'ਛਾਲੇ'],
  skin_lumps: ['skin lump', 'skin lumps', 'nodule', 'lump', 'गांठ', 'गाठ', 'ਲੰਪੀ', 'ਗੰਢ'],
  less_milk: ['less milk', 'milk reduced', 'दूध कम', 'दुध कमी', 'दूध घट', 'ਦੁੱਧ ਘੱਟ'],
  breathing_problem: ['breathing problem', 'difficulty breathing', 'सांस की तकलीफ', 'दम घुटना'],
  cannot_walk: ['cannot walk', 'not walking', 'चल नहीं सकता', 'चालता नाही'],
  swelling_body: ['swelling', 'swollen', 'सूजन', 'सूज', 'ਸੋਜ'],
  pale_gums: ['pale gums', 'white gums', 'पीले मसूड़े'],
  milk_changes: ['milk change', 'blood in milk', 'दूध में बदलाव', 'दुधात बदल'],
};

const EMERGENCY_WORDS = ['emergency', 'आपातकाल', 'ଜରୁରୀ'];

function hasKeyword(text, keyword) {
  if (!/^[\x00-\x7f]+$/.test(keyword)) return text.includes(keyword);
  return (` ${text.replace(/[^a-z0-9]+/g, ' ')} `).includes(` ${keyword} `);
}

function parseInput(text) {
  const lower = typeof text === 'string' ? text.toLowerCase().normalize('NFC') : '';

  // Detect species
  let species = null;
  for (const [sp, keywords] of Object.entries(SPECIES_MAP)) {
    if (keywords.some((kw) => hasKeyword(lower, kw))) {
      species = sp;
      break;
    }
  }

  // Detect symptoms
  const symptoms = [];
  for (const [sym, keywords] of Object.entries(SYMPTOM_MAP)) {
    if (keywords.some((kw) => hasKeyword(lower, kw))) {
      symptoms.push(sym);
    }
  }

  // Detect intent
  const intent = symptoms.length || EMERGENCY_WORDS.some((word) => hasKeyword(lower, word))
    ? 'report_sick_animal' : 'climate_advice';

  // Extract duration
  const durMatch = lower.match(/(\d+)\s*(day|din|दिन|ਦਿਨ|দিন|ଦିନ)/i);
  const days = durMatch ? Number(durMatch[1]) : /yesterday|कल से|कालपासून|ଗତକାଲି/.test(lower) ? 2 : 1;
  const duration = days > 7 ? 'more_than_week' : days > 3 ? 'more_than_3_days' : days > 1 ? '2_3_days' : 'today';
  const confidence = [species, symptoms.length].filter(Boolean).length / 2;
  return {
    valid: true,
    species, animalType: species, symptoms, extractedTokens: symptoms, intent, duration, confidence,
    provenance: { mode: 'local_model', engine: 'Multilingual keyword matching' },
  };
}

module.exports = { parseInput };
