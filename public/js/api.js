// api.js — thin wrapper around the REST API exposed by server.js
const API_BASE = '/api';

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
}

function safePhotoSrc(value) {
  if (typeof value !== 'string') return '';
  return /^\/uploads\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(value) ||
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
}

const Auth = {
  get token() { return localStorage.getItem('pm_token'); },
  set token(t) { t ? localStorage.setItem('pm_token', t) : localStorage.removeItem('pm_token'); },
  get user() { try { return JSON.parse(localStorage.getItem('pm_user')); } catch { return null; } },
  set user(u) { u ? localStorage.setItem('pm_user', JSON.stringify(u)) : localStorage.removeItem('pm_user'); },
};

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (Auth.token) headers['Authorization'] = `Bearer ${Auth.token}`;
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    err.details = data;
    throw err;
  }
  return data;
}
