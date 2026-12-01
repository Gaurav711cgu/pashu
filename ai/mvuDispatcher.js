'use strict';
/**
 * ai/mvuDispatcher.js
 * Mobile Veterinary Unit dispatch priority queue and route optimizer.
 */

const { haversine } = require('./outbreakForecaster');

const RISK_SCORES = { critical: 100, high: 75, moderate: 50, low: 25 };
const AGE_BONUS_HOURS = 48;
const AGE_BONUS_POINTS = 20;
const ESTIMATED_SPEED_KPH = 35;

/**
 * Build a priority queue from open reports.
 */
function buildPriorityQueue(reports) {
  const now = Date.now();

  const scored = (reports || []).map((r) => {
    let score = RISK_SCORES[r.riskLevel] || 25;

    // Age bonus
    if (r.reportedAt || r.createdAt) {
      const ageMs = now - new Date(r.reportedAt || r.createdAt).getTime();
      if (ageMs > AGE_BONUS_HOURS * 3600 * 1000) score += AGE_BONUS_POINTS;
    }
    score = Math.min(100, score);

    return {
      id: r.id,
      reportId: r.id,
      score,
      priorityScore: score,
      priority: r.riskLevel || 'low',
      notifiableFlag: Boolean(r.notifiableFlag || r.aiTriage?.notifiableFlag),
      lat: r.lat,
      lng: r.lng,
      disease: r.diseasePrediction || r.disease || 'Unknown',
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/**
 * Nearest-neighbour greedy TSP with single-pass 2-opt improvement.
 */
function optimizeRoute(vetLat, vetLng, caseCoords) {
  if (!caseCoords || caseCoords.length === 0) {
    return { orderedIds: [], totalDistanceKm: 0 };
  }

  const cases = caseCoords.filter((c) => c.lat != null && c.lng != null);
  if (cases.length === 0) return { orderedIds: [], totalDistanceKm: 0 };

  // Nearest-neighbour greedy
  const unvisited = [...cases];
  const route = [];
  let curLat = vetLat;
  let curLng = vetLng;

  while (unvisited.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < unvisited.length; i++) {
      const d = haversine(curLat, curLng, unvisited[i].lat, unvisited[i].lng);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    const next = unvisited.splice(bestIdx, 1)[0];
    route.push(next);
    curLat = next.lat;
    curLng = next.lng;
  }

  // Reverse any segment that shortens the open route, including its last stop.
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 2; j <= route.length; j++) {
        // Calculate current and swapped distances
        const prevI = i === 0 ? { lat: vetLat, lng: vetLng } : route[i - 1];
        const next = route[j];
        const first = route[i];
        const last = route[j - 1];
        const dCurrent = haversine(prevI.lat, prevI.lng, first.lat, first.lng) +
          (next ? haversine(last.lat, last.lng, next.lat, next.lng) : 0);
        const dSwapped = haversine(prevI.lat, prevI.lng, last.lat, last.lng) +
          (next ? haversine(first.lat, first.lng, next.lat, next.lng) : 0);
        if (dSwapped < dCurrent - 0.01) {
          // Reverse segment [i..j-1]
          route.splice(i, j - i, ...route.slice(i, j).reverse());
          improved = true;
        }
      }
    }
  }

  return estimateRoute(vetLat, vetLng, route);
}

function estimateRoute(vetLat, vetLng, route) {
  let total = 0;
  const legs = route.map((stop, i) => {
    const prev = route[i - 1] || { lat: vetLat, lng: vetLng };
    const distanceKm = haversine(prev.lat, prev.lng, stop.lat, stop.lng);
    total += distanceKm;
    return { id: stop.id, distanceKm: Number(distanceKm.toFixed(2)), etaMinutes: estimateMinutes(total) };
  });

  return {
    orderedIds: route.map((c) => c.id),
    totalDistanceKm: parseFloat(total.toFixed(2)),
    legs,
  };
}

function estimateMinutes(distanceKm) {
  return Math.ceil(distanceKm / ESTIMATED_SPEED_KPH * 60);
}

module.exports = { buildPriorityQueue, optimizeRoute, estimateRoute, estimateMinutes };
