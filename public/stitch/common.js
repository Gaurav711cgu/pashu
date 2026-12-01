'use strict';

if (typeof document !== 'undefined' && document.head && !document.querySelector('link[href="/stitch/compat.css"]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/stitch/compat.css';
  document.head.appendChild(link);
}

const stitchScreen = Number(document.documentElement.dataset.screen);
const stitchURL = (number) => '/stitch/' + String(number).padStart(2, '0') + '.html';

function go(number) {
  window.location.assign(stitchURL(number));
}

const StitchAdmin = {
  get token() { return localStorage.getItem('pm_admin_token'); },
  set token(value) { value ? localStorage.setItem('pm_admin_token', value) : localStorage.removeItem('pm_admin_token'); },
  set user(value) { value ? localStorage.setItem('pm_admin_user', JSON.stringify(value)) : localStorage.removeItem('pm_admin_user'); },
};

async function stitchAdminApi(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (StitchAdmin.token) headers.Authorization = 'Bearer ' + StitchAdmin.token;
  const response = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (response.ok && !response.headers.get('Content-Type')?.includes('application/json')) return response;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed (' + response.status + ')');
    error.status = response.status;
    error.details = data;
    throw error;
  }
  return data;
}

if ('serviceWorker' in navigator && window.isSecureContext && stitchScreen <= 22) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const stitchReady = (async () => {
  if (stitchScreen < 5) return true;
  const admin = stitchScreen >= 29;
  const role = admin ? 'admin' : stitchScreen >= 23 ? 'vet' : 'farmer';
  const cachedUser = admin
    ? (() => { try { return JSON.parse(localStorage.getItem('pm_admin_user') || 'null'); } catch { return null; } })()
    : Auth.user;
  const hasToken = admin ? Boolean(StitchAdmin.token) : Boolean(Auth.token);

  const verifyRemote = async () => {
    try {
      const { user } = await (admin ? stitchAdminApi('/me') : api('/me'));
      if (user.role !== role) return go(admin ? 4 : user.role === 'vet' ? 23 : 5);
      if (!admin) Auth.user = user;
      return true;
    } catch (error) {
      if (error.status === 401 || error.status === 403) go(admin ? 4 : 1);
      else if (!admin && role === 'farmer' && Auth.user?.role === 'farmer' && error instanceof TypeError) return true;
      else if (!hasToken || cachedUser?.role !== role) {
        document.body.textContent = 'The service is temporarily unavailable. Reload this page to try again.';
      }
      return false;
    }
  };

  if (hasToken && cachedUser?.role === role) {
    verifyRemote();
    return true;
  }
  return verifyRemote();
})();
