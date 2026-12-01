// api.js — thin wrapper around the REST API exposed by server.js + shared safe DOM & offline queue helpers
const API_BASE = '/api';
const OFFLINE_QUEUE_STORAGE_KEY = 'pm_offline_queue';

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
}

function safePhotoSrc(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return /^\/uploads\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(trimmed) ||
    /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed) ? trimmed : '';
}

function getOfflineQueue() {
  try {
    const queue = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY) || '[]');
    return Array.isArray(queue) ? queue : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(queue) {
  const safeQueue = Array.isArray(queue) ? queue : [];
  localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(safeQueue));
  return safeQueue;
}

function enqueueOfflineReport(payload, ownerId) {
  const queue = getOfflineQueue();
  const reqId = payload?.clientRequestId;
  if (!queue.some((entry) => entry?.ownerId === ownerId && (!reqId || entry?.payload?.clientRequestId === reqId))) {
    queue.push({ ownerId, payload, queuedAt: new Date().toISOString() });
  }
  return saveOfflineQueue(queue);
}

function removeOfflineQueueItem(clientRequestId, ownerId) {
  const remaining = getOfflineQueue().filter((entry) =>
    entry?.ownerId !== ownerId || entry?.payload?.clientRequestId !== clientRequestId);
  return saveOfflineQueue(remaining);
}

function clearOfflineQueue(ownerId) {
  if (!ownerId) {
    localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
    return [];
  }
  const remaining = getOfflineQueue().filter((entry) => entry?.ownerId !== ownerId);
  return saveOfflineQueue(remaining);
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
