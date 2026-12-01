'use strict';
/**
 * ai/advisorySummarizer.js
 * Multilingual advisory summary and alert generator across en, hi, or, mr.
 */

const TEMPLATES = {
  en: 'ALERT: {count} cases of {disease} reported near {location} in past {days} days. Risk: {risk}. All farmers: {action}.',
  hi: 'चेतावनी: {location} के पास {days} दिनों में {count} {disease} के मामले। जोखिम: {risk}। सभी पशुपालक: {action}।',
  or: 'ସତର୍କତା: {location} ନିକଟ {days} ଦିନ ମଧ୍ୟରେ {count} {disease} ମାମଲା। ବିପଦ: {risk}। {action}',
  mr: 'इशारा: {location} जवळ {days} दिवसात {count} {disease} प्रकरणे. धोका: {risk}. {action}.',
};

const DEFAULT_ACTIONS = {
  en: 'Vaccinate your livestock immediately and isolate sick animals.',
  hi: 'अपने पशुओं को तुरंत टीका लगवाएं और बीमार पशुओं को अलग करें।',
  or: 'ଆପଣଙ୍କ ପଶୁଙ୍କୁ ତୁରନ୍ତ ଟୀକା ଦିଅନ୍ତୁ ଏବଂ ଅସୁସ୍ଥ ପଶୁଙ୍କୁ ଅଲଗା କରନ୍ତୁ।',
  mr: 'आपल्या जनावरांना तात्काळ लस द्या आणि आजारी जनावरांना वेगळे करा.',
};

const DISEASE_SPECIFIC_ADVICE = {
  FMD: {
    precautions_i18n: {
      en: [
        'Isolate animals with mouth blisters or lameness immediately',
        'Wash hooves and mouth lesions with mild antiseptic solution',
        'Vaccinate healthy livestock within 5 km ring zone',
      ],
      hi: [
        'मुंह में छाले या लंगड़ाने वाले पशुओं को तुरंत अलग करें',
        'खुरों और मुंह के घावों को हल्के एंटीसेप्टिक से धोएं',
        '5 किमी के दायरे में स्वस्थ पशुओं का टीकाकरण कराएं',
      ],
      or: [
        'ପାଟି ଘା କିମ୍ବା ଛୋଟା ପଶୁଙ୍କୁ ତୁରନ୍ତ ଅଲଗା ରଖନ୍ତୁ',
        'ଖୁରା ଓ ପାଟି ଘାକୁ ହାଲୁକା ଆଣ୍ଟିସେପ୍ଟିକରେ ଧୁଅନ୍ତୁ',
        '5 କିମି ପରିଧି ମଧ୍ୟରେ ସୁସ୍ଥ ପଶୁଙ୍କୁ ଟୀକା ଦିଅନ୍ତୁ',
      ],
      mr: [
        'तोंडातील फोड किंवा लंगडणारी जनावरे तात्काळ वेगळी करा',
        'खूर व तोंडाचे जखम सौम्य जंतुनाशकाने स्वच्छ करा',
        '5 किमी परिघातील निरोगी जनावरांचे लसीकरण करा',
      ],
    },
    avoid_i18n: {
      en: [
        'Do not take animals to cattle markets or fairs',
        'Avoid shared grazing pastures and common water troughs',
      ],
      hi: [
        'पशुओं को हाट या पशु मेले में न ले जाएं',
        'साझा चरागाह और पानी के कुंड का उपयोग न करें',
      ],
      or: [
        'ପଶୁଙ୍କୁ ହାଟ ବା ମେଳାକୁ ନିଅନ୍ତୁ ନାହିଁ',
        'ସାଧାରଣ ଚରାଭୂମି ଓ ଗୋଟିଏ ପାଣି କୁଣ୍ଡ ବ୍ୟବହାର କରନ୍ତୁ ନାହିଁ',
      ],
      mr: [
        'जनावरांना आठवडी बाजारात नेऊ नका',
        'सामूहिक कुरण आणि पाणवठ्याचा वापर टाळा',
      ],
    },
  },
  ANTHRAX: {
    precautions_i18n: {
      en: [
        'Do NOT open carcass — report sudden death immediately to vet',
        'Wear gloves and mask; keep people and scavengers away',
        'Deep burial (>=2m) with quicklime under veterinary supervision',
      ],
      hi: [
        'मृत पशु का शव न खोलें — तुरंत पशु चिकित्सक को सूचित करें',
        'दस्ताने और मास्क पहनें; लोगों व अन्य पशुओं को दूर रखें',
        'पशु चिकित्सक की देखरेख में चूने के साथ गहरे गड्ढे में दबाएं',
      ],
      or: [
        'ମୃତ ପଶୁର ଶବ ଖୋଲନ୍ତୁ ନାହିଁ — ତୁରନ୍ତ ପଶୁ ଡାକ୍ତରଙ୍କୁ ଜଣାନ୍ତୁ',
        'ଗ୍ଲୋଭସ୍ ଓ ମାସ୍କ ପିନ୍ଧନ୍ତୁ; ଲୋକଙ୍କୁ ଦୂରେଇ ରଖନ୍ତୁ',
        'ଡାକ୍ତରଙ୍କ ପରାମର୍ଶରେ ଚୂନ ସହ ଗଭୀର ଗାତରେ ପୋତିଦିଅନ୍ତୁ',
      ],
      mr: [
        'मृत जनावर कापू नका — तात्काळ पशुवैद्यांना कळवा',
        'हातमोजे व मास्क वापरा; लोकांना व इतर जनावरांना दूर ठेवा',
        'पशुवैद्यांच्या देखरेखीखाली चुन्यासह खोल खड्ड्यात पुरा',
      ],
    },
    avoid_i18n: {
      en: [
        'Never skin, butcher, or consume meat from sudden-death animals',
        'Do not drag carcasses across grazing fields or near water',
      ],
      hi: [
        'अचानक मरे पशु की खाल न उतारें और मांस का उपयोग न करें',
        'शव को चरागाह या जल स्रोतों के पास न घसीटें',
      ],
      or: [
        'ହଠାତ୍ ମରିଥିବା ପଶୁର ଚମଡ଼ା ବା ମାଂସ ବ୍ୟବହାର କରନ୍ତୁ ନାହିଁ',
        'ଶବକୁ ଜଳ ଉତ୍ସ ବା ଚରାଭୂମି ପାଖକୁ ଟାଣନ୍ତୁ ନାହିଁ',
      ],
      mr: [
        'अचानक मृत जनावराचे कातडे काढू नका किंवा मांस खाऊ नका',
        'मृतदेह पाणवठे किंवा कुरणाजवळ नेऊ नका',
      ],
    },
  },
  HPAI: {
    precautions_i18n: {
      en: [
        'Isolate sick poultry and restrict coop visitor entry',
        'Wear mask and gloves; disinfect coops and feeders daily',
        'Report sudden bird deaths to local veterinary officer',
      ],
      hi: [
        'बीमार मुर्गियों को अलग करें और बाड़े में बाहरी प्रवेश रोकें',
        'मास्क व दस्ताने पहनें; दड़बे और बर्तन रोज कीटाणुरहित करें',
        'अचानक पक्षी मृत्यु की सूचना तुरंत पशु चिकित्सक को दें',
      ],
      or: [
        'ଅସୁସ୍ଥ କୁକୁଡ଼ାଙ୍କୁ ଅଲଗା ରଖନ୍ତୁ ଏବଂ ବାହାର ଲୋକଙ୍କ ପ୍ରବେଶ ବନ୍ଦ କରନ୍ତୁ',
        'ମାସ୍କ ଓ ଗ୍ଲୋଭସ୍ ପିନ୍ଧନ୍ତୁ; ଗୁହାଳ ପ୍ରତିଦିନ ସଫା କରନ୍ତୁ',
        'ହଠାତ୍ ପକ୍ଷୀ ମୃତ୍ୟୁ ହେଲେ ତୁରନ୍ତ ପଶୁ ଡାକ୍ତରଙ୍କୁ ଜଣାନ୍ତୁ',
      ],
      mr: [
        'आजारी कोंबड्या वेगळ्या करा आणि खुराड्यात प्रवेश मर्यादित ठेवा',
        'मास्क व हातमोजे वापरा; खुराडे दररोज निर्जंतुक करा',
        'अचानक पक्षी मृत्यूची माहिती तात्काळ पशुवैद्यांना द्या',
      ],
    },
    avoid_i18n: {
      en: [
        'Do not sell sick birds or move poultry litter off farm',
        'Avoid contact with wild or migratory birds',
      ],
      hi: [
        'बीमार पक्षियों को न बेचें और खाद बाहर न ले जाएं',
        'जंगली या प्रवासी पक्षियों के संपर्क से बचें',
      ],
      or: [
        'ଅସୁସ୍ଥ ପକ୍ଷୀ ବିକ୍ରି କରନ୍ତୁ ନାହିଁ',
        'ବନ୍ୟ ପକ୍ଷୀଙ୍କ ସଂସ୍ପର୍ଶରୁ ଦୂରେଇ ରୁହନ୍ତୁ',
      ],
      mr: [
        'आजारी पक्षी विकू नका किंवा खत बाहेर नेऊ नका',
        'वन्य पक्ष्यांच्या संपर्कापासून दूर ठेवा',
      ],
    },
  },
};

function resolveDiseaseKey(disease) {
  const s = String(disease || '').toUpperCase();
  if (s.includes('FMD') || s.includes('FOOT')) return 'FMD';
  if (s.includes('ANTHRAX') || s.includes('SUDDEN DEATH')) return 'ANTHRAX';
  if (s.includes('HPAI') || s.includes('AVIAN') || s.includes('NEWCASTLE') || s.includes('RANIKHET')) return 'HPAI';
  return null;
}

function fillTemplate(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    return vars[key] !== undefined ? String(vars[key]) : `{${key}}`;
  });
}

function summarizeCluster(cluster = {}, lang = 'en') {
  const resolvedLang = TEMPLATES[lang] ? lang : 'en';
  const template = TEMPLATES[resolvedLang];
  const action = cluster.action || DEFAULT_ACTIONS[resolvedLang] || DEFAULT_ACTIONS.en;

  const vars = {
    count: cluster.count || cluster.reportCount || 1,
    disease: cluster.disease || cluster.diseaseMode || 'Unknown disease',
    location:
      cluster.location ||
      (cluster.centroid
        ? `${parseFloat(cluster.centroid.lat).toFixed(2)}°N, ${parseFloat(cluster.centroid.lng).toFixed(2)}°E`
        : 'your area'),
    days: cluster.days || 7,
    risk: cluster.risk || cluster.hazardLevel || 'moderate',
    action,
  };

  return {
    text: fillTemplate(template, vars),
    lang: resolvedLang,
    cluster: cluster.id || 'unknown',
    generatedAt: new Date().toISOString(),
  };
}

function draftMultilingualAlert(opts = {}, areaArg) {
  const isObj = opts && typeof opts === 'object' && !Array.isArray(opts);
  const rawDisease = isObj ? opts.disease ?? opts.cluster?.diseaseMode ?? opts.cluster?.disease : opts;
  const rawArea = isObj ? opts.area ?? opts.cluster?.area ?? opts.cluster?.location : areaArg;
  const d = String(rawDisease || 'Suspected Livestock Disease').trim().slice(0, 100);
  const a = String(rawArea || 'Affected Area').trim().slice(0, 100);

  const key = resolveDiseaseKey(d);
  const specific = key ? DISEASE_SPECIFIC_ADVICE[key] : null;

  const precautions_i18n = specific
    ? {
        en: [...specific.precautions_i18n.en],
        hi: [...specific.precautions_i18n.hi],
        or: [...specific.precautions_i18n.or],
        mr: [...specific.precautions_i18n.mr],
      }
    : {
        en: [
          `Isolate animals suspected of ${d}`.slice(0, 200),
          'Disinfect livestock housing and equipment daily',
          'Notify local veterinary officer for examination and vaccination',
        ],
        hi: [
          `${d} से प्रभावित पशुओं को तुरंत अलग रखें`.slice(0, 200),
          'पशुशाला और उपकरणों को प्रतिदिन कीटाणुरहित करें',
          'जांच व टीकाकरण के लिए स्थानीय पशु चिकित्सक को सूचित करें',
        ],
        or: [
          `${d} ରେ ଆକ୍ରାନ୍ତ ପଶୁଙ୍କୁ ତୁରନ୍ତ ଅଲଗା ରଖନ୍ତୁ`.slice(0, 200),
          'ଗୁହାଳ ଓ ଉପକରଣକୁ ପ୍ରତିଦିନ ବିଶୋଧନ କରନ୍ତୁ',
          'ପରୀକ୍ଷା ଓ ଟୀକାକରଣ ପାଇଁ ସ୍ଥାନୀୟ ପଶୁ ଡାକ୍ତରଙ୍କୁ ଜଣାନ୍ତୁ',
        ],
        mr: [
          `${d} ची लक्षणे असलेल्या जनावरांना तात्काळ वेगळे करा`.slice(0, 200),
          'गोठा व साधने दररोज निर्जंतुक करा',
          'तपासणी व लसीकरणासाठी स्थानिक पशुवैद्यांशी संपर्क साधा',
        ],
      };

  const avoid_i18n = specific
    ? {
        en: [...specific.avoid_i18n.en],
        hi: [...specific.avoid_i18n.hi],
        or: [...specific.avoid_i18n.or],
        mr: [...specific.avoid_i18n.mr],
      }
    : {
        en: [
          'Avoid livestock movement to animal markets or fairs',
          'Do not share water troughs or feed buckets across sheds',
        ],
        hi: [
          'पशुओं को पशु मेलों या बाजारों में न ले जाएं',
          'साझा पानी के कुंड और चारे के बर्तन का उपयोग न करें',
        ],
        or: [
          'ପଶୁଙ୍କୁ ହାଟ ବା ବଜାରକୁ ନିଅନ୍ତୁ ନାହିଁ',
          'ଗୋଟିଏ ପାଣି କୁଣ୍ଡ ବା ଖାଦ୍ୟ ପାତ୍ର ବ୍ୟବହାର କରନ୍ତୁ ନାହିଁ',
        ],
        mr: [
          'जनावरांना आठवडी बाजारात नेणे टाळा',
          'सामूहिक पाणवठ्यावर किंवा एकाच भांड्यात पाणी देऊ नका',
        ],
      };

  return {
    disease: d,
    area: a,
    title_i18n: {
      en: `Livestock Disease Alert: ${d} in ${a}`.slice(0, 200),
      hi: `पशु रोग चेतावनी: ${a} में ${d}`.slice(0, 200),
      or: `ପଶୁ ରୋଗ ସତର୍କତା: ${a} ରେ ${d}`.slice(0, 200),
      mr: `पशु रोग इशारा: ${a} मध्ये ${d}`.slice(0, 200),
    },
    disease_i18n: {
      en: d,
      hi: d,
      or: d,
      mr: d,
    },
    precautions_i18n,
    avoid_i18n,
    provenance: {
      mode: 'local_model',
      engine: 'MultilingualAdvisory/v2',
    },
  };
}

function draftAlert(diseaseOrOpts, area) {
  return draftMultilingualAlert(diseaseOrOpts, area);
}

module.exports = { summarizeCluster, draftAlert, draftMultilingualAlert };
