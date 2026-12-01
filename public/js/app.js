// app.js — view routing, auth, and the full farmer-side experience.
// Security-hardened + new features for SIH submission.

// ---------------------------------------------------------------------
// Client-side phone normalization (mirrors lib/validators.js)
// ---------------------------------------------------------------------
function normalizeIndianPhone(input) {
  if (typeof input !== 'string') return { ok: false, error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)' };
  const cleaned = input.trim().replace(/[\s-]+/g, '');
  if (!cleaned) return { ok: false, error: 'Mobile number is required' };
  let local = '';
  if (cleaned.startsWith('+')) {
    if (!/^\+91\d{10}$/.test(cleaned)) return { ok: false, error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)' };
    local = cleaned.slice(3);
  } else {
    if (!/^\d+$/.test(cleaned)) return { ok: false, error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)' };
    if (cleaned.length === 10) local = cleaned;
    else if (cleaned.length === 11 && cleaned.startsWith('0')) local = cleaned.slice(1);
    else if (cleaned.length === 12 && cleaned.startsWith('91')) local = cleaned.slice(2);
    else return { ok: false, error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)' };
  }
  if (!/^[6-9]\d{9}$/.test(local)) return { ok: false, error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)' };
  return { ok: true, phone: local };
}

let pendingPhone = null;
let currentLang = localStorage.getItem('pm_lang') || 'en';
let reportDraft = null;
let reportStep = 1;
const REPORT_STEPS = 6;
let authMode = 'password';
let runtimeHealth;
let offlineFarmerSession = false;

// ---------------------------------------------------------------------
// View / navigation helpers
// ---------------------------------------------------------------------
function showView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}
function showFarmerPage(id) {
  stopSpeaking();
  if (id !== 'farmer-page-case') clearFarmerCasePhoto();
  if (id !== 'farmer-page-report') {
    resetReportLocationMap();
    reportAudioJob?.abort();
    speechRecognizer?.abort();
  }
  document.querySelectorAll('[id^="farmer-page-"]').forEach(p => p.style.display = 'none');
  document.getElementById(id).style.display = 'block';
  const key = id.replace('farmer-page-', '');
  const nav = document.getElementById('farmer-bottom-nav');
  nav.hidden = key === 'report';
  const activeKey = ({ case: 'myreports', offline: 'myreports', result: 'myreports', addanimal: 'herd' })[key] || key;
  nav.querySelectorAll('button').forEach(button => {
    if (button.dataset.farmerNav === activeKey) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}
function backToHome() {
  showFarmerPage('farmer-page-home');
  updateOfflineQueueStatus();
  refreshFarmerNotifications();
  loadFarmerLatestCase();
}
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}
function openModal(html) {
  const dialog = document.getElementById('modal-overlay');
  document.getElementById('modal-box').innerHTML = html;
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('.close-x')?.focus();
}
function closeModal() { document.getElementById('modal-overlay').close(); }
document.getElementById('modal-overlay').addEventListener('click', (e) => { if (e.target.id === 'modal-overlay') closeModal(); });

// ---------------------------------------------------------------------
// Boot: restore session, health check, offline queue flush
// ---------------------------------------------------------------------
window.addEventListener('DOMContentLoaded', async () => {
  applyStaticTranslations();
  syncLangButtons();
  syncThemeButton();
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Health / demo mode check
  try {
    runtimeHealth = await api('/health');
    const sandboxBanner = document.getElementById('sandbox-banner');
    if (sandboxBanner) sandboxBanner.hidden = runtimeHealth?.appMode !== 'demo';
    selectAuthMode(runtimeHealth.demoOtpAvailable ? 'otp' : authMode);
  } catch {}

  const savedUser = Auth.user;
  if (Auth.token) {
    try {
      const { user } = await api('/me');
      Auth.user = user;
      routeToRoleHome(user.role, user);
      if (navigator.onLine) flushOfflineQueue();
    } catch (error) {
      const unavailable = error instanceof TypeError || error.status >= 500;
      if (unavailable && savedUser?.role === 'farmer') {
        offlineFarmerSession = true;
        routeToRoleHome('farmer', savedUser);
      } else if (error.status === 401 || error.status === 403) {
        Auth.token = null; Auth.user = null;
        selectAuthMode('password');
      }
    }
  }

  // Flush offline queue when back online
  window.addEventListener('online', async () => {
    const token = Auth.token;
    if (offlineFarmerSession && token) {
      try {
        const { user } = await api('/me');
        if (Auth.token !== token) return;
        Auth.user = user;
        offlineFarmerSession = false;
        loadFarmerHomeTHI();
      } catch (error) {
        if (Auth.token === token && error.status === 401) await logout();
        return;
      }
    }
    updateOfflineQueueStatus();
    await flushOfflineQueue();
  });
  window.addEventListener('offline', updateOfflineQueueStatus);
});

// ---------------------------------------------------------------------
// Offline queue (backed by api.js pm_offline_queue helpers)
// ---------------------------------------------------------------------
let syncingOfflineFor = null;
let currentFarmerOffline;

function readOfflineQueue() {
  return getOfflineQueue();
}

function updateOfflineQueueStatus() {
  const ownerId = Auth.user?.id;
  const count = ownerId ? readOfflineQueue().filter(entry => entry?.ownerId === ownerId).length : 0;
  document.getElementById('offline-sync-pill').hidden = count === 0;
  document.getElementById('offline-sync-status').textContent = t('reportsWaitingSync').replace('{count}', count);
  document.getElementById('offline-sync-button').disabled = syncingOfflineFor === ownerId || !navigator.onLine;
  document.getElementById('farmer-connection-status').hidden = navigator.onLine && !offlineFarmerSession;
  renderFarmerOffline();
}

function enqueueOffline(payload, ownerId) {
  enqueueOfflineReport(payload, ownerId);
  updateOfflineQueueStatus();
}

async function flushOfflineQueue() {
  const user = Auth.user;
  const token = Auth.token;
  if (user?.role !== 'farmer' || !token || syncingOfflineFor || !navigator.onLine) return;
  const queue = readOfflineQueue().filter(entry => entry?.ownerId === user.id);
  if (!queue.length) return;
  syncingOfflineFor = user.id;
  updateOfflineQueueStatus();
  let succeeded = 0;
  try {
    for (const { payload } of queue) {
      if (Auth.token !== token || !navigator.onLine) break;
      try {
        const { report } = await api('/reports', { method: 'POST', body: payload });
        removeOfflineQueueItem(payload?.clientRequestId, user.id);
        if (Auth.token === token && currentFarmerOffline?.payload.clientRequestId === payload.clientRequestId) {
          currentFarmerOffline.syncedId = report.id;
        }
        succeeded++;
      } catch (e) {
        if (e instanceof TypeError || e.status === 401 || e.status === 429) break;
      }
    }
  } finally {
    syncingOfflineFor = null;
    updateOfflineQueueStatus();
  }
  if (Auth.token === token) {
    toast(succeeded ? t('offlineReportsSent').replace('{count}', succeeded) : t('offlineSyncFailed'));
    if (succeeded && document.getElementById('farmer-page-home').style.display !== 'none') loadFarmerLatestCase();
    if (succeeded && document.getElementById('farmer-page-myreports').style.display !== 'none') openMyReports();
  }
}

function showFarmerOffline(payload) {
  currentFarmerOffline = { payload };
  showFarmerPage('farmer-page-offline');
  renderFarmerOffline();
}

function renderFarmerOffline() {
  if (!currentFarmerOffline) return;
  const { payload, syncedId } = currentFarmerOffline;
  const target = document.getElementById('farmer-offline-content');
  target.innerHTML = `<div class="card stack farmer-offline-summary">
    <h2>${t(syncedId ? 'farmerReportSynced' : 'farmerOfflinePending')}</h2>
    <b>${escapeHtml(animalLabel(payload.animalType))}</b>
    <p>${escapeHtml(payload.village || t('locationPending'))}</p>
    ${syncedId ? '' : `<p>${t('farmerOfflineDetail')}</p>`}
  </div>`;
  const sync = document.getElementById('farmer-offline-sync');
  sync.hidden = Boolean(syncedId) || !navigator.onLine;
  sync.disabled = Boolean(syncingOfflineFor);
  document.getElementById('farmer-offline-view').hidden = !syncedId;
}

function openSyncedFarmerCase() {
  if (currentFarmerOffline?.syncedId) openFarmerCase(currentFarmerOffline.syncedId);
}

function syncLangButtons() {
  document.querySelectorAll('.lang-switch select').forEach(sel => { sel.value = currentLang; });
}

// ---------------------------------------------------------------------
// Light / dark theme
// ---------------------------------------------------------------------
function toggleTheme() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  if (isDark) { document.documentElement.removeAttribute('data-theme'); localStorage.setItem('pm_theme', 'light'); }
  else { document.documentElement.setAttribute('data-theme', 'dark'); localStorage.setItem('pm_theme', 'dark'); }
  syncThemeButton();
}
function syncThemeButton() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  ['theme-toggle-btn', 'theme-toggle-btn-vet'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.textContent = isDark ? '☀️' : '🌙';
  });
}

function routeToRoleHome(role, user) {
  user = user || Auth.user;
  if (role === 'vet') {
    if (user.verificationStatus !== 'verified') {
      resetVetDashboard();
      showView('view-vet-pending');
      loadVetProfile(user);
      return;
    }
    document.getElementById('vet-name-display').textContent = user.name;
    showView('view-vet');
    initVetDashboard();
  } else {
    document.getElementById('farmer-name-display').textContent = user.name.split(' ')[0];
    showView('view-farmer');
    backToHome();
    loadFarmerHomeTHI();
  }
}

// ---------------------------------------------------------------------
// THI weather strip for farmer home
// ---------------------------------------------------------------------
let farmerWeather = null;

function browserCoordinates() {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      () => resolve(null),
      { timeout: 6000, maximumAge: 300000 }
    );
  });
}

function hasCoordinates(value) {
  return Number.isFinite(value?.lat) && Number.isFinite(value?.lng);
}

function renderFarmerWeather() {
  const { data, status } = farmerWeather || {};
  for (const id of ['weather-thi-strip', 'climate-thi-strip']) {
    const strip = document.getElementById(id);
    if (!strip) continue;
    if (id === 'weather-thi-strip') strip.hidden = !data && !status;
    if (data) {
      const tempC = data.current?.tempC ?? data.weather?.temperature_2m;
      const rhPct = data.current?.rhPct ?? data.current?.humidityPct ?? data.weather?.relative_humidity_2m;
      const thiVal = data.current?.thi ?? data.thi?.thi;
      const level = data.current?.thiCategory ?? data.thi?.level;
      const label = ['normal', 'alert', 'danger', 'emergency'].includes(level) ? t('heat_' + level) : (level || '');
      const regimeLabel = data.agroClimaticRegime?.label ?? (typeof data.regime === 'string' ? data.regime.replaceAll('_', ' ') : data.regime?.regime?.replaceAll('_', ' '));
      strip.textContent = `${tempC}°C · ${rhPct}% RH · THI ${thiVal}${label ? ' · ' + label : ''}${regimeLabel ? ' · ' + regimeLabel : ''} · Open-Meteo`;
    } else {
      strip.textContent = t(status || 'loading');
    }
  }
}

async function loadFarmerHomeTHI() {
  const token = Auth.token;
  farmerWeather = null;
  renderFarmerWeather();
  try {
    if (!navigator.onLine) {
      farmerWeather = { status: 'weatherOffline' };
      return;
    }
    let coords = await browserCoordinates();
    if (Auth.token !== token) return;
    if (!coords && hasCoordinates(Auth.user?.location)) {
      coords = Auth.user.location;
    }
    if (!coords) {
      const { reports } = await api('/reports?role=farmer');
      coords = reports.find(hasCoordinates);
    }
    if (Auth.token !== token) return;
    if (!coords) {
      farmerWeather = { status: 'weatherLocationUnavailable' };
      return;
    }
    const { lat, lng } = coords;
    const data = await api(`/weather/thi?lat=${lat}&lng=${lng}`);
    if (Auth.token !== token) return;
    const tempC = data.current?.tempC ?? data.weather?.temperature_2m;
    const rhPct = data.current?.rhPct ?? data.current?.humidityPct ?? data.weather?.relative_humidity_2m;
    const thiVal = data.current?.thi ?? data.thi?.thi;
    if (!Number.isFinite(tempC) || !Number.isFinite(rhPct) || !Number.isFinite(thiVal)) {
      throw new Error('Missing current weather');
    }
    farmerWeather = { lat, lng, data };
  } catch {
    if (Auth.token === token) farmerWeather = { status: navigator.onLine ? 'weatherUnavailable' : 'weatherOffline' };
  } finally {
    if (Auth.token === token) renderFarmerWeather();
  }
}

// ---------------------------------------------------------------------
// Auth flow
// ---------------------------------------------------------------------
let resendCooldownTimer = null;

function selectAuthMode(mode) {
  const otpAvailable = runtimeHealth?.smsConfigured || runtimeHealth?.demoOtpAvailable;
  authMode = mode === 'otp' && !otpAvailable ? 'password' : mode;
  const otp = authMode === 'otp';
  const registering = authMode === 'register';
  document.getElementById('view-auth').dataset.mode = authMode;
  const headingKey = otp ? 'signInSms' : registering ? 'createAccount' : 'signIn';
  const heading = document.getElementById('auth-heading');
  heading.dataset.i18n = headingKey;
  heading.textContent = t(headingKey);
  for (const [field, input] of [['auth-role-field', 'input-role'], ['auth-name-field', 'input-name']]) {
    document.getElementById(field).hidden = !registering;
    document.getElementById(input).required = registering;
    document.getElementById(input).disabled = !registering;
  }
  const password = document.getElementById('input-password');
  document.getElementById('auth-password-field').hidden = otp;
  password.disabled = otp;
  password.required = !otp;
  password.minLength = registering ? 8 : 0;
  password.autocomplete = registering ? 'new-password' : 'current-password';
  password.type = 'password';
  const reveal = document.querySelector('.password-entry button');
  reveal.dataset.i18n = 'showPassword';
  reveal.textContent = t('showPassword');
  reveal.setAttribute('aria-pressed', 'false');
  setAuthMfa('auth', false);
  document.getElementById('auth-enable-totp-field').hidden = !registering;
  document.getElementById('auth-mode-password').hidden = authMode === 'password';
  document.getElementById('auth-mode-register').hidden = registering;
  document.getElementById('auth-mode-otp').hidden = authMode !== 'password' || !otpAvailable;
  const locationField = document.querySelector('#auth-form [data-location-field]');
  if (locationField) { locationField.hidden = !registering; locationField.disabled = !registering; }
  const submit = document.getElementById('auth-submit');
  submit.dataset.i18n = otp ? 'sendOtp' : headingKey;
  submit.textContent = t(submit.dataset.i18n);
  hideEl('auth-error');
  showView('view-auth');
}

function toggleAccountPassword(button) {
  const password = document.getElementById('input-password');
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  button.dataset.i18n = show ? 'hidePassword' : 'showPassword';
  button.textContent = t(button.dataset.i18n);
  button.setAttribute('aria-pressed', String(show));
}

function setAuthMfa(stage, required) {
  const input = document.getElementById('input-' + stage + '-totp');
  document.getElementById(stage + '-totp-field').hidden = !required;
  input.disabled = !required;
  input.required = required;
  input.value = '';
  if (required) input.focus();
}

async function submitAuth(event) {
  event.preventDefault();
  const submit = document.getElementById('auth-submit');
  if (submit.disabled) return;
  const mode = authMode;
  submit.disabled = true;
  try {
    if (mode === 'otp') return await requestOtp();
    const phoneResult = normalizeIndianPhone(document.getElementById('input-phone').value);
    if (!phoneResult.ok) return showError('auth-error', t('invalidIndianPhone'));
    hideEl('auth-error');
    const body = { phone: phoneResult.phone, password: document.getElementById('input-password').value };
    if (mode === 'register') {
      body.name = document.getElementById('input-name').value.trim();
      body.role = document.getElementById('input-role').value;
      Object.assign(body, registrationCoordinates(event.currentTarget));
      body.enableTotp = document.getElementById('auth-enable-totp').checked;
    } else {
      body.totpCode = document.getElementById('input-auth-totp').value.trim();
    }
    const data = await api(mode === 'register' ? '/auth/register' : '/auth/login', { method: 'POST', body });
    setAuthSession(data);
    if (data.totpSecret) {
      document.getElementById('auth-totp-secret').textContent = data.totpSecret;
      document.getElementById('auth-totp-setup').hidden = false;
      document.getElementById('auth-form').closest('.auth-card').hidden = true;
    } else {
      finishAuthSetup();
    }
  } catch (e) {
    if (e.details?.mfaRequired) setAuthMfa('auth', true);
    showError('auth-error', e.message);
  } finally {
    submit.disabled = false;
  }
}

function setAuthSession(data) {
  Auth.token = data.token;
  Auth.user = data.user;
  document.getElementById('input-password').value = '';
  document.getElementById('input-auth-totp').value = '';
}

function finishAuthSetup() {
  document.getElementById('auth-totp-secret').textContent = '';
  document.getElementById('auth-totp-setup').hidden = true;
  document.getElementById('auth-form').closest('.auth-card').hidden = false;
  const user = Auth.user;
  if (!user) return;
  toast(`${t('welcome')} ${user.name}!`);
  routeToRoleHome(user.role, user);
  flushOfflineQueue();
}

async function requestOtp() {
  const result = normalizeIndianPhone(document.getElementById('input-phone').value);
  if (!result.ok) return showError('auth-error', t('invalidIndianPhone'));
  hideEl('auth-error');
  try {
    const data = await api('/auth/request-otp', { method: 'POST', body: { phone: result.phone, intent: 'sign_in' } });
    pendingPhone = result.phone;
    document.getElementById('otp-phone-display').textContent = '+91 ••••••' + pendingPhone.slice(-4);
    showOtpDelivery(data);
    document.getElementById('otp-form').reset();
    hideEl('otp-error');
    showView('view-otp');
    setAuthMfa('otp', false);
    document.getElementById('input-otp').focus();
    startResendCooldown();
  } catch (e) {
    if (e.status === 503 || e.details?.error === 'sms_not_configured') {
      selectAuthMode('password');
      showError('auth-error', t('smsUnavailable'));
      return;
    }
    showError('auth-error', e.message);
  }
}

function showOtpDelivery(data) {
  const code = runtimeHealth?.demoOtpAvailable ? data.demoOtp : '';
  document.getElementById('otp-local-code').textContent = code || '';
  document.getElementById('otp-local-status').hidden = !code;
  document.getElementById('otp-sms-status').hidden = Boolean(code);
}

function startResendCooldown() {
  const btn = document.getElementById('resend-otp-btn');
  if (!btn) return;
  let seconds = 30;
  btn.disabled = true;
  clearInterval(resendCooldownTimer);
  const tick = () => {
    btn.textContent = seconds > 0 ? `${t('resendOtp')} (${seconds}s)` : t('resendOtp');
    if (seconds <= 0) { btn.disabled = false; clearInterval(resendCooldownTimer); }
    seconds--;
  };
  tick();
  resendCooldownTimer = setInterval(tick, 1000);
}

async function resendOtp() {
  const button = document.getElementById('resend-otp-btn');
  if (!pendingPhone || button.disabled) return;
  button.disabled = true;
  try {
    const data = await api('/auth/request-otp', { method: 'POST', body: { phone: pendingPhone, intent: 'sign_in' } });
    showOtpDelivery(data);
    hideEl('otp-error');
    document.getElementById('otp-form').reset();
    setAuthMfa('otp', false);
    startResendCooldown();
    toast(t('otpResent'));
  } catch (e) {
    button.disabled = false;
    showError('otp-error', e.message);
  }
}

async function verifyOtp(event) {
  event.preventDefault();
  const submit = document.getElementById('otp-submit');
  if (submit.disabled || !pendingPhone) return;
  const otp = document.getElementById('input-otp').value.trim();
  if (!/^\d{6}$/.test(otp)) return showError('otp-error', t('enterOtp'));
  submit.disabled = true;
  hideEl('otp-error');
  try {
    const totpCode = document.getElementById('input-otp-totp').value.trim();
    const data = await api('/auth/verify-otp', { method: 'POST', body: { phone: pendingPhone, otp, totpCode } });
    document.getElementById('otp-form').reset();
    pendingPhone = null;
    showOtpDelivery({});
    clearInterval(resendCooldownTimer);
    setAuthSession(data);
    finishAuthSetup();
  } catch (e) {
    if (e.details?.mfaRequired) setAuthMfa('otp', true);
    showError('otp-error', e.message);
  } finally {
    submit.disabled = false;
  }
}

async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch {}
  if (Auth.user?.role === 'vet' && typeof resetVetDashboard === 'function') resetVetDashboard();
  Auth.token = null; Auth.user = null;
  offlineFarmerSession = false;
  pendingPhone = null;
  clearInterval(resendCooldownTimer);
  reportDraft = null;
  currentFarmerResult = null;
  currentFarmerOffline = null;
  currentFarmerCaseId = null;
  farmerCaseFilter = 'all';
  farmerCases = [];
  clearFarmerCasePhoto();
  document.getElementById('farmer-case-detail').replaceChildren();
  document.getElementById('my-reports-list').replaceChildren();
  document.getElementById('farmer-offline-content').replaceChildren();
  document.getElementById('farmer-recent-case').hidden = true;
  document.getElementById('farmer-recent-content').replaceChildren();
  reportHerd = [];
  resetReportLocationMap();
  reportAudioJob?.abort();
  speechRecognizer?.abort();
  climateVoiceRecognizer?.abort();
  if (document.getElementById('voice-intake-dialog').open) document.getElementById('voice-intake-dialog').close();
  document.getElementById('herd-add-panel').querySelector('form').reset();
  updateHerdPregnancy();
  climateChat = { season: null, animalType: null, messages: [] };
  farmerWeather = null;
  renderFarmerNotificationCount(0);
  document.getElementById('climate-chat-input').value = '';
  stopSpeaking();
  localStorage.removeItem('reportDraft');
  localStorage.removeItem('climateChat');
  document.getElementById('auth-form').reset();
  selectAuthMode('password');
}

function showError(id, msg) { const el = document.getElementById(id); el.textContent = localizeClientError(msg); el.style.display = 'block'; }
function hideEl(id) { document.getElementById(id).style.display = 'none'; }
function statusLabel(status) {
  const keys = { new:'statusNew', under_review:'statusUnderReview', vet_assigned:'statusVetAssigned', visited:'statusVisited', resolved:'statusResolved' };
  return t(keys[status] || status);
}
function localizeClientError(message) {
  if (!message) return message;
  const exact = {
    'Request an OTP first':'requestOtpFirst', 'OTP expired, request a new one':'otpExpired',
    'Too many incorrect attempts. Please request a new OTP.':'otpTooMany',
    'Report not found':'reportNotFound', 'Farmer name and phone are required':'farmerRequired',
    'Could not get your location':'locationError'
  };
  return exact[message] ? t(exact[message]) : message;
}


// ---------------------------------------------------------------------
// Farmer home actions
// ---------------------------------------------------------------------
function setLang(lang) {
  currentLang = lang;
  localStorage.setItem('pm_lang', lang);
  syncLangButtons();
  applyStaticTranslations();
  toast(t(lang === 'en' ? 'languageEnglish' : lang === 'hi' ? 'languageHindi' : lang === 'or' ? 'languageOdia' : 'languageMarathi'));
  rerenderCurrentFarmerPage();
  if (document.getElementById('view-vet')?.classList.contains('active')) { applyVetLanguage(); }
}

function applyVetLanguage() { refreshVetDashboard(); }

function rerenderCurrentFarmerPage() {
  const view = document.getElementById('view-farmer');
  if (!view || !view.classList.contains('active')) return;
  const visiblePage = Array.from(document.querySelectorAll('[id^="farmer-page-"]')).find(p => p.style.display !== 'none');
  if (!visiblePage) return;
  if (visiblePage.id === 'farmer-page-home') {
    renderFarmerWeather();
    updateOfflineQueueStatus();
    refreshFarmerNotifications();
    loadFarmerLatestCase();
  } else if (visiblePage.id === 'farmer-page-report') renderReportStep();
  else if (visiblePage.id === 'farmer-page-result' && currentFarmerResult) showRiskResult(currentFarmerResult);
  else if (visiblePage.id === 'farmer-page-offline') renderFarmerOffline();
  else if (visiblePage.id === 'farmer-page-case' && currentFarmerCaseId) openFarmerCase(currentFarmerCaseId);
  else if (visiblePage.id === 'farmer-page-myreports') openMyReports();
  else if (visiblePage.id === 'farmer-page-findvet') openFindVet();
  else if (visiblePage.id === 'farmer-page-alerts') openAlerts();
  else if (visiblePage.id === 'farmer-page-notifs') openNotifications();
  else if (visiblePage.id === 'farmer-page-climate') {
    renderFarmerWeather();
    renderClimateChips();
    renderClimateLog();
  } else if (visiblePage.id === 'farmer-page-emergency') openEmergency();
  else if (visiblePage.id === 'farmer-page-herd') openMyHerd();
}

function openMedicineInfo() { showFarmerPage('farmer-page-medicine'); }
function filterMedicine(group, button) {
  const page = document.getElementById('farmer-page-medicine');
  page.querySelectorAll('[data-medicine-species]').forEach(entry => {
    entry.hidden = group !== 'all' && !entry.dataset.medicineSpecies.split(' ').includes(group);
  });
  button.parentElement.querySelectorAll('button').forEach(choice => {
    choice.classList.toggle('active', choice === button);
    choice.setAttribute('aria-pressed', String(choice === button));
  });
}

function openEmergency() {
  showFarmerPage('farmer-page-emergency');
  loadFarmerFacilities(document.getElementById('emergency-clinic-list'), true);
}

let intakeRecognizer;

function openVoiceIntake() {
  stopSpeaking();
  document.getElementById('voice-intake-dialog').showModal();
}

function clearVoiceIntake() {
  intakeRecognizer?.abort();
  document.getElementById('voice-intake-text').value = '';
  document.getElementById('voice-intake-status').textContent = '';
}

function dictateVoiceIntake() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const button = document.getElementById('voice-intake-mic');
  const status = document.getElementById('voice-intake-status');
  if (!Recognition) {
    status.textContent = t('voiceUnsupported');
    return;
  }
  if (intakeRecognizer) {
    intakeRecognizer.stop();
    return;
  }
  const begin = lang => {
    const recognizer = new Recognition();
    intakeRecognizer = recognizer;
    recognizer.lang = lang;
    recognizer.interimResults = true;
    button.textContent = t('voiceStop');
    status.textContent = t(lang === 'hi-IN' && currentLang === 'or' ? 'odiaVoiceFallback' : 'voiceListening');
    let fallback = false;
    recognizer.onresult = event => {
      if (!document.getElementById('voice-intake-dialog').open) return;
      document.getElementById('voice-intake-text').value = Array.from(event.results, result =>
        result[0].transcript).join(' ').slice(0, 1000);
    };
    recognizer.onerror = event => {
      fallback = event.error === 'language-not-supported' && lang === 'or-IN';
      if (!fallback && event.error !== 'aborted') status.textContent = t('voiceCouldNotHear');
    };
    recognizer.onend = () => {
      intakeRecognizer = null;
      button.textContent = t('speak');
      if (fallback && document.getElementById('voice-intake-dialog').open) begin('hi-IN');
    };
    try {
      recognizer.start();
    } catch {
      intakeRecognizer = null;
      button.textContent = t('speak');
      status.textContent = t('voiceCouldNotHear');
    }
  };
  begin(getSpeechLanguage());
}

async function submitVoiceIntake(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const dialog = form.closest('dialog');
  const transcript = document.getElementById('voice-intake-text').value.trim();
  const status = document.getElementById('voice-intake-status');
  if (!transcript) return;
  if (reportDraft && document.getElementById('farmer-page-report').style.display !== 'none' && !confirm(t('discardConfirm'))) return;
  intakeRecognizer?.abort();
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  status.textContent = t('loading');
  const token = Auth.token;
  try {
    const intake = await api('/ai/voice-intake', { method: 'POST', body: { text: transcript, language: currentLang } });
    if (!dialog.open || Auth.token !== token) return;
    dialog.close();
    if (['climate_advice', 'query'].includes(intake.intent)) {
      reportDraft = null;
      openClimateAI(transcript);
    } else {
      startReportFlow({ intake, transcript });
    }
  } catch {
    if (dialog.open && Auth.token === token) status.textContent = t('voiceIntakeUnavailable');
  } finally {
    button.disabled = false;
  }
}

// ---------------------------------------------------------------------
// My Herd — Pashu Aadhaar
// ---------------------------------------------------------------------
async function openMyHerd() {
  showFarmerPage('farmer-page-herd');
  const el = document.getElementById('herd-list');
  const token = Auth.token;
  el.innerHTML = '<div class="spinner"></div>';
  try {
    const { animals } = await api('/animals');
    if (token !== Auth.token) return;
    if (!animals.length) { el.innerHTML = emptyState('🐄', t('farmerNoAnimals')); return; }
    el.innerHTML = animals.map((a, index) => `
      <div class="card">
        <span class="emoji">${ANIMAL_EMOJI[a.animalType] || '🐾'}</span>
        <span class="meta">
          <span class="row1"><b>${escapeHtml(a.animalName || animalLabel(a.animalType))}</b>${a.pashuAadhaarTag ? ` <span class="tag-badge">🏷️ ${escapeHtml(a.pashuAadhaarTag)}</span>` : ''}</span><br>
          <span class="row2">${escapeHtml(animalLabel(a.animalType))}${a.age != null ? ' · ' + t('animalAge') + ': ' + escapeHtml(String(a.age)) : ''}${a.gender ? ' · ' + t(a.gender === 'female' ? 'farmerFemale' : 'farmerMale') : ''}</span>
        </span>
        ${a.lastVaccinationDate ? `<div class="muted">${t('lastVaccination')}: ${escapeHtml(a.lastVaccinationDate)}</div>` : ''}
        <button type="button" class="btn btn-ghost btn-block" data-herd-report="${index}">${t('tileReport')}</button>
      </div>`).join('');
    el.querySelectorAll('[data-herd-report]').forEach(button => {
      button.addEventListener('click', () => startReportFlow({ animal: animals[Number(button.dataset.herdReport)] }));
    });
  } catch (e) { if (token === Auth.token) el.innerHTML = emptyState('⚠️', localizeClientError(e.message)); }
}

function openAddAnimal() {
  showFarmerPage('farmer-page-addanimal');
  hideEl('herd-error');
  hideEl('herd-tag-error');
  document.getElementById('herd-tag').removeAttribute('aria-invalid');
}

function updateHerdPregnancy() {
  const label = document.getElementById('herd-pregnancy');
  label.hidden = document.getElementById('herd-gender').value !== 'female' || document.getElementById('herd-species').value === 'poultry';
  const input = label.querySelector('input');
  input.disabled = label.hidden;
  if (label.hidden) input.checked = false;
}

const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
  [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
  [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]
];
function validateVerhoeffClient(tag) {
  const cleaned = String(tag || '').replace(/[\s-]+/g, '');
  if (!/^\d{12}$/.test(cleaned)) return false;
  if (/^(\d)\1{11}$/.test(cleaned)) return false;
  let c = 0;
  const digits = cleaned.split('').map(Number).reverse();
  for (let i = 0; i < digits.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digits[i]]];
  }
  return c === 0;
}

async function addAnimalToHerd(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = Object.fromEntries(new FormData(form));
  formData.pregnancyStatus = formData.pregnancyStatus === 'on';
  const button = form.querySelector('[type="submit"]');
  const token = Auth.token;
  const earTag = form.querySelector('#herd-tag');
  earTag.removeAttribute('aria-invalid');
  hideEl('herd-error');
  hideEl('herd-tag-error');
  if (formData.pashuAadhaarTag && !validateVerhoeffClient(formData.pashuAadhaarTag)) {
    earTag.setAttribute('aria-invalid', 'true');
    showError('herd-tag-error', t('invalidVerhoeffTag'));
    earTag.focus();
    return;
  }
  button.disabled = true;
  try {
    await api('/animals', { method: 'POST', body: formData });
    if (token !== Auth.token) return;
    form.reset();
    updateHerdPregnancy();
    toast(t('animalAdded'));
    if (document.getElementById('farmer-page-addanimal').style.display !== 'none') openMyHerd();
  } catch (e) {
    if (token !== Auth.token) return;
    if (e.code === 'invalid_tag' || e.code === 'duplicate_tag') {
      earTag.setAttribute('aria-invalid', 'true');
      showError('herd-tag-error', e.message);
      earTag.focus();
    } else showError('herd-error', e.message);
  } finally {
    button.disabled = false;
  }
}

// ---------------------------------------------------------------------
// Climate Care — "Weather & Herd Care Guide" (AI branding removed)
// ---------------------------------------------------------------------
const SEASONS = [
  { id: 'summer', emoji: '☀️', key: 'season_summer' },
  { id: 'monsoon', emoji: '🌧️', key: 'season_monsoon' },
  { id: 'winter', emoji: '❄️', key: 'season_winter' },
];
let climateChat = { season: null, animalType: null, messages: [] };

function openClimateAI(intakeQuestion) {
  showFarmerPage('farmer-page-climate');
  renderFarmerWeather();
  renderClimateChips();
  if (!climateChat.messages.length) {
    climateChat.messages.push({ role: 'ai', intro: true });
  }
  renderClimateLog();
  if (intakeQuestion) {
    const input = document.getElementById('climate-chat-input');
    input.value = intakeQuestion;
    input.focus();
  }
}

function renderClimateChips() {
  const seasonEl = document.getElementById('climate-season-chips');
  seasonEl.innerHTML = SEASONS.map(s =>
    `<button class="chip ${climateChat.season === s.id ? 'active' : ''}" onclick="setClimateSeason('${s.id}')">${s.emoji} ${t(s.key)}</button>`).join('');
  const animalEl = document.getElementById('climate-animal-chips');
  animalEl.innerHTML = ANIMALS.map(a =>
    `<button class="chip ${climateChat.animalType === a.id ? 'active' : ''}" onclick="setClimateAnimal('${a.id}')">${a.emoji} ${t(a.key)}</button>`).join('');
}
function setClimateSeason(id) { climateChat.season = climateChat.season === id ? null : id; renderClimateChips(); }
function setClimateAnimal(id) { climateChat.animalType = climateChat.animalType === id ? null : id; renderClimateChips(); }

function renderClimateLog() {
  const log = document.getElementById('climate-chat-log');
  log.innerHTML = climateChat.messages.map(m => `
    <div class="chat-bubble ${m.role === 'user' ? 'user' : 'ai'}">${escapeHtml(m.intro ? t('climateIntro') : m.redFlag ? t('climateIllnessReferral') : m.text)}${
      m.source ? `<span class="source-tag">${m.source === 'ai' ? t('aiSourceAi') : t('aiSourceRule')}</span>` : ''
    }${m.redFlag ? `<button class="btn btn-primary btn-block" onclick="startReportFlow()">${t('tileReport')}</button>` : ''}</div>`).join('');
  log.scrollTop = log.scrollHeight;
}

async function sendClimateMessage() {
  const input = document.getElementById('climate-chat-input');
  const message = input.value.trim();
  if (!message) return;
  const chat = climateChat;
  chat.messages.push({ role: 'user', text: message });
  input.value = '';
  if (/\b(?:fever|bleeding|died|bukhar|jwar)\b|बुखार|रक्तस्राव|ताप|ଜ୍ୱର|ରକ୍ତସ୍ରାବ/iu.test(message)) {
    chat.messages.push({ role: 'ai', redFlag: true });
    renderClimateLog();
    return;
  }
  const thinkingIndex = chat.messages.push({ role: 'ai', text: '…' }) - 1;
  renderClimateLog();
  try {
    const data = await api('/ai/climate-chat', { method: 'POST', body: {
      message, animalType: chat.animalType, season: chat.season, language: currentLang,
      lat: farmerWeather?.lat, lng: farmerWeather?.lng
    } });
    chat.messages[thinkingIndex] = { role: 'ai', text: data.reply, source: data.source, redFlag: data.redFlag };
  } catch (e) {
    chat.messages[thinkingIndex] = { role: 'ai', text: localizeClientError(e.message) };
  }
  if (climateChat === chat) renderClimateLog();
}

let climateVoiceRecognizer = null;
function startVoiceClimateQuestion() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('climate-voice-btn');
  const input = document.getElementById('climate-chat-input');
  if (!SpeechRecognition) { toast(t('voiceUnsupported')); return; }
  if (climateVoiceRecognizer) { climateVoiceRecognizer.stop(); return; }
  climateVoiceRecognizer = new SpeechRecognition();
  climateVoiceRecognizer.lang = currentLang === 'hi' ? 'hi-IN' : currentLang === 'or' ? 'or-IN' : currentLang === 'mr' ? 'mr-IN' : 'en-IN';
  climateVoiceRecognizer.interimResults = true;
  btn.textContent = '🔴';
  climateVoiceRecognizer.onresult = (e) => {
    let transcript = '';
    for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
    input.value = transcript;
  };
  climateVoiceRecognizer.onerror = () => { toast(t('voiceCouldNotHear')); };
  climateVoiceRecognizer.onend = () => { btn.textContent = '🎤'; climateVoiceRecognizer = null; };
  climateVoiceRecognizer.start();
}

function renderFarmerNotificationCount(unread) {
  const badge = document.getElementById('farmer-notification-count');
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? '99+' : unread;
  document.getElementById('farmer-notifications').setAttribute('aria-label',
    unread ? t('unreadNotifications').replace('{count}', unread) : t('notifsTitle'));
}

async function refreshFarmerNotifications() {
  const token = Auth.token;
  if (!token) return;
  try {
    const { notifications } = await api('/notifications');
    if (Auth.token === token) renderFarmerNotificationCount(notifications.filter(n => !n.isRead).length);
  } catch {}
}

async function openNotifications() {
  showFarmerPage('farmer-page-notifs');
  const el = document.getElementById('notif-list');
  el.innerHTML = '<div class="spinner"></div>';
  const token = Auth.token;
  try {
    const { notifications } = await api('/notifications');
    if (Auth.token !== token) return;
    const unread = notifications.filter(n => !n.isRead);
    renderFarmerNotificationCount(unread.length);
    if (!notifications.length) { el.innerHTML = emptyState('🔔', t('noNotifications')); return; }
    el.innerHTML = notifications.map(n => { const ln = localizeNotification(n); return `
      <div class="card">
        <b>${escapeHtml(ln.title)}</b>
        <p class="muted">${escapeHtml(ln.message)}</p>
        <div class="muted" style="font-size:11px">${timeAgo(n.createdAt)}</div>
      </div>`; }).join('');
    const marked = await Promise.allSettled(unread.map(n =>
      api(`/notifications/${encodeURIComponent(n.id)}/read`, { method: 'PATCH' })));
    if (Auth.token === token) renderFarmerNotificationCount(marked.filter(result => result.status === 'rejected').length);
  } catch (e) { el.innerHTML = emptyState('⚠️', localizeClientError(e.message)); }
}

function emptyState(emoji, text) { return `<div class="empty-state"><div class="emoji">${emoji}</div>${escapeHtml(text)}</div>`; }

function timeAgo(iso) {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return t('justNow');
  if (s < 3600) return `${Math.floor(s / 60)} ${t('minAgo')}`;
  if (s < 86400) return `${Math.floor(s / 3600)} ${t('hrAgo')}`;
  return `${Math.floor(s / 86400)} ${t('dayAgo')}`;
}

// ---------------------------------------------------------------------
// My reports — farmer sees only own reports
// ---------------------------------------------------------------------
const ANIMAL_EMOJI = { cow: '🐄', buffalo: '🐃', goat: '🐐', sheep: '🐑', pig: '🐖', poultry: '🐔' };
let farmerCases = [];
let farmerCaseFilter = 'all';
let currentFarmerCaseId = null;
let farmerCaseRequest = 0;
let farmerCasePhoto;

function farmerCaseRow(report, id = report.id) {
  const queued = !report.id;
  return `<button type="button" class="farmer-case-row" data-${queued ? 'queued' : 'case'}-id="${escapeHtml(id)}">
    <span><strong>${escapeHtml(animalLabel(report.animalType))}</strong>
      <span class="muted">${escapeHtml(report.village || t('locationPending'))}${queued ? '' : ' · ' + timeAgo(report.reportedAt)}</span>
    </span>
    <span class="status-pill ${escapeHtml(queued ? '' : report.status)}">${escapeHtml(queued ? t('farmerOfflinePending') : statusLabel(report.status))}</span>
  </button>`;
}

function bindFarmerCaseRows(el) {
  el.querySelectorAll('[data-case-id]').forEach(button => {
    button.addEventListener('click', () => openFarmerCase(button.dataset.caseId));
  });
  el.querySelectorAll('[data-queued-id]').forEach(button => {
    button.addEventListener('click', () => {
      const queued = readOfflineQueue().find(entry => entry?.ownerId === Auth.user?.id && entry?.payload?.clientRequestId === button.dataset.queuedId);
      if (queued) showFarmerOffline(queued.payload);
      else openMyReports();
    });
  });
}

async function loadFarmerLatestCase() {
  const token = Auth.token;
  const section = document.getElementById('farmer-recent-case');
  const target = document.getElementById('farmer-recent-content');
  try {
    const { reports } = await api('/reports');
    if (Auth.token !== token) return;
    const latest = reports[0];
    section.hidden = !latest;
    target.innerHTML = latest ? farmerCaseRow(latest) : '';
    bindFarmerCaseRows(target);
  } catch {}
}

function setFarmerCaseFilter(button) {
  farmerCaseFilter = button.dataset.farmerCaseFilter;
  renderFarmerCaseList();
}

function renderFarmerCaseList(error) {
  const el = document.getElementById('my-reports-list');
  const queued = farmerCaseFilter === 'resolved' ? [] : readOfflineQueue().filter(item => item?.ownerId === Auth.user?.id && item?.payload?.clientRequestId);
  const visible = farmerCases.filter(report => farmerCaseFilter === 'all' || (report.status === 'resolved') === (farmerCaseFilter === 'resolved'));
  document.querySelectorAll('[data-farmer-case-filter]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.farmerCaseFilter === farmerCaseFilter));
  });
  el.innerHTML = (error ? `<p class="disclaimer-box" role="status">${escapeHtml(localizeClientError(error.message))}</p>` : '') +
    queued.map(({ payload }) => farmerCaseRow(payload, payload.clientRequestId)).join('') + visible.map(report => farmerCaseRow(report)).join('');
  if (!error && !queued.length && !visible.length) {
    el.innerHTML = emptyState('📋', t(farmerCaseFilter === 'all' ? 'noReports' : 'farmerNoMatchingCases')) +
      (farmerCaseFilter === 'all' ? `<button type="button" class="btn btn-primary" onclick="startReportFlow()">${t('tileReport')}</button>` : '');
  }
  bindFarmerCaseRows(el);
}

async function openMyReports() {
  showFarmerPage('farmer-page-myreports');
  const el = document.getElementById('my-reports-list');
  const token = Auth.token;
  renderFarmerCaseList();
  try {
    const { reports } = await api('/reports');
    if (token !== Auth.token || el.closest('.view')?.classList.contains('active') === false) return;
    farmerCases = reports;
    renderFarmerCaseList();
  } catch (e) { if (token === Auth.token) renderFarmerCaseList(e); }
}

function clearFarmerCasePhoto() {
  farmerCaseRequest++;
  if (farmerCasePhoto) URL.revokeObjectURL(farmerCasePhoto);
  farmerCasePhoto = null;
}

async function openFarmerCase(id) {
  clearFarmerCasePhoto();
  const request = farmerCaseRequest;
  const token = Auth.token;
  currentFarmerCaseId = id;
  showFarmerPage('farmer-page-case');
  const target = document.getElementById('farmer-case-detail');
  const isCurrent = () => request === farmerCaseRequest && token === Auth.token;
  target.innerHTML = '<div class="spinner"></div>';
  try {
    const { report } = await api(`/reports/${encodeURIComponent(id)}`);
    if (!isCurrent()) return;
    const risk = RISK_META[report.riskLevel];
    const history = report.statusHistory?.length ? report.statusHistory : [{ status: report.status, at: report.reportedAt }];
    const photo = safePhotoSrc(report.photoUrl || report.photoData);
    target.innerHTML = `<section class="card stack">
      <small class="muted">${escapeHtml(report.id)}</small><h2>${escapeHtml(animalLabel(report.animalType))}</h2>
      <p><span class="status-pill ${escapeHtml(report.status)}">${escapeHtml(statusLabel(report.status))}</span>
      ${risk ? `<span class="risk-badge ${escapeHtml(report.riskLevel)}">${t(risk.key)}</span>` : ''}</p>
      ${report.assignedVetName ? `<p>${t('farmerAssignedVet')}: ${escapeHtml(report.assignedVetName)}</p>` : ''}
      <dl class="farmer-case-detail-summary"><dt><b>${t('symptomsLbl')}</b></dt><dd>${escapeHtml((report.symptoms || []).map(symptomLabel).join(', '))}</dd>
      ${report.otherSymptomText ? `<dt><b>${t('describedProblemLbl')}</b></dt><dd>${escapeHtml(report.otherSymptomText)}</dd>` : ''}
      <dt><b>${t('durationLbl')}</b></dt><dd>${escapeHtml(durationLabel(report.duration))}</dd>
      <dt><b>${t('locationLbl')}</b></dt><dd>${escapeHtml([report.village, report.district, report.state].filter(Boolean).join(', ') || t('locationPending'))}</dd></dl>
      ${photo ? '<div id="farmer-case-photo"></div>' : ''}
    </section>
    <section class="card stack"><h3>${t('caseTimeline')}</h3><ol>${history.map(item =>
      `<li>${escapeHtml(statusLabel(item.status))} · ${escapeHtml(new Date(item.at).toLocaleString(currentLang))}</li>`).join('')}</ol></section>
    ${report.precautions?.length ? `<section class="card stack"><h3>${t('immediatePrecautions')}</h3><ol>${localizeBackendList(report.precautions).map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ol></section>` : ''}
    <button class="btn btn-primary" type="button" onclick="openFindVet()">${t('findVetNow')}</button>`;
    if (!photo) return;
    const photoTarget = document.getElementById('farmer-case-photo');
    const image = document.createElement('img');
    image.className = 'farmer-case-photo';
    image.alt = t('photoAttached');
    if (photo.startsWith('/uploads/')) {
      try {
        const response = await fetch(photo, { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok || !/^image\/(jpeg|png|webp)(?:;|$)/i.test(response.headers.get('content-type') || '')) throw new Error('Invalid photo');
        const imageData = await response.blob();
        if (!isCurrent()) return;
        farmerCasePhoto = URL.createObjectURL(imageData);
        image.src = farmerCasePhoto;
      } catch {
        if (isCurrent()) photoTarget.textContent = t('farmerPhotoUnavailable');
        return;
      }
    } else image.src = photo;
    photoTarget.appendChild(image);
  } catch (e) { if (isCurrent()) target.innerHTML = emptyState('⚠️', localizeClientError(e.message)); }
}

function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

// ---------------------------------------------------------------------
// Find vet — geolocation + OSM facilities
// ---------------------------------------------------------------------
function openFindVet() {
  showFarmerPage('farmer-page-findvet');
  loadFarmerFacilities(document.getElementById('find-vet-list'));
}

function facilityDistance(from, to) {
  if (!hasCoordinates(from) || !hasCoordinates(to)) return Infinity;
  const radians = Math.PI / 180;
  const halfLat = (to.lat - from.lat) * radians / 2;
  const halfLng = (to.lng - from.lng) * radians / 2;
  const h = Math.sin(halfLat) ** 2 + Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(halfLng) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

async function loadFarmerFacilities(el, emergency = false) {
  el.innerHTML = '<div class="spinner"></div>';
  const token = Auth.token;
  const coords = Auth.user?.location || await browserCoordinates();
  if (token !== Auth.token) return;
  const [directory, nearby] = await Promise.allSettled([
    api(coords ? `/vets?lat=${coords.lat}&lng=${coords.lng}` : '/vets'),
    api(coords ? `/facilities/nearby?lat=${coords.lat}&lng=${coords.lng}&radiusKm=25` : '/facilities/nearby')
  ]);
  if (token !== Auth.token) return;
  const vets = (directory.value?.vets || []).map(v => ({ ...v, source: 'admin_verified' }));
  const facilities = nearby.value?.facilities || [];
  const distinct = new Map();
  for (const item of [...vets, ...facilities]) {
    const key = [String(item.name).toLowerCase(), item.lat, item.lng].join('|');
    if (!distinct.has(key)) distinct.set(key, {
      ...item,
      distance: Number.isFinite(item.distanceKm) ? item.distanceKm : facilityDistance(coords, item)
    });
  }
  const items = [...distinct.values()].sort((a, b) =>
    a.distance - b.distance || Number(b.source === 'admin_verified') - Number(a.source === 'admin_verified'));
  const visibleItems = emergency ? items.filter(v => v.source === 'admin_verified' && (!coords || v.distance <= 25)).slice(0, 3) : items;
  let warning = '';
  if (!coords) warning = t('nearbyLocationUnavailable');
  else if (nearby.status === 'rejected' || nearby.value?.overpassAvailable === false || nearby.value?.osmError) {
    warning = nearby.value?.osmError && nearby.value?.overpassAvailable === false ? t('osmUnavailable') : (nearby.value?.osmError || t('osmUnavailable'));
  }
  el.innerHTML = (warning ? `<p class="disclaimer-box">${escapeHtml(warning)}</p>` : '') +
    (visibleItems.length ? visibleItems.map(farmerFacilityCard).join('') : emptyState('👨‍⚕️', t('noVets')));
}

function farmerFacilityCard(v) {
  const phone = String(v.phone || v.tags?.phone || v.tags?.['contact:phone'] || '').replace(/[\s().-]/g, '');
  const canCall = /^\+?\d{6,15}$/.test(phone);
  const isVerified = v.source === 'admin_verified';
  return `<div class="card">
    <b>${escapeHtml(v.name)}</b>
    <span class="source-badge ${isVerified ? 'admin-verified' : 'osm-live'}">${isVerified ? `<img class="vet-seal-inline" src="/assets/badges/vet-verified-seal.svg" alt="" onerror="this.hidden=true"> ` : ''}${t(isVerified ? 'adminVerified' : 'osmLive')}</span>
    <div class="muted">${escapeHtml(v.specialization || v.type || '')}</div>
    ${v.address ? `<div class="muted">${escapeHtml(v.address)}</div>` : ''}
    ${Number.isFinite(v.distance) ? `<div class="muted">${v.distance.toFixed(1)} km</div>` : ''}
    <div class="farmer-facility-actions">
      ${canCall ? `<a class="btn btn-primary" href="tel:${phone}">📞 ${t('callVet')}</a>` : ''}
      ${hasCoordinates(v) ? `<a class="btn btn-ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(v.lat)},${encodeURIComponent(v.lng)}">${t('directions')}</a>` : ''}
    </div>
  </div>`;
}

// ---------------------------------------------------------------------
// Disease alerts
// ---------------------------------------------------------------------
async function openAlerts() {
  showFarmerPage('farmer-page-alerts');
  const el = document.getElementById('alerts-list');
  el.innerHTML = '<div class="spinner"></div>';
  const token = Auth.token;
  try {
    const { alerts } = await api('/alerts');
    if (token !== Auth.token) return;
    if (!alerts.length) { el.innerHTML = emptyState('🚨', t('noAlerts')); return; }
    el.innerHTML = alerts.map(a => `
      <div class="card alert-card">
        <div class="head">🚨 ${escapeHtml(a.title_i18n?.[currentLang] || localizeBackendText(a.title))}</div>
        <p style="margin:8px 0"><b>${escapeHtml(a.disease_i18n?.[currentLang] || localizeBackendText(a.disease))}</b> · ${escapeHtml(a.area)}</p>
        <p class="muted">${escapeHtml([a.createdBy, a.createdAt ? new Date(a.createdAt).toLocaleDateString(currentLang) : ''].filter(Boolean).join(' · '))}</p>
        <details><summary style="cursor:pointer; font-weight:700; color:var(--indigo-700)">${t('whatToDoAvoid')}</summary>
          <div style="margin-top:8px">
            <b>${t('symptomsToWatch')}</b> ${(a.symptoms || []).map(localizeBackendText).map(escapeHtml).join(', ')}<br><br>
            <b>${t('doLabel')}</b><ul>${(a.precautions_i18n?.[currentLang] || localizeBackendList(a.precautions || [])).map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
            <b>${t('avoidLabel')}</b><ul>${(a.avoid_i18n?.[currentLang] || localizeBackendList(a.avoid || [])).map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
          </div>
        </details>
      </div>`).join('');
  } catch (e) { if (token === Auth.token) el.innerHTML = emptyState('⚠️', localizeClientError(e.message)); }
}

// ---------------------------------------------------------------------
// REPORT SICK ANIMAL — 6-step wizard
// ---------------------------------------------------------------------
let reportHerd = [];
let reportLocationMap;
let reportLocationMarker;
let reportLocationRequest = 0;
let reportPhotoResult;
let reportAudioResult;
let reportAudioJob;
let currentFarmerResult;
let reportReviewEditing = false;

function startReportFlow({ animal, intake, transcript } = {}) {
  reportDraft = {
    clientRequestId: crypto.randomUUID(), animalId: animal?.id || null,
    animalType: animal?.animalType || intake?.species || intake?.animalType || null,
    pashuAadhaarTag: animal?.pashuAadhaarTag || null,
    symptoms: (intake?.symptoms || []).filter(id => SYMPTOMS.some(s => s.id === id)),
    otherSymptomText: transcript || '', duration: null, photoData: null,
    pregnant: animal?.pregnancyStatus === true, lat: null, lng: null,
    village: '', district: '', state: '', geocodeStatus: 'unresolved'
  };
  if (transcript && !reportDraft.symptoms.includes('other')) reportDraft.symptoms.push('other');
  reportHerd = animal ? [animal] : [];
  reportPhotoResult = null;
  reportAudioResult = null;
  reportReviewEditing = false;
  reportStep = 1;
  showFarmerPage('farmer-page-report');
  renderReportStep();
  const draft = reportDraft;
  api('/animals').then(({ animals }) => {
    if (reportDraft !== draft) return;
    reportHerd = animals;
    updateReportHerdOptions();
  }).catch(() => {});
}
function exitReportFlow() {
  if (reportStep > 1 && !confirm(t('discardConfirm'))) return;
  reportDraft = null;
  reportReviewEditing = false;
  reportAudioJob?.abort();
  speechRecognizer?.abort();
  resetReportLocationMap();
  backToHome();
}

const ANIMALS = [
  { id: 'cow', emoji: '🐄', key: 'animal_cow' }, { id: 'buffalo', emoji: '🐃', key: 'animal_buffalo' },
  { id: 'goat', emoji: '🐐', key: 'animal_goat' }, { id: 'sheep', emoji: '🐑', key: 'animal_sheep' },
  { id: 'pig', emoji: '🐖', key: 'animal_pig' }, { id: 'poultry', emoji: '🐔', key: 'animal_poultry' },
];
const SYMPTOMS = [
  { id: 'fever', emoji: '🌡️', key: 'symptom_fever' }, { id: 'not_eating', emoji: '🍽️', key: 'symptom_not_eating' },
  { id: 'less_milk', emoji: '🥛', key: 'symptom_less_milk' }, { id: 'diarrhea', emoji: '💩', key: 'symptom_diarrhea' },
  { id: 'vomiting', emoji: '🤮', key: 'symptom_vomiting' }, { id: 'bleeding', emoji: '🩸', key: 'symptom_bleeding' },
  { id: 'cannot_walk', emoji: '🦵', key: 'symptom_cannot_walk' }, { id: 'breathing_problem', emoji: '😮', key: 'symptom_breathing_problem' },
  { id: 'skin_lumps', emoji: '🔴', key: 'symptom_skin_lumps' }, { id: 'mouth_blisters', emoji: '🫧', key: 'symptom_mouth_blisters' },
  { id: 'pregnant', emoji: '🤰', key: 'symptom_pregnant' }, { id: 'died', emoji: '💀', key: 'symptom_died' },
  { id: 'other', emoji: '❓', key: 'symptom_other' },
];
const DURATIONS = [
  { id: 'today', key: 'duration_today' }, { id: '2_3_days', key: 'duration_2_3_days' },
  { id: 'more_than_3_days', key: 'duration_more_than_3_days' }, { id: 'more_than_week', key: 'duration_more_than_week' },
];
function animalLabel(id) { const a = ANIMALS.find(x => x.id === id); return a ? t(a.key) : id; }
function symptomLabel(id) { const s = SYMPTOMS.find(x => x.id === id); return s ? t(s.key) : id; }
function durationLabel(id) { const d = DURATIONS.find(x => x.id === id); return d ? t(d.key) : id; }

function renderReportStep() {
  if (!reportDraft) return;
  reportAudioJob?.abort();
  speechRecognizer?.abort();
  resetReportLocationMap();
  const dots = document.getElementById('report-step-dots');
  dots.innerHTML = Array.from({ length: REPORT_STEPS }, (_, i) => `<span class="${i < reportStep ? 'done' : ''}"></span>`).join('');
  document.getElementById('report-step-label').textContent = t('farmerReportStep').replace('{step}', reportStep).replace('{total}', REPORT_STEPS);
  const el = document.getElementById('report-step-content');

  // Back button for steps >= 2
  const backBtn = reportStep >= 2
    ? `<button class="btn btn-ghost" style="margin-bottom:10px" onclick="prevReportStep()">${t('back')}</button>`
    : '';

  if (reportStep === 1) {
    el.innerHTML = `${backBtn}<h3 class="subhead" data-speak>${t('stepWhichAnimal')}</h3>
      <div class="field" id="report-herd-field" hidden>
        <label for="report-herd-select">${t('selectFromHerd')}</label>
        <select id="report-herd-select" onchange="selectReportHerd(this.value)"></select>
      </div>
      <div class="pick-grid">${ANIMALS.map(a => `
        <div class="farmer-animal-card">
          <button type="button" class="pick-card ${reportDraft.animalType === a.id ? 'selected' : ''}" aria-pressed="${reportDraft.animalType === a.id}" onclick="selectAnimal('${a.id}')">
            <img src="/assets/species/species-${a.id}.svg" alt="" width="44" height="44" onerror="this.replaceWith(document.createTextNode('${a.emoji}'))"><span class="label">${t(a.key)}</span>
          </button>
        </div>`).join('')}</div>
      ${reportDraft.animalType ? `<div class="farmer-form-action"><button class="btn btn-primary btn-block" onclick="nextReportStep()">${t('continue')}</button></div>` : ''}`;
    updateReportHerdOptions();
  }
  if (reportStep === 2) {
    el.innerHTML = `${backBtn}<h3 class="subhead" data-speak>${t('stepWhatSymptoms')}</h3>
      <p class="muted" style="margin-top:-6px" data-speak>${t('selectAllApply')}</p>
      <div class="pick-grid symptoms">${SYMPTOMS.map(s => `
        <button class="pick-card ${reportDraft.symptoms.includes(s.id) ? 'selected' : ''}" aria-pressed="${reportDraft.symptoms.includes(s.id)}" data-symptom="${s.id}" onclick="toggleSymptom('${s.id}')">
          <span class="emoji">${s.emoji}</span><span class="label">${t(s.key)}</span>
        </button>`).join('')}</div>
      <div class="card" style="margin-top:14px">
        <label for="other-symptom-text" data-speak><b>${t('otherDescribe')}</b></label>
        <p class="muted" style="margin:4px 0 10px" data-speak>${t('otherDescribeHint')}</p>
        <textarea id="other-symptom-text" rows="3" maxlength="1000"
          placeholder="${t('otherPlaceholder')}"
          oninput="setReportSymptomText(this.value)">${escapeHtml(reportDraft.otherSymptomText || '')}</textarea>
        <button id="voice-symptom-btn" class="btn btn-gold btn-block" style="margin-top:10px" onclick="startVoiceSymptom()">${t('speakSymptoms')}</button>
        <div id="voice-symptom-status" class="muted" role="status" style="margin-top:6px; min-height:16px"></div>
      </div>
      <div class="card stack" style="margin-top:14px">
        <b data-speak>${t('audioScreenTitle')}</b>
        <button class="btn btn-ghost btn-block" type="button" id="report-audio-button" onclick="recordReportAudio()">${t('recordFiveSeconds')}</button>
        <div id="report-audio-status" class="muted" role="status">${reportAudioResult ? t(reportAudioResult) : ''}</div>
      </div>
      <div class="farmer-form-action"><button class="btn btn-primary btn-block btn-lg" id="report-symptom-continue" onclick="nextReportStep()" ${reportDraft.symptoms.length ? '' : 'disabled'}>${t('continue')}</button></div>`;
  }
  if (reportStep === 3) {
    el.innerHTML = `${backBtn}<h3 class="subhead" data-speak>${t('stepHowLong')}</h3>
      ${reportDraft.animalType === 'poultry' ? '' : `<label class="farmer-check"><input type="checkbox" onchange="setReportPregnancy(this.checked)" ${reportDraft.pregnant ? 'checked' : ''}> ${t('symptom_pregnant')}</label>`}
      <div class="opt-list">${DURATIONS.map(d => `
        <button class="opt-row ${reportDraft.duration === d.id ? 'selected' : ''}" onclick="selectDuration('${d.id}')">
          <span>${t(d.key)}</span><span>${reportDraft.duration === d.id ? '✅' : ''}</span>
        </button>`).join('')}</div>`;
  }
  if (reportStep === 4) {
    const previewSrc = safePhotoSrc(reportDraft.photoData);
    el.innerHTML = `${backBtn}<h3 class="subhead" data-speak>${t('stepAddPhoto')}</h3>
      <div id="photo-zone">
        ${previewSrc ? `<div class="photo-preview"><img src="${previewSrc}" alt="${escapeHtml(t('photoAttached'))}"></div>` : ''}
        <div class="farmer-facility-actions">
          <button type="button" class="btn btn-ghost" onclick="document.getElementById('photo-camera').click()">${t('farmerTakePhoto')}</button>
          <button type="button" class="btn btn-ghost" onclick="document.getElementById('photo-input').click()">${t(reportDraft.photoData ? 'changePhoto' : 'farmerChoosePhoto')}</button>
        </div>
      </div>
      <input type="file" id="photo-input" accept="image/*" hidden onchange="handlePhoto(event)">
      <input type="file" id="photo-camera" accept="image/*" capture="environment" hidden onchange="handlePhoto(event)">
      <div id="photo-care-review"></div>
      <div id="photo-screen-status" class="muted" role="status">${reportPhotoResult ? t(reportPhotoResult) : ''}</div>
      <div class="farmer-form-action">
        <button class="btn btn-primary btn-block" onclick="nextReportStep()">${t('continue')}</button>
        <button class="btn btn-ghost btn-block" onclick="skipReportPhoto()">${t('skip')}</button>
      </div>`;
    mountPhotoReview(document.getElementById('photo-care-review'), reportDraft.photoData);
  }
  if (reportStep === 5) {
    el.innerHTML = `${backBtn}<h3 class="subhead" data-speak>${t('stepWhere')}</h3>
      <button class="btn btn-gold btn-block btn-lg" onclick="captureGPS()">${t('useLocation')}</button>
      <form onsubmit="searchReportLocation(event)" class="farmer-location-search">
        <div class="field"><label for="report-location-query">${t('farmerSearchVillage')}</label><input id="report-location-query" maxlength="150" required></div>
        <button class="btn btn-ghost" type="submit">${t('search')}</button>
      </form>
      <div id="report-location-results" class="opt-list"></div>
      <div id="report-location-map" class="farmer-location-map" hidden></div>
      <p class="muted" style="text-align:center; margin:10px 0" data-speak>${t('orEnterManually')}</p>
      <div class="field"><label for="input-village">${t('village')}</label><input id="input-village" value="${escapeHtml(reportDraft.village)}" maxlength="100" placeholder="${t('villagePh')}" oninput="reportDraft.village = this.value"></div>
      <div class="field"><label for="input-district">${t('district')}</label><input id="input-district" value="${escapeHtml(reportDraft.district)}" maxlength="100" placeholder="${t('districtPh')}" oninput="reportDraft.district = this.value"></div>
      <div class="field"><label for="input-state">${t('state')}</label><input id="input-state" value="${escapeHtml(reportDraft.state)}" maxlength="100" oninput="reportDraft.state = this.value"></div>
      <div id="gps-status" class="muted" role="status"></div>
      <div class="farmer-form-action"><button class="btn btn-primary btn-block btn-lg" onclick="confirmLocationAndNext()">${t('continue')}</button></div>`;
    mountReportLocationMap();
  }
  if (reportStep === 6) {
    const row = (step, label, text) => `<div class="farmer-review-row"><div><b>${t(label)}</b><div>${escapeHtml(text)}</div></div>
      <button class="btn btn-ghost" type="button" onclick="editFarmerReportStep(${step})">${t('farmerEdit')}</button></div>`;
    const location = [reportDraft.village, reportDraft.district, reportDraft.state].filter(Boolean).join(', ') ||
      (hasCoordinates(reportDraft) ? `${reportDraft.lat.toFixed(4)}, ${reportDraft.lng.toFixed(4)}` : t('gpsNotSet'));
    el.innerHTML = `${backBtn}<h3 class="subhead" data-speak>${t('reviewSubmit')}</h3>
      <div id="triage-preview-box" hidden class="card" role="status"></div>
      <div class="card stack">
        ${row(1, 'animalLbl', [animalLabel(reportDraft.animalType), reportDraft.pashuAadhaarTag].filter(Boolean).join(' · '))}
        ${row(2, 'symptomsLbl', [...reportDraft.symptoms.map(symptomLabel), reportDraft.otherSymptomText].filter(Boolean).join(', '))}
        ${row(3, 'durationLbl', [durationLabel(reportDraft.duration), reportDraft.pregnant ? t('symptom_pregnant') : ''].filter(Boolean).join(' · '))}
        ${row(4, 'photoLbl', reportDraft.photoData ? t('attached') : t('none'))}
        ${row(5, 'locationLbl', location)}
      </div>
      <div class="farmer-form-action"><p class="error-msg" id="farmer-report-submit-error" role="alert" style="display:none"></p><button class="btn btn-primary btn-block btn-lg" id="submit-btn" onclick="submitReport()">${t('submitReport')}</button></div>`;
    // Kick off triage preview
    fetchTriagePreview();
  }
}

// Step back navigation
function goToReportStep(step) {
  reportStep = step;
  renderReportStep();
  const heading = document.querySelector('#report-step-content h3');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  document.getElementById('farmer-page-report').scrollIntoView({ block: 'start' });
}

function prevReportStep() {
  if (reportStep < 2) return;
  goToReportStep(reportStep - 1);
}

function editFarmerReportStep(step) {
  if (!reportDraft || reportStep !== REPORT_STEPS) return;
  reportReviewEditing = true;
  goToReportStep(step);
}

// Triage preview before final submit
async function fetchTriagePreview() {
  const box = document.getElementById('triage-preview-box');
  if (!box) return;
  box.hidden = false;
  box.innerHTML = '<div class="spinner"></div>';
  try {
    const preview = await api('/ai/triage-preview', {
      method: 'POST',
      body: reportDraftPayload(false)
    });
    const provLabel = preview.provenance?.engine || preview.provenance?.mode || t('triageSource');
    const climateText = preview.climateContext?.provenance || (Number.isFinite(preview.climateContext?.thi) ? `THI ${preview.climateContext.thi}` : '');
    box.innerHTML = `<b>${t('triagePreview')}</b> · ${escapeHtml(t('risk_' + preview.riskLevel))}
      ${reportDifferentials(preview, preview.diseasePrediction)}
      ${preview.plausibilityWarning ? `<p class="disclaimer-box">${escapeHtml(t('plausibilityNotice'))}: ${escapeHtml(preview.plausibilityWarning)}</p>` : ''}
      ${climateText ? `<div class="muted">${escapeHtml(t('vetCaseClimateFit'))}: ${escapeHtml(climateText)}</div>` : ''}
      <span class="provenance-pill local">${escapeHtml(provLabel)}</span>`;
  } catch {
    box.textContent = t('triagePreviewUnavailable');
  }
}

function updateReportHerdOptions() {
  const select = document.getElementById('report-herd-select');
  if (!select) return;
  const options = reportHerd.map((a, index) =>
    new Option([a.animalName || animalLabel(a.animalType), a.pashuAadhaarTag].filter(Boolean).join(' · '),
      index, false, reportDraft.animalId === a.id));
  select.replaceChildren(new Option(t('selectFromHerd'), ''), ...options);
  document.getElementById('report-herd-field').hidden = !options.length;
}

function selectReportHerd(index) {
  if (index === '') return;
  const animal = reportHerd[Number(index)];
  if (!animal) return;
  reportDraft.animalId = animal.id;
  reportDraft.animalType = animal.animalType;
  reportDraft.pashuAadhaarTag = animal.pashuAadhaarTag || null;
  reportDraft.pregnant = animal.pregnancyStatus === true;
  nextReportStep();
}

function selectAnimal(id) {
  if (reportDraft.animalType !== id || reportDraft.animalId) reportDraft.pregnant = false;
  reportDraft.animalId = null;
  reportDraft.pashuAadhaarTag = null;
  reportDraft.animalType = id;
  nextReportStep();
}

function updateSymptomSelection() {
  document.querySelectorAll('#report-step-content [data-symptom]').forEach(btn => {
    const selected = reportDraft.symptoms.includes(btn.dataset.symptom);
    btn.classList.toggle('selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
  });
  document.getElementById('report-symptom-continue').disabled = !reportDraft.symptoms.length;
}

function toggleSymptom(id) {
  const i = reportDraft.symptoms.indexOf(id);
  if (i >= 0) reportDraft.symptoms.splice(i, 1); else reportDraft.symptoms.push(id);
  if (id === 'pregnant') reportDraft.pregnant = i < 0;
  updateSymptomSelection();
}

function setReportSymptomText(text) {
  reportDraft.otherSymptomText = text.slice(0, 1000);
  if (text.trim() && !reportDraft.symptoms.includes('other')) reportDraft.symptoms.push('other');
  updateSymptomSelection();
}

function setReportPregnancy(pregnant) {
  reportDraft.pregnant = pregnant;
  if (!pregnant) reportDraft.symptoms = reportDraft.symptoms.filter(id => id !== 'pregnant');
}
function selectDuration(id) {
  reportDraft.duration = id;
  if (!reportDraft.symptoms.length) {
    prevReportStep();
    return;
  }
  nextReportStep();
}

// ---------------------------------------------------------------------
// Voice-to-text for "Other / not in this list" symptom description
// ---------------------------------------------------------------------
let speechRecognizer = null;
function startVoiceSymptom() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const statusEl = document.getElementById('voice-symptom-status');
  const btn = document.getElementById('voice-symptom-btn');
  if (!SpeechRecognition) {
    statusEl.textContent = t('voiceUnsupported');
    return;
  }
  if (speechRecognizer) { speechRecognizer.stop(); return; }

  const draft = reportDraft;
  const startRecognition = (lang) => {
    speechRecognizer = new SpeechRecognition();
    speechRecognizer.lang = lang;
    speechRecognizer.interimResults = true;
    speechRecognizer.maxAlternatives = 1;

    btn.textContent = t('voiceStop');
    statusEl.textContent = t(lang === 'hi-IN' && currentLang === 'or' ? 'odiaVoiceFallback' : 'voiceListening');

    let fallbackToHindi = false;
    speechRecognizer.onresult = (e) => {
      let transcript = '';
      for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
      const box = document.getElementById('other-symptom-text');
      if (reportDraft === draft && reportStep === 2 && box) {
        box.value = transcript.slice(0, 1000);
        setReportSymptomText(box.value);
      }
    };
    speechRecognizer.onerror = (e) => {
      if (e.error === 'language-not-supported' && lang === 'or-IN') {
        fallbackToHindi = true;
        return;
      }
      statusEl.textContent = e.error === 'not-allowed'
        ? t('microphoneDenied')
        : `⚠️ ${e.error}. ${t('voiceCouldNotHear')}`;
    };
    speechRecognizer.onend = () => {
      speechRecognizer = null;
      btn.textContent = t('speakSymptoms');
      if (fallbackToHindi && reportDraft === draft && reportStep === 2) {
        startRecognition('hi-IN');
        return;
      }
      if (draft.otherSymptomText) statusEl.textContent = t('voiceGotIt');
    };
    try {
      speechRecognizer.start();
    } catch {
      speechRecognizer = null;
      btn.textContent = t('speakSymptoms');
      statusEl.textContent = t('voiceCouldNotHear');
    }
  };
  startRecognition(getSpeechLanguage());
}

async function handlePhoto(event) {
  const file = event.target.files[0];
  if (!file) return;
  const draft = reportDraft;
  const status = document.getElementById('photo-screen-status');
  status.textContent = t('loading');
  if (!/^image\/(?!svg\+xml$)/i.test(file.type)) {
    status.textContent = t('invalidReportPhoto');
    return;
  }
  const url = URL.createObjectURL(file);
  let photoData;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    photoData = canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    status.textContent = t('invalidReportPhoto');
    return;
  } finally {
    URL.revokeObjectURL(url);
  }
  if (reportDraft !== draft || reportStep !== 4 || status !== document.getElementById('photo-screen-status')) return;
  draft.photoData = photoData;
  reportPhotoResult = 'loading';
  renderReportStep();
  try {
    const check = await api('/ai/analyze-image', { method: 'POST', body: { photoData, animalType: draft.animalType, symptoms: draft.symptoms } });
    if (reportDraft !== draft || draft.photoData !== photoData) return;
    const ok = check.qualityOk ?? check.passed;
    reportPhotoResult = ok ? 'photoFormatChecked' : 'invalidReportPhoto';
    if (!ok) draft.photoData = null;
  } catch {
    if (reportDraft !== draft || draft.photoData !== photoData) return;
    reportPhotoResult = 'photoCheckUnavailable';
  }
  if (reportStep === 4) renderReportStep();
}

function skipReportPhoto() {
  reportDraft.photoData = null;
  reportPhotoResult = null;
  nextReportStep();
}

function wavBase64(audio) {
  const channel = audio.getChannelData(0);
  const sampleCount = Math.min(channel.length, audio.sampleRate * 5);
  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);
  const write = (offset, chars) => {
    for (let i = 0; i < chars.length; i++) view.setUint8(offset + i, chars.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, sampleCount * 2, true);
  for (let i = 0; i < sampleCount; i++) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, channel[i])) * 32767, true);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(new Blob([buffer], { type: 'audio/wav' }));
  });
}

async function recordReportAudio() {
  const button = document.getElementById('report-audio-button');
  const status = document.getElementById('report-audio-status');
  const Context = window.AudioContext || window.webkitAudioContext;
  if (reportAudioJob || !button) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !Context) {
    status.textContent = t('audioUnavailable');
    return;
  }
  const job = new AbortController();
  reportAudioJob = job;
  button.disabled = true;
  status.textContent = t('audioPermission');
  let stream;
  let context;
  let timer;
  try {
    context = new Context({ sampleRate: 16000 });
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    if (job.signal.aborted) return;
    status.textContent = t('audioRecording');
    const recorder = new MediaRecorder(stream);
    const parts = [];
    const recording = await new Promise((resolve, reject) => {
      recorder.ondataavailable = event => parts.push(event.data);
      recorder.onerror = reject;
      recorder.onstop = () => resolve(new Blob(parts, { type: recorder.mimeType }));
      const stop = () => {
        if (recorder.state !== 'inactive') recorder.stop();
        stream.getTracks().forEach(track => track.stop());
      };
      job.signal.addEventListener('abort', stop, { once: true });
      recorder.start();
      timer = setTimeout(stop, 5000);
    });
    if (job.signal.aborted) return;
    status.textContent = t('loading');
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    const audioData = await wavBase64(audio);
    if (job.signal.aborted) return;
    const result = await api('/ai/analyze-audio', { method: 'POST', body: { audioData, animalType: reportDraft?.animalType } });
    if (job.signal.aborted) return;
    reportAudioResult = result.qualityOk
      ? (result.detected || (result.burstCount > 0)) ? 'audioBurstsDetected' : 'audioNoBursts'
      : 'audioUnavailable';
    const extra = result.qualityOk && result.screeningFlag
      ? ` · ${t('audioScreeningFlag')}: ${result.screeningFlag}${Number.isFinite(result.burstCount) ? ` (${result.burstCount})` : ''}`
      : '';
    status.textContent = `${t(reportAudioResult)}${extra}`;
  } catch {
    if (!job.signal.aborted) status.textContent = t('audioUnavailable');
  } finally {
    clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') context.close().catch(() => {});
    if (reportAudioJob === job) reportAudioJob = null;
    button.disabled = false;
  }
}

function resetReportLocationMap() {
  reportLocationMap?.remove();
  reportLocationMap = null;
  reportLocationMarker = null;
  reportLocationRequest++;
}

function mountReportLocationMap() {
  if (typeof L === 'undefined') return;
  const mapEl = document.getElementById('report-location-map');
  mapEl.hidden = false;
  const coords = hasCoordinates(reportDraft) ? reportDraft : hasCoordinates(farmerWeather) ? farmerWeather : null;
  reportLocationMap = L.map(mapEl).setView(coords ? [coords.lat, coords.lng] : [22, 79], coords ? 12 : 5);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
  }).addTo(reportLocationMap);
  reportLocationMap.on('click', ({ latlng }) => setReportCoordinates(latlng.lat, latlng.lng));
  if (hasCoordinates(reportDraft)) placeReportMarker(reportDraft.lat, reportDraft.lng);
}

function placeReportMarker(lat, lng) {
  if (!reportLocationMap) return;
  if (!reportLocationMarker) {
    reportLocationMarker = L.marker([lat, lng], { draggable: true }).addTo(reportLocationMap);
    reportLocationMarker.on('dragend', () => {
      const point = reportLocationMarker.getLatLng();
      setReportCoordinates(point.lat, point.lng);
    });
  } else {
    reportLocationMarker.setLatLng([lat, lng]);
  }
}

function reportCaptureStillCurrent(request) {
  return request === reportLocationRequest && reportStep === 5 && reportDraft;
}

function setReportCoordinates(lat, lng, address) {
  reportLocationRequest++;
  const status = document.getElementById('gps-status');
  reportDraft.lat = lat;
  reportDraft.lng = lng;
  reportDraft.geocodeStatus = 'geocoded';
  placeReportMarker(lat, lng);
  reportLocationMap?.setView([lat, lng], Math.max(reportLocationMap.getZoom(), 12));
  status.textContent = `${t('locationCaptured')}: ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  if (!address) {
    status.textContent += ` · ${t('enterVillageDistrict')}`;
    return;
  }
  const fields = {
    village: address.village || address.hamlet || address.town || address.city || address.suburb,
    district: address.state_district || address.county || address.district,
    state: address.state
  };
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    reportDraft[key] = String(value).slice(0, 100);
    document.getElementById('input-' + key).value = reportDraft[key];
  }
}

async function captureGPS() {
  const request = ++reportLocationRequest;
  const status = document.getElementById('gps-status');
  status.textContent = t('gpsGetting');
  if (!navigator.geolocation) { status.textContent = t('gpsUnsupported'); return; }
  const coords = await browserCoordinates();
  if (!reportCaptureStillCurrent(request)) return;
  if (!coords) {
    status.textContent = t('enterVillageDistrict');
    return;
  }
  let address = null;
  try {
    const rev = await api(`/geo/reverse?lat=${coords.lat}&lng=${coords.lng}`);
    if (!reportCaptureStillCurrent(request)) return;
    address = rev.address || null;
  } catch {}
  setReportCoordinates(coords.lat, coords.lng, address);
}

async function searchReportLocation(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const results = document.getElementById('report-location-results');
  const q = document.getElementById('report-location-query').value.trim();
  if (!q) return;
  const button = form.querySelector('button');
  button.disabled = true;
  results.textContent = t('loading');
  try {
    const data = await api(`/geo/search?q=${encodeURIComponent(q)}`);
    results.textContent = '';
    for (const result of data.results || data) {
      const lat = Number(result.lat);
      const lng = Number(result.lng ?? result.lon);
      if (!hasCoordinates({ lat, lng })) continue;
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'opt-row';
      choice.textContent = result.displayName || result.display_name;
      choice.addEventListener('click', () => {
        results.textContent = '';
        setReportCoordinates(lat, lng, result.address);
      });
      results.appendChild(choice);
    }
    if (!results.firstChild) results.textContent = t('noAddressResults');
  } catch {
    results.textContent = t('addressSearchUnavailable');
  } finally {
    button.disabled = false;
  }
}

function confirmLocationAndNext() {
  for (const key of ['village', 'district', 'state']) reportDraft[key] = reportDraft[key].trim();
  if (!hasCoordinates(reportDraft) && !reportDraft.village) { toast(t('shareGpsOrVillage')); return; }
  nextReportStep();
}
function nextReportStep() {
  if (reportStep >= REPORT_STEPS) return;
  const next = reportReviewEditing ? REPORT_STEPS : reportStep + 1;
  reportReviewEditing = false;
  goToReportStep(next);
}

function reportDraftPayload(includePhoto = true) {
  const { photoData, ...payload } = reportDraft;
  if (includePhoto) payload.photoData = photoData;
  return payload;
}

async function submitReport() {
  const btn = document.getElementById('submit-btn');
  if (btn.disabled) return;
  const draft = reportDraft;
  const ownerId = Auth.user?.id;
  if (!draft || !ownerId) return;
  const payload = reportDraftPayload();
  hideEl('farmer-report-submit-error');
  btn.disabled = true; btn.textContent = t('submitting');
  try {
    const { report } = await api('/reports', { method: 'POST', body: payload });
    if (draft === reportDraft) {
      reportDraft = null;
      showRiskResult(report);
    }
  } catch (e) {
    if (e instanceof TypeError) {
      try {
        enqueueOffline(payload, ownerId);
        if (draft === reportDraft) {
          reportDraft = null;
          showFarmerOffline(payload);
        }
        return;
      } catch {
        if (draft === reportDraft && document.getElementById('farmer-report-submit-error')) showError('farmer-report-submit-error', t('offlineStorageUnavailable'));
      }
    } else if (draft === reportDraft) {
      if (document.getElementById('farmer-report-submit-error')) showError('farmer-report-submit-error', e.message);
    }
    btn.disabled = false; btn.textContent = t('submitReport');
  }
}

const RISK_META = {
  low: { key: 'risk_low' },
  moderate: { key: 'risk_moderate' },
  high: { key: 'risk_high' },
  critical: { key: 'risk_critical' },
};

function reportDifferentials(assessment, prediction) {
  const conditions = assessment?.topDifferentials || assessment?.top3Differentials;
  if (!conditions?.length) return prediction ? `<p>${escapeHtml(localizeBackendText(prediction))}</p>` : '';
  return `<ol>${conditions.slice(0, 3).map(condition =>
    `<li>${escapeHtml(localizeBackendText(condition.disease))}
      ${Number.isFinite(condition.probability) ? ` · ${Math.round(condition.probability * 100)}% ${t('triageRelativeScore')}` : ''}
      ${condition.matchedSymptoms?.length ? `<div class="muted">${escapeHtml(condition.matchedSymptoms.map(symptomLabel).join(', '))}</div>` : ''}
    </li>`).join('')}</ol>`;
}

function showRiskResult(report) {
  currentFarmerResult = report;
  const meta = RISK_META[report.riskLevel] || RISK_META.low;
  const provLabel = report.aiTriage?.provenance?.engine || report.aiTriage?.provenance?.mode || t('triageSource');
  const climateText = report.aiTriage?.climateContext?.provenance || (Number.isFinite(report.aiTriage?.climateContext?.thi) ? `THI ${report.aiTriage.climateContext.thi}` : '');
  const plausibility = report.plausibilityWarning || report.aiTriage?.plausibilityWarning;
  showFarmerPage('farmer-page-result');

  document.getElementById('risk-result-content').innerHTML = `
    <div class="risk-result-hero">
      <h2 data-speak>${t('farmerReportSubmitted')}</h2>
      <p class="muted">${escapeHtml(animalLabel(report.animalType))} · ${escapeHtml(report.id)}</p>
      <span class="risk-badge ${escapeHtml(report.riskLevel)}">${t(meta.key)}</span>
      <span class="provenance-pill local">${escapeHtml(provLabel)}</span>
    </div>
    <div class="section-pad stack">
      <div class="card" data-speak>
        <b>${t('possibleCondition')}</b>
        ${reportDifferentials(report.aiTriage, report.diseasePrediction)}
        ${climateText ? `<div class="muted">${escapeHtml(t('vetCaseClimateFit'))}: ${escapeHtml(climateText)}</div>` : ''}
      </div>
      ${plausibility ? `<div class="disclaimer-box" data-speak><b>${escapeHtml(t('plausibilityNotice'))}:</b> ${escapeHtml(plausibility)}</div>` : ''}
      <div class="card">
        <b>${t('symptomsDetected')}</b>
        <p>${escapeHtml(report.symptoms.map(symptomLabel).join(', '))}</p>
        ${report.otherSymptomText ? `<p class="muted" style="margin-top:6px">"${escapeHtml(report.otherSymptomText)}"</p>` : ''}
      </div>
      <div class="card" data-speak>
        <b>${t('immediatePrecautions')}</b>
        <ol>${localizeBackendList(report.precautions || []).map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ol>
      </div>
      <div class="card" data-speak style="${report.vetRequired ? 'border-color:var(--risk-critical)' : ''}">
        <b>${report.vetRequired ? t('vetRecommended') : t('monitorHome')}</b>
      </div>
      <div class="disclaimer-box" data-speak>${t('disclaimer')}</div>
      <button class="btn btn-ghost btn-block" onclick="speakCurrentScreen()">🔊 ${t('readResult')}</button>
      <button class="btn btn-primary btn-block btn-lg" onclick="openFindVet()">${t('findVetNow')}</button>
      ${report.vetRequired ? `<a class="btn btn-danger btn-block" href="tel:1962">${t('call1962Now')}</a><button type="button" class="btn btn-ghost btn-block" onclick="openEmergency()">${t('tileEmergency')}</button>` : ''}
      <button class="btn btn-ghost btn-block" id="farmer-result-case" type="button">${t('farmerViewCase')}</button>
      <button class="btn btn-ghost btn-block" onclick="backToHome()">${t('backHome')}</button>
    </div>`;
  document.getElementById('farmer-result-case').addEventListener('click', () => openFarmerCase(report.id));
}
