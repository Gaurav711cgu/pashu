'use strict';
/**
 * ai/pashuAadhaarGuard.js
 * Pashu Aadhaar (livestock UID) validation using the Verhoeff algorithm.
 */

// Standard Verhoeff multiplication table
const D_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

// Permutation table
const P_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

// Inverse table
const INV_TABLE = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

function validateVerhoeff(numStr) {
  const digits = String(numStr).split('').reverse().map(Number);
  let c = 0;
  for (let i = 0; i < digits.length; i++) {
    c = D_TABLE[c][P_TABLE[i % 8][digits[i]]];
  }
  return c === 0;
}

function validateTag(tag) {
  const str = typeof tag === 'string' ? tag.trim() : '';
  if (!/^\d{12}$/.test(str)) {
    return { valid: false, reason: 'Tag must be exactly 12 digits' };
  }
  if (/^(\d)\1{11}$/.test(str)) return { valid: false, reason: 'Tag cannot use a single repeated digit' };
  if (!validateVerhoeff(str)) {
    return { valid: false, reason: 'Invalid Verhoeff checksum — tag number is incorrect' };
  }
  return { valid: true, reason: 'Valid Pashu Aadhaar tag' };
}

// India bounding box
const INDIA_LAT_MIN = 6.5;
const INDIA_LAT_MAX = 35.7;
const INDIA_LNG_MIN = 68.1;
const INDIA_LNG_MAX = 97.4;

function validateLatLng(lat, lng) {
  const la = parseFloat(lat);
  const lo = parseFloat(lng);
  if (isNaN(la) || isNaN(lo)) {
    return { valid: false, reason: 'Latitude and longitude must be numeric' };
  }
  if (la < INDIA_LAT_MIN || la > INDIA_LAT_MAX) {
    return { valid: false, reason: `Latitude ${la} is outside India bounds (${INDIA_LAT_MIN}–${INDIA_LAT_MAX})` };
  }
  if (lo < INDIA_LNG_MIN || lo > INDIA_LNG_MAX) {
    return { valid: false, reason: `Longitude ${lo} is outside India bounds (${INDIA_LNG_MIN}–${INDIA_LNG_MAX})` };
  }
  return { valid: true, reason: 'Coordinates are within India' };
}

module.exports = { validateVerhoeff, validateTag, validateLatLng };
