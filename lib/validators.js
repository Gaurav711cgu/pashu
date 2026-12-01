/**
 * Pure input validation, normalization, and prototype-pollution guards.
 */

const { validateTag } = require('../ai/pashuAadhaarGuard');

const ANIMAL_TYPES = Object.freeze(['cow', 'buffalo', 'goat', 'sheep', 'pig', 'poultry']);
const SYMPTOM_IDS = Object.freeze([
  'fever',
  'not_eating',
  'less_milk',
  'diarrhea',
  'vomiting',
  'bleeding',
  'cannot_walk',
  'breathing_problem',
  'pregnant',
  'died',
  'skin_lumps',
  'mouth_blisters',
  'blisters_mouth',
  'salivation',
  'swollen_udder',
  'limping',
  'skin_nodules',
  'coughing',
  'nasal_discharge',
  'abortion',
  'weight_loss',
  'weakness',
  'swelling_body',
  'pale_gums',
  'milk_changes',
  'drooling',
  'swelling_jaw',
  'difficulty_breathing',
  'sudden_death',
  'blood_from_orifices',
  'bloating',
  'infertility',
  'retained_placenta',
  'weak_calf',
  'hard_udder',
  'mouth_sores',
  'swollen_lymph',
  'bottle_jaw',
  'anemia',
  'chronic_diarrhea',
  'eye_discharge',
  'other',
]);
const DURATIONS = Object.freeze(['today', '2_3_days', 'more_than_3_days', 'more_than_week']);
const PUBLIC_ROLES = Object.freeze(['farmer', 'vet']);
const ALL_ROLES = Object.freeze(['farmer', 'vet', 'admin']);
const REPORT_STATUSES = Object.freeze(['new', 'under_review', 'vet_assigned', 'visited', 'resolved']);
const VET_VERIFICATION_STATUSES = Object.freeze(['pending', 'verified', 'rejected']);
const GOV_OR_PRIVATE = Object.freeze(['government', 'private']);
const VET_AVAILABILITY = Object.freeze(['available', 'busy', 'offline']);
const LANGUAGES = Object.freeze(['en', 'hi', 'or', 'mr']);

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

function safeKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.length > 256 || key.includes('\0')) {
    return false;
  }
  if (FORBIDDEN_KEYS.has(key)) return false;
  if (key in Object.prototype) return false;
  return true;
}

function safeGet(mapObj, key) {
  if (!mapObj || typeof mapObj !== 'object' || !safeKey(key)) return undefined;
  return Object.hasOwn(mapObj, key) ? mapObj[key] : undefined;
}

function safeSet(mapObj, key, value) {
  if (!mapObj || typeof mapObj !== 'object' || !safeKey(key)) return false;
  Object.defineProperty(mapObj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return true;
}

function safeDelete(mapObj, key) {
  if (!mapObj || typeof mapObj !== 'object' || !safeKey(key)) return false;
  if (!Object.hasOwn(mapObj, key)) return false;
  delete mapObj[key];
  return true;
}

function toSafeDict(rawObj) {
  const dict = Object.create(null);
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return dict;
  }
  for (const key of Object.keys(rawObj)) {
    if (safeKey(key)) {
      safeSet(dict, key, rawObj[key]);
    }
  }
  return dict;
}

function normalizeIndianPhone(input) {
  if (typeof input !== 'string') {
    return { ok: false, code: 'invalid_phone', error: 'Mobile number must be a string' };
  }
  const cleaned = input.trim().replace(/[\s-]+/g, '');
  if (!cleaned) {
    return { ok: false, code: 'invalid_phone', error: 'Mobile number is required' };
  }

  let local = '';
  if (cleaned.startsWith('+')) {
    if (!/^\+91\d{10}$/.test(cleaned)) {
      return {
        ok: false,
        code: 'invalid_phone',
        error: 'Invalid +91 mobile number. Expected +91 followed by 10 digits.',
      };
    }
    local = cleaned.slice(3);
  } else {
    if (!/^\d+$/.test(cleaned)) {
      return {
        ok: false,
        code: 'invalid_phone',
        error: 'Mobile number must contain only digits (or +91 prefix).',
      };
    }
    if (cleaned.length === 10) {
      local = cleaned;
    } else if (cleaned.length === 11) {
      if (!cleaned.startsWith('0')) {
        return {
          ok: false,
          code: 'invalid_phone',
          error: '11-digit mobile numbers are invalid unless prefixed with 0 (e.g. 098XXXXXXXX).',
        };
      }
      local = cleaned.slice(1);
    } else if (cleaned.length === 12) {
      if (!cleaned.startsWith('91')) {
        return {
          ok: false,
          code: 'invalid_phone',
          error: '12-digit mobile numbers must start with country code 91.',
        };
      }
      local = cleaned.slice(2);
    } else {
      return {
        ok: false,
        code: 'invalid_phone',
        error: 'Mobile number must be 10 digits (or prefixed with 0, 91, or +91).',
      };
    }
  }

  if (!/^[6-9]\d{9}$/.test(local)) {
    return {
      ok: false,
      code: 'invalid_phone',
      error: 'Indian mobile numbers must start with 6, 7, 8, or 9.',
    };
  }

  return { ok: true, phone: local, e164: `+91${local}` };
}

function normalizeEmail(input) {
  if (typeof input !== 'string') {
    return { ok: false, code: 'invalid_email', error: 'Valid email address is required' };
  }
  const email = input.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    !safeKey(email) ||
    !/^[^\s@<>]{1,64}@[^\s@<>]{1,188}\.[^\s@<>]{2,24}$/.test(email)
  ) {
    return { ok: false, code: 'invalid_email', error: 'Valid email address is required' };
  }
  return { ok: true, email };
}

function validateImageDataUrl(dataUrl, { maxBytes = 2 * 1024 * 1024, strictMagic = true } = {}) {
  if (typeof dataUrl !== 'string' || dataUrl.length === 0) {
    return { ok: false, code: 'invalid_image', error: 'Image payload must be a non-empty string' };
  }
  const lowerPrefix = dataUrl.slice(0, 40).toLowerCase();
  if (!lowerPrefix.startsWith('data:image/') || lowerPrefix.startsWith('data:image/svg')) {
    return {
      ok: false,
      code: 'invalid_image',
      error: 'Only base64-encoded JPEG, PNG, or WebP images are allowed',
    };
  }

  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\r\n\s]+)$/i);
  if (!match) {
    return {
      ok: false,
      code: 'invalid_image',
      error: 'Only base64-encoded JPEG, PNG, or WebP images are allowed',
    };
  }

  const rawMime = match[1].toLowerCase();
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const b64 = match[2].replace(/\s+/g, '');

  if (b64.length > Math.ceil((maxBytes * 4) / 3) + 64) {
    return { ok: false, code: 'image_too_large', error: 'Image exceeds 2MB limit' };
  }
  if (!b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    return { ok: false, code: 'invalid_image', error: 'Malformed base64 image data' };
  }

  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0) {
    return { ok: false, code: 'invalid_image', error: 'Empty image payload' };
  }
  if (buffer.length > maxBytes) {
    return { ok: false, code: 'image_too_large', error: 'Image exceeds 2MB limit' };
  }

  if (strictMagic) {
    let magicValid = false;
    if (mime === 'image/jpeg') {
      magicValid = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    } else if (mime === 'image/png') {
      magicValid =
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a;
    } else if (mime === 'image/webp') {
      magicValid =
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    if (!magicValid) {
      return {
        ok: false,
        code: 'invalid_image_magic',
        error: 'Image bytes do not match declared MIME type',
      };
    }
  }

  const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
  return { ok: true, mime, ext, buffer, bytes: buffer.length };
}

function validateCoordinates(lat, lng, { required = false } = {}) {
  const latAbsent = lat === undefined || lat === null || lat === '';
  const lngAbsent = lng === undefined || lng === null || lng === '';

  if (latAbsent && lngAbsent) {
    if (required) {
      return { ok: false, code: 'invalid_coordinates', error: 'Latitude and longitude are required' };
    }
    return { ok: true, lat: null, lng: null };
  }
  if (latAbsent !== lngAbsent) {
    return {
      ok: false,
      code: 'invalid_coordinates',
      error: 'Both latitude and longitude must be provided together',
    };
  }
  if (
    typeof lat === 'boolean' ||
    typeof lng === 'boolean' ||
    typeof lat === 'object' ||
    typeof lng === 'object'
  ) {
    return {
      ok: false,
      code: 'invalid_coordinates',
      error: 'Coordinates must be valid numbers within lat [-90,90], lng [-180,180]',
    };
  }

  const nLat = Number(lat);
  const nLng = Number(lng);
  if (
    !Number.isFinite(nLat) ||
    !Number.isFinite(nLng) ||
    nLat < -90 ||
    nLat > 90 ||
    nLng < -180 ||
    nLng > 180
  ) {
    return {
      ok: false,
      code: 'invalid_coordinates',
      error: 'Coordinates must be valid numbers within lat [-90,90], lng [-180,180]',
    };
  }
  return { ok: true, lat: nLat, lng: nLng };
}

function sanitizeString(val, { field = 'value', minLen = 0, maxLen = 500, required = false, allowNewlines = false } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) {
      return { ok: false, code: 'invalid_string', error: `${field} is required` };
    }
    return { ok: true, value: '' };
  }
  if (typeof val !== 'string') {
    return { ok: false, code: 'invalid_type', error: `${field} must be a string` };
  }

  let s = val.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  if (!allowNewlines) {
    s = s.replace(/[\r\n]+/g, ' ');
  }
  s = s.trim();

  if (required && s.length === 0) {
    return { ok: false, code: 'invalid_string', error: `${field} is required` };
  }
  if (s.length < minLen || s.length > maxLen) {
    return {
      ok: false,
      code: 'invalid_length',
      error: `${field} must be between ${minLen} and ${maxLen} characters`,
    };
  }
  return { ok: true, value: s };
}

function validateEnum(val, allowed, fieldName, { required = true, defaultValue } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) {
      return {
        ok: false,
        code: `invalid_${fieldName}`,
        error: `${fieldName} must be one of: ${allowed.join(', ')}`,
      };
    }
    return { ok: true, value: defaultValue };
  }
  if (typeof val !== 'string' || !allowed.includes(val)) {
    return {
      ok: false,
      code: `invalid_${fieldName}`,
      error: `${fieldName} must be one of: ${allowed.join(', ')}`,
    };
  }
  return { ok: true, value: val };
}

function validateSymptoms(arr, { required = true } = {}) {
  if (arr === undefined || arr === null) {
    if (required) {
      return { ok: false, code: 'invalid_symptoms', error: 'At least one valid symptom is required' };
    }
    return { ok: true, symptoms: [] };
  }
  if (!Array.isArray(arr) || arr.length > 20) {
    return {
      ok: false,
      code: 'invalid_symptoms',
      error: 'symptoms must be an array of at most 20 valid symptom IDs',
    };
  }
  for (const item of arr) {
    if (typeof item !== 'string' || !SYMPTOM_IDS.includes(item)) {
      return {
        ok: false,
        code: 'invalid_symptoms',
        error: `Unknown symptom: ${String(item).slice(0, 40)}`,
      };
    }
  }
  const deduped = [...new Set(arr)];
  if (required && deduped.length === 0) {
    return { ok: false, code: 'invalid_symptoms', error: 'At least one valid symptom is required' };
  }
  return { ok: true, symptoms: deduped };
}

function validateReportPayload(body, { isPhoneIn = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'invalid_body', error: 'Request body must be a JSON object' };
  }

  let farmerName = '';
  let farmerPhone = '';
  if (isPhoneIn) {
    const fn = sanitizeString(body.farmerName, { field: 'farmerName', minLen: 2, maxLen: 120, required: true });
    if (!fn.ok) return fn;
    farmerName = fn.value;
    const fp = normalizeIndianPhone(body.farmerPhone);
    if (!fp.ok) return fp;
    farmerPhone = fp.phone;
  }

  const animalRes = validateEnum(body.animalType, ANIMAL_TYPES, 'animalType', { required: true });
  if (!animalRes.ok) return animalRes;

  const symRes = validateSymptoms(body.symptoms, { required: true });
  if (!symRes.ok) return symRes;

  if (body.pregnant != null && typeof body.pregnant !== 'boolean') {
    return { ok: false, code: 'invalid_pregnant', error: 'pregnant must be a boolean' };
  }

  const durRes = validateEnum(body.duration, DURATIONS, 'duration', {
    required: false,
    defaultValue: 'today',
  });
  if (!durRes.ok) return durRes;

  const otherRes = sanitizeString(body.otherSymptomText, {
    field: 'otherSymptomText',
    maxLen: 1000,
    allowNewlines: true,
  });
  if (!otherRes.ok) return otherRes;

  const coordRes = validateCoordinates(body.lat, body.lng, { required: false });
  if (!coordRes.ok) return coordRes;

  const villageRes = sanitizeString(body.village, { field: 'village', maxLen: 100 });
  if (!villageRes.ok) return villageRes;

  const districtRes = sanitizeString(body.district, { field: 'district', maxLen: 100 });
  if (!districtRes.ok) return districtRes;

  const stateRes = sanitizeString(body.state, { field: 'state', maxLen: 100 });
  if (!stateRes.ok) return stateRes;

  let photo = null;
  if (!isPhoneIn && body.photoData !== undefined && body.photoData !== null && body.photoData !== '') {
    const imgRes = validateImageDataUrl(body.photoData);
    if (!imgRes.ok) return imgRes;
    photo = imgRes;
  }

  let pashuAadhaarTag = null;
  if (body.pashuAadhaarTag !== undefined && body.pashuAadhaarTag !== null && body.pashuAadhaarTag !== '') {
    const check = validateTag(body.pashuAadhaarTag);
    if (!check.valid) {
      return { ok: false, code: 'invalid_tag', error: check.reason };
    }
    pashuAadhaarTag = body.pashuAadhaarTag.trim();
  }

  let animalId = null;
  if (body.animalId !== undefined && body.animalId !== null && body.animalId !== '') {
    const id = sanitizeString(body.animalId, { field: 'animalId', maxLen: 64, required: true });
    if (!id.ok) return id;
    animalId = id.value;
  }

  return {
    ok: true,
    value: {
      ...(isPhoneIn ? { farmerName, farmerPhone } : {}),
      animalId,
      animalType: animalRes.value,
      symptoms: symRes.symptoms,
      pregnant: body.pregnant ?? (symRes.symptoms.includes('pregnant') ? true : null),
      duration: durRes.value,
      otherSymptomText: otherRes.value,
      lat: coordRes.lat,
      lng: coordRes.lng,
      village: villageRes.value,
      district: districtRes.value,
      state: stateRes.value,
      photo,
      pashuAadhaarTag,
    },
  };
}

function validateStringArray(arr, fieldName, maxItems = 20, maxLen = 200) {
  if (arr === undefined || arr === null) return { ok: true, value: [] };
  if (!Array.isArray(arr) || arr.length > maxItems) {
    return { ok: false, code: `invalid_${fieldName}`, error: `${fieldName} must be an array of at most ${maxItems} items` };
  }
  const out = [];
  for (const item of arr) {
    const res = sanitizeString(item, { field: fieldName, minLen: 1, maxLen, required: true });
    if (!res.ok) return res;
    out.push(res.value);
  }
  return { ok: true, value: out };
}

function validateAlertPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'invalid_body', error: 'Request body must be a JSON object' };
  }
  const title = sanitizeString(body.title, { field: 'title', minLen: 2, maxLen: 200, required: true });
  if (!title.ok) return title;
  const disease = sanitizeString(body.disease, { field: 'disease', minLen: 2, maxLen: 200, required: true });
  if (!disease.ok) return disease;
  const area = sanitizeString(body.area, { field: 'area', minLen: 2, maxLen: 200, required: true });
  if (!area.ok) return area;

  const symptoms = validateStringArray(body.symptoms, 'symptoms');
  if (!symptoms.ok) return symptoms;
  const precautions = validateStringArray(body.precautions, 'precautions');
  if (!precautions.ok) return precautions;
  const avoid = validateStringArray(body.avoid, 'avoid');
  if (!avoid.ok) return avoid;

  const localized = {};
  for (const field of ['title_i18n', 'disease_i18n', 'precautions_i18n', 'avoid_i18n']) {
    if (body[field] === undefined) continue;
    const values = body[field];
    if (!values || typeof values !== 'object' || Array.isArray(values) ||
        Object.keys(values).some(lang => !LANGUAGES.includes(lang))) {
      return { ok: false, code: `invalid_${field}`, error: `${field} must use en, hi, or, or mr language keys` };
    }
    localized[field] = {};
    for (const [lang, value] of Object.entries(values)) {
      const key = `${field}.${lang}`;
      const valid = field === 'title_i18n' || field === 'disease_i18n'
        ? sanitizeString(value, { field: key, minLen: 2, maxLen: 200, required: true })
        : validateStringArray(value, key);
      if (!valid.ok) return valid;
      localized[field][lang] = valid.value;
    }
  }

  return {
    ok: true,
    value: {
      title: title.value,
      disease: disease.value,
      area: area.value,
      symptoms: symptoms.value,
      precautions: precautions.value,
      avoid: avoid.value,
      ...localized,
    },
  };
}

function validateVetProfilePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'invalid_body', error: 'Request body must be a JSON object' };
  }
  const updates = {};

  if (body.name !== undefined) {
    const r = sanitizeString(body.name, { field: 'name', minLen: 2, maxLen: 120, required: true });
    if (!r.ok) return r;
    updates.name = r.value;
  }
  for (const [k, maxLen] of [
    ['specialization', 120],
    ['qualification', 120],
    ['licenseNumber', 80],
    ['clinic', 160],
    ['address', 300],
  ]) {
    if (body[k] !== undefined) {
      const r = sanitizeString(body[k], { field: k, maxLen });
      if (!r.ok) return r;
      updates[k] = r.value;
    }
  }
  if (body.govOrPrivate !== undefined) {
    const r = validateEnum(body.govOrPrivate, GOV_OR_PRIVATE, 'govOrPrivate', { required: true });
    if (!r.ok) return r;
    updates.govOrPrivate = r.value;
  }
  if (body.availability !== undefined) {
    const r = validateEnum(body.availability, VET_AVAILABILITY, 'availability', { required: true });
    if (!r.ok) return r;
    updates.availability = r.value;
  }
  if (body.lat !== undefined || body.lng !== undefined) {
    const c = validateCoordinates(body.lat, body.lng, { required: false });
    if (!c.ok) return c;
    updates.lat = c.lat;
    updates.lng = c.lng;
  }

  return { ok: true, value: updates };
}

function validateFacilityPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'invalid_body', error: 'Request body must be a JSON object' };
  }
  const name = sanitizeString(body.name, { field: 'name', minLen: 2, maxLen: 160, required: true });
  if (!name.ok) return name;

  const type = validateEnum(body.type, GOV_OR_PRIVATE, 'type', { required: true });
  if (!type.ok) return type;

  const address = sanitizeString(body.address, { field: 'address', maxLen: 300 });
  if (!address.ok) return address;

  const coords = validateCoordinates(body.lat, body.lng, { required: false });
  if (!coords.ok) return coords;

  let phone = '';
  if (body.phone !== undefined && body.phone !== null && body.phone !== '') {
    const pStr = sanitizeString(body.phone, { field: 'phone', minLen: 6, maxLen: 20, required: true });
    if (!pStr.ok) return pStr;
    if (!/^[+\d][\d\s()-]{5,19}$/.test(pStr.value)) {
      return { ok: false, code: 'invalid_phone', error: 'Facility phone format is invalid' };
    }
    phone = pStr.value;
  }

  return {
    ok: true,
    value: {
      name: name.value,
      type: type.value,
      address: address.value,
      lat: coords.lat,
      lng: coords.lng,
      phone,
    },
  };
}

function validateAnimalPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'invalid_body', error: 'Request body must be a JSON object' };
  }

  const animalType = validateEnum(body.animalType, ANIMAL_TYPES, 'animalType', { required: true });
  if (!animalType.ok) return animalType;

  const animalName = sanitizeString(body.animalName, { field: 'animalName', maxLen: 100 });
  if (!animalName.ok) return animalName;

  let age = null;
  if (body.age !== undefined && body.age !== null && body.age !== '') {
    if (typeof body.age === 'boolean' || typeof body.age === 'object') {
      return { ok: false, code: 'invalid_age', error: 'age must be a number between 0 and 40' };
    }
    const nAge = Number(body.age);
    if (!Number.isFinite(nAge) || nAge < 0 || nAge > 40) {
      return { ok: false, code: 'invalid_age', error: 'age must be a number between 0 and 40' };
    }
    age = nAge;
  }

  const gender = validateEnum(body.gender, ['male', 'female'], 'gender', {
    required: false,
    defaultValue: null,
  });
  if (!gender.ok) return gender;

  let pregnancyStatus = false;
  if (body.pregnancyStatus !== undefined && body.pregnancyStatus !== null) {
    if (typeof body.pregnancyStatus !== 'boolean') {
      return { ok: false, code: 'invalid_pregnancyStatus', error: 'pregnancyStatus must be a boolean' };
    }
    pregnancyStatus = body.pregnancyStatus;
  }

  let milkProduction = null;
  if (body.milkProduction !== undefined && body.milkProduction !== null && body.milkProduction !== '') {
    if (typeof body.milkProduction === 'boolean' || typeof body.milkProduction === 'object') {
      return {
        ok: false,
        code: 'invalid_milkProduction',
        error: 'milkProduction must be a number between 0 and 100',
      };
    }
    const nMilk = Number(body.milkProduction);
    if (!Number.isFinite(nMilk) || nMilk < 0 || nMilk > 100) {
      return {
        ok: false,
        code: 'invalid_milkProduction',
        error: 'milkProduction must be a number between 0 and 100',
      };
    }
    milkProduction = nMilk;
  }

  let pashuAadhaarTag = null;
  if (body.pashuAadhaarTag !== undefined && body.pashuAadhaarTag !== null && body.pashuAadhaarTag !== '') {
    const check = validateTag(body.pashuAadhaarTag);
    if (!check.valid) return { ok: false, code: 'invalid_tag', error: check.reason };
    pashuAadhaarTag = body.pashuAadhaarTag.trim();
  }

  const lastVaccinationDate = body.lastVaccinationDate === '' ? null : body.lastVaccinationDate ?? null;
  if (lastVaccinationDate !== null) {
    const validShape = typeof lastVaccinationDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastVaccinationDate);
    const date = validShape ? new Date(`${lastVaccinationDate}T00:00:00Z`) : null;
    if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== lastVaccinationDate) {
      return { ok: false, code: 'invalid_vaccination_date', error: 'Enter a vaccination date in YYYY-MM-DD format' };
    }
  }

  return {
    ok: true,
    value: {
      animalType: animalType.value,
      animalName: animalName.value,
      age,
      gender: gender.value,
      pregnancyStatus,
      milkProduction,
      pashuAadhaarTag,
      lastVaccinationDate,
    },
  };
}

module.exports = {
  ANIMAL_TYPES,
  SYMPTOM_IDS,
  DURATIONS,
  PUBLIC_ROLES,
  ALL_ROLES,
  REPORT_STATUSES,
  VET_VERIFICATION_STATUSES,
  GOV_OR_PRIVATE,
  VET_AVAILABILITY,
  LANGUAGES,
  FORBIDDEN_KEYS,
  safeKey,
  safeGet,
  safeSet,
  safeDelete,
  toSafeDict,
  normalizeIndianPhone,
  normalizeEmail,
  validateImageDataUrl,
  validateCoordinates,
  sanitizeString,
  validateEnum,
  validateSymptoms,
  validateReportPayload,
  validateAlertPayload,
  validateVetProfilePayload,
  validateFacilityPayload,
  validateAnimalPayload,
};
