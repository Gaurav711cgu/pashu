'use strict';
/**
 * ai/outbreakForecaster.js
 * Outbreak cluster detection and risk forecasting.
 */

const R_EARTH_KM = 6371;

function haversine(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * DBSCAN-lite with a five-kilometre neighbourhood.
 */
function detectClusters(reports, minPoints = 3) {
  const EPS = 5;

  // Filter reports with valid coords
  const pts = (reports || []).filter(
    (r) => r.lat != null && r.lng != null && !isNaN(parseFloat(r.lat)) && !isNaN(parseFloat(r.lng))
  );

  const labels = new Array(pts.length).fill(-1); // -1 = unvisited
  let clusterId = 0;

  function rangeQuery(idx) {
    const neighbours = [];
    for (let j = 0; j < pts.length; j++) {
      if (j !== idx && haversine(pts[idx].lat, pts[idx].lng, pts[j].lat, pts[j].lng) <= EPS) {
        neighbours.push(j);
      }
    }
    return neighbours;
  }

  const clusterMembers = {}; // clusterId -> [indices]

  for (let i = 0; i < pts.length; i++) {
    if (labels[i] !== -1) continue;
    const neighbours = rangeQuery(i);
    if (neighbours.length < minPoints - 1) {
      labels[i] = -2; // noise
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
    const centLat = members.reduce((s, m) => s + parseFloat(m.lat), 0) / members.length;
    const centLng = members.reduce((s, m) => s + parseFloat(m.lng), 0) / members.length;
    const radius = Math.max(...members.map((m) => haversine(centLat, centLng, m.lat, m.lng)));

    // Disease mode
    const diseaseCounts = Object.create(null);
    for (const m of members) {
      const d = m.diseasePrediction || 'Unknown';
      diseaseCounts[d] = (diseaseCounts[d] || 0) + 1;
    }
    const diseaseMode = Object.entries(diseaseCounts).sort((a, b) => b[1] - a[1])[0][0];

    clusters.push({
      id: `cluster_${cid}`,
      centroid: { lat: parseFloat(centLat.toFixed(5)), lng: parseFloat(centLng.toFixed(5)) },
      reportIds: members.map((m) => m.id),
      radius: parseFloat(radius.toFixed(2)),
      diseaseMode,
      reportCount: members.length,
    });
  }

  return { clusters };
}

/**
 * Compare report counts across two seven-day windows.
 */
function computeRt(clusterReports) {
  const sorted = [...(clusterReports || [])]
    .filter((r) => r.timestamp || r.reportedAt || r.createdAt)
    .sort((a, b) => {
      const ta = new Date(a.timestamp || a.reportedAt || a.createdAt).getTime();
      const tb = new Date(b.timestamp || b.reportedAt || b.createdAt).getTime();
      return ta - tb;
    });

  // Count cases per day over last 14 days
  const now = Date.now();
  const DAY_MS = 86400000;
  const today = Math.floor(now / DAY_MS);
  const dayCounts = new Array(14).fill(0);
  for (const r of sorted) {
    const t = new Date(r.timestamp || r.reportedAt || r.createdAt).getTime();
    const daysAgo = today - Math.floor(t / DAY_MS);
    if (t <= now && daysAgo >= 0 && daysAgo < 14) dayCounts[13 - daysAgo]++;
  }

  // The ratio of reported cases is a surveillance indicator.
  const recent = dayCounts.slice(7).reduce((a, b) => a + b, 0);
  const prior = dayCounts.slice(0, 7).reduce((a, b) => a + b, 0);
  const rt = prior ? Number((recent / prior).toFixed(2)) : null;

  let trend = 'insufficient_data';
  if (rt === null) trend = recent >= 2 ? 'rising' : 'insufficient_data';
  else if (rt > 1.1) trend = 'rising';
  else if (rt < 0.9) trend = 'declining';
  else trend = 'stable';

  // Use complete days, with activity in both weeks, to estimate reporting volume.
  const baseline = dayCounts.slice(0, -1);
  const completedRecent = baseline.slice(7).reduce((sum, count) => sum + count, 0);
  if (!prior || !completedRecent) return { rt, trend, ewma: null, anomalyZ: null, projectedReports14d: null };
  const ewma = baseline.reduce((average, count) => average * 0.7 + count * 0.3);
  const mean = baseline.slice(0, -1).reduce((sum, count) => sum + count, 0) / (baseline.length - 1);
  const variance = baseline.slice(0, -1).reduce((sum, count) => sum + (count - mean) ** 2, 0) / (baseline.length - 1);
  return {
    rt,
    trend,
    ewma: Number(ewma.toFixed(2)),
    anomalyZ: variance ? Number(((ewma - mean) / Math.sqrt(variance)).toFixed(2)) : null,
    projectedReports14d: Math.round(14 * ewma),
  };
}

/**
 * Forecast risk per cluster
 */
function forecastRisk(clusters, reports, weatherContext = {}) {
  const clusterForecasts = (clusters || []).map((cluster) => {
    let hazard = cluster.reportCount / 10;

    const localWeather = !weatherContext.clusterId || weatherContext.clusterId === cluster.id;
    if (localWeather && weatherContext.thi > 80) {
      hazard += 0.2;
    }
    const rain14 = weatherContext.rainfall14d;
    if (localWeather && rain14 > 100) {
      hazard += 0.2;
    }

    // Compute Rt for cluster
    const clusterReports = (reports || []).filter(
      (r) => cluster.reportIds && cluster.reportIds.includes(r.id)
    );
    const reportingTrend = computeRt(clusterReports);

    if (reportingTrend.trend === 'rising') hazard += 0.15;

    let hazardLevel;
    if (hazard >= 0.7) hazardLevel = 'critical';
    else if (hazard >= 0.4) hazardLevel = 'high';
    else if (hazard >= 0.2) hazardLevel = 'moderate';
    else hazardLevel = 'low';

    let advice;
    if (hazardLevel === 'critical') {
      advice = 'Immediate intervention required. Alert animal husbandry department and dispatch emergency MVU.';
    } else if (hazardLevel === 'high') {
      advice = `Active outbreak of ${cluster.diseaseMode}. Increase surveillance and schedule vaccination drive.`;
    } else if (hazardLevel === 'moderate') {
      advice = 'Elevated risk detected. Monitor closely and prepare vaccination resources.';
    } else {
      advice = 'Low risk. Continue routine surveillance.';
    }

    return {
      clusterId: cluster.id,
      hazardLevel,
      ...reportingTrend,
      advice,
    };
  });

  return {
    clusterForecasts,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = { detectClusters, computeRt, forecastRisk, haversine };
