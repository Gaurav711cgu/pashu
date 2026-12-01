'use strict';

/**
 * Curated ICAR / DAHD / NDDB livestock husbandry knowledge snippets for
 * grounded retrieval (RAG) in Herd Care Chat without external vector DBs.
 */
const KNOWLEDGE_BASE = Object.freeze([
  {
    id: 'icar-heat-thi',
    title: 'Heat Stress & Temperature-Humidity Index (THI) Management',
    source: 'ICAR-NDRI Dairy Husbandry Advisory',
    tags: ['heat', 'summer', 'thi', 'water', 'shade', 'fan', 'sprinkler', 'cow', 'buffalo', 'milk', 'electrolyte', 'panting'],
    summary:
      'When THI exceeds 72 (alert) or 80 (danger), provide cool clean drinking water 24x7, shaded ventilated housing, foggers/sprinklers during peak afternoon hours, 30-50 g/day mineral-electrolyte mix, and shift grazing to early morning/evening.',
  },
  {
    id: 'dahd-monsoon-deworming',
    title: 'Monsoon Housing, Drainage & Parasite Control',
    source: 'DAHD Seasonal Livestock Care Manual',
    tags: ['monsoon', 'rain', 'wet', 'mud', 'bedding', 'deworm', 'worm', 'parasite', 'tick', 'fly', 'goat', 'sheep', 'cow', 'buffalo'],
    summary:
      'During monsoon, keep shed floors raised and dry with proper drainage, store dry fodder off the ground to prevent mycotoxins, control ticks/flies around sheds, and schedule veterinarian-guided pre/post-monsoon deworming.',
  },
  {
    id: 'dahd-nadcp-vaccination',
    title: 'Preventive Vaccination Schedule (FMD, HS, BQ, PPR, Brucellosis)',
    source: 'DAHD National Animal Disease Control Programme (NADCP)',
    tags: ['vaccine', 'vaccination', 'fmd', 'hs', 'bq', 'ppr', 'lsd', 'lumpy', 'schedule', 'immunity', 'prevent', 'cow', 'buffalo', 'goat', 'sheep'],
    summary:
      'Follow biannual FMD vaccination (every 6 months from 4 months of age), annual Hemorrhagic Septicemia (HS) and Black Quarter (BQ) before monsoon, and single-dose PPR vaccination in goats/sheep above 3 months.',
  },
  {
    id: 'nddb-mastitis-hygiene',
    title: 'Clean Milk Production & Mastitis Prevention',
    source: 'NDDB Dairy Animal Management Guide',
    tags: ['udder', 'milk', 'mastitis', 'milking', 'teat', 'clean', 'hygiene', 'cow', 'buffalo', 'dairy'],
    summary:
      'Wash hands and udder with clean water before milking, dry with a clean cloth, use post-milking teat dip, keep animals standing for 30 minutes after milking so teat canals close, and isolate/report any udder swelling or clots immediately.',
  },
  {
    id: 'icar-winter-calf',
    title: 'Winter Protection & Calf Colostrum Care',
    source: 'ICAR-CIRG / NDRI Winter Care Protocol',
    tags: ['winter', 'cold', 'calf', 'kid', 'lamb', 'colostrum', 'newborn', 'bedding', 'draft', 'pneumonia'],
    summary:
      'Feed newborn calves/kids colostrum within 2 hours of birth (10% of body weight). Protect sheds from cold night drafts with gunny curtains, provide dry straw bedding, and offer lukewarm drinking water during cold waves.',
  },
  {
    id: 'icar-biosecurity-quarantine',
    title: 'Biosecurity & Quarantine for New or Returning Animals',
    source: 'DAHD / ICAR Biosecurity Guidelines',
    tags: ['quarantine', 'new', 'market', 'isolate', 'biosecurity', 'disinfect', 'shed', 'outbreak', 'spread'],
    summary:
      'Quarantine newly purchased or market-returned animals for 14-21 days away from the main herd, disinfect footwear/equipment at shed entry, and never share water troughs with sick animals.',
  },
  {
    id: 'icar-poultry-goat-feed',
    title: 'Balanced Fodder, Ration & Small Ruminant / Poultry Care',
    source: 'ICAR-CIRG & CARI Husbandry Bulletin',
    tags: ['feed', 'fodder', 'ration', 'nutrition', 'goat', 'sheep', 'poultry', 'chicken', 'mineral', 'silage', 'green'],
    summary:
      'Provide a balanced ration of green fodder, dry roughage, concentrate, and mineral mixture. For goats/sheep, avoid sudden grain overload; for poultry, keep litter dry, clean drinkers daily, and maintain proper stocking density.',
  },
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function retrieveKnowledge(query, { animalType = null, season = null, thiCategory = null, limit = 3 } = {}) {
  const tokens = new Set(tokenize([query, animalType, season, thiCategory].filter(Boolean).join(' ')));
  if (tokens.size === 0) return KNOWLEDGE_BASE.slice(0, limit);

  const scored = KNOWLEDGE_BASE.map((doc) => {
    let score = 0;
    const titleLower = doc.title.toLowerCase();
    const summaryLower = doc.summary.toLowerCase();
    for (const tag of doc.tags) {
      if (tokens.has(tag)) score += 3;
    }
    for (const tok of tokens) {
      if (titleLower.includes(tok)) score += 2;
      if (summaryLower.includes(tok)) score += 1;
    }
    if (season && doc.tags.includes(String(season).toLowerCase())) score += 2;
    if ((thiCategory === 'alert' || thiCategory === 'danger' || thiCategory === 'emergency') && doc.id === 'icar-heat-thi') {
      score += 3;
    }
    return { doc, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ doc }) => ({ id: doc.id, title: doc.title, source: doc.source, summary: doc.summary }));

  return scored.length > 0
    ? scored
    : KNOWLEDGE_BASE.slice(0, Math.min(2, limit)).map((doc) => ({
        id: doc.id,
        title: doc.title,
        source: doc.source,
        summary: doc.summary,
      }));
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-6)
    .filter((item) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string' && item.text.trim())
    .map((item) => ({
      role: item.role,
      text: item.text
        .replace(/\x00/g, '')
        .replace(/<\/?farmer_input>/gi, '')
        .replace(/\[INST\]|<\|im_[^>]*\|?>/gi, '')
        .replace(/system\s*:/gi, 'system ')
        .trim()
        .slice(0, 300),
    }));
}

function buildFallbackVetSummary(rawText, nlpParsed = null, context = {}) {
  const animalType = nlpParsed?.animalType || context?.animalType || null;
  const symptoms = Array.isArray(nlpParsed?.symptoms) ? nlpParsed.symptoms : [];
  const duration = nlpParsed?.duration || null;
  const parts = [];
  parts.push(`Animal: ${animalType || 'livestock'}`);
  if (symptoms.length) parts.push(`Observed symptoms: ${symptoms.map((s) => s.replaceAll('_', ' ')).join(', ')}`);
  if (duration) parts.push(`Duration: ${duration.replaceAll('_', ' ')}`);
  const cleanRaw = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  if (cleanRaw) parts.push(`Farmer note: "${cleanRaw}"`);
  return {
    animalType,
    symptoms,
    duration,
    structuredNote: parts.join(' | '),
  };
}

module.exports = { KNOWLEDGE_BASE, retrieveKnowledge, sanitizeHistory, buildFallbackVetSummary };
