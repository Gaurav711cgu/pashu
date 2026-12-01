/**
 * Seed deterministic demo data: 5 farmers, 5 vets, 15 disease cases around Odisha villages.
 * Run: node seed.js --demo [--force]
 */
const fs = require('fs');
const path = require('path');
const {
  loadEnvSafe,
  resolveDbPath,
  initStore,
  saveSync,
  isServerRunning,
} = require('./lib/store');
const { hashPassword } = require('./lib/security');
const { safeSet } = require('./lib/validators');

let aiAssessRisk = null;
try {
  const ai = require('./ai');
  if (ai && typeof ai.assessRisk === 'function') {
    aiAssessRisk = ai.assessRisk;
  }
} catch {
  aiAssessRisk = null;
}

const BASE_TS_MS = Date.parse('2026-01-15T09:00:00.000Z');
const BASE_ISO = new Date(BASE_TS_MS).toISOString();

function fallbackAssessRisk(symptoms, duration) {
  const severe = ['bleeding', 'cannot_walk', 'breathing_problem', 'died'];
  const moderate = ['fever', 'diarrhea', 'vomiting', 'not_eating'];
  let level = 0;
  if (symptoms.includes('died')) level = 3;
  else {
    const sCount = symptoms.filter((s) => severe.includes(s)).length;
    const mCount = symptoms.filter((s) => moderate.includes(s)).length;
    if (sCount >= 2) level = 3;
    else if (sCount === 1 || mCount >= 2) level = 2;
    else if (mCount === 1) level = 1;
  }
  if (duration === 'more_than_week' && level < 3) level += 1;
  const levels = ['low', 'moderate', 'high', 'critical'];
  const riskLevel = levels[Math.min(level, 3)];
  return {
    riskLevel,
    diseasePrediction: symptoms.includes('died')
      ? 'Anthrax'
      : symptoms.includes('fever') && symptoms.includes('breathing_problem')
      ? 'HS'
      : symptoms.includes('diarrhea')
      ? 'Fasciolosis'
      : symptoms.includes('less_milk')
      ? 'Mastitis'
      : 'Non-specific illness',
    vetRequired: level >= 2,
    precautions: ['Isolate the animal immediately', 'Contact a veterinarian', 'Avoid moving the animal'],
    climateFit: 'unknown',
    climateContext: { caseClimateFit: 'unknown_offline', provenance: 'Local triage without weather observations' },
    provenance: { mode: 'bayesian_local', engine: 'FallbackTriage/v1', disclaimer: 'Clinical decision-support aid.' },
  };
}

function isoOffsetDays(daysAgo, hoursOffset = 0) {
  return new Date(BASE_TS_MS - daysAgo * 86400000 + hoursOffset * 3600000).toISOString();
}

async function main() {
  loadEnvSafe();

  const flags = process.argv.slice(2);
  const hasDemo = flags.includes('--demo');
  const hasForce = flags.includes('--force');

  if (!hasDemo) {
    console.error('Refusing to seed without --demo flag. Usage: node seed.js --demo [--force]');
    process.exit(1);
  }

  const mode = 'demo';
  const dbPath = resolveDbPath({ mode });

  if (path.basename(dbPath) === 'db.json') {
    console.error('Refusing to overwrite live database (db.json).');
    process.exit(1);
  }

  if (fs.existsSync(dbPath)) {
    let existing = null;
    try {
      existing = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    } catch {
      existing = null;
    }
    if (existing?.meta?.mode === 'live') {
      console.error('Refusing to overwrite a live-mode database.');
      process.exit(1);
    }
    if (!hasForce && existing) {
      const hasData =
        Object.keys(existing.users || {}).length > 0 ||
        Object.keys(existing.admins || {}).length > 0 ||
        (existing.reports || []).length > 0 ||
        (existing.vets || []).length > 0 ||
        (existing.facilities || []).length > 0 ||
        (existing.alerts || []).length > 0;
      if (hasData) {
        console.error('Existing demo database is non-empty. Pass --force to reset it.');
        process.exit(1);
      }
    }
  }

  if (isServerRunning(dbPath).running) {
    console.error('Stop the demo server before resetting its database.');
    process.exit(1);
  }

  const db = initStore({ mode, registerSignals: false });
  db.meta = { mode: 'demo', schemaVersion: 2, createdAt: BASE_ISO };
  db.users = Object.create(null);
  db.admins = Object.create(null);
  db.sessions = Object.create(null);
  db.otps = Object.create(null);
  db.animals = [];
  db.reports = [];
  db.vets = [];
  db.facilities = [];
  db.notifications = [];
  db.alerts = [];
  db.auditLog = [];
  db.securityEvents = [];

  const villages = [
    { name: 'Balianta', district: 'Khordha', lat: 20.191, lng: 85.716 },
    { name: 'Tangi', district: 'Khordha', lat: 20.088, lng: 85.649 },
    { name: 'Jatni', district: 'Khordha', lat: 20.164, lng: 85.706 },
    { name: 'Begunia', district: 'Khordha', lat: 20.407, lng: 85.489 },
    { name: 'Bolagarh', district: 'Khordha', lat: 20.35, lng: 85.32 },
    { name: 'Chandaka', district: 'Khordha', lat: 20.36, lng: 85.75 },
  ];

  const farmers = [
    { name: 'Suresh Nayak', phone: '9861100001' },
    { name: 'Ramesh Behera', phone: '9861100002' },
    { name: 'Laxmi Pradhan', phone: '9861100003' },
    { name: 'Bijay Sahoo', phone: '9861100004' },
    { name: 'Anita Jena', phone: '9861100005' },
  ];

  const vets = [
    { name: 'Dr. Priya Mohapatra', phone: '9861200001', spec: 'Large Animal Medicine' },
    { name: 'Dr. Ashok Panda', phone: '9861200002', spec: 'Epidemiology & Surveillance' },
    { name: 'Dr. Kavita Rout', phone: '9861200003', spec: 'Poultry & Small Ruminants' },
    { name: 'Dr. Bibhuti Swain', phone: '9861200004', spec: 'General Veterinary' },
    { name: 'Dr. Snigdha Das', phone: '9861200005', spec: 'Surgery & Emergency Care' },
  ];

  const demoUserPasswordHash = await hashPassword('DemoPass@123');

  farmers.forEach((f, idx) => {
    const id = `user_farmer_${idx + 1}`;
    const v = villages[idx % villages.length];
    safeSet(db.users, f.phone, {
      id,
      name: f.name,
      phone: f.phone,
      role: 'farmer',
      passwordHash: demoUserPasswordHash,
      totpEnabled: false,
      totpSecret: null,
      location: { lat: v.lat, lng: v.lng },
      createdAt: BASE_ISO,
      disabled: false,
    });
  });

  const qualifications = [
    'BVSc & AH',
    'BVSc & AH, MVSc',
    'BVSc & AH',
    'BVSc & AH, PhD (Vet. Medicine)',
    'BVSc & AH, MVSc (Surgery)',
  ];
  const licenseNos = ['OD-VET-11423', 'OD-VET-09871', 'OD-VET-20456', 'OD-VET-15320', 'OD-VET-30987'];
  const clinics = [
    'Balianta Govt. Veterinary Hospital',
    'Tangi Community Vet Clinic',
    'Jatni Poultry & Livestock Centre',
    'Bhubaneswar Animal Health Clinic (Private)',
    'Chandaka Wildlife & Livestock Care',
  ];
  const govOrPrivate = ['government', 'government', 'government', 'private', 'private'];
  const verificationStatuses = ['verified', 'verified', 'verified', 'pending', 'pending'];

  vets.forEach((v, i) => {
    const userId = `user_vet_${i + 1}`;
    const user = {
      id: userId,
      name: v.name,
      phone: v.phone,
      role: 'vet',
      passwordHash: demoUserPasswordHash,
      totpEnabled: false,
      totpSecret: null,
      createdAt: BASE_ISO,
      disabled: false,
    };
    safeSet(db.users, v.phone, user);
    const village = villages[i % villages.length];
    db.vets.push({
      id: `vet_${i + 1}`,
      userId,
      name: v.name,
      phone: v.phone,
      specialization: v.spec,
      qualification: qualifications[i],
      licenseNumber: licenseNos[i],
      clinic: clinics[i],
      govOrPrivate: govOrPrivate[i],
      address: `${clinics[i]}, ${village.name}, Khordha, Odisha`,
      lat: Number((village.lat + (i - 2) * 0.004).toFixed(4)),
      lng: Number((village.lng + (i - 2) * 0.004).toFixed(4)),
      availability: i === 3 ? 'busy' : 'available',
      verificationStatus: verificationStatuses[i],
      createdAt: BASE_ISO,
    });
  });

  db.facilities = [
    { id: 'fac_1', name: 'Balianta Govt. Veterinary Hospital', type: 'government', address: 'Balianta, Khordha, Odisha', lat: 20.191, lng: 85.716, phone: '9861200001', createdAt: BASE_ISO },
    { id: 'fac_2', name: 'Tangi Community Vet Clinic', type: 'government', address: 'Tangi, Khordha, Odisha', lat: 20.088, lng: 85.649, phone: '9861200002', createdAt: BASE_ISO },
    { id: 'fac_3', name: 'District Veterinary Office, Khordha', type: 'government', address: 'Khordha Town, Odisha', lat: 20.183, lng: 85.616, phone: '9861200099', createdAt: BASE_ISO },
    { id: 'fac_4', name: 'Bhubaneswar Animal Health Clinic', type: 'private', address: 'Chandaka Road, Bhubaneswar, Odisha', lat: 20.36, lng: 85.75, phone: '9861200004', createdAt: BASE_ISO },
    { id: 'fac_5', name: 'Jatni Poultry & Livestock Centre', type: 'private', address: 'Jatni, Khordha, Odisha', lat: 20.164, lng: 85.706, phone: '9861200003', createdAt: BASE_ISO },
  ];

  const symptomSets = [
    ['fever', 'not_eating'],
    ['fever', 'not_eating', 'breathing_problem'],
    ['diarrhea', 'vomiting'],
    ['less_milk', 'fever'],
    ['cannot_walk'],
    ['bleeding'],
    ['died'],
    ['fever'],
    ['not_eating'],
    ['diarrhea'],
  ];
  const animals = ['cow', 'buffalo', 'goat', 'sheep', 'pig', 'poultry'];
  const durations = ['today', '2_3_days', 'more_than_3_days', 'more_than_week'];
  const statuses = ['new', 'new', 'under_review', 'vet_assigned', 'visited', 'resolved'];
  const verifiedVets = db.vets.filter((v) => v.verificationStatus === 'verified');

  for (let i = 0; i < 15; i++) {
    const farmer = farmers[i % farmers.length];
    const farmerUser = db.users[farmer.phone];
    const village = i < 6 ? villages[i % 2] : villages[i % villages.length];
    const animalType = animals[i % animals.length];
    // Avoid implausible lactation symptoms on poultry in seeded demo cases
    let symptoms = symptomSets[i % symptomSets.length];
    if (animalType === 'poultry' && symptoms.includes('less_milk')) {
      symptoms = ['fever', 'not_eating'];
    }
    const duration = durations[i % durations.length];
    const lat = Number((village.lat + ((i % 5) - 2) * 0.003).toFixed(4));
    const lng = Number((village.lng + ((i % 7) - 3) * 0.003).toFixed(4));

    const risk = aiAssessRisk
      ? aiAssessRisk(symptoms, duration, { animalType, lat, lng })
      : fallbackAssessRisk(symptoms, duration);

    const status = statuses[i % statuses.length];
    const daysAgo = i % 10;
    const reportedAt = isoOffsetDays(daysAgo, 0);

    const statusHistory = [{ status: 'new', at: reportedAt, by: farmerUser.name }];
    let assignedVetId = null;
    let assignedVetName = null;
    const assignedVet = verifiedVets[i % verifiedVets.length];

    if (status === 'under_review') {
      statusHistory.push({ status: 'under_review', at: isoOffsetDays(daysAgo, 1), by: assignedVet.name });
    } else if (status === 'vet_assigned') {
      assignedVetId = assignedVet.id;
      assignedVetName = assignedVet.name;
      statusHistory.push({ status: 'vet_assigned', at: isoOffsetDays(daysAgo, 1), by: assignedVet.name });
    } else if (status === 'visited') {
      assignedVetId = assignedVet.id;
      assignedVetName = assignedVet.name;
      statusHistory.push({ status: 'vet_assigned', at: isoOffsetDays(daysAgo, 1), by: assignedVet.name });
      statusHistory.push({ status: 'visited', at: isoOffsetDays(daysAgo, 3), by: assignedVet.name });
    } else if (status === 'resolved') {
      assignedVetId = assignedVet.id;
      assignedVetName = assignedVet.name;
      statusHistory.push({ status: 'vet_assigned', at: isoOffsetDays(daysAgo, 1), by: assignedVet.name });
      statusHistory.push({ status: 'visited', at: isoOffsetDays(daysAgo, 3), by: assignedVet.name });
      statusHistory.push({ status: 'resolved', at: isoOffsetDays(daysAgo, 5), by: assignedVet.name });
    }

    db.reports.push({
      id: `rep_${i + 1}`,
      farmerId: farmerUser.id,
      farmerName: farmerUser.name,
      farmerPhone: farmerUser.phone,
      animalId: null,
      animalType,
      pregnant: false,
      symptoms,
      otherSymptomText: '',
      duration,
      photoUrl: null,
      photoData: null,
      lat,
      lng,
      village: village.name,
      district: village.district,
      state: 'Odisha',
      geocodeStatus: 'geocoded',
      riskLevel: risk.riskLevel,
      diseasePrediction: risk.diseasePrediction,
      vetRequired: risk.vetRequired,
      precautions: risk.precautions,
      aiTriage: risk,
      climateContext: {
        ...(risk.climateContext || {}),
        agroClimaticZone: 'humid',
        climateFit: risk.climateFit || 'unknown',
        caseClimateFit: risk.climateContext?.caseClimateFit || 'unknown_offline',
        provenance: risk.climateContext?.provenance || 'OpenMeteo+AgroClimatic/v1',
      },
      status,
      assignedVetId,
      assignedVetName,
      statusHistory,
      reportedAt,
    });
  }

  db.alerts.push({
    id: 'alert_1',
    title: 'FMD Risk Alert — Khordha District',
    disease: 'Foot & Mouth Disease (FMD)',
    area: 'Balianta, Tangi and surrounding villages',
    symptoms: ['Fever', 'Blisters on mouth/hooves', 'Not eating', 'Lameness'],
    precautions: [
      'Isolate new/sick animals for 21 days',
      'Disinfect footwear and vehicle tyres entering the farm',
      'Report any suspected case immediately',
    ],
    avoid: [
      'Do not move animals to markets/fairs',
      'Do not share water troughs between herds',
      'Do not delay reporting symptoms',
    ],
    title_i18n: {
      en: 'FMD Risk Alert — Khordha District',
      hi: 'खुरपका-मुँहपका (FMD) जोखिम चेतावनी — खुर्दा जिला',
      or: 'ଏଫ୍.ଏମ୍.ଡି (FMD) ବିପଦ ସତର୍କତା — ଖୋର୍ଦ୍ଧା ଜିଲ୍ଲା',
      mr: 'लाळ्या खुरकूत (FMD) धोका इशारा — खुर्दा जिल्हा',
    },
    precautions_i18n: {
      en: [
        'Isolate new/sick animals for 21 days',
        'Disinfect footwear and vehicle tyres entering the farm',
        'Report any suspected case immediately',
      ],
      hi: [
        'नए या बीमार पशुओं को 21 दिनों तक अलग रखें',
        'फार्म में प्रवेश करने वाले जूतों और वाहनों के पहियों को कीटाणुरहित करें',
        'किसी भी संदिग्ध मामले की तुरंत रिपोर्ट करें',
      ],
      or: [
        'ନୂଆ କିମ୍ବା ଅସୁସ୍ଥ ପଶୁଙ୍କୁ ୨୧ ଦିନ ଅଲଗା ରଖନ୍ତୁ',
        'ଫାର୍ମ ଭିତରକୁ ଆସୁଥିବା ଜୋତା ଓ ଗାଡ଼ି ଚକା ବିଶୋଧନ କରନ୍ତୁ',
        'କୌଣସି ସନ୍ଦେହଜନକ ମାମଲା ତୁରନ୍ତ ଜଣାନ୍ତୁ',
      ],
      mr: [
        'नवीन किंवा आजारी जनावरांना २१ दिवस वेगळे ठेवा',
        'गोठ्यात येणाऱ्या पादत्राणे व वाहनांच्या चाकांचे निर्जंतुकीकरण करा',
        'कोणत्याही संशयित प्रकरणाची तात्काळ नोंद करा',
      ],
    },
    avoid_i18n: {
      en: [
        'Do not move animals to markets/fairs',
        'Do not share water troughs between herds',
        'Do not delay reporting symptoms',
      ],
      hi: [
        'पशुओं को हाट या मेलों में न ले जाएं',
        'झुंडों के बीच पानी के कुंड साझा न करें',
        'लक्षणों की रिपोर्ट करने में देरी न करें',
      ],
      or: [
        'ପଶୁଙ୍କୁ ହାଟ କିମ୍ବା ମେଳାକୁ ନିଅନ୍ତୁ ନାହିଁ',
        'ଦଳଗୁଡ଼ିକ ମଧ୍ୟରେ ପାଣି ପାତ୍ର ବାଣ୍ଟନ୍ତୁ ନାହିଁ',
        'ଲକ୍ଷଣ ଜଣାଇବାରେ ବିଳମ୍ବ କରନ୍ତୁ ନାହିଁ',
      ],
      mr: [
        'जनावरांना बाजारात किंवा जत्रेत नेऊ नका',
        'कळपांमध्ये पिण्याच्या पाण्याचे हौद सामायिक करू नका',
        'लक्षणे नोंदविण्यास विलंब करू नका',
      ],
    },
    createdAt: BASE_ISO,
    createdBy: 'Dr. Ashok Panda',
  });

  const ADMIN_EMAIL = 'admin@pashumitra.local';
  const ADMIN_PASSWORD = 'Admin@12345';
  const adminPasswordHash = await hashPassword(ADMIN_PASSWORD);
  safeSet(db.admins, ADMIN_EMAIL, {
    id: 'admin_demo_1',
    name: 'Platform Admin',
    email: ADMIN_EMAIL,
    passwordHash: adminPasswordHash,
    mfaEnabled: false,
    mfaSecret: null,
    disabled: false,
    createdAt: BASE_ISO,
  });

  db.meta.demoAccounts = {
    farmer: { key: farmers[0].phone, id: db.users[farmers[0].phone].id },
    vet: { key: vets[0].phone, id: db.users[vets[0].phone].id },
    admin: { key: ADMIN_EMAIL, id: db.admins[ADMIN_EMAIL].id },
  };

  saveSync(db);
  console.log(`Seeded ${farmers.length} farmers, ${vets.length} vets (3 verified, 2 pending), ${db.reports.length} reports, ${db.facilities.length} facilities, ${db.alerts.length} alert(s).`);
  console.log('');
  console.log('Demo login (farmer/vet): OTP is shown on-screen (demo mode).');
  console.log('  Farmer demo:  9861100001 (Suresh Nayak)');
  console.log('  Vet demo:     9861200001 (Dr. Priya Mohapatra) — already verified');
  console.log('  Vet demo (pending review):  9861200004 (Dr. Bibhuti Swain)');
  console.log('');
  console.log('Demo ADMIN login — go to http://localhost:8080/admin');
  console.log(`  Email:    ${ADMIN_EMAIL}`);
  console.log(`  Password: ${ADMIN_PASSWORD}`);
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
