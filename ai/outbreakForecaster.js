'use strict';
/**
 * ai/outbreakForecaster.js
 * Haversine DBSCAN clustering, hotspot builder, 14-day EWMA/anomalyZ/Rt,
 * and outbreak risk forecasting with 5 km ring-vaccination guidance.
 */

const R_EARTH_KM = 6371;
const DAY_MS = 86400000;

function haversine(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function isValidActiveReport(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.status === 'resolved' || r.status === 'archived') return false;
  if (r.lat === null || r.lat === undefined || r.lat === '' || typeof r.lat === 'boolean' || typeof r.lat === 'object') {
    return false;
  }
  if (r.lng === null || r.lng === undefined || r.lng === '' || typeof r.lng === 'boolean' || typeof r.lng === 'object') {
    return false;
  }
  const lat = Number(r.lat);
  const lng = Number(r.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  // Strictly exclude null-island (0,0)
  if (Math.abs(lat) < 0.1 && Math.abs(lng) < 0.1) return false;
  return true;
}

function maxRiskOf(members) {
  for (const level of ['critical', 'high', 'moderate']) {
    if (members.some((m) => m.riskLevel === level)) return level;
  }
  return 'low';
}

/**
 * Haversine DBSCAN clustering.
 * Supports detectClusters(reports, { epsKm = 15, minPts = 3 }) or detectClusters(reports, minPtsNumber).
 */
function detectClusters(reports, optsOrMinPts = {}) {
  const isNum = typeof optsOrMinPts === 'number';
  const epsKm = isNum ? 15 : Number.isFinite(optsOrMinPts?.epsKm) ? optsOrMinPts.epsKm : 15;
  const minPoints = isNum
    ? optsOrMinPts
    : Number.isFinite(optsOrMinPts?.minPts ?? optsOrMinPts?.minPoints)
      ? (optsOrMinPts.minPts ?? optsOrMinPts.minPoints)
      : 3;

  const pts = (reports || []).filter(isValidActiveReport);
  const labels = new Array(pts.length).fill(-1);
  let clusterId = 0;

  function rangeQuery(idx) {
    const neighbours = [];
    const latA = Number(pts[idx].lat);
    const lngA = Number(pts[idx].lng);
    for (let j = 0; j < pts.length; j++) {
      if (j !== idx && haversine(latA, lngA, Number(pts[j].lat), Number(pts[j].lng)) <= epsKm) {
        neighbours.push(j);
      }
    }
    return neighbours;
  }

  const clusterMembers = {};

  for (let i = 0; i < pts.length; i++) {
    if (labels[i] !== -1) continue;
    const neighbours = rangeQuery(i);
    if (neighbours.length < minPoints - 1) {
      labels[i] = -2;
      continue;
    }
    labels[i] = clusterId;
    clusterMembers[clusterId] = [i];

    const queue = [...neighbours];
    while (queue.length) {
      const q = queue.shift();
      if (labels[q] >= 0) continue;
      const wasNoise = labels[q] === -2;
      labels[q] = clusterId;
      clusterMembers[clusterId].push(q);
      if (wasNoise) continue;
      const qNeighbours = rangeQuery(q);
      if (qNeighbours.length >= minPoints - 1) {
        queue.push(...qNeighbours.filter((n) => labels[n] === -1 || labels[n] === -2));
      }
    }
    clusterId++;
  }

  const clusters = [];
  for (const [cid, idxs] of Object.entries(clusterMembers)) {
    const members = idxs.map((i) => pts[i]);
    const centLat = Number((members.reduce((s, m) => s + Number(m.lat), 0) / members.length).toFixed(5));
    const centLng = Number((members.reduce((s, m) => s + Number(m.lng), 0) / members.length).toFixed(5));
    const radiusKm = Number(
      Math.max(...members.map((m) => haversine(centLat, centLng, Number(m.lat), Number(m.lng)))).toFixed(2)
    );

    const diseaseCounts = Object.create(null);
    for (const m of members) {
      const d = m.diseasePrediction || 'Unknown';
      diseaseCounts[d] = (diseaseCounts[d] || 0) + 1;
    }
    const diseaseMode = Object.entries(diseaseCounts).sort((a, b) => b[1] - a[1])[0][0];
    const villages = [...new Set(members.map((m) => m.village).filter(Boolean))];
    const dates = members.map((m) => m.reportedAt || m.createdAt || m.timestamp).filter(Boolean).sort();

    clusters.push({
      id: `cluster_${cid}`,
      lat: centLat,
      lng: centLng,
      centroid: { lat: centLat, lng: centLng },
      count: members.length,
      reportCount: members.length,
      radius: radiusKm,
      radiusKm,
      villages,
      topDisease: diseaseMode,
      diseaseMode,
      riskLevel: maxRiskOf(members),
      reportIds: members.map((m) => m.id),
      dateRange: { from: dates[0] || null, to: dates[dates.length - 1] || null },
    });
  }

  return { clusters };
}

function buildHotspots(reports, opts = {}) {
  const epsKm = Number.isFinite(opts?.epsKm) ? opts.epsKm : 15;
  const minPts = Number.isFinite(opts?.minPts) ? opts.minPts : 2;
  return detectClusters(reports, { epsKm, minPts }).clusters;
}

/**
 * Compute 14-day daily case counts, EWMA, anomaly Z-score, and Rt ratio.
 */
function computeRt(clusterReports) {
  const now = Date.now();
  const today = Math.floor(now / DAY_MS);
  const dayCounts = new Array(14).fill(0);

  for (const r of clusterReports || []) {
    const rawTs = r.timestamp || r.reportedAt || r.createdAt;
    if (!rawTs) continue;
    const t = new Date(rawTs).getTime();
    if (!Number.isFinite(t)) continue;
    const daysAgo = today - Math.floor(t / DAY_MS);
    if (daysAgo >= 0 && daysAgo < 14) {
      dayCounts[13 - daysAgo]++;
    }
  }

  const recent = dayCounts.slice(7).reduce((a, b) => a + b, 0);
  const prior = dayCounts.slice(0, 7).reduce((a, b) => a + b, 0);

  let rt;
  if (prior > 0) {
    rt = Number((recent / prior).toFixed(2));
  } else if (recent > 0) {
    rt = Number(Math.min(4.0, 1 + recent * 0.25).toFixed(2));
  } else {
    rt = 0;
  }

  let trend = 'stable';
  if (prior === 0 && recent >= 2) trend = 'rising';
  else if (rt > 1.1) trend = 'rising';
  else if (rt < 0.9 && recent > 0) trend = 'declining';
  else if (recent === 0 && prior === 0) trend = 'insufficient_data';

  let ewma = dayCounts[0];
  for (let i = 1; i < dayCounts.length; i++) {
    ewma = 0.3 * dayCounts[i] + 0.7 * ewma;
  }

  const baseline = dayCounts.slice(0, 13);
  const mean = baseline.reduce((s, c) => s + c, 0) / baseline.length;
  const variance = baseline.reduce((s, c) => s + (c - mean) ** 2, 0) / baseline.length;
  const std = Math.sqrt(variance);

  let anomalyZ = 0;
  if (std > 0) {
    anomalyZ = (dayCounts[13] - mean) / std;
  } else if (dayCounts[13] > mean) {
    anomalyZ = dayCounts[13] * 1.5;
  }

  return {
    dayCounts,
    rt,
    rEffective: rt,
    trend,
    ewma: Number(ewma.toFixed(2)),
    anomalyZ: Number(anomalyZ.toFixed(2)),
    projectedReports14d: Math.round(ewma * 14),
  };
}

/**
 * Forecast outbreak risk across detected clusters and active reports.
 */
function forecastRisk(clusters, reports, weatherContext = {}) {
  const activeReports = (reports || []).filter(isValidActiveReport);
  const clusterList = Array.isArray(clusters) ? clusters : [];
  const globalTrend = computeRt(activeReports);

  const clusterForecasts = clusterList.map((cluster) => {
    const count = cluster.count ?? cluster.reportCount ?? cluster.reportIds?.length ?? 0;
    const clusterReports = activeReports.filter(
      (r) => Array.isArray(cluster.reportIds) && cluster.reportIds.includes(r.id)
    );
    const reportingTrend = computeRt(clusterReports);

    let hazard = count / 10;
    const localWeather = !weatherContext?.clusterId || weatherContext.clusterId === cluster.id;
    const thi = weatherContext?.thi ?? weatherContext?.current?.thi;
    const rain14 = weatherContext?.rainfall14d ?? weatherContext?.past14dRainMm;

    if (localWeather && Number.isFinite(thi) && thi > 80) hazard += 0.2;
    if (localWeather && Number.isFinite(rain14) && rain14 > 60) hazard += 0.2;
    if (reportingTrend.trend === 'rising') hazard += 0.15;
    if (clusterReports.some((r) => r.riskLevel === 'critical') || cluster.riskLevel === 'critical') {
      hazard += 0.25;
    }

    let hazardLevel;
    if (hazard >= 0.7 || count >= 4) hazardLevel = 'critical';
    else if (hazard >= 0.4) hazardLevel = 'high';
    else if (hazard >= 0.2) hazardLevel = 'moderate';
    else hazardLevel = 'low';

    const clusterAlertLevel =
      hazardLevel === 'critical' || hazardLevel === 'high' ? 'OUTBREAK_WARNING' : 'OUTBREAK_WATCH';

    const diseaseName = cluster.topDisease || cluster.diseaseMode || 'Unknown';
    let advice;
    if (hazardLevel === 'critical' || hazardLevel === 'high') {
      advice = `Initiate 5 km ring vaccination around cluster centroid for ${diseaseName}, restrict animal movement, and dispatch emergency MVU.`;
    } else if (hazardLevel === 'moderate') {
      advice = `Elevated risk of ${diseaseName}. Prepare 5 km ring vaccination buffer and step up active surveillance.`;
    } else {
      advice = 'Low risk. Continue routine syndromic surveillance.';
    }

    return {
      ...cluster,
      clusterId: cluster.id,
      topDisease: diseaseName,
      hazardLevel,
      alertLevel: clusterAlertLevel,
      ringVaccinationRadiusKm: 5,
      ...reportingTrend,
      advice,
    };
  });

  let alertLevel = 'NORMAL';
  if (
    clusterForecasts.some((c) => c.hazardLevel === 'critical' || c.hazardLevel === 'high') ||
    globalTrend.anomalyZ >= 2 ||
    globalTrend.rt > 1.2
  ) {
    alertLevel = 'OUTBREAK_WARNING';
  } else if (clusterForecasts.length >= 1 || globalTrend.rt > 1.0) {
    alertLevel = 'OUTBREAK_WATCH';
  }

  return {
    alertLevel,
    clusters: clusterForecasts,
    clusterForecasts,
    ewma: globalTrend.ewma,
    anomalyZ: globalTrend.anomalyZ,
    rt: globalTrend.rt,
    rEffective: globalTrend.rt,
    dayCounts: globalTrend.dayCounts,
    ringVaccinationAdvice:
      clusterForecasts.length > 0
        ? 'Initiate 5 km ring vaccination, quarantine animal movement, and conduct active surveillance around hotspot centroids.'
        : null,
    climateContext: weatherContext || {},
    provenance: {
      mode: 'local_model',
      engine: 'DBSCAN-EWMA-Rt/v2',
    },
    generatedAt: new Date().toISOString(),
  };
}

module.exports = { detectClusters, buildHotspots, computeRt, forecastRisk, haversine };
