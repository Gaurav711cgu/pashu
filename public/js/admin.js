// admin.js — separate session from the farmer/vet app (different localStorage
// keys) so an admin and a farmer/vet can be logged in on the same browser
// without clobbering each other's session. Uses escapeHtml() & safePhotoSrc() from api.js.

const AdminAuth = {
  get token() { return localStorage.getItem('pm_admin_token'); },
  set token(t) { t ? localStorage.setItem('pm_admin_token', t) : localStorage.removeItem('pm_admin_token'); },
  get user() { try { return JSON.parse(localStorage.getItem('pm_admin_user')); } catch { return null; } },
  set user(u) { u ? localStorage.setItem('pm_admin_user', JSON.stringify(u)) : localStorage.removeItem('pm_admin_user'); },
};

async function adminApi(path, { method = 'GET', body, signal } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (AdminAuth.token) headers['Authorization'] = `Bearer ${AdminAuth.token}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const e = new Error(data.error || `Request failed (${res.status})`);
    e.status = res.status; e.payload = data; throw e;
  }
  const data = await res.json().catch(() => ({}));
  return data;
}

function showAdminView(id) {
  document.querySelectorAll('#admin-app .view').forEach(v => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}
function toast(msg) {
  const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}
const adminModal = document.getElementById('modal-box');
let facilityMap;
let casePhotoUrl;
let leafletAssets;

function resetAdminModal() {
  facilityMap?.remove();
  facilityMap = null;
  if (casePhotoUrl) URL.revokeObjectURL(casePhotoUrl);
  casePhotoUrl = null;
}

function openModal(title, html) {
  resetAdminModal();
  adminModal.innerHTML = `
    <button type="button" class="close-x" aria-label="Close dialog" onclick="closeModal()">✕</button>
    <h2 id="admin-modal-title">${escapeHtml(title)}</h2>
    ${html}`;
  if (!adminModal.open) adminModal.showModal();
  adminModal.querySelector('.close-x').focus();
}

function closeModal() { adminModal.close(); }
adminModal.addEventListener('close', () => {
  if (adminModal.open) return;
  resetAdminModal();
  adminModal.replaceChildren();
});

function syncAdminTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.querySelectorAll('.admin-theme-toggle').forEach(button => {
    button.setAttribute('aria-pressed', String(dark));
  });
}

function toggleAdminTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  localStorage.setItem('pm_theme', document.documentElement.dataset.theme);
  syncAdminTheme();
}

async function loadRuntimeMode() {
  try {
    const { appMode } = await adminApi('/health');
    const isDemo = appMode === 'demo';
    const banner = document.getElementById('sandbox-banner');
    if (banner) banner.hidden = !isDemo;
    const badge = document.getElementById('admin-runtime-mode');
    if (badge) {
      badge.hidden = false;
      badge.textContent = isDemo ? 'SANDBOX / DEMO DATA' : 'LIVE MODE';
    }
  } catch {}
}

window.addEventListener('DOMContentLoaded', async () => {
  syncAdminTheme();
  loadRuntimeMode();
  document.getElementById('admin-email').addEventListener('input', resetAdminMfa);
  if (AdminAuth.token) {
    try {
      const { user } = await adminApi('/me');
      AdminAuth.user = user;
      // Security: strictly check role on load
      if (!user || user.role !== 'admin') {
        AdminAuth.token = null; AdminAuth.user = null;
        showAdminView('admin-view-login');
        return;
      }
      enterDashboard();
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        AdminAuth.token = null;
        AdminAuth.user = null;
      }
    }
  }
});

// ---------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------
function resetAdminMfa() {
  const mfa = document.getElementById('admin-mfa');
  mfa.value = '';
  mfa.required = false;
  document.getElementById('admin-mfa-field').hidden = true;
  document.getElementById('admin-step-credentials').setAttribute('aria-current', 'step');
  document.getElementById('admin-step-mfa').removeAttribute('aria-current');
  document.getElementById('admin-login-error').hidden = true;
}

async function adminLogin() {
  const submit = document.getElementById('admin-sign-in');
  if (submit.disabled) return;
  const email = document.getElementById('admin-email').value.trim();
  const password = document.getElementById('admin-password');
  const mfaField = document.getElementById('admin-mfa-field');
  const mfa = document.getElementById('admin-mfa');
  const errEl = document.getElementById('admin-login-error');
  errEl.hidden = true;
  submit.disabled = true;
  try {
    const data = await adminApi('/admin/login', {
      method: 'POST', body: { email, password: password.value, mfaCode: mfaField.hidden ? undefined : mfa.value.trim() },
    });
    // Security: strictly check role after login
    if (!data.user || data.user.role !== 'admin') {
      AdminAuth.token = null; AdminAuth.user = null;
      throw new Error('Access requires an admin account.');
    }
    AdminAuth.token = data.token;
    AdminAuth.user = data.user;
    password.value = '';
    resetAdminMfa();
    enterDashboard();
  } catch (e) {
    if (e.payload?.mfaRequired) {
      document.getElementById('admin-step-credentials').removeAttribute('aria-current');
      document.getElementById('admin-step-mfa').setAttribute('aria-current', 'step');
      mfaField.hidden = false;
      mfa.required = true;
      errEl.textContent = mfa.value ? 'Invalid MFA code' : 'Enter your 6-digit authenticator code';
      mfa.value = '';
      mfa.focus();
    } else {
      errEl.textContent = e.message;
    }
    errEl.hidden = false;
  } finally {
    submit.disabled = false;
  }
}
function enterDashboard() {
  document.getElementById('admin-name-display').textContent = AdminAuth.user.name;
  showAdminView('admin-view-dash');
  switchTab('overview');
}
async function adminLogout() {
  try { await adminApi('/auth/logout', { method: 'POST' }); } catch {}
  AdminAuth.token = null; AdminAuth.user = null;
  resetAdminWorkspace();
  showAdminView('admin-view-login');
}

// ---------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------
const TAB_LOADERS = {
  overview: loadOverview, vets: loadVets, users: loadUsers,
  reports: () => document.getElementById('admin-advisories-panel').hidden ? loadReports() : loadAdvisories(),
  facilities: loadFacilities, audit: loadAudit,
  security: loadSecurityEvents
};

function resetAdminWorkspace() {
  usersRequest?.abort();
  reportsRequest?.abort();
  vetQueueRequest?.abort();
  vetReviewId = null;
  adminFacilities = [];
  adminSecurityEvents = [];
  if (adminModal.open) closeModal();
  resetAdminModal();
  adminModal.replaceChildren();
  document.querySelectorAll('.admin-tab :is(table, #admin-active-work, #admin-pending-work, #admin-stats-grid, #admin-charts-grid, #admin-advisories-panel, #admin-vet-review)').forEach(node => node.replaceChildren());
  document.querySelectorAll('.admin-tab input').forEach(input => { input.value = ''; });
  document.querySelectorAll('.admin-tab select').forEach(select => { select.selectedIndex = 0; });
  document.getElementById('security-type-filter').replaceChildren(new Option('All event types', ''));
  document.getElementById('admin-name-display').textContent = 'Admin';
}

function switchTab(tab) {
  const view = document.getElementById('tab-' + tab);
  if (!view) return;
  document.querySelectorAll('.admin-nav-btn').forEach(button => {
    const active = button.dataset.tab === (tab === 'vet-review' ? 'vets' : tab);
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('.admin-tab').forEach(t => t.style.display = 'none');
  view.style.display = 'block';
  document.querySelector('.admin-main').scrollTop = 0;
  if (TAB_LOADERS[tab]) TAB_LOADERS[tab]();
}

// ---------------------------------------------------------------------
// Overview: stats + zero-dependency bar/column charts (no chart library —
// renders reliably even without a CDN connection).
// ---------------------------------------------------------------------
async function loadOverview() {
  const error = document.getElementById('admin-overview-error');
  const active = document.getElementById('admin-active-work');
  const pending = document.getElementById('admin-pending-work');
  error.textContent = '';
  active.textContent = 'Loading cases…';
  pending.textContent = 'Loading reviews…';
  const token = AdminAuth.token;
  const work = Promise.allSettled([adminApi('/reports'), adminApi('/admin/vets')]);
  try {
    const s = await adminApi('/admin/stats');
    if (token !== AdminAuth.token) return;
    document.getElementById('admin-stats-grid').innerHTML = `
      ${statCard(s.totalFarmers, 'Total Farmers')}
      ${statCard(s.totalVets, 'Total Veterinarians')}
      ${statCard(s.verifiedVets, 'Verified Vets', 'low')}
      ${statCard(s.pendingVets, 'Pending Vets', 'moderate')}
      ${statCard(s.totalReports, 'Total Reports')}
      ${statCard(s.criticalCases, 'Critical Cases', 'critical')}
      ${statCard(s.activeCases, 'Active Cases', 'high')}
      ${statCard(s.resolvedCases, 'Resolved Cases', 'low')}
      ${statCard(s.diseaseClusters, 'Disease Clusters', 'critical')}
      ${statCard(s.govFacilities, 'Govt. Facilities')}
      ${statCard(s.privateFacilities, 'Private Facilities')}
    `;
    document.getElementById('admin-charts-grid').innerHTML = `
      ${chartCardLine('Reports Over Time (14 days)', s.charts.reportsOverTime)}
      ${chartCardBars('Risk-Level Distribution', s.charts.riskDistribution)}
      ${chartCardBars('Disease/Condition Distribution', s.charts.diseaseDistribution)}
      ${chartCardBars('Animal Species Distribution', s.charts.animalDistribution)}
      ${chartCardBars('District-wise Reports', s.charts.districtWise)}
      ${chartCardBars('Government vs Private Coverage', s.charts.govVsPrivateCoverage)}
    `;
  } catch (e) { if (token === AdminAuth.token) error.textContent = e.message; }
  const [cases, vets] = await work;
  if (token !== AdminAuth.token) return;
  if (cases.status === 'fulfilled') {
    const items = cases.value.reports.filter(isActiveCase);
    items.sort((a, b) => RISK_LEVELS.indexOf(b.riskLevel) - RISK_LEVELS.indexOf(a.riskLevel) || (Date.parse(b.reportedAt) || 0) - (Date.parse(a.reportedAt) || 0));
    active.innerHTML = items.slice(0, 3).map(r => `
      <button class="admin-work-item" type="button" data-id="${escapeHtml(r.id)}" onclick="viewCase(this.dataset.id)">
        <span><strong>${escapeHtml(cap(r.animalType))}</strong><small>${escapeHtml([r.village, r.district].filter(Boolean).join(', ') || 'Location unavailable')}</small></span>
        <span>${escapeHtml(formatStatus(r.status))}</span>
      </button>`).join('') || '<p class="muted">No active cases.</p>';
  } else active.textContent = 'Active cases could not be loaded.';
  if (vets.status === 'fulfilled') {
    const items = vets.value.vets.filter(v => v.verificationStatus === 'pending');
    pending.innerHTML = items.slice(0, 3).map(v => `
      <button class="admin-work-item" type="button" data-id="${escapeHtml(v.id)}" onclick="openVetReview(this.dataset.id)">
        <span><strong>${escapeHtml(v.name)}</strong><small>${escapeHtml(v.clinic || 'Clinic missing')}</small></span>
        <span>Review</span>
      </button>`).join('') || '<p class="muted">No pending vet reviews.</p>';
  } else pending.textContent = 'Pending reviews could not be loaded.';
}
function statCard(num, label, cls = '') {
  // num and label are from API — escape both
  return `<div class="admin-stat-card ${escapeHtml(cls)}"><div class="num">${escapeHtml(String(num))}</div><div class="lbl">${escapeHtml(label)}</div></div>`;
}
function chartCardBars(title, data) {
  const max = Math.max(1, ...data.map(d => d.count));
  return `<div class="chart-card"><h3>${escapeHtml(title)}</h3>${data.map(d => `
    <div class="bar-row">
      <span class="bar-label" title="${escapeHtml(d.label)}">${escapeHtml(d.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(d.count / max * 100).toFixed(0)}%"></span></span>
      <span class="bar-count">${escapeHtml(String(d.count))}</span>
    </div>`).join('') || '<p class="muted">No data yet</p>'}</div>`;
}
function chartCardLine(title, days) {
  const max = Math.max(1, ...days.map(d => d.count));
  return `<div class="chart-card"><h3>${escapeHtml(title)}</h3>
    <div class="mini-line-chart" aria-hidden="true">${days.map(d => `<div class="col" data-label="${escapeHtml(d.date)}: ${escapeHtml(String(d.count))}" style="height:${d.count / max * 100}%"></div>`).join('')}</div>
    <details class="admin-chart-data"><summary>Daily counts</summary>
      <ul>${days.map(d => `<li>${escapeHtml(d.date)} · ${escapeHtml(d.count)}</li>`).join('')}</ul>
    </details>
  </div>`;
}

// ---------------------------------------------------------------------
// Vet verification
// ---------------------------------------------------------------------
async function loadVets() {
  const table = document.getElementById('vets-table');
  const token = AdminAuth.token;
  vetQueueRequest?.abort();
  const request = new AbortController();
  vetQueueRequest = request;
  table.innerHTML = '<tr><td>Loading…</td></tr>';
  try {
    const { vets } = await adminApi('/admin/vets', { signal: request.signal });
    if (request.signal.aborted || token !== AdminAuth.token) return;
    const filter = document.getElementById('vet-status-filter').value;
    const list = filter ? vets.filter(v => v.verificationStatus === filter) : vets;
    table.innerHTML = '<thead><tr><th>Veterinarian</th><th>Clinic &amp; address</th><th>Licence number</th><th>Joined</th><th>Status</th><th>Action</th></tr></thead><tbody>' + list.map(v => `
      <tr><td><strong>${escapeHtml(v.name)}</strong><br><span class="muted">${escapeHtml(v.phone || '—')}</span></td>
      <td>${escapeHtml(v.clinic || '—')}<br><span class="muted">${escapeHtml(v.address || '')}${v.lat != null && v.lng != null ? ` (${escapeHtml(formatCoordinates(v.lat, v.lng))})` : ''}</span></td>
      <td>${escapeHtml(v.licenseNumber || '—')}</td><td>${escapeHtml(formatDate(v.createdAt))}</td>
      <td>${v.verificationStatus === 'verified' ? '<img class="vet-seal-inline" src="/assets/badges/vet-verified-seal.svg" alt="" onerror="this.hidden=true"> ' : ''}${pill(v.verificationStatus)}${v.accountDisabled ? '<br><span class="muted">Account disabled</span>' : ''}</td>
      <td><button class="tbl-btn" type="button" data-id="${escapeHtml(v.id)}" onclick="openVetReview(this.dataset.id)">Review</button></td></tr>`).join('') +
      (list.length ? '' : '<tr><td colspan="6">No veterinarians match this filter.</td></tr>') + '</tbody>';
  } catch (e) {
    if (!request.signal.aborted && token === AdminAuth.token) table.innerHTML = `<tr><td>${escapeHtml(e.message)}</td></tr>`;
  }
}
function openPendingVets() {
  document.getElementById('vet-status-filter').value = 'pending';
  switchTab('vets');
}

function pill(status) {
  const safe = escapeHtml(status);
  return { verified: '<span class="pill-verified">Verified</span>', pending: '<span class="pill-pending">Pending</span>', rejected: '<span class="pill-rejected">Rejected</span>' }[status] || safe;
}

let vetQueueRequest;
let vetReviewId;
async function openVetReview(id) {
  vetReviewId = id;
  switchTab('vet-review');
  const panel = document.getElementById('admin-vet-review');
  document.getElementById('admin-vet-review-heading').focus();
  panel.textContent = 'Loading credentials…';
  const token = AdminAuth.token;
  try {
    const { vet } = await adminApi(`/admin/vets/${encodeURIComponent(id)}`);
    if (vetReviewId !== id || token !== AdminAuth.token) return;
    const coordinates = formatCoordinates(vet.lat, vet.lng);
    const history = (vet.verificationHistory || []).slice().reverse();
    panel.innerHTML = `
      <div class="admin-work-grid">
        <section class="admin-work-panel">
          <header><h2>${escapeHtml(vet.name)}</h2><span>${vet.verificationStatus === 'verified' ? '<img class="vet-seal-inline" src="/assets/badges/vet-verified-seal.svg" alt="" onerror="this.hidden=true"> ' : ''}${pill(vet.verificationStatus)}</span></header>
          <dl class="admin-case-summary">
            <dt>Mobile</dt><dd>${escapeHtml(vet.phone || '—')}</dd>
            <dt>Qualification</dt><dd>${escapeHtml(vet.qualification || '—')}</dd>
            <dt>Licence number</dt><dd>${escapeHtml(vet.licenseNumber || '—')}</dd>
            <dt>Specialization</dt><dd>${escapeHtml(vet.specialization || '—')}</dd>
            <dt>Clinic</dt><dd>${escapeHtml(vet.clinic || '—')}</dd>
            <dt>Facility type</dt><dd>${escapeHtml(cap(vet.govOrPrivate) || '—')}</dd>
            <dt>Address</dt><dd>${escapeHtml(vet.address || '—')}</dd>
            <dt>Coordinates</dt><dd>${escapeHtml(coordinates)} ${mapLink(vet.lat, vet.lng)}</dd>
            <dt>Account</dt><dd>${vet.accountDisabled ? 'Disabled' : 'Active'}</dd>
          </dl>
        </section>
        <section class="admin-work-panel">
          <header><h2>Review decision</h2></header>
          <p class="muted">Check the submitted credentials before recording a decision.</p>
          ${vet.verificationReason ? `<p><strong>Rejection reason</strong><br>${escapeHtml(vet.verificationReason)}</p>` : ''}
          <div class="admin-actions">
            <button type="button" class="btn btn-primary" id="admin-review-verify" ${vet.verificationStatus === 'verified' ? 'disabled' : ''}>Verify</button>
            <button type="button" class="btn btn-danger" id="admin-review-reject" ${vet.verificationStatus === 'rejected' ? 'disabled' : ''}>Reject</button>
            <button type="button" class="btn btn-ghost" id="admin-review-pending" ${vet.verificationStatus === 'pending' ? 'disabled' : ''}>Mark pending</button>
          </div>
        </section>
      </div>
      <section class="admin-work-panel admin-review-history"><header><h2>Review history</h2></header>
        ${history.length ? `<ol>${history.map(entry => `<li><strong>${escapeHtml(formatStatus(entry.status))}</strong> · ${escapeHtml(formatDate(entry.at, true))}${entry.by ? ` · ${escapeHtml(entry.by)}` : ''}${entry.reason ? `<br>${escapeHtml(entry.reason)}` : ''}</li>`).join('')}</ol>` : '<p class="muted">No review decisions recorded.</p>'}
      </section>`;
    document.getElementById('admin-review-verify').onclick = () => confirmVetDecision(vet, 'verified');
    document.getElementById('admin-review-reject').onclick = () => confirmVetDecision(vet, 'rejected');
    document.getElementById('admin-review-pending').onclick = () => confirmVetDecision(vet, 'pending');
  } catch (e) { if (vetReviewId === id && token === AdminAuth.token) panel.textContent = e.message; }
}

function confirmVetDecision(vet, status) {
  const action = { verified: 'Verify', rejected: 'Reject', pending: 'Mark pending' }[status];
  openModal(`${action} veterinarian`, `
    <form id="admin-vet-decision-form">
      <p>${escapeHtml(vet.name)}</p>
      ${status === 'rejected' ? '<div class="field"><label for="vet-rejection-reason">Reason for rejection</label><textarea id="vet-rejection-reason" name="reason" rows="3" maxlength="500" required></textarea></div>' : ''}
      <p role="alert" id="admin-vet-decision-error"></p>
      <div class="admin-actions"><button class="btn btn-ghost" type="button" onclick="closeModal()">Cancel</button><button class="btn ${status === 'rejected' ? 'btn-danger' : 'btn-primary'}" type="submit">Confirm ${escapeHtml(action.toLowerCase())}</button></div>
    </form>`);
  const form = document.getElementById('admin-vet-decision-form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const reason = form.elements.reason?.value.trim();
    const error = document.getElementById('admin-vet-decision-error');
    if (status === 'rejected' && !reason) { error.textContent = 'Enter a reason for rejection.'; return; }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await adminApi(`/admin/vets/${encodeURIComponent(vet.id)}/status`, { method: 'PATCH', body: { status, reason } });
      toast(`Marked ${status}`);
      if (form.isConnected && adminModal.open) {
        closeModal();
        switchTab('vets');
        document.querySelector('#tab-vets h1').setAttribute('tabindex', '-1');
        document.querySelector('#tab-vets h1').focus();
      }
    } catch (e) { error.textContent = e.message; }
    finally { submit.disabled = false; }
  };
}

// ---------------------------------------------------------------------
// User management
// ---------------------------------------------------------------------
let usersRequest;
async function loadUsers() {
  usersRequest?.abort();
  const request = new AbortController();
  usersRequest = request;
  const table = document.getElementById('users-table');
  table.innerHTML = '<tr><td>Loading…</td></tr>';
  try {
    const role = document.getElementById('user-role-filter').value;
    const search = document.getElementById('user-search').value;
    const status = document.getElementById('user-status-filter').value;
    const params = new URLSearchParams();
    if (role) params.set('role', role);
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    const { users } = await adminApi(`/admin/users?${params}`, { signal: request.signal });
    if (request.signal.aborted) return;
    table.innerHTML = `<tr><th>Name</th><th>Phone</th><th>Role</th><th>Joined</th><th>Status</th><th>Action</th></tr>` +
      users.map(u => `<tr>
        <td>${escapeHtml(u.name)}</td><td>${escapeHtml(u.phone)}</td><td>${escapeHtml(cap(u.role))}</td>
        <td>${escapeHtml(formatDate(u.createdAt))}</td>
        <td>${u.disabled ? '<span class="pill-disabled">Disabled</span>' : '<span class="pill-verified">Active</span>'}</td>
        <td>${u.disabled
          ? `<button class="tbl-btn go" data-id="${escapeHtml(u.id)}" data-name="${escapeHtml(u.name)}" onclick="confirmAccountChange(this, 'reactivate')">Reactivate</button>`
          : `<button class="tbl-btn stop" data-id="${escapeHtml(u.id)}" data-name="${escapeHtml(u.name)}" onclick="confirmAccountChange(this, 'disable')">Disable</button>`}</td>
      </tr>`).join('') + (users.length ? '' : '<tr><td colspan="6">No matching accounts.</td></tr>');
  } catch (e) {
    if (!request.signal.aborted) table.innerHTML = `<tr><td>⚠️ ${escapeHtml(e.message)}</td></tr>`;
  }
}
function confirmAccountChange(button, action) {
  const { id, name } = button.dataset;
  openModal(`${cap(action)} account`, `
    <p>${escapeHtml(name)}</p>
    <p>${action === 'disable' ? 'This will sign the user out and block new sign-ins.' : 'This will allow the user to sign in again.'}</p>
    <p id="admin-user-change-error" role="alert"></p>
    <div class="admin-actions"><button class="btn btn-ghost" type="button" onclick="closeModal()">Cancel</button><button type="button" class="btn ${action === 'disable' ? 'btn-danger' : 'btn-primary'}" id="admin-confirm-account">${cap(action)} account</button></div>`);
  const error = document.getElementById('admin-user-change-error');
  const submit = document.getElementById('admin-confirm-account');
  submit.onclick = async () => {
    submit.disabled = true;
    try {
      await adminApi(`/admin/users/${encodeURIComponent(id)}/${action}`, { method: 'PATCH' });
      if (submit.isConnected && adminModal.open) closeModal();
      toast(action === 'disable' ? 'Account disabled' : 'Account reactivated');
      loadUsers();
    } catch (e) { error.textContent = e.message; }
    finally { submit.disabled = false; }
  };
}

// ---------------------------------------------------------------------
// Disease reports
// ---------------------------------------------------------------------
const RISK_LEVELS = ['low', 'moderate', 'high', 'critical'];
const isActiveCase = report => report.status !== 'resolved';

function openActiveReports() {
  document.getElementById('rep-status-filter').value = 'active';
  document.getElementById('rep-risk-filter').value = '';
  document.getElementById('rep-village-filter').value = '';
  openReportsPanel('cases');
}

function openReportsPanel(panel) {
  const cases = panel === 'cases';
  document.getElementById('show-admin-cases').setAttribute('aria-pressed', String(cases));
  document.getElementById('show-admin-advisories').setAttribute('aria-pressed', String(!cases));
  document.getElementById('admin-cases-panel').hidden = !cases;
  document.getElementById('admin-advisories-panel').hidden = cases;
  switchTab('reports');
}

async function loadAdvisories() {
  const el = document.getElementById('admin-advisories-panel');
  el.textContent = 'Loading advisories…';
  const token = AdminAuth.token;
  try {
    const { alerts } = await adminApi('/alerts');
    if (token !== AdminAuth.token) return;
    el.innerHTML = alerts.map(alert => `
      <details class="admin-work-panel admin-advisory">
        <summary><strong>${escapeHtml(alert.title || 'Advisory')}</strong><span class="muted">${escapeHtml(alert.area || 'Area unavailable')} · ${escapeHtml(formatDate(alert.createdAt))}</span></summary>
        <dl class="admin-case-summary">
          <dt>Condition</dt><dd>${escapeHtml(alert.disease || '—')}</dd>
          <dt>Published by</dt><dd>${escapeHtml(alert.createdBy || '—')}</dd>
          <dt>Precautions</dt><dd>${(alert.precautions || []).map(escapeHtml).join('<br>') || '—'}</dd>
          <dt>Avoid</dt><dd>${(alert.avoid || []).map(escapeHtml).join('<br>') || '—'}</dd>
        </dl>
      </details>`).join('') || '<p class="muted">No advisories have been published.</p>';
  } catch (e) { if (token === AdminAuth.token) el.textContent = e.message; }
}

let reportsRequest;
async function loadReports() {
  reportsRequest?.abort();
  const request = new AbortController();
  reportsRequest = request;
  const table = document.getElementById('reports-table');
  table.innerHTML = '<tr><td>Loading…</td></tr>';
  try {
    const params = new URLSearchParams();
    const risk = document.getElementById('rep-risk-filter').value; if (risk) params.set('risk', risk);
    const status = document.getElementById('rep-status-filter').value;
    if (status && status !== 'active') params.set('status', status);
    const village = document.getElementById('rep-village-filter').value; if (village) params.set('village', village);
    const { reports } = await adminApi(`/reports?${params}`, { signal: request.signal });
    if (request.signal.aborted) return;
    const list = status === 'active' ? reports.filter(isActiveCase) : reports;
    table.innerHTML = `<tr><th>Animal</th><th>Farmer</th><th>Village</th><th>Risk</th><th>Provisional finding</th><th>Status</th><th>Reported</th><th>Action</th></tr>` +
      list.map(r => `<tr>
        <td>${escapeHtml(cap(r.animalType))}</td><td>${escapeHtml(r.farmerName)}<br><span class="muted">${escapeHtml(r.farmerPhone)}</span></td>
        <td>${escapeHtml(r.village || '—')}${r.district ? ', ' + escapeHtml(r.district) : ''}</td>
        <td><b class="admin-risk-${RISK_LEVELS.includes(r.riskLevel) ? r.riskLevel : ''}">${escapeHtml(cap(r.riskLevel))}</b></td>
        <td style="max-width:220px">${escapeHtml(r.diseasePrediction)}</td>
        <td>${escapeHtml(formatStatus(r.status))}</td>
        <td>${escapeHtml(new Date(r.reportedAt).toLocaleString())}</td>
        <td><button class="tbl-btn" data-id="${escapeHtml(r.id)}" onclick="viewCase(this.dataset.id)">View</button></td>
      </tr>`).join('') + (list.length ? '' : '<tr><td colspan="8">No matching reports.</td></tr>');
  } catch (e) {
    if (!request.signal.aborted) table.innerHTML = `<tr><td>⚠️ ${escapeHtml(e.message)}</td></tr>`;
  }
}

async function loadCasePhoto(image, source) {
  if (source.startsWith('data:')) {
    image.src = source;
    return;
  }
  try {
    const res = await fetch(source, { headers: { Authorization: `Bearer ${AdminAuth.token}` } });
    if (!res.ok) throw new Error('Case photo unavailable');
    const photo = await res.blob();
    if (!image.isConnected || !adminModal.open) return;
    if (!/^image\/(?:jpeg|png|webp)$/.test(photo.type)) throw new Error('Unsupported case photo');
    casePhotoUrl = URL.createObjectURL(photo);
    image.src = casePhotoUrl;
  } catch {
    image.replaceWith(document.createTextNode('Case photo unavailable.'));
  }
}

async function viewCase(id) {
  const token = AdminAuth.token;
  try {
    const { report: r } = await adminApi(`/admin/reports/${encodeURIComponent(id)}`);
    if (token !== AdminAuth.token) return;
    const photo = safePhotoSrc(r.photoUrl) || safePhotoSrc(r.photoData);
    const triage = r.aiTriage;
    const differentials = triage?.topDifferentials || [];
    openModal(`${cap(r.animalType)} case — ${cap(r.riskLevel)} risk`, `
      <dl class="admin-case-summary">
        <dt class="muted">Case ID</dt><dd>${escapeHtml(r.id)}</dd>
        <dt class="muted">Farmer</dt><dd>${escapeHtml(r.farmerName)} · ${escapeHtml(r.farmerPhone)}</dd>
        <dt class="muted">Symptoms</dt><dd>${escapeHtml((r.symptoms || []).join(', '))}</dd>
        <dt class="muted">Duration</dt><dd>${escapeHtml(r.duration)}</dd>
        <dt class="muted">Location</dt><dd>${escapeHtml([r.village, r.district].filter(Boolean).join(', ') || '—')}</dd>
        <dt class="muted">Coordinates</dt><dd>${escapeHtml(formatCoordinates(r.lat, r.lng))}</dd>
        <dt class="muted">Provisional finding</dt><dd>${escapeHtml(r.diseasePrediction)}</dd>
        <dt class="muted">Assigned vet</dt><dd>${escapeHtml(r.assignedVetName || '— unassigned —')}</dd>
        <dt class="muted">Status</dt><dd>${escapeHtml(formatStatus(r.status))}</dd>
        <dt class="muted">Reported</dt><dd>${escapeHtml(new Date(r.reportedAt).toLocaleString())}</dd>
      </dl>
      ${photo ? '<img id="admin-case-photo" class="admin-report-photo" alt="Photo attached to the report">' : ''}
      ${differentials.length || triage?.escalationReason ? `<details class="admin-case-section">
        <summary>Clinical triage breakdown</summary>
        <p class="muted">Clinical Triage Engine (Local)</p>
        ${triage.escalationReason ? `<p>${escapeHtml(triage.escalationReason)}</p>` : ''}
        <ul>${differentials.map(d => `<li>${escapeHtml(d.disease)} · Score ${escapeHtml(d.score)}</li>`).join('')}</ul>
      </details>` : ''}
      <h3>Status history</h3>
      <ol class="admin-case-section">${(r.statusHistory || []).map(h => `<li>${escapeHtml(formatStatus(h.status))} — ${escapeHtml(new Date(h.at).toLocaleString())} (by ${escapeHtml(h.by)})</li>`).join('') || '<li>No recorded changes.</li>'}</ol>
      <form id="admin-assign-vet">
        <div class="field">
          <label for="admin-case-vet">Verified veterinarian</label>
          <select id="admin-case-vet" name="vetId" disabled required><option value="">Loading veterinarians…</option></select>
        </div>
        <div class="admin-actions">
          <button class="btn btn-primary" type="submit" disabled>Assign vet</button>
          <button class="btn btn-gold" type="button" id="admin-case-advisory">Draft outbreak advisory</button>
        </div>
        <p class="muted" role="status" id="admin-assign-status"></p>
      </form>
    `);
    if (photo) loadCasePhoto(document.getElementById('admin-case-photo'), photo);
    const form = document.getElementById('admin-assign-vet');
    const select = form.elements.vetId;
    const submit = form.querySelector('[type="submit"]');
    const status = document.getElementById('admin-assign-status');
    document.getElementById('admin-case-advisory').addEventListener('click', () => openAdvisory(r.district));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await adminApi(`/reports/${encodeURIComponent(id)}/assign`, { method: 'PATCH', body: { vetId: select.value } });
        if (form.isConnected) closeModal();
        toast('Vet assigned');
        if (document.getElementById('tab-overview').style.display !== 'none') loadOverview();
        else loadReports();
      } catch (e) {
        status.textContent = e.message;
      } finally {
        submit.disabled = false;
      }
    });
    try {
      const { vets } = await adminApi('/admin/vets');
      const eligible = vets.filter(v => v.verificationStatus === 'verified' && !v.accountDisabled);
      select.options[0].textContent = eligible.length ? 'Choose a veterinarian' : 'No active verified veterinarians';
      eligible.forEach(v => select.add(new Option([v.name, v.clinic].filter(Boolean).join(' · '), v.id)));
      select.disabled = submit.disabled = eligible.length === 0;
      if (eligible.some(v => v.id === r.assignedVetId)) select.value = r.assignedVetId;
    } catch (e) {
      select.options[0].textContent = 'Veterinarians unavailable';
      status.textContent = e.message;
    }
  } catch (e) { if (token === AdminAuth.token) toast(e.message); }
}

function openAdvisory(district = '') {
  openModal('Publish outbreak advisory', `
    <form id="admin-advisory-form">
      <div class="field"><label for="admin-advisory-disease">Disease or concern to announce</label><input id="admin-advisory-disease" name="disease" minlength="2" maxlength="200" required></div>
      <div class="field"><label for="admin-advisory-area">Affected area or district</label><input id="admin-advisory-area" name="area" value="${escapeHtml(district)}" minlength="2" maxlength="200" required></div>
      <button class="btn btn-ghost" type="button" id="admin-draft-advisory">Draft with cluster template</button>
      <p class="muted" role="status" id="admin-advisory-status"></p>
      <div class="field"><label for="admin-advisory-title">Advisory title</label><input id="admin-advisory-title" name="title" minlength="2" maxlength="200" required></div>
      <div class="field"><label for="admin-advisory-precautions">Precautions (one per line)</label><textarea id="admin-advisory-precautions" name="precautions" rows="4"></textarea></div>
      <div class="field"><label for="admin-advisory-avoid">Actions to avoid (one per line)</label><textarea id="admin-advisory-avoid" name="avoid" rows="3"></textarea></div>
      <button class="btn btn-primary" type="submit">Publish advisory</button>
    </form>`);
  const form = document.getElementById('admin-advisory-form');
  const { disease, area, title, precautions, avoid } = form.elements;
  const draft = document.getElementById('admin-draft-advisory');
  const status = document.getElementById('admin-advisory-status');
  draft.addEventListener('click', async () => {
    if (!disease.reportValidity() || !area.reportValidity()) return;
    const fields = [disease, area, title, precautions, avoid];
    const previous = fields.map(field => field.value);
    draft.disabled = true;
    status.textContent = 'Generating draft…';
    try {
      const data = await adminApi('/ai/draft-alert', {
        method: 'POST', body: { disease: disease.value.trim(), area: area.value.trim() },
      });
      if (fields.some((field, index) => field.value !== previous[index])) {
        status.textContent = 'Fields changed. Generate again to update the draft.';
        return;
      }
      title.value = data.title_i18n?.en || '';
      precautions.value = (data.precautions_i18n?.en || []).join('\n');
      avoid.value = (data.avoid_i18n?.en || []).join('\n');
      status.textContent = 'Cluster Template · Review the text and affected area before publishing.';
    } catch (e) { status.textContent = e.message; }
    finally { draft.disabled = false; }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = event.submitter;
    const lines = field => field.value.split('\n').map(line => line.trim()).filter(Boolean);
    submit.disabled = true;
    try {
      await adminApi('/alerts', { method: 'POST', body: {
        title: title.value.trim(), disease: disease.value.trim(), area: area.value.trim(),
        precautions: lines(precautions), avoid: lines(avoid),
      }});
      if (form.isConnected) closeModal();
      toast('Advisory published');
      if (!document.getElementById('admin-advisories-panel').hidden) loadAdvisories();
    } catch (e) { status.textContent = e.message; }
    finally { submit.disabled = false; }
  });
}

// ---------------------------------------------------------------------
// Facilities
// ---------------------------------------------------------------------
let adminFacilities = [];
async function loadFacilities() {
  const table = document.getElementById('facilities-table');
  const token = AdminAuth.token;
  adminFacilities = [];
  table.innerHTML = '<tr><td>Loading facilities…</td></tr>';
  try {
    const { facilities } = await adminApi('/admin/facilities');
    if (token !== AdminAuth.token) return;
    adminFacilities = facilities;
    renderFacilities();
  } catch (e) { if (token === AdminAuth.token) table.innerHTML = `<tr><td>${escapeHtml(e.message)}</td></tr>`; }
}

function renderFacilities() {
  const table = document.getElementById('facilities-table');
  const type = document.getElementById('facility-type-filter').value;
  const search = document.getElementById('facility-search').value.trim().toLowerCase();
  const list = adminFacilities.filter(facility => (!type || facility.type === type) &&
    [facility.name, facility.address].some(value => String(value || '').toLowerCase().includes(search)));
  table.innerHTML = '<thead><tr><th>Facility</th><th>Type</th><th>Address</th><th>Phone</th><th>Location</th></tr></thead><tbody>' +
    list.map(f => `<tr>
      <td><strong>${escapeHtml(f.name)}</strong></td><td>${escapeHtml(cap(f.type) || '—')}</td>
      <td>${escapeHtml(f.address || '—')}</td><td>${escapeHtml(f.phone || '—')}</td>
      <td>${mapLink(f.lat, f.lng) || 'Location unavailable'}</td></tr>`).join('') +
    (list.length ? '' : '<tr><td colspan="5">No matching facilities.</td></tr>') + '</tbody>';
}

function loadLeafletAssets() {
  if (leafletAssets) return leafletAssets;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/vendor/leaflet/leaflet.css';
  css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
  const script = document.createElement('script');
  script.src = '/vendor/leaflet/leaflet.js';
  script.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
  leafletAssets = Promise.all([css, script].map(asset => new Promise((resolve, reject) => {
    asset.crossOrigin = 'anonymous';
    asset.onload = resolve;
    asset.onerror = reject;
    document.head.append(asset);
  }))).catch(error => {
    css.remove();
    script.remove();
    leafletAssets = null;
    throw error;
  });
  return leafletAssets;
}

function openAddFacility() {
  openModal('Add veterinary facility', `
    <form id="admin-facility-form">
      <div class="field"><label for="fac-name">Name</label><input id="fac-name" name="name" maxlength="160" required></div>
      <div class="field"><label for="fac-type">Type</label><select id="fac-type" name="type"><option value="government">Government</option><option value="private">Private</option></select></div>
      <div class="field"><label for="fac-address">Address</label><input id="fac-address" name="address" maxlength="300"></div>
      <div class="field"><label for="fac-phone">Phone</label><input id="fac-phone" name="phone" type="tel" maxlength="20"></div>
      <div class="admin-actions">
        <button type="button" class="btn btn-ghost" id="fac-search">Find address on map</button>
      </div>
      <p class="muted" id="fac-search-status" role="status"></p>
      <div class="field" id="fac-results-field" hidden>
        <label for="fac-results">Matching addresses</label><select id="fac-results"></select>
      </div>
      <p class="muted" id="fac-map-status" role="status">Enter coordinates or choose a point when the map loads.</p>
      <div id="admin-facility-map" role="region" aria-label="Facility location map" hidden></div>
      <div class="admin-coordinate-fields">
        <div class="field"><label for="fac-lat">Latitude</label><input id="fac-lat" name="lat" type="number" step="any" min="-90" max="90"></div>
        <div class="field"><label for="fac-lng">Longitude</label><input id="fac-lng" name="lng" type="number" step="any" min="-180" max="180"></div>
      </div>
      <p class="error-msg" id="fac-save-error" role="alert" hidden></p>
      <button type="submit" class="btn btn-primary btn-block">Save facility</button>
    </form>`);
  const form = document.getElementById('admin-facility-form');
  const fields = form.elements;
  const mapEl = document.getElementById('admin-facility-map');
  const mapStatus = document.getElementById('fac-map-status');
  const search = document.getElementById('fac-search');
  const searchStatus = document.getElementById('fac-search-status');
  const resultField = document.getElementById('fac-results-field');
  const results = document.getElementById('fac-results');
  const error = document.getElementById('fac-save-error');
  let marker;

  function updatePin(lat, lng, zoom = false) {
    if (!facilityMap) return;
    if (marker) marker.setLatLng([lat, lng]);
    else marker = L.marker([lat, lng]).addTo(facilityMap);
    if (zoom) facilityMap.setView([lat, lng], 15);
  }

  function setCoordinates(lat, lng) {
    fields.lat.value = lat.toFixed(6);
    fields.lng.value = lng.toFixed(6);
  }

  loadLeafletAssets().then(() => {
    if (!form.isConnected || !adminModal.open) return;
    mapEl.hidden = false;
    facilityMap = L.map(mapEl).setView([20.27, 85.6], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(facilityMap);
    facilityMap.on('click', ({ latlng }) => {
      const { lat, lng } = latlng.wrap();
      setCoordinates(lat, lng);
      updatePin(lat, lng);
      mapStatus.textContent = 'Location pin set.';
    });
    mapStatus.textContent = 'Place a pin on the map or enter coordinates.';
    previewCoordinates();
  }).catch(() => {
    mapEl.hidden = true;
    mapStatus.textContent = 'Map unavailable. Find an address or enter coordinates.';
  });

  function previewCoordinates() {
    const lat = fields.lat.valueAsNumber;
    const lng = fields.lng.valueAsNumber;
    if (Number.isFinite(lat) && Number.isFinite(lng) && fields.lat.validity.valid && fields.lng.validity.valid) {
      updatePin(lat, lng, true);
    } else if (marker) {
      marker.remove();
      marker = null;
    }
  }
  for (const field of [fields.lat, fields.lng]) {
    field.addEventListener('change', previewCoordinates);
  }

  let matches = [];
  async function searchAddress() {
    const address = fields.address.value.trim();
    if (address.length < 3) {
      searchStatus.textContent = 'Enter an address with at least three characters.';
      return;
    }
    search.disabled = true;
    resultField.hidden = true;
    searchStatus.textContent = 'Searching OpenStreetMap…';
    try {
      const data = await adminApi(`/geo/search?q=${encodeURIComponent(address)}`);
      if (fields.address.value.trim() !== address) {
        searchStatus.textContent = 'Address changed. Search again to find its location.';
        return;
      }
      matches = (Array.isArray(data) ? data : data.results || [])
        .map(place => ({ name: place.display_name, lat: Number(place.lat), lng: Number(place.lon ?? place.lng) }))
        .filter(place => place.name && Number.isFinite(place.lat) && Number.isFinite(place.lng));
      results.replaceChildren(new Option('Choose an address', ''), ...matches.map((match, index) => new Option(match.name, index)));
      resultField.hidden = !matches.length;
      searchStatus.textContent = matches.length ? 'Locations from OpenStreetMap. Choose a match.' : 'No matching addresses found.';
      if (matches.length) results.focus();
    } catch (e) { searchStatus.textContent = e.message; }
    finally { search.disabled = false; }
  }

  search.addEventListener('click', searchAddress);
  fields.address.addEventListener('input', () => { resultField.hidden = true; });
  results.addEventListener('change', () => {
    const match = matches[results.value];
    if (!match) return;
    setCoordinates(match.lat, match.lng);
    updatePin(match.lat, match.lng, true);
    searchStatus.textContent = 'Coordinates set from OpenStreetMap.';
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = event.submitter;
    const lat = fields.lat.valueAsNumber;
    const lng = fields.lng.valueAsNumber;
    error.hidden = true;
    if (Number.isFinite(lat) !== Number.isFinite(lng)) {
      error.textContent = 'Enter both latitude and longitude, or leave both empty.';
      error.hidden = false;
      return;
    }
    submit.disabled = true;
    try {
      await adminApi('/admin/facilities', { method: 'POST', body: {
        name: fields.name.value.trim(), type: fields.type.value,
        address: fields.address.value.trim(), phone: fields.phone.value.trim(),
        lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null,
      }});
      if (form.isConnected) closeModal();
      toast('Facility added');
      loadFacilities();
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally { submit.disabled = false; }
  });
}

// ---------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------
async function loadAudit() {
  const table = document.getElementById('audit-table');
  const token = AdminAuth.token;
  table.innerHTML = '<tr><td>Loading…</td></tr>';
  try {
    const { auditLog } = await adminApi('/admin/audit-log?limit=100');
    if (token !== AdminAuth.token) return;
    table.innerHTML = `<tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr>` +
      auditLog.map(a => `<tr>
        <td>${escapeHtml(new Date(a.at).toLocaleString())}</td>
        <td>${escapeHtml(a.actorName)} <span class="muted">(${escapeHtml(a.actorRole)})</span></td>
        <td>${escapeHtml(a.action.replace(/_/g, ' '))}</td>
        <td>${escapeHtml([a.targetType, a.targetId].filter(Boolean).join(' · ') || '—')}</td>
        <td class="muted">${escapeHtml(a.detail ? JSON.stringify(a.detail) : '')}</td>
      </tr>`).join('') + (auditLog.length ? '' : '<tr><td colspan="5">No audit entries recorded.</td></tr>');
  } catch (e) { if (token === AdminAuth.token) table.innerHTML = `<tr><td>${escapeHtml(e.message)}</td></tr>`; }
}

// ---------------------------------------------------------------------
// Security Events (new tab)
// ---------------------------------------------------------------------
let adminSecurityEvents = [];
async function loadSecurityEvents() {
  const table = document.getElementById('security-events-table');
  if (!table) return;
  const token = AdminAuth.token;
  adminSecurityEvents = [];
  table.innerHTML = '<tr><td>Loading…</td></tr>';
  try {
    const { securityEvents: events } = await adminApi('/admin/security-events');
    if (token !== AdminAuth.token) return;
    adminSecurityEvents = events;
    const filter = document.getElementById('security-type-filter');
    const selected = filter.value;
    const types = [...new Set(events.map(event => event.type).filter(Boolean))].sort();
    filter.replaceChildren(new Option('All event types', ''), ...types.map(type => new Option(formatStatus(type), type)));
    if (types.includes(selected)) filter.value = selected;
    renderSecurityEvents();
  } catch (e) { if (token === AdminAuth.token) table.innerHTML = `<tr><td>${escapeHtml(e.message)}</td></tr>`; }
}

function renderSecurityEvents() {
  const table = document.getElementById('security-events-table');
  const day = document.getElementById('security-date-filter').value;
  const type = document.getElementById('security-type-filter').value;
  const list = adminSecurityEvents.filter(event => (!type || event.type === type) && (!day || localDateKey(event.at) === day));
  table.innerHTML = '<thead><tr><th>Time</th><th>Identifier / IP</th><th>Event</th><th>Severity</th><th>Detail</th></tr></thead><tbody>' +
    list.map(event => `<tr>
      <td>${escapeHtml(formatDate(event.at, true))}</td>
      <td><code>${escapeHtml(event.identifier || event.ip || '—')}</code></td>
      <td>${escapeHtml(formatStatus(event.type))}</td>
      <td><span class="sec-sev-${escapeHtml(String(event.severity || 'low').toLowerCase())}">${escapeHtml(cap(event.severity) || '—')}</span></td>
      <td><button class="tbl-btn" type="button" data-id="${escapeHtml(event.id)}" onclick="viewSecurityEvent(this.dataset.id)">Inspect</button></td></tr>`).join('') +
    (list.length ? '' : '<tr><td colspan="5">No matching events.</td></tr>') + '</tbody>';
}

function viewSecurityEvent(id) {
  const event = adminSecurityEvents.find(entry => entry.id === id);
  if (!event) return;
  openModal('Security event', `<dl class="admin-case-summary">
    <dt>Event</dt><dd>${escapeHtml(formatStatus(event.type))}</dd>
    <dt>Time</dt><dd>${escapeHtml(formatDate(event.at, true))}</dd>
    <dt>Identifier</dt><dd>${escapeHtml(event.identifier || event.ip || '—')}</dd>
    <dt>Role</dt><dd>${escapeHtml(cap(event.role) || '—')}</dd>
    <dt>Severity</dt><dd>${escapeHtml(cap(event.severity) || '—')}</dd>
    ${typeof event.detail?.reason === 'string' ? `<dt>Reason</dt><dd>${escapeHtml(formatStatus(event.detail.reason))}</dd>` : ''}
    ${Number.isFinite(event.detail?.attempts) ? `<dt>Attempts</dt><dd>${event.detail.attempts}</dd>` : ''}
  </dl>`);
}

// ---------------------------------------------------------------------
// Export (H8 fix: the server neutralizes formulas when formatting CSV cells)
// H8+double-fetch fix: single fetch, no redundant adminApi call
// ---------------------------------------------------------------------
async function exportData(type, button) {
  if (button) button.disabled = true;
  try {
    const res = await fetch(`/api/admin/export?type=${encodeURIComponent(type)}`, {
      headers: { Authorization: `Bearer ${AdminAuth.token}` },
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Export failed (${res.status})`);
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `pashu-mitra-${type.replaceAll('_', '-')}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('CSV download started');
    if (document.getElementById('tab-audit').style.display !== 'none') loadAudit();
  } catch (e) { toast(e.message); }
  finally { if (button) button.disabled = false; }
}

function formatCoordinates(lat, lng) {
  if (lat == null || lng == null || lat === '' || lng === '') return 'No coordinates';
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return 'No coordinates';
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

function mapLink(lat, lng) {
  if (formatCoordinates(lat, lng) === 'No coordinates') return '';
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return '';
  return `<a href="https://www.openstreetmap.org/?mlat=${latitude}&amp;mlon=${longitude}#map=16/${latitude}/${longitude}" target="_blank" rel="noopener noreferrer">View map</a>`;
}

function localDateKey(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return '';
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function formatDate(value, withTime = false) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return '—';
  return withTime ? date.toLocaleString() : date.toLocaleDateString();
}

function formatStatus(status) { return status ? cap(status.replaceAll('_', ' ')) : '—'; }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

(async function initAdminBootstrap() {
  try {
    const { needsSetup, requiresSetupKey } = await adminApi('/admin/bootstrap/status');
    const loginView = document.getElementById('admin-view-login');
    if (!needsSetup || !loginView) return;
    const card = document.createElement('div');
    card.id = 'admin-bootstrap-card';
    card.style.cssText = 'max-width:440px;margin:0 auto 1.25rem;padding:1.25rem;border:1px solid #cbd5e1;border-radius:12px;background:#f8fafc;';
    card.innerHTML =
      '<h3 style="margin:0 0 0.25rem;font-size:1.05rem;">First-Time Admin Setup</h3>' +
      '<p style="margin:0 0 0.75rem;font-size:0.85rem;color:#475569;">No admin exists yet. Create the first admin account (locks permanently after creation).</p>' +
      '<div style="display:grid;gap:0.5rem;">' +
      '<input id="boot-name" type="text" placeholder="Full Name" style="padding:0.55rem;border:1px solid #cbd5e1;border-radius:8px;"/>' +
      '<input id="boot-email" type="email" placeholder="Admin Email" style="padding:0.55rem;border:1px solid #cbd5e1;border-radius:8px;"/>' +
      '<input id="boot-pass" type="password" placeholder="Password (min 8 chars)" style="padding:0.55rem;border:1px solid #cbd5e1;border-radius:8px;"/>' +
      (requiresSetupKey ? '<input id="boot-key" type="password" placeholder="Admin Setup Key" style="padding:0.55rem;border:1px solid #cbd5e1;border-radius:8px;"/>' : '') +
      '<label style="font-size:0.85rem;display:flex;align-items:center;gap:0.4rem;"><input id="boot-mfa" type="checkbox" checked/> Enable 30s Authenticator MFA</label>' +
      '<button id="boot-submit" type="button" style="padding:0.65rem;border:none;border-radius:8px;background:#1b5e20;color:#fff;font-weight:600;cursor:pointer;">Create Admin Account</button>' +
      '<div id="boot-msg" style="font-size:0.82rem;"></div>' +
      '</div>';
    loginView.prepend(card);
    document.getElementById('boot-submit').onclick = async () => {
      const msg = document.getElementById('boot-msg');
      msg.textContent = '';
      try {
        const email = document.getElementById('boot-email').value.trim();
        const data = await adminApi('/admin/bootstrap', {
          method: 'POST',
          body: {
            name: document.getElementById('boot-name').value.trim(),
            email,
            password: document.getElementById('boot-pass').value,
            setupKey: document.getElementById('boot-key')?.value,
            enableMfa: document.getElementById('boot-mfa').checked,
          },
        });
        document.getElementById('admin-email').value = email;
        msg.innerHTML = data.mfaSecret
          ? `<strong>Created!</strong> Add this secret to Google Authenticator/Authy:<br><code style="display:block;padding:0.4rem;background:#e2e8f0;border-radius:6px;margin:0.4rem 0;word-break:break-all;">${data.mfaSecret}</code>`
          : '<strong>Created!</strong> Sign in below.';
      } catch (e) {
        msg.style.color = '#b91c1c';
        msg.textContent = e.message;
      }
    };
  } catch {}
})();
