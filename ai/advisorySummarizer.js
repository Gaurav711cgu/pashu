'use strict';
/**
 * ai/advisorySummarizer.js
 * Multilingual advisory summary generator for disease cluster alerts.
 */

const TEMPLATES = {
  en: 'ALERT: {count} cases of {disease} reported near {location} in past {days} days. Risk: {risk}. All farmers: {action}.',
  hi: 'चेतावनी: {location} के पास {days} दिनों में {count} {disease} के मामले। जोखिम: {risk}। सभी पशुपालक: {action}।',
  or: 'ସତର୍କତା: {location} ନିକଟ {days} ଦିନ ମଧ୍ୟରେ {count} {disease} ମାମଲା। ବିପଦ: {risk}।',
  mr: 'इशारा: {location} जवळ {days} दिवसात {count} {disease} प्रकरणे. धोका: {risk}. {action}.',
};

const DEFAULT_ACTIONS = {
  en: 'Vaccinate your livestock immediately and isolate sick animals.',
  hi: 'अपने पशुओं को तुरंत टीका लगवाएं और बीमार पशुओं को अलग करें।',
  or: 'ଆପଣଙ୍କ ପଶୁଙ୍କୁ ତୁରନ୍ତ ଟୀକା ଦିଅନ୍ତୁ ଏବଂ ଅସୁସ୍ଥ ପଶୁଙ୍କୁ ଅଲଗା କରନ୍ତୁ।',
  mr: 'आपल्या जनावरांना तात्काळ लस द्या आणि आजारी जनावरांना वेगळे करा.',
};

function fillTemplate(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    return vars[key] !== undefined ? String(vars[key]) : `{${key}}`;
  });
}

function summarizeCluster(cluster, lang = 'en') {
  const resolvedLang = TEMPLATES[lang] ? lang : 'en';
  const template = TEMPLATES[resolvedLang];
  const action = cluster.action || DEFAULT_ACTIONS[resolvedLang] || DEFAULT_ACTIONS.en;

  const vars = {
    count: cluster.count || cluster.reportCount || 1,
    disease: cluster.disease || cluster.diseaseMode || 'Unknown disease',
    location: cluster.location || (cluster.centroid
      ? `${parseFloat(cluster.centroid.lat).toFixed(2)}°N, ${parseFloat(cluster.centroid.lng).toFixed(2)}°E`
      : 'your area'),
    days: cluster.days || 7,
    risk: cluster.risk || cluster.hazardLevel || 'moderate',
    action,
  };

  const text = fillTemplate(template, vars);

  return {
    text,
    lang: resolvedLang,
    cluster: cluster.id || 'unknown',
    generatedAt: new Date().toISOString(),
  };
}

function draftAlert(disease = 'Unknown Disease', area = 'Local Area') {
  const d = String(disease);
  const a = String(area);
  return {
    title_i18n: {
      en: `Livestock Disease Alert: ${d} in ${a}`,
      hi: `पशु रोग चेतावनी: ${a} में ${d}`,
      or: `ପଶୁ ରୋଗ ସତର୍କତା: ${a} ରେ ${d}`,
      mr: `पशु रोग इशारा: ${a} मध्ये ${d}`,
    },
    precautions_i18n: {
      en: [`Isolate animals suspected of ${d}`, 'Disinfect housing facilities daily', 'Notify local veterinary officer'],
      hi: [`${d} से प्रभावित पशुओं को अलग रखें`, 'पशुशाला को प्रतिदिन कीटाणुरहित करें', 'स्थानीय पशु चिकित्सक को सूचित करें'],
      or: [`${d} ରେ ଆକ୍ରାନ୍ତ ପଶୁଙ୍କୁ ଅଲଗା ରଖନ୍ତୁ`, 'ଗୁହାଳକୁ ପ୍ରତିଦିନ ସଫା କରନ୍ତୁ', 'ସ୍ଥାନୀୟ ପଶୁ ଚିକିତ୍ସକଙ୍କୁ ଜଣାନ୍ତୁ'],
      mr: [`${d} ची लक्षणे असलेल्या जनावरांना वेगळे करा`, 'गोठा दररोज निर्जंतुक करा', 'स्थानिक पशुवैद्यकीय अधिकाऱ्यांशी संपर्क साधा'],
    },
    avoid_i18n: {
      en: ['Avoid livestock movement to animal markets', 'Do not allow common water trough access'],
      hi: ['पशुओं को पशु मेलों या बाजारों में न ले जाएं', 'साझा पानी के कुंडों का उपयोग न करें'],
      or: ['ହାଟକୁ ପଶୁ ନିଅନ୍ତୁ ନାହିଁ', 'ଗୋଟିଏ ପାତ୍ରରୁ ପାଣି ପିଇବାକୁ ଦିଅନ୍ତୁ ନାହିଁ'],
      mr: ['जनावरांना आठवडी बाजारात नेणे टाळा', 'सामूहिक पाणवठ्यावर जनावरे नेऊ नका'],
    },
  };
}

module.exports = { summarizeCluster, draftAlert };
