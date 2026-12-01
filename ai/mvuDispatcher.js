'use strict';
/**
 * ai/mvuDispatcher.js
 * Mobile Veterinary Unit dispatch priority queue, caseload-aware vet
 * recommendations, and open-path 2-opt route optimizer.
 */

const { haversine } = require('./outbreakForecaster');

const RISK_SCORES = { critical: 100, high: 75, moderate: 50, low: 25 };
const AGE_BONUS_HOURS = 48;
const AGE_BONUS_POINTS = 20;
const ESTIMATED_SPEED_KPH = 35;

function hasValidCoords(obj) {
  if (!obj || obj.lat === null || obj.lat === undefined || obj.lat === '') return false;
  if (obj.lng === null || obj.lng === undefined || obj.lng === '') return false;
  if (typeof obj.lat === 'boolean' || typeof obj.lng === 'boolean') return false;
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.1 && Math.abs(lng) < 0.1) return false;
  return true;
}

function buildPriorityQueue(reports = [], _vets = []) {
  const now = Date.now();

  const scored = (reports || []).map((r) => {
    const riskLevel = r.riskLevel || 'low';
    let score = RISK_SCORES[riskLevel] || 25;

    const ts = r.reportedAt || r.createdAt;
    if (ts) {
      const ageMs = now - new Date(ts).getTime();
      if (Number.isFinite(ageMs) && ageMs > AGE_BONUS_HOURS * 3600 * 1000) {
        score += AGE_BONUS_POINTS;
      }
    }
    const notifiableFlag = Boolean(r.notifiableFlag || r.aiTriage?.notifiableFlag);
    if (notifiableFlag && score < 100) score += 5;
    score = Math.min(100, score);

    const diseasePrediction = r.diseasePrediction || r.disease || 'Unknown';
    return {
      id: r.id,
      reportId: r.id,
      priorityScore: score,
      score,
      priority: riskLevel,
      riskLevel,
      animalType: r.animalType || 'unknown',
      diseasePrediction,
      disease: diseasePrediction,
      notifiableFlag,
      status: r.status || 'new',
      village: r.village || '',
      lat: r.lat ?? null,
      lng: r.lng ?? null,
      reportedAt: ts || null,
    };
  });

  scored.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    const ta = a.reportedAt ? new Date(a.reportedAt).getTime() : Infinity;
    const tb = b.reportedAt ? new Date(b.reportedAt).getTime() : Infinity;
    return ta - tb;
  });

  return scored;
}

function isUserDisabled(users, vet) {
  if (!users || !vet) return false;
  if (Array.isArray(users)) {
    const u = users.find((x) => (vet.userId && x.id === vet.userId) || (vet.phone && x.phone === vet.phone));
    return Boolean(u?.disabled);
  }
  if (typeof users === 'object') {
    if (vet.phone && Object.hasOwn(users, vet.phone)) {
      return Boolean(users[vet.phone]?.disabled);
    }
    const list = Object.values(users);
    const u = list.find((x) => x && ((vet.userId && x.id === vet.userId) || (vet.phone && x.phone === vet.phone)));
    return Boolean(u?.disabled);
  }
  return false;
}

function recommendVets(report, vets = [], allReports = [], users = {}) {
  const activeStatuses = new Set(['vet_assigned', 'under_review', 'assigned']);
  const caseload = new Map();
  for (const r of allReports || []) {
    if (r && r.assignedVetId && activeStatuses.has(r.status)) {
      caseload.set(r.assignedVetId, (caseload.get(r.assignedVetId) || 0) + 1);
    }
  }

  const reportLocated = hasValidCoords(report);
  const rLat = reportLocated ? Number(report.lat) : null;
  const rLng = reportLocated ? Number(report.lng) : null;

  const eligible = (vets || []).filter(
    (v) => v && v.verificationStatus === 'verified' && !isUserDisabled(users, v)
  );

  const ranked = eligible.map((v) => {
    const vetLocated = hasValidCoords(v);
    const distanceKm =
      reportLocated && vetLocated
        ? Number(haversine(rLat, rLng, Number(v.lat), Number(v.lng)).toFixed(2))
        : null;
    const activeCases = caseload.get(v.id) || 0;
    const availabilityPenalty = v.availability === 'offline' ? 30 : v.availability === 'busy' ? 10 : 0;
    const penalty = (distanceKm ?? 50) * 1.5 + activeCases * 15 + availabilityPenalty;
    const matchScore = Number(Math.max(0, 100 - penalty).toFixed(2));

    return {
      id: v.id,
      vetId: v.id,
      name: v.name,
      clinic: v.clinic || '',
      phone: v.phone || '',
      govOrPrivate: v.govOrPrivate || 'private',
      availability: v.availability || 'available',
      distanceKm,
      etaMinutes: distanceKm === null ? null : estimateMinutes(distanceKm),
      activeCases,
      matchScore,
      _penalty: penalty,
    };
  });

  ranked.sort((a, b) => {
    if (a._penalty !== b._penalty) return a._penalty - b._penalty;
    if (a.activeCases !== b.activeCases) return a.activeCases - b.activeCases;
    return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  });

  return ranked.map(({ _penalty, ...rest }) => rest);
}

function estimateRoute(vetLat, vetLng, route = []) {
  const startLat = Number(vetLat);
  const startLng = Number(vetLng);
  let total = 0;
  const legs = [];
  const stops = [];

  for (let i = 0; i < route.length; i++) {
    const stop = route[i];
    const prev = i === 0 ? { lat: startLat, lng: startLng } : route[i - 1];
    const legKm = Number(haversine(Number(prev.lat), Number(prev.lng), Number(stop.lat), Number(stop.lng)).toFixed(2));
    total += legKm;
    const cumulativeKm = Number(total.toFixed(2));
    const etaMinutes = estimateMinutes(cumulativeKm);

    legs.push({ id: stop.id, distanceKm: legKm, etaMinutes });
    stops.push({
      id: stop.id,
      reportId: stop.id,
      lat: Number(stop.lat),
      lng: Number(stop.lng),
      riskLevel: stop.riskLevel || 'low',
      diseasePrediction: stop.diseasePrediction || 'Unknown',
      village: stop.village || '',
      distanceFromPrevKm: legKm,
      distanceKm: legKm,
      cumulativeKm,
      etaMinutes,
    });
  }

  return {
    stops,
    orderedIds: route.map((c) => c.id),
    totalDistanceKm: Number(total.toFixed(2)),
    unlocated: [],
    legs,
  };
}

function optimizeRoute(vetLat, vetLng, caseCoords = [], requestedIds = null) {
  const startLat = Number(vetLat);
  const startLng = Number(vetLng);

  let pool = Array.isArray(caseCoords) ? caseCoords : [];
  if (Array.isArray(requestedIds) && requestedIds.length > 0) {
    const byId = new Map(pool.map((c) => [c.id, c]));
    pool = requestedIds.map((id) => byId.get(id)).filter(Boolean);
  }

  const located = pool.filter(hasValidCoords);
  const unlocated = pool.filter((c) => !hasValidCoords(c)).map((c) => c.id);

  if (located.length === 0) {
    return { stops: [], orderedIds: [], totalDistanceKm: 0, unlocated, legs: [] };
  }

  // Nearest-neighbour greedy initialization
  const unvisited = [...located];
  const route = [];
  let curLat = startLat;
  let curLng = startLng;

  while (unvisited.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < unvisited.length; i++) {
      const d = haversine(curLat, curLng, Number(unvisited[i].lat), Number(unvisited[i].lng));
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const next = unvisited.splice(bestIdx, 1)[0];
    route.push(next);
    curLat = Number(next.lat);
    curLng = Number(next.lng);
  }

  // Complete open-path 2-opt improvement (including suffix j === route.length)
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 2; j <= route.length; j++) {
        const prevI = i === 0 ? { lat: startLat, lng: startLng } : route[i - 1];
        const next = route[j];
        const first = route[i];
        const last = route[j - 1];

        const dCurrent =
          haversine(Number(prevI.lat), Number(prevI.lng), Number(first.lat), Number(first.lng)) +
          (next ? haversine(Number(last.lat), Number(last.lng), Number(next.lat), Number(next.lng)) : 0);
        const dSwapped =
          haversine(Number(prevI.lat), Number(prevI.lng), Number(last.lat), Number(last.lng)) +
          (next ? haversine(Number(first.lat), Number(first.lng), Number(next.lat), Number(next.lng)) : 0);

        if (dSwapped < dCurrent - 0.001) {
          route.splice(i, j - i, ...route.slice(i, j).reverse());
          improved = true;
        }
      }
    }
  }

  const estimated = estimateRoute(startLat, startLng, route);
  return {
    ...estimated,
    unlocated,
  };
}

function estimateMinutes(distanceKm) {
  return Math.ceil((Number(distanceKm) / ESTIMATED_SPEED_KPH) * 60);
}

module.exports = {
  buildPriorityQueue,
  recommendVets,
  optimizeRoute,
  estimateRoute,
  estimateMinutes,
};
