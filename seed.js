/**
 * Seed demo data: 5 farmers, 5 vets, 15 disease cases around Odisha villages.
 * Run: node seed.js --demo
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createEmptyStore, createStore, loadEnvSafe, resolveDbPath, isServerRunning } = require('./lib/store');

loadEnvSafe();
const flags = process.argv.slice(2);
if (!flags.includes('--demo')) {
  console.error('Usage: node seed.js --demo [--force]');
  process.exit(1);
}
const mode = 'demo';
const dbPath = resolveDbPath({ mode });
if (path.basename(dbPath) === 'db.json' || (fs.existsSync(dbPath) && !flags.includes('--force'))) {
  console.error('Use a separate demo database. To reset an existing demo database, pass --force.');
  process.exit(1);
}
if (fs.existsSync(dbPath) && JSON.parse(fs.readFileSync(dbPath, 'utf8'))?.meta?.mode !== mode) {
  console.error('Refusing to reset a database without demo metadata.');
  process.exit(1);
}
if (isServerRunning(dbPath).running) {
  console.error('Stop the demo server before resetting its database.');
  process.exit(1);
}
const uid = (p) => `${p}_${crypto.randomBytes(6).toString('hex')}`;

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

const SEVERE = ['bleeding', 'cannot_walk', 'breathing_problem', 'died'];
const MODERATE = ['fever', 'diarrhea', 'vomiting', 'not_eating'];
function assessRisk(symptoms, duration) {
  let level = 0;
  if (symptoms.includes('died')) level = 3;
  else {
    const severeCount = symptoms.filter(s => SEVERE.includes(s)).length;
    const moderateCount = symptoms.filter(s => MODERATE.includes(s)).length;
    if (severeCount >= 2) level = 3;
    else if (severeCount === 1) level = 2;
    else if (moderateCount >= 2) level = 2;
    else if (moderateCount === 1) level = 1;
  }
  if (duration === 'more_than_week' && level < 3) level += 1;
  const levels = ['low', 'moderate', 'high', 'critical'];
  return levels[Math.min(level, 3)];
}

const db = createEmptyStore(mode);

const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
};

farmers.forEach(f => {
  db.users[f.phone] = { id: uid('user'), name: f.name, phone: f.phone, role: 'farmer', createdAt: new Date().toISOString(), disabled: false };
});

const qualifications = ['BVSc & AH', 'BVSc & AH, MVSc', 'BVSc & AH', 'BVSc & AH, PhD (Vet. Medicine)', 'BVSc & AH, MVSc (Surgery)'];
const licenseNos = ['OD-VET-11423', 'OD-VET-09871', 'OD-VET-20456', 'OD-VET-15320', 'OD-VET-30987'];
const clinics = ['Balianta Govt. Veterinary Hospital', 'Tangi Community Vet Clinic', 'Jatni Poultry & Livestock Centre', 'Bhubaneswar Animal Health Clinic (Private)', 'Chandaka Wildlife & Livestock Care'];
const govOrPrivate = ['government', 'government', 'government', 'private', 'private'];
// First 3 vets pre-verified, last 2 left pending so the admin dashboard has
// something to demonstrate the verification workflow with.
const verificationStatuses = ['verified', 'verified', 'verified', 'pending', 'pending'];

vets.forEach((v, i) => {
  const user = { id: uid('user'), name: v.name, phone: v.phone, role: 'vet', createdAt: new Date().toISOString(), disabled: false };
  db.users[v.phone] = user;
  const village = villages[i % villages.length];
  db.vets.push({
    id: uid('vet'), userId: user.id, name: v.name, phone: v.phone, specialization: v.spec,
    qualification: qualifications[i], licenseNumber: licenseNos[i], clinic: clinics[i],
    govOrPrivate: govOrPrivate[i], address: `${clinics[i]}, ${village.name}, Khordha, Odisha`,
    lat: village.lat, lng: village.lng,
    availability: i % 3 ? 'available' : 'busy',
    verificationStatus: verificationStatuses[i],
  });
});

// Veterinary facilities (§13/14 — separate from individual vet profiles).
db.facilities = [
  { id: uid('fac'), name: 'Balianta Govt. Veterinary Hospital', type: 'government', address: 'Balianta, Khordha, Odisha', lat: 20.191, lng: 85.716, phone: '9861200001' },
  { id: uid('fac'), name: 'Tangi Community Vet Clinic', type: 'government', address: 'Tangi, Khordha, Odisha', lat: 20.088, lng: 85.649, phone: '9861200002' },
  { id: uid('fac'), name: 'District Veterinary Office, Khordha', type: 'government', address: 'Khordha Town, Odisha', lat: 20.183, lng: 85.616, phone: '9861200099' },
  { id: uid('fac'), name: 'Bhubaneswar Animal Health Clinic', type: 'private', address: 'Chandaka Road, Bhubaneswar, Odisha', lat: 20.36, lng: 85.75, phone: '9861200004' },
  { id: uid('fac'), name: 'Jatni Poultry & Livestock Centre', type: 'private', address: 'Jatni, Khordha, Odisha', lat: 20.164, lng: 85.706, phone: '9861200003' },
];

const diseaseFor = (symptoms) => {
  if (symptoms.includes('died')) return 'Sudden death — possible anthrax/peracute infection';
  if (symptoms.includes('fever') && symptoms.includes('breathing_problem')) return 'Suspected Foot & Mouth Disease (FMD) or Hemorrhagic Septicaemia';
  if (symptoms.includes('diarrhea')) return 'Suspected gastrointestinal infection / parasitic load';
  if (symptoms.includes('less_milk')) return 'Suspected Mastitis or early infection';
  if (symptoms.includes('bleeding')) return 'Suspected internal injury or hemorrhagic disease';
  if (symptoms.includes('cannot_walk')) return 'Suspected FMD (lameness) or joint injury';
  return 'Non-specific illness — monitor closely';
};

for (let i = 0; i < 15; i++) {
  const farmer = farmers[i % farmers.length];
  const farmerUser = db.users[farmer.phone];
  // Cluster several cases near Balianta/Tangi to create a visible hotspot.
  const village = i < 6 ? villages[0] : villages[i % villages.length];
  const symptoms = symptomSets[i % symptomSets.length];
  const duration = durations[i % durations.length];
  const riskLevel = assessRisk(symptoms, duration);
  const statuses = ['new', 'new', 'under_review', 'vet_assigned', 'visited', 'resolved'];
  const status = statuses[i % statuses.length];
  const daysAgo = i % 10;
  const reportedAt = new Date(Date.now() - daysAgo * 24 * 3600 * 1000).toISOString();

  db.reports.push({
    id: uid('rep'),
    farmerId: farmerUser.id,
    farmerName: farmerUser.name,
    farmerPhone: farmerUser.phone,
    animalType: animals[i % animals.length],
    symptoms,
    duration,
    photoData: null,
    lat: village.lat + (i % 5 - 2) * 0.002,
    lng: village.lng + (i % 7 - 3) * 0.002,
    village: village.name,
    district: village.district,
    state: 'Odisha',
    riskLevel,
    diseasePrediction: diseaseFor(symptoms),
    vetRequired: riskLevel === 'high' || riskLevel === 'critical' || riskLevel === 'moderate',
    precautions: ['Isolate the animal immediately', 'Contact a veterinarian', 'Avoid moving the animal'],
    status,
    statusHistory: [{ status, at: reportedAt, by: 'Demo seed' }],
    reportedAt,
  });
}

db.alerts.push({
  id: uid('alert'),
  title: 'FMD Risk Alert — Khordha District',
  disease: 'Foot & Mouth Disease (FMD)',
  area: 'Balianta, Tangi and surrounding villages',
  symptoms: ['Fever', 'Blisters on mouth/hooves', 'Not eating', 'Lameness'],
  precautions: ['Isolate new/sick animals for 21 days', 'Disinfect footwear and vehicle tyres entering the farm', 'Report any suspected case immediately'],
  avoid: ['Do not move animals to markets/fairs', 'Do not share water troughs between herds', 'Do not delay reporting symptoms'],
  createdAt: new Date().toISOString(),
  createdBy: 'Dr. Ashok Panda',
});

// Demo ADMIN account — admin accounts are never self-registered (§39), so
// this is created directly here, and by the standalone create-admin.js for
// any additional real accounts. Password/MFA secret are printed ONCE below.
const ADMIN_EMAIL = 'admin@pashumitra.local';
const ADMIN_PASSWORD = 'Admin@12345';
const { salt, hash } = hashPassword(ADMIN_PASSWORD);
db.admins[ADMIN_EMAIL] = {
  id: uid('admin'), name: 'Platform Admin', email: ADMIN_EMAIL, salt, hash,
  mfaEnabled: false, mfaSecret: null, disabled: false, createdAt: new Date().toISOString(),
};
db.meta.demoAccounts = {
  farmer: { key: farmers[0].phone, id: db.users[farmers[0].phone].id },
  vet: { key: vets[0].phone, id: db.users[vets[0].phone].id },
  admin: { key: ADMIN_EMAIL, id: db.admins[ADMIN_EMAIL].id },
};

const store = createStore({ mode, dbFile: dbPath });
store.saveSync(db);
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
console.log('  MFA is OFF for this demo account. Run node create-admin.js to make a');
console.log('  real admin account with a generated password + MFA secret.');
