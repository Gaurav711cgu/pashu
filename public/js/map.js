// Veterinarian verification, case dashboard, and field dispatch.
let map, markerCluster, hotspotLayer, streetTiles;
let allReports = [];
let priorityById = new Map();
let markerById = new Map();
let hotspotRequest = 0;
let caseListRequest = 0;
let topVetCluster = null;
let profilePicker;
const ODISHA_CENTER = [20.27, 85.6];
const VET_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const VET_TILE_OPTIONS = { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
const VET_RISK_COLORS = {
  low: 'var(--risk-low)', moderate: 'var(--risk-moderate)',
  high: 'var(--risk-high)', critical: 'var(--risk-critical)',
};

function vetCoordinates(lat, lng) {
  if (lat == null || lng == null || lat === '' || lng === '') return null;
  lat = Number(lat);
  lng = Number(lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng } : null;
}

function vetDirections(point) {
  const coords = vetCoordinates(point.lat, point.lng);
  return coords
    ? `<a class="btn btn-ghost" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/dir/?api=1&amp;destination=${coords.lat},${coords.lng}">${t('directions')}</a>`
    : '';
}

function vetCloseButton() {
  return `<button class="close-x" type="button" aria-label="${escapeHtml(t('vetClose'))}" onclick="closeModal()">✕</button>`;
}

function openVetDialog(kind, content) {
  document.getElementById('modal-overlay').dataset.vetDialog = kind;
  openModal(content);
}

function vetList(items) {
  return `<ul class="vet-detail-list">${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function vetPlace(report) {
  return [report.village, report.district].filter(Boolean).join(', ') || t('locationUnknown');
}

function createVetLocationPicker(container, query, initial = null) {
  const id = container.id;
  container.innerHTML = `
    <button class="btn btn-ghost" type="button" data-geo-search>${t('vetSearchLocation')}</button>
    <p class="muted" data-geo-status role="status">${t('vetLocationHelp')}</p>
    <div data-geo-results class="stack"></div>
    <div class="vet-coordinate-fields">
      <div class="field"><label for="${id}-lat">${t('vetLatitude')}</label><input id="${id}-lat" type="number" min="-90" max="90" step="any"></div>
      <div class="field"><label for="${id}-lng">${t('vetLongitude')}</label><input id="${id}-lng" type="number" min="-180" max="180" step="any"></div>
    </div>
    <div data-geo-map class="vet-location-map" hidden></div>`;
  const latInput = document.getElementById(`${id}-lat`);
  const lngInput = document.getElementById(`${id}-lng`);
  const status = container.querySelector('[data-geo-status]');
  const results = container.querySelector('[data-geo-results]');
  const search = container.querySelector('[data-geo-search]');
  const mapNode = container.querySelector('[data-geo-map]');
  let locationMap;
  let pin;
  if (typeof L !== 'undefined') {
    mapNode.hidden = false;
    locationMap = L.map(mapNode).setView(ODISHA_CENTER, 8);
    L.tileLayer(VET_TILE_URL, VET_TILE_OPTIONS).addTo(locationMap);
    locationMap.on('click', event => setPoint(event.latlng));
  }
  function setPoint(point, center = false) {
    latInput.value = point?.lat ?? '';
    lngInput.value = point?.lng ?? '';
    if (!locationMap) return;
    pin?.remove();
    pin = point ? L.marker([point.lat, point.lng]).addTo(locationMap) : null;
    if (point && center) locationMap.setView([point.lat, point.lng], 13);
  }
  setPoint(initial, true);
  const get = () => vetCoordinates(latInput.value, lngInput.value);
  for (const input of [latInput, lngInput]) input.addEventListener('change', () => {
    const point = get();
    if (point) setPoint(point, true);
  });
  search.addEventListener('click', async () => {
    const address = query();
    if (!address) { status.textContent = t('vetEnterLocation'); return; }
    search.disabled = true;
    status.textContent = t('loading');
    results.replaceChildren();
    try {
      const response = await api(`/geo/search?q=${encodeURIComponent(address)}`);
      if (address !== query() || !results.isConnected) return;
      const places = Array.isArray(response) ? response : response.results || [];
      for (const place of places) {
        const point = vetCoordinates(place.lat, place.lon ?? place.lng);
        if (!point) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-ghost';
        button.textContent = place.display_name || address;
        button.addEventListener('click', () => {
          if (address !== query()) return;
          setPoint(point, true);
          status.textContent = button.textContent;
          results.replaceChildren();
        });
        results.appendChild(button);
      }
      status.textContent = results.childElementCount ? t('vetChooseLocation') : t('vetLocationUnavailable');
    } catch {
      status.textContent = t('vetLocationUnavailable');
    } finally {
      search.disabled = false;
    }
  });
  return {
    get,
    hasInput: () => Boolean(latInput.value || lngInput.value),
    clear: () => { setPoint(null); results.replaceChildren(); status.textContent = t('vetLocationHelp'); },
    remove: () => locationMap?.remove(),
  };
}

function showVetProfileStatus(status, reason) {
  const rejected = status === 'rejected';
  const notice = document.getElementById('vet-review-status');
  const reviewReason = document.getElementById('vet-review-reason');
  notice.dataset.rejected = String(rejected);
  notice.textContent = t(rejected ? 'vetReviewRejected' : 'vetReviewPending');
  reviewReason.hidden = !rejected || !reason;
  reviewReason.textContent = reviewReason.hidden ? '' : `${t('vetReviewReason')} ${reason}`;
}

async function loadVetProfile(user) {
  showVetProfileStatus(user.verificationStatus);
  const token = Auth.token;
  const form = document.getElementById('vet-profile-form');
  const address = form.elements.namedItem('address');
  profilePicker?.remove();
  form.reset();
  profilePicker = createVetLocationPicker(document.getElementById('vet-profile-location'), () => address.value.trim());
  address.oninput = () => profilePicker.clear();
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const { vet } = await api('/vets/me/profile');
    if (token !== Auth.token || !document.getElementById('view-vet-pending').classList.contains('active')) return;
    showVetProfileStatus(vet.verificationStatus, vet.verificationReason);
    for (const input of form.elements) {
      if (input.name) input.value = vet[input.name] || '';
    }
    profilePicker.remove();
    profilePicker = createVetLocationPicker(document.getElementById('vet-profile-location'),
      () => address.value.trim(), vetCoordinates(vet.lat, vet.lng));
  } catch (error) {
    if (token === Auth.token) toast(localizeClientError(error.message));
  } finally {
    if (token === Auth.token) submit.disabled = false;
  }
}

async function refreshVetProfile() {
  const token = Auth.token;
  const button = document.getElementById('vet-refresh-verification');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const { user } = await api('/me');
    if (token !== Auth.token) return;
    Auth.user = user;
    if (user.verificationStatus !== 'verified' && document.getElementById('view-vet-pending').classList.contains('active')) {
      const { vet } = await api('/vets/me/profile');
      if (token === Auth.token) showVetProfileStatus(vet.verificationStatus, vet.verificationReason);
      return;
    }
    routeToRoleHome(user.role, user);
  } catch (error) {
    if (token === Auth.token) toast(localizeClientError(error.message));
  } finally {
    button.disabled = false;
  }
}

async function submitVetProfile(event) {
  event.preventDefault();
  const token = Auth.token;
  const body = Object.fromEntries(new FormData(event.currentTarget));
  const coords = profilePicker.get();
  if (!coords && profilePicker.hasInput()) return toast(t('vetInvalidCoordinates'));
  const button = event.submitter;
  button.disabled = true;
  try {
    const { vet } = await api('/vets/me/profile', {
      method: 'PATCH',
      body: { ...body, lat: coords?.lat ?? null, lng: coords?.lng ?? null, resubmit: Auth.user.verificationStatus === 'rejected' },
    });
    if (token !== Auth.token) return;
    Auth.user = { ...Auth.user, verificationStatus: vet.verificationStatus };
    showVetProfileStatus(vet.verificationStatus, vet.verificationReason);
    toast(t('vetCredentialsSaved'));
  } catch (error) {
    if (token === Auth.token) toast(localizeClientError(error.message));
  } finally {
    button.disabled = false;
  }
}

function resetVetDashboard() {
  closeModal();
  document.getElementById('modal-box').replaceChildren();
  map?.remove();
  profilePicker?.remove();
  map = markerCluster = hotspotLayer = streetTiles = profilePicker = null;
  allReports = [];
  priorityById.clear();
  markerById.clear();
  topVetCluster = null;
  hotspotRequest++;
  caseListRequest++;
  for (const id of ['case-list', 'map', 'vet-map-fallback', 'outbreak-banner', 'hotspot-info', 'vet-profile-location']) {
    document.getElementById(id).replaceChildren();
  }
  document.getElementById('hotspot-info').classList.remove('show');
  document.getElementById('btn-hotspots').classList.remove('active');
  document.getElementById('btn-hotspots').setAttribute('aria-pressed', 'false');
  document.getElementById('case-list').setAttribute('aria-busy', 'false');
  document.getElementById('vet-map-fallback').hidden = true;
  document.getElementById('vet-case-refresh-status').hidden = true;
  document.getElementById('outbreak-banner').hidden = true;
  document.getElementById('vet-profile-form').reset();
  for (const id of ['filter-risk', 'filter-animal', 'filter-status', 'filter-village']) document.getElementById(id).value = '';
  document.getElementById('filter-sort').value = 'priority';
  setVetPane('queue');
}

function initVetDashboard() {
  if (map) {
    map.invalidateSize();
  } else if (typeof L !== 'undefined') {
    map = L.map('map', { maxZoom: VET_TILE_OPTIONS.maxZoom }).setView(ODISHA_CENTER, 10);
    markerCluster = typeof L.markerClusterGroup === 'function' ? L.markerClusterGroup({ maxClusterRadius: 45 }) : L.layerGroup();
    markerCluster.addTo(map);
    hotspotLayer = L.layerGroup();
    streetTiles = L.tileLayer(VET_TILE_URL, VET_TILE_OPTIONS);
    streetTiles.on('tileerror', () => {
      if (!streetTiles.getContainer()?.querySelector('.leaflet-tile-loaded')) showVetMapFallback(true);
    });
    streetTiles.on('tileload', () => { if (navigator.onLine) showVetMapFallback(false); });
    streetTiles.addTo(map);
  }
  if (map && !navigator.onLine) showVetMapFallback(true);
  document.querySelector('#view-vet .map-toolbar').hidden = !map || !document.getElementById('vet-map-fallback').hidden;
  refreshVetDashboard();
}

function refreshVetDashboard() {
  loadReports();
  loadOutbreakForecast();
}

function showVetMapFallback(unavailable) {
  const fallback = document.getElementById('vet-map-fallback');
  fallback.hidden = !unavailable;
  document.querySelector('#view-vet .map-toolbar').hidden = unavailable;
  if (unavailable) applyFilters();
}

window.addEventListener('offline', () => { if (map) showVetMapFallback(true); });
window.addEventListener('online', () => { streetTiles?.redraw(); });

function setVetPane(pane) {
  document.querySelector('#view-vet .vet-shell').dataset.pane = pane;
  for (const button of document.querySelectorAll('[data-vet-pane]')) {
    button.setAttribute('aria-pressed', String(button.dataset.vetPane === pane));
  }
  if (pane === 'map') requestAnimationFrame(() => map?.invalidateSize());
}

function locateMe() {
  if (!map) return toast(t('mapUnavailable'));
  if (!navigator.geolocation) return toast(t('gpsUnsupported'));
  navigator.geolocation.getCurrentPosition(
    pos => map?.setView([pos.coords.latitude, pos.coords.longitude], 13),
    () => toast(t('locationError'))
  );
}

async function loadReports() {
  const token = Auth.token;
  const request = ++caseListRequest;
  const list = document.getElementById('case-list');
  const notice = document.getElementById('vet-case-refresh-status');
  list.setAttribute('aria-busy', 'true');
  notice.hidden = false;
  notice.textContent = t('loading');
  try {
    const [{ reports }, dispatch] = await Promise.all([
      api('/reports'),
      api('/dispatch/queue').catch(error => {
        if (token === Auth.token) toast(localizeClientError(error.message));
        return { queue: [] };
      }),
    ]);
    if (token !== Auth.token || request !== caseListRequest) return;
    allReports = reports;
    priorityById = new Map(dispatch.queue.map(item => [item.reportId, item.priorityScore]));
    document.getElementById('stat-total').textContent = reports.length;
    for (const risk of Object.keys(VET_RISK_COLORS)) {
      document.getElementById(`stat-${risk}`).textContent = reports.filter(r => r.riskLevel === risk).length;
    }
    applyFilters();
    notice.hidden = true;
  } catch (error) {
    if (token !== Auth.token || request !== caseListRequest) return;
    if (error.message === 'vet_verification_required') {
      resetVetDashboard();
      refreshVetProfile();
    } else {
      notice.textContent = localizeClientError(error.message);
    }
  } finally {
    if (request === caseListRequest) list.setAttribute('aria-busy', 'false');
  }
}

async function loadOutbreakForecast() {
  const token = Auth.token;
  const banner = document.getElementById('outbreak-banner');
  try {
    const forecast = await api('/ai/forecast');
    if (token !== Auth.token) return;
    const clusters = forecast.clusters || forecast.clusterForecasts || [];
    topVetCluster = clusters.find(cluster => cluster.alertLevel === 'OUTBREAK_WARNING') || clusters[0];
    banner.hidden = !topVetCluster;
    if (!topVetCluster) return;
    const warning = topVetCluster.alertLevel === 'OUTBREAK_WARNING';
    banner.className = `outbreak-forecast-banner ${warning ? 'critical' : 'high'}`;
    const trend = t(`vetTrend_${topVetCluster.trend}`);
    const ratio = topVetCluster.rt == null ? '' : ` · ${t('vetReportRatio')} ${topVetCluster.rt}`;
    const weather = topVetCluster.weatherSource === 'Unavailable' ? t('vetWeatherUnavailable') : topVetCluster.weatherSource;
    const projection = topVetCluster.projectedReports14d == null ? '' : ` · ${t('vetProjectedReports')} ${topVetCluster.projectedReports14d}`;
    const anomaly = topVetCluster.anomalyZ == null ? '' : ` · ${t('vetReportingAnomaly')} ${topVetCluster.anomalyZ}`;
    const ring = topVetCluster.ringVaccinationKm ? ` · Ring ${topVetCluster.ringVaccinationKm} km` : '';
    const prov = forecast.provenance?.engine || 'OutbreakForecaster';
    banner.innerHTML = `<span>${escapeHtml(t(warning ? 'vetOutbreakWarning' : 'vetOutbreakWatch'))} · ${clusters.length} ${escapeHtml(t('vetClusters'))} · ${escapeHtml(trend)}${escapeHtml(ratio)}${escapeHtml(anomaly)}${escapeHtml(projection)}${escapeHtml(ring)} · ${escapeHtml(weather)} <span class="provenance-pill local">${escapeHtml(prov)}</span></span>
      <button type="button" class="btn btn-ghost" onclick="openVetAlert()">${escapeHtml(t('vetDraftAdvisory'))}</button>`;
  } catch (error) {
    if (token !== Auth.token) return;
    topVetCluster = null;
    banner.hidden = false;
    banner.className = 'outbreak-forecast-banner';
    banner.textContent = t('vetForecastUnavailable');
  } finally {
    if (token === Auth.token) map?.invalidateSize();
  }
}

function setVetRisk(risk) {
  document.getElementById('filter-risk').value = risk;
  applyFilters();
}

function applyFilters() {
  const risk = document.getElementById('filter-risk').value;
  const animalType = document.getElementById('filter-animal').value;
  const status = document.getElementById('filter-status').value;
  const village = document.getElementById('filter-village').value.trim().toLowerCase();
  const byPriority = document.getElementById('filter-sort').value === 'priority';
  for (const button of document.querySelectorAll('[data-vet-risk]')) {
    button.setAttribute('aria-pressed', String(button.dataset.vetRisk === risk));
  }
  const reports = allReports.filter(r => (!risk || r.riskLevel === risk) &&
    (!animalType || r.animalType === animalType) && (!status || r.status === status) &&
    (!village || (r.village || '').toLowerCase().includes(village)));
  reports.sort((a, b) =>
    (byPriority ? (priorityById.get(b.id) || 0) - (priorityById.get(a.id) || 0) : 0) ||
    Date.parse(b.reportedAt) - Date.parse(a.reportedAt)
  );
  renderCaseList(reports);
  if (map) {
    renderMarkers(reports);
    const fallback = document.getElementById('vet-map-fallback');
    if (!fallback.hidden) renderOfflineCasePlot(reports, fallback);
  } else renderOfflineCasePlot(reports);
}

function renderCaseList(reports) {
  const list = document.getElementById('case-list');
  if (!reports.length) {
    list.innerHTML = emptyState('📭', t('noCasesFilters'));
    return;
  }
  list.innerHTML = reports.map(report => {
    const score = priorityById.get(report.id);
    return `<button type="button" class="case-item ${escapeHtml(report.riskLevel)}" data-vet-case="${escapeHtml(report.id)}">
      <span class="top-row">
        <span class="animal">${escapeHtml(animalLabel(report.animalType))}</span>
        <span class="risk-badge ${escapeHtml(report.riskLevel)}">${t('risk_' + report.riskLevel)}</span>
      </span>
      <span class="village">${escapeHtml(vetPlace(report))}</span>
      <span class="farmer">${escapeHtml(report.farmerName)}</span>
      <span class="time">${timeAgo(report.reportedAt)} · <span class="status-pill ${escapeHtml(report.status)}">${statusLabel(report.status)}</span></span>
      ${score == null ? '' : `<span class="vet-queue-score">${t('vetPriority')} ${score}/100</span>`}
      ${report.notifiableFlag || report.aiTriage?.notifiableFlag ? `<span class="vet-notifiable">${t('vetNotifiable')}</span>` : ''}
    </button>`;
  }).join('');
  list.onclick = event => {
    const button = event.target.closest('[data-vet-case]');
    if (button) flyToCase(button.dataset.vetCase);
  };
}

function renderMarkers(reports) {
  markerCluster.clearLayers();
  markerById.clear();
  for (const report of reports) {
    const coords = vetCoordinates(report.lat, report.lng);
    if (!coords) continue;
    const icon = L.divIcon({
      className: 'vet-map-marker',
      html: `<span style="background:${VET_RISK_COLORS[report.riskLevel] || VET_RISK_COLORS.low}"></span>`,
      iconSize: [44, 44], iconAnchor: [22, 22],
    });
    const marker = L.marker([coords.lat, coords.lng], { icon, title: `${animalLabel(report.animalType)} · ${vetPlace(report)}` });
    marker.on('click', () => openVetCase(report.id));
    markerCluster.addLayer(marker);
    markerById.set(report.id, marker);
  }
}

function flyToCase(id) {
  const marker = markerById.get(id);
  if (map && marker) {
    map.setView(marker.getLatLng(), 14);
    markerCluster.zoomToShowLayer?.(marker);
  }
  openVetCase(id);
}

function renderOfflineCasePlot(reports, mapElement = document.getElementById('map')) {
  const points = reports.flatMap(report => {
    const coords = vetCoordinates(report.lat, report.lng);
    return coords ? [{ report, ...coords }] : [];
  });
  if (!points.length) {
    mapElement.innerHTML = `<p class="vet-offline-label">${t('vetNoLocatedCases')}</p>`;
    return;
  }
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const { lat, lng } of points) {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
  }
  const unlocatedCount = reports.length - points.length;
  mapElement.innerHTML = `<p class="vet-offline-label">${escapeHtml(t('vetOfflineMap'))} (${points.length} mapped${unlocatedCount ? `, ${unlocatedCount} unlocated` : ''})</p>
    <svg class="offline-svg-map" viewBox="0 0 440 320" role="group" aria-label="${escapeHtml(t('vetOfflineMap'))}">
      <rect x="28" y="28" width="384" height="264" fill="none" stroke="var(--border)" />
      <text x="28" y="18" font-size="10" fill="var(--ink-muted)">Lat ${minLat.toFixed(2)}–${maxLat.toFixed(2)} · Lng ${minLng.toFixed(2)}–${maxLng.toFixed(2)}</text>
      ${points.map(({ report, lat, lng }) => {
        const x = 28 + (maxLng === minLng ? 0.5 : (lng - minLng) / (maxLng - minLng)) * 384;
        const y = 292 - (maxLat === minLat ? 0.5 : (lat - minLat) / (maxLat - minLat)) * 264;
        const label = `${animalLabel(report.animalType)} · ${vetPlace(report)} · ${t('risk_' + report.riskLevel)}`;
        return `<circle cx="${x}" cy="${y}" r="19" fill="transparent" role="button" tabindex="0" aria-label="${escapeHtml(label)}" data-vet-case="${escapeHtml(report.id)}" /><circle cx="${x}" cy="${y}" r="8" class="vet-plot-dot" fill="${VET_RISK_COLORS[report.riskLevel] || VET_RISK_COLORS.low}" aria-hidden="true" />`;
      }).join('')}
    </svg>`;
  const plot = mapElement.querySelector('svg');
  const activate = event => {
    const point = event.target.closest('[data-vet-case]');
    if (point) { event.preventDefault(); openVetCase(point.dataset.vetCase); }
  };
  plot.addEventListener('click', activate);
  plot.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') activate(event);
  });
}

async function toggleHotspots() {
  if (!map) return toast(t('mapUnavailable'));
  const button = document.getElementById('btn-hotspots');
  const badge = document.getElementById('hotspot-info');
  const show = button.classList.toggle('active');
  button.setAttribute('aria-pressed', String(show));
  const request = ++hotspotRequest;
  hotspotLayer.clearLayers();
  badge.classList.remove('show');
  if (!show) {
    map.removeLayer(hotspotLayer);
    return;
  }
  try {
    const { hotspots } = await api('/hotspots');
    if (request !== hotspotRequest) return;
    for (const item of hotspots) {
      const color = getComputedStyle(document.documentElement).getPropertyValue(`--risk-${item.riskLevel}`).trim();
      const circle = L.circle([item.lat, item.lng], { radius: 5000, color, fillOpacity: 0.18, weight: 2 });
      circle.bindPopup(`<b>${item.count} ${t('vetCasesInCluster')}</b><br>${escapeHtml(localizeBackendText(item.topDisease))}<br>${item.villages.map(escapeHtml).join(', ')}`);
      hotspotLayer.addLayer(circle);
    }
    const top = [...hotspots].sort((a, b) => b.count - a.count)[0];
    badge.textContent = top ? `${top.count} ${t('vetCasesInCluster')} · ${localizeBackendText(top.topDisease)}` : t('clustersNone');
    badge.classList.add('show');
    hotspotLayer.addTo(map);
  } catch (error) {
    if (request !== hotspotRequest) return;
    button.classList.remove('active');
    button.setAttribute('aria-pressed', 'false');
    toast(localizeClientError(error.message));
  }
}

function vetModalIsOpen(element) {
  return element?.isConnected && document.getElementById('modal-overlay').open;
}

async function openVetCase(id) {
  const token = Auth.token;
  openVetDialog('case', `${vetCloseButton()}<h2 id="vet-modal-title">${t('vetCaseDetail')}</h2>
    <p id="vet-loading-case" role="status">${t('loading')}</p>`);
  const loading = document.getElementById('vet-loading-case');
  try {
    const { report } = await api('/reports/' + encodeURIComponent(id));
    if (token === Auth.token && vetModalIsOpen(loading)) renderVetCase(report);
  } catch (error) {
    if (token === Auth.token && vetModalIsOpen(loading)) loading.textContent = localizeClientError(error.message);
  }
}

async function renderVetCase(report, focusId) {
  const { id } = report;
  const endpoint = '/reports/' + encodeURIComponent(id);
  const triage = report.aiTriage || {};
  const photo = safePhotoSrc(report.photoUrl || report.photoData);
  const phone = normalizeIndianPhone(report.farmerPhone || '');
  const differentials = (triage.top3Differentials || []).slice(0, 3).map(item => {
    const disease = localizeBackendText(item.disease);
    const matched = (item.matchedSymptoms || []).map(symptomLabel).join(', ');
    return `${disease} · ${t('vetTriageScore')} ${item.score}${matched ? ' · ' + matched : ''}`;
  });
  const statusFlow = ['under_review', 'vet_assigned', 'visited', 'resolved'].filter(s => s !== report.status);
  const canAssign = ['new', 'under_review', 'vet_assigned'].includes(report.status);

  openVetDialog('case', `${vetCloseButton()}
    <h2 id="vet-modal-title">${escapeHtml(animalLabel(report.animalType))} · ${t('vetCaseDetail')}</h2>
    <div class="stack vet-case-detail">
      <div class="vet-case-heading-line">
        <span class="risk-badge ${escapeHtml(report.riskLevel)}">${t('risk_' + report.riskLevel)}</span>
        <span class="status-pill ${escapeHtml(report.status)}">${escapeHtml(statusLabel(report.status))}</span>
      </div>
      <p>${escapeHtml(report.farmerName)} · ${escapeHtml(vetPlace(report))}</p>
      <p class="muted">${escapeHtml(timeAgo(report.reportedAt))}</p>
      ${report.assignedVetName ? `<p>${t('vetAssigned')}: ${escapeHtml(report.assignedVetName)}</p>` : ''}
      <div class="vet-actions">
        ${phone.ok ? `<a class="btn btn-ghost" href="tel:+91${phone.phone}">${t('call')} +91${phone.phone}</a>` : ''}
        ${vetDirections(report)}
      </div>
      <div class="status-btn-group" role="group" aria-label="Update case status">
        ${statusFlow.map((s, idx) => `<button class="btn ${idx === 0 ? 'btn-primary' : 'btn-ghost'} vet-case-action" data-next-status="${s}" ${idx === 0 ? 'id="vet-case-status"' : ''} type="button">${escapeHtml(statusLabel(s))}</button>`).join('')}
      </div>
      <p id="vet-case-error" class="vet-action-error" role="alert"></p>
      ${report.symptoms?.length ? `<p>${report.symptoms.map(item => escapeHtml(symptomLabel(item))).join(', ')}</p>` : ''}
      ${report.otherSymptomText ? `<p>${t('farmerSaid')}: ${escapeHtml(report.otherSymptomText)}</p>` : ''}
      ${photo ? `<div id="vet-case-photo" aria-live="polite">${t('loading')}</div>` : ''}
      ${differentials.length ? `<section><h3>${t('vetDifferentials')}</h3><p class="muted">${t('vetLocalTriage')}</p>${vetList(differentials)}</section>` : ''}
      <section><h3>${t('caseTimeline')}</h3><ol class="vet-case-timeline">${(report.statusHistory?.length ? report.statusHistory : [{ status: report.status, at: report.reportedAt }]).map(event => {
        const timestamp = Date.parse(event.at);
        const date = Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString(currentLang) : '';
        return `<li><strong>${escapeHtml(statusLabel(event.status))}</strong>
          <span class="muted">${[date, event.by].filter(Boolean).map(escapeHtml).join(' · ')}</span></li>`;
      }).join('')}</ol></section>
      ${canAssign ? `<section><h3>${t('vetDispatchOptions')}</h3><div id="vet-case-dispatch" class="stack" aria-live="polite">${t('loading')}</div></section>` : ''}
      <section><h3>${t('vetClinicalSupport')}</h3><div id="vet-case-support" class="copilot-drawer" aria-live="polite">${t('loading')}</div></section>
    </div>`);
  if (focusId) document.getElementById(focusId)?.focus();

  const modal = document.getElementById('vet-case-support');
  let saving = false;
  const change = async (suffix, body) => {
    if (saving) return;
    saving = true;
    const actions = [...document.querySelectorAll('.vet-case-action')];
    const token = Auth.token;
    const errorNotice = document.getElementById('vet-case-error');
    errorNotice.textContent = '';
    actions.forEach(action => { action.disabled = true; });
    try {
      const { report: updated } = await api(endpoint + suffix, { method: 'PATCH', body });
      if (token !== Auth.token || !document.getElementById('view-vet').classList.contains('active')) return;
      allReports = allReports.map(item => item.id === id ? updated : item);
      if (vetModalIsOpen(modal)) renderVetCase(updated, 'vet-case-status');
      toast(t('vetCaseUpdated'));
      refreshVetDashboard();
    } catch (error) {
      if (token === Auth.token && vetModalIsOpen(errorNotice)) errorNotice.textContent = localizeClientError(error.message);
    } finally {
      saving = false;
      if (vetModalIsOpen(modal)) {
        document.querySelectorAll('.vet-case-action').forEach(action => { action.disabled = false; });
      }
    }
  };
  document.querySelectorAll('[data-next-status]').forEach(btn => {
    btn.addEventListener('click', () => change('', { status: btn.dataset.nextStatus }));
  });

  if (photo) displayVetPhoto(photo, document.getElementById('vet-case-photo'));
  if (canAssign) {
    const dispatch = document.getElementById('vet-case-dispatch');
    api(`/dispatch/recommendations/${encodeURIComponent(id)}`).then(({ recommendations }) => {
      if (!vetModalIsOpen(dispatch)) return;
      const candidateDetails = candidate => {
        const distance = candidate.distanceKm == null ? t('locationUnknown') : `${candidate.distanceKm} km · ~${candidate.etaMinutes} min`;
        const caseload = candidate.activeCases == null ? '' : ` · ${candidate.activeCases} ${t('vetActiveCases')}`;
        return `${candidate.name} · ${distance}${caseload}`;
      };
      const vets = recommendations.filter(item => item.vetId && item.vetId !== report.assignedVetId);
      const facilities = recommendations.filter(item => !item.vetId).slice(0, 3);
      dispatch.innerHTML = `${vets.length ? `<form class="stack" id="vet-case-assignment">
        <div class="field"><label for="vet-assignee">${t('vetVerified')}</label>
        <select id="vet-assignee" class="vet-case-action" name="vetId" required${saving ? ' disabled' : ''}>
          <option value="">${t('vetChooseAssignee')}</option>
          ${vets.map(candidate => `<option value="${escapeHtml(candidate.vetId)}">${escapeHtml(candidateDetails(candidate))}</option>`).join('')}
        </select></div>
        <button type="submit" class="btn btn-ghost vet-case-action"${saving ? ' disabled' : ''}>${t('vetAssign')}</button>
        </form>` : ''}${facilities.length ? `<details><summary>${t('vetGovernmentFacility')}</summary>${vetList(facilities.map(candidateDetails))}</details>` : ''}` || `<p>${t('vetNoDispatchOptions')}</p>`;
      dispatch.querySelector('form')?.addEventListener('submit', event => {
        event.preventDefault();
        const vetId = new FormData(event.currentTarget).get('vetId');
        if (vetId) change('/assign', { vetId });
      });
    }).catch(error => {
      if (vetModalIsOpen(dispatch)) dispatch.textContent = localizeClientError(error.message);
    });
  }

  try {
    const support = await api(`/ai/vet-copilot/${encodeURIComponent(id)}`);
    if (!vetModalIsOpen(modal)) return;
    const steps = Array.isArray(support.checklist) ? support.checklist : (support.actions || support.steps || []);
    const provLabel = support.provenance?.engine || support.provenance?.mode || t('vetProtocolRules');
    const confText = Number.isFinite(support.confidence) ? ` · ${Math.round(support.confidence * 100)}%` : '';
    const safetyCards = [
      support.milkWithdrawal ? `<div class="safety-banner"><strong>${escapeHtml(t('vetMilkWithdrawal'))}</strong>${escapeHtml(support.milkWithdrawal)}</div>` : '',
      support.meatWithdrawal ? `<div class="safety-banner"><strong>${escapeHtml(t('vetMeatWithdrawal'))}</strong>${escapeHtml(support.meatWithdrawal)}</div>` : '',
      support.zoonoticPPE ? `<div class="safety-banner"><strong>${escapeHtml(t('vetZoonoticPPE'))}</strong>${escapeHtml(support.zoonoticPPE)}</div>` : '',
      support.carcassDisposal ? `<div class="safety-banner"><strong>${escapeHtml(t('vetCarcassDisposal'))}</strong>${escapeHtml(support.carcassDisposal)}</div>` : '',
    ].filter(Boolean).join('');
    const climateSummary = support.climateContext
      ? `<p class="muted">${escapeHtml(t('vetCaseClimateFit'))}: ${escapeHtml(support.climateContext.weatherSource || '')}${support.climateContext.thi != null ? ` · THI ${escapeHtml(String(support.climateContext.thi))}` : ''}${support.climateContext.caseClimateFit ? ` (${escapeHtml(support.climateContext.caseClimateFit)})` : ''}</p>`
      : '';
    modal.innerHTML = `<span class="provenance-pill local">${escapeHtml(provLabel)}${escapeHtml(confText)}</span>
      ${climateSummary}
      ${safetyCards}
      ${support.warnings?.length ? `<div class="safety-banner"><strong>${escapeHtml(t('vetSafetyNotes'))}</strong>${vetList(support.warnings)}</div>` : ''}
      ${steps.length ? vetList(steps) : ''}`;
  } catch (error) {
    if (vetModalIsOpen(modal)) modal.textContent = localizeClientError(error.message);
  }
}

async function displayVetPhoto(path, container) {
  const image = new Image();
  image.alt = t('vetCasePhoto');
  image.addEventListener('error', () => { container.textContent = t('vetPhotoUnavailable'); }, { once: true });
  try {
    if (path.startsWith('/uploads/')) {
      const response = await fetch(path, { headers: { Authorization: `Bearer ${Auth.token}` } });
      if (!response.ok) throw new Error('Photo unavailable');
      const blob = await response.blob();
      if (!vetModalIsOpen(container)) return;
      if (!/^image\/(?:jpeg|png|webp)$/.test(blob.type)) throw new Error('Unsupported photo type');
      const url = URL.createObjectURL(blob);
      const revoke = () => URL.revokeObjectURL(url);
      image.addEventListener('load', revoke, { once: true });
      image.addEventListener('error', revoke, { once: true });
      image.src = url;
    } else {
      image.src = path;
    }
    container.replaceChildren(image);
  } catch {
    if (vetModalIsOpen(container)) container.textContent = t('vetPhotoUnavailable');
  }
}

function openVetNewCase() {
  openVetDialog('phone-in', `
    ${vetCloseButton()}
    <h2 id="vet-modal-title">${t('logPhoneCase')}</h2>
    <p class="muted">${t('ivrCaseHelp')}</p>
    <form class="stack" id="vet-phone-form">
      <div class="field"><label for="nc-farmer">${t('farmerNameLabel')}</label><input id="nc-farmer" name="farmerName" maxlength="120" required></div>
      <div class="field"><label for="nc-phone">${t('farmerPhoneLabel')}</label><input id="nc-phone" name="farmerPhone" type="tel" maxlength="24" required></div>
      <div class="field"><label for="nc-animal">${t('animalLabel')}</label>
        <select id="nc-animal" name="animalType">${ANIMALS.map(a => `<option value="${a.id}">${escapeHtml(animalLabel(a.id))}</option>`).join('')}</select>
      </div>
      <fieldset class="vet-fieldset"><legend>${t('symptomsLabel')}</legend>
        <div class="vet-pick-list" id="nc-symptoms">${SYMPTOMS.map(s => `<label><input type="checkbox" name="symptoms" value="${s.id}">${escapeHtml(symptomLabel(s.id))}</label>`).join('')}</div>
      </fieldset>
      <div class="field"><label for="nc-duration">${t('vetSymptomDuration')}</label>
        <select id="nc-duration" name="duration">${DURATIONS.map(d => `<option value="${d.id}">${escapeHtml(durationLabel(d.id))}</option>`).join('')}</select>
      </div>
      <div class="field"><label for="nc-village">${t('villageLabel')}</label><input id="nc-village" name="village" maxlength="100"></div>
      <div class="field"><label for="nc-district">${t('districtLabel')}</label><input id="nc-district" name="district" maxlength="100"></div>
      <div class="field"><label for="nc-state">${t('vetState')}</label><input id="nc-state" name="state" maxlength="100" placeholder="${escapeHtml(t('vetState'))}"></div>
      <div id="nc-location"></div>
      <p class="vet-action-error" id="vet-phone-error" role="alert"></p>
      <button class="btn btn-primary" type="submit">${t('saveCase')}</button>
    </form>`);
  const form = document.getElementById('vet-phone-form');
  const errorNotice = document.getElementById('vet-phone-error');
  const addressFields = ['village', 'district', 'state'].map(name => form.elements.namedItem(name));
  const picker = createVetLocationPicker(document.getElementById('nc-location'), () => {
    const values = addressFields.map(field => field.value.trim());
    return values[0] || values[1] ? [...values, 'India'].filter(Boolean).join(', ') : '';
  });
  for (const field of addressFields) field.addEventListener('input', picker.clear);
  document.getElementById('modal-overlay').addEventListener('close', picker.remove, { once: true });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const data = new FormData(form);
    const phone = normalizeIndianPhone(data.get('farmerPhone'));
    errorNotice.textContent = '';
    if (!phone.ok) {
      errorNotice.textContent = t('validFarmerPhone');
      form.elements.namedItem('farmerPhone').focus();
      return;
    }
    if (!data.getAll('symptoms').length) {
      errorNotice.textContent = t('vetSelectSymptom');
      form.querySelector('[name="symptoms"]').focus();
      return;
    }
    const coords = picker.get();
    if (!coords && picker.hasInput()) {
      errorNotice.textContent = t('vetInvalidCoordinates');
      return;
    }
    const button = event.submitter;
    const token = Auth.token;
    button.disabled = true;
    try {
      await api('/reports/phone-in', {
        method: 'POST',
        body: { ...Object.fromEntries(data), farmerPhone: phone.phone, symptoms: data.getAll('symptoms'), ...coords },
      });
      if (token !== Auth.token) return;
      if (vetModalIsOpen(form)) closeModal();
      toast(coords ? t('phoneCaseSaved') : t('vetUnlocatedCaseSaved'));
      refreshVetDashboard();
    } catch (error) {
      if (token === Auth.token && vetModalIsOpen(errorNotice)) errorNotice.textContent = localizeClientError(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

function openVetRoutePlanner() {
  const active = allReports.filter(report => !['resolved', 'archived'].includes(report.status));
  const candidates = new Map(active.filter(report => vetCoordinates(report.lat, report.lng)).map(report => [report.id, report]));
  const unlocated = active.filter(report => !candidates.has(report.id));
  openVetDialog('route', `${vetCloseButton()}
    <img class="badge-asset" src="/assets/badges/1962-mvu-badge.svg" alt="1962 MVU" onerror="this.hidden=true">
    <h2 id="vet-modal-title">${t('vetRoutePlanner')}</h2>
    ${unlocated.length ? `<details><summary>${t('vetUnlocatedStops')} (${unlocated.length})</summary>
      ${vetList(unlocated.map(report => `${animalLabel(report.animalType)} · ${vetPlace(report)}`))}</details>` : ''}
    ${candidates.size ? `<form id="vet-route-form" class="stack">
      <div class="vet-actions">
        <button class="btn btn-ghost" type="button" id="vet-route-gps">${t('myLocation')}</button>
        <button class="btn btn-ghost" type="button" id="vet-route-clinic">${t('vetUseClinic')}</button>
      </div>
      <div class="vet-coordinate-fields">
        <div class="field"><label for="vet-start-lat">${t('vetLatitude')}</label><input id="vet-start-lat" name="lat" type="number" min="-90" max="90" step="any" required></div>
        <div class="field"><label for="vet-start-lng">${t('vetLongitude')}</label><input id="vet-start-lng" name="lng" type="number" min="-180" max="180" step="any" required></div>
      </div>
      <fieldset class="vet-fieldset"><legend>${t('vetSelectStops')}</legend>
        <div class="vet-pick-list" id="vet-route-cases">${[...candidates.values()].map(report =>
          `<label><input type="checkbox" name="reportIds" value="${escapeHtml(report.id)}">${escapeHtml(animalLabel(report.animalType))} · ${escapeHtml(vetPlace(report))} · ${escapeHtml(report.farmerName)}</label>`
        ).join('')}</div>
      </fieldset>
      <button type="submit" class="btn btn-primary">${t('vetOptimizeRoute')}</button>
      <p id="vet-route-error" class="vet-action-error" role="alert"></p>
      <div id="vet-route-result" class="stack" aria-live="polite"></div>
    </form>` : `<p>${t('vetNoLocatedCases')}</p>`}`);
  if (!candidates.size) return;
  const form = document.getElementById('vet-route-form');
  const result = document.getElementById('vet-route-result');
  const notice = document.getElementById('vet-route-error');
  const calculateButton = form.querySelector('[type="submit"]');
  let revision = 0;
  let planning = false;
  let orderedIds = [];
  const clearRoute = () => {
    revision++;
    orderedIds = [];
    result.replaceChildren();
    notice.textContent = '';
  };
  form.addEventListener('input', clearRoute);
  const setStart = point => {
    if (!vetModalIsOpen(form)) return;
    const coords = vetCoordinates(point.lat, point.lng);
    if (!coords) return toast(t('locationUnknown'));
    form.elements.namedItem('lat').value = coords.lat;
    form.elements.namedItem('lng').value = coords.lng;
    clearRoute();
  };
  document.getElementById('vet-route-gps').onclick = () => {
    if (!navigator.geolocation) return toast(t('gpsUnsupported'));
    navigator.geolocation.getCurrentPosition(pos => setStart({
      lat: pos.coords.latitude, lng: pos.coords.longitude,
    }), () => toast(t('locationError')), { timeout: 10000 });
  };
  document.getElementById('vet-route-clinic').onclick = async () => {
    try {
      const { vet } = await api('/vets/me/profile');
      setStart(vet);
    } catch (error) {
      if (vetModalIsOpen(form)) toast(localizeClientError(error.message));
    }
  };
  async function calculateRoute(requestedIds, optimize, focusId) {
    if (planning) return;
    const data = new FormData(form);
    const start = vetCoordinates(data.get('lat'), data.get('lng'));
    if (!start) { notice.textContent = t('vetInvalidCoordinates'); return; }
    if (!requestedIds.length || requestedIds.length > 15) { notice.textContent = t('vetSelectStops'); return; }
    const currentRevision = revision;
    planning = true;
    calculateButton.disabled = true;
    result.setAttribute('aria-busy', 'true');
    notice.textContent = '';
    try {
      const route = await api('/dispatch/optimize-route', {
        method: 'POST', body: { startLat: start.lat, startLng: start.lng, reportIds: requestedIds, optimize },
      });
      if (revision !== currentRevision || !vetModalIsOpen(result)) return;
      const legs = route.legs || [];
      orderedIds = route.orderedIds;
      result.innerHTML = legs.length
        ? `<p><strong>${route.totalDistanceKm} km</strong> · ${t('vetRouteEstimate')}</p>
           <ol class="vet-detail-list">${legs.map((stop, index) => {
             const report = candidates.get(stop.id);
             return `<li class="vet-route-leg" tabindex="-1" data-vet-route-stop="${escapeHtml(stop.id)}"><strong>${escapeHtml(vetPlace(report))}</strong> · ${escapeHtml(report.farmerName)}
               <p class="muted">${stop.distanceKm} km · ~${stop.etaMinutes} min</p>
               <div class="vet-actions">${vetDirections(report)}
                 <button class="btn btn-ghost" type="button" data-vet-route-index="${index}" data-vet-move="-1"${index === 0 ? ' disabled' : ''}>${t('vetMoveUp')}</button>
                 <button class="btn btn-ghost" type="button" data-vet-route-index="${index}" data-vet-move="1"${index === legs.length - 1 ? ' disabled' : ''}>${t('vetMoveDown')}</button>
               </div></li>`;
           }).join('')}</ol>`
        : `<p>${t('vetNoLocatedCases')}</p>`;
      if (focusId) [...result.querySelectorAll('[data-vet-route-stop]')].find(stop => stop.dataset.vetRouteStop === focusId)?.focus();
    } catch (error) {
      if (revision === currentRevision && vetModalIsOpen(result)) notice.textContent = localizeClientError(error.message);
    } finally {
      planning = false;
      calculateButton.disabled = false;
      result.setAttribute('aria-busy', 'false');
    }
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    calculateRoute(new FormData(form).getAll('reportIds'), true);
  });
  result.addEventListener('click', event => {
    const action = event.target.closest('[data-vet-move]');
    if (!action || planning) return;
    const index = Number(action.dataset.vetRouteIndex);
    const next = index + Number(action.dataset.vetMove);
    if (next < 0 || next >= orderedIds.length) return;
    const order = [...orderedIds];
    [order[index], order[next]] = [order[next], order[index]];
    calculateRoute(order, false, order[next]);
  });
}

const VET_ALERT_LANGUAGES = { en: 'English', hi: 'हिन्दी', or: 'ଓଡ଼ିଆ', mr: 'मराठी' };
const VET_ALERT_FIELDS = {
  title: 'vetAlertTitle',
  disease: 'vetAlertDisease',
  precautions: 'vetAlertPrecautions',
  avoid: 'vetAlertAvoid',
};

function openVetAlert() {
  openVetDialog('advisory', `${vetCloseButton()}
    <h2 id="vet-modal-title">${t('vetPublishAlert')}</h2>
    <form class="stack" id="vet-alert-form">
      <div class="field"><label for="vet-alert-area">${t('vetAlertArea')}</label>
        <input id="vet-alert-area" name="area" maxlength="100" value="${escapeHtml(topVetCluster?.area || '')}" required>
      </div>
      <button class="btn btn-ghost" type="button" id="vet-alert-draft">${t('vetDraftAlert')}</button>
      <p class="muted" id="vet-alert-provenance" role="status"></p>
      ${Object.entries(VET_ALERT_LANGUAGES).map(([lang, label]) =>
        `<details class="vet-alert-language"${lang === 'en' ? ' open' : ''}>
           <summary lang="${lang}">${label}</summary>
           <div class="stack">${Object.entries(VET_ALERT_FIELDS).map(([field, key]) => {
             const id = `vet-alert-${field}-${lang}`;
             const common = `id="${id}" name="${field}_${lang}" lang="${lang}"`;
             const required = lang === 'en' ? ' required' : '';
             const input = ['avoid', 'precautions'].includes(field)
               ? `<textarea ${common} rows="3" maxlength="4020"></textarea>`
               : `<input ${common} minlength="2" maxlength="200"${required}>`;
             return `<div class="field"><label for="${id}">${t(key)}</label>${input}</div>`;
           }).join('')}</div>
         </details>`
      ).join('')}
      <button class="btn btn-primary" type="submit">${t('vetReviewAlert')}</button>
    </form>
    <section id="vet-alert-review" class="vet-alert-preview stack" hidden aria-label="${escapeHtml(t('vetReviewAlert'))}">
      <div id="vet-alert-preview-content" class="stack"></div>
      <p id="vet-alert-error" class="vet-action-error" role="alert"></p>
      <div class="vet-actions">
        <button id="vet-alert-edit" class="btn btn-ghost" type="button">${t('back')}</button>
        <button id="vet-alert-publish" class="btn btn-primary" type="button">${t('vetPublishAlert')}</button>
      </div>
    </section>`);
  const form = document.getElementById('vet-alert-form');
  const draftButton = document.getElementById('vet-alert-draft');
  const provenance = document.getElementById('vet-alert-provenance');
  const review = document.getElementById('vet-alert-review');
  const preview = document.getElementById('vet-alert-preview-content');
  const notice = document.getElementById('vet-alert-error');
  const publish = document.getElementById('vet-alert-publish');
  const edit = document.getElementById('vet-alert-edit');
  let reviewedAdvisory;
  const field = (key, lang) => form.elements.namedItem(`${key}_${lang}`);
  form.addEventListener('invalid', event => {
    const group = event.target.closest('details');
    if (group) group.open = true;
  }, true);
  field('disease', 'en').value = (topVetCluster?.topDisease || '').slice(0, 100);
  draftButton.onclick = async () => {
    const disease = field('disease', 'en');
    const area = form.elements.namedItem('area');
    if (!area.reportValidity() || !disease.reportValidity()) return;
    draftButton.disabled = true;
    const editValues = new FormData(form);
    try {
      const draft = await api('/ai/draft-alert', {
        method: 'POST', body: { area: area.value.trim(), disease: disease.value.trim() },
      });
      if (!vetModalIsOpen(form)) return;
      for (const language of Object.keys(VET_ALERT_LANGUAGES)) {
        for (const key of Object.keys(VET_ALERT_FIELDS)) {
          const input = field(key, language);
          if (input.value !== editValues.get(input.name) || input.value.trim()) continue;
          const value = draft[`${key}_i18n`]?.[language];
          if (value) input.value = Array.isArray(value) ? value.join('\n') : value;
        }
      }
      provenance.textContent = t('vetClusterTemplate');
    } catch (error) {
      if (vetModalIsOpen(form)) provenance.textContent = localizeClientError(error.message);
    } finally {
      draftButton.disabled = false;
    }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(form);
    const body = { area: data.get('area').trim() };
    for (const key of Object.keys(VET_ALERT_FIELDS)) {
      body[`${key}_i18n`] = {};
      for (const language of Object.keys(VET_ALERT_LANGUAGES)) {
        const value = data.get(`${key}_${language}`).trim();
        if (!value) continue;
        body[`${key}_i18n`][language] = ['avoid', 'precautions'].includes(key)
          ? value.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : value;
      }
      body[key] = body[`${key}_i18n`].en;
    }
    reviewedAdvisory = body;
    preview.innerHTML = `<p><strong>${t('vetAlertArea')}</strong><br>${escapeHtml(body.area)}</p>` +
      Object.entries(VET_ALERT_LANGUAGES).map(([lang, label]) => {
        const title = body.title_i18n[lang];
        const disease = body.disease_i18n[lang];
        const precautions = body.precautions_i18n[lang];
        const avoid = body.avoid_i18n[lang];
        if (!title && !disease && !precautions && !avoid) return '';
        return `<section lang="${lang}"><h3>${label}</h3>${title ? `<p><strong>${escapeHtml(title)}</strong></p>` : ''}
          ${disease ? `<p>${escapeHtml(disease)}</p>` : ''}
          ${precautions?.length ? `<p><strong>${t('vetPreviewPrecautions')}</strong></p>${vetList(precautions)}` : ''}
          ${avoid?.length ? `<p><strong>${t('vetPreviewAvoid')}</strong></p>${vetList(avoid)}` : ''}</section>`;
      }).join('');
    notice.textContent = '';
    form.hidden = true;
    review.hidden = false;
    edit.focus();
  });
  edit.addEventListener('click', () => {
    reviewedAdvisory = null;
    review.hidden = true;
    form.hidden = false;
    form.querySelector('[type="submit"]').focus();
  });
  publish.addEventListener('click', async () => {
    if (!reviewedAdvisory || publish.disabled) return;
    const token = Auth.token;
    publish.disabled = edit.disabled = true;
    notice.textContent = '';
    try {
      await api('/alerts', { method: 'POST', body: reviewedAdvisory });
      if (token !== Auth.token) return;
      if (vetModalIsOpen(form)) closeModal();
      toast(t('vetAlertPublished'));
    } catch (error) {
      if (token === Auth.token && vetModalIsOpen(notice)) notice.textContent = localizeClientError(error.message);
    } finally {
      publish.disabled = edit.disabled = false;
    }
  });
}
