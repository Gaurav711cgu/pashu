/**
 * Atomic JSON persistence, APP_MODE (live|demo) isolation, .bak recovery,
 * image upload storage, TTL pruning, and CLI PID coordination.
 */
const fs = require('fs');
const path = require('path');
const { safeKey, safeSet, toSafeDict, validateImageDataUrl } = require('./validators');

const ROOT_DIR = path.join(__dirname, '..');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');

let activeHandle = null;
const signalHandles = new Set();
let signalsHooked = false;
let tmpSeq = 0;

function loadEnvSafe(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return false;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let val = withoutExport.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
  return true;
}

function resolveMode(modeOverride) {
  const m = (modeOverride || process.env.APP_MODE || 'live').toLowerCase();
  return m === 'demo' ? 'demo' : 'live';
}

function resolveDbPath({ mode, dataDir, dbFile } = {}) {
  if (dbFile) return path.resolve(dbFile);
  const resolvedMode = resolveMode(mode);
  if (dataDir) {
    return path.join(path.resolve(dataDir), resolvedMode === 'demo' ? 'db.demo.json' : 'db.json');
  }
  if (process.env.DB_FILE) return path.resolve(process.env.DB_FILE);
  if (process.env.DB_PATH) return path.resolve(process.env.DB_PATH);
  const dir = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
  return path.join(dir, resolvedMode === 'demo' ? 'db.demo.json' : 'db.json');
}

function resolveUploadsDir({ dataDir, uploadsDir, mode, dbFile } = {}) {
  if (uploadsDir) return path.resolve(uploadsDir);
  if (process.env.UPLOADS_DIR) return path.resolve(process.env.UPLOADS_DIR);
  if (process.env.UPLOAD_DIR) return path.resolve(process.env.UPLOAD_DIR);
  let dir;
  if (dataDir) {
    dir = path.resolve(dataDir);
  } else if (process.env.DATA_DIR) {
    dir = path.resolve(process.env.DATA_DIR);
  } else if (dbFile || process.env.DB_FILE || process.env.DB_PATH) {
    dir = path.dirname(resolveDbPath({ mode, dataDir, dbFile }));
  } else {
    dir = DEFAULT_DATA_DIR;
  }
  return path.join(dir, resolveMode(mode) === 'demo' ? 'uploads.demo' : 'uploads');
}

function createEmptyStore(mode = 'live') {
  return {
    meta: {
      mode: resolveMode(mode),
      schemaVersion: 2,
      createdAt: new Date().toISOString(),
    },
    users: Object.create(null),
    admins: Object.create(null),
    sessions: Object.create(null),
    otps: Object.create(null),
    animals: [],
    reports: [],
    vets: [],
    facilities: [],
    notifications: [],
    alerts: [],
    auditLog: [],
    securityEvents: [],
  };
}

function hydrateStore(raw, mode) {
  const base = createEmptyStore(mode);
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const hydrated = {
    meta: {
      ...base.meta,
      ...(src.meta && typeof src.meta === 'object' ? src.meta : {}),
      mode: resolveMode(mode || src.meta?.mode),
    },
    users: toSafeDict(src.users),
    admins: toSafeDict(src.admins),
    sessions: toSafeDict(src.sessions),
    otps: toSafeDict(src.otps),
    animals: Array.isArray(src.animals) ? src.animals : [],
    reports: Array.isArray(src.reports) ? src.reports : [],
    vets: Array.isArray(src.vets) ? src.vets : [],
    facilities: Array.isArray(src.facilities) ? src.facilities : [],
    notifications: Array.isArray(src.notifications) ? src.notifications : [],
    alerts: Array.isArray(src.alerts) ? src.alerts : [],
    auditLog: Array.isArray(src.auditLog) ? src.auditLog : [],
    securityEvents: Array.isArray(src.securityEvents) ? src.securityEvents : [],
  };
  return hydrated;
}

function pruneStore(store, now = Date.now()) {
  if (!store || typeof store !== 'object') return store;

  if (store.otps && typeof store.otps === 'object') {
    for (const phone of Object.keys(store.otps)) {
      const rec = store.otps[phone];
      if (!rec || typeof rec !== 'object') {
        delete store.otps[phone];
        continue;
      }
      const expired = typeof rec.expiresAt === 'number' && now > rec.expiresAt;
      const staleCooldown = !rec.lastSentAt || now - rec.lastSentAt > 15 * 60 * 1000;
      if (expired && staleCooldown) {
        delete store.otps[phone];
      }
    }
  }

  if (store.sessions && typeof store.sessions === 'object') {
    for (const tokenHash of Object.keys(store.sessions)) {
      const rec = store.sessions[tokenHash];
      if (!rec || typeof rec !== 'object' || (typeof rec.expiresAt === 'number' && now > rec.expiresAt)) {
        delete store.sessions[tokenHash];
      }
    }
  }

  const maxAudit = Math.max(50, parseInt(process.env.MAX_AUDIT_LOG || '2000', 10) || 2000);
  const maxSecurity = Math.max(50, parseInt(process.env.MAX_SECURITY_EVENTS || '2000', 10) || 2000);
  const maxNotif = Math.max(50, parseInt(process.env.MAX_NOTIFICATIONS || '1000', 10) || 1000);

  if (Array.isArray(store.auditLog) && store.auditLog.length > maxAudit) {
    store.auditLog.length = maxAudit;
  }
  if (Array.isArray(store.securityEvents) && store.securityEvents.length > maxSecurity) {
    store.securityEvents.length = maxSecurity;
  }
  if (Array.isArray(store.notifications) && store.notifications.length > maxNotif) {
    store.notifications.length = maxNotif;
  }
  return store;
}

function hookSignalsOnce() {
  if (signalsHooked) return;
  signalsHooked = true;
  const onSignal = (sig) => {
    for (const h of signalHandles) {
      try {
        h.flushOnExit();
      } catch (e) {
        console.error(`Failed flushing store on ${sig}:`, e.message);
      }
    }
    process.exit(0);
  };
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.on('SIGTERM', () => onSignal('SIGTERM'));
}

function savePhotoBuffer(uploadsDir, base64DataUrl, reportId) {
  if (typeof reportId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(reportId)) {
    const err = new Error('Invalid reportId for upload');
    err.status = 400;
    err.code = 'invalid_report_id';
    throw err;
  }
  const validated = validateImageDataUrl(base64DataUrl, {
    maxBytes: 2 * 1024 * 1024,
    strictMagic: true,
  });
  if (!validated.ok) {
    const err = new Error(validated.error);
    err.status = 400;
    err.code = validated.code;
    throw err;
  }
  fs.mkdirSync(uploadsDir, { recursive: true, mode: 0o700 });
  const filename = `${reportId}.${validated.ext}`;
  const targetPath = path.join(uploadsDir, filename);
  fs.writeFileSync(targetPath, validated.buffer, { mode: 0o600 });
  return `/uploads/${filename}`;
}

function createStore({ mode, dataDir, dbFile, uploadsDir, registerSignals = false } = {}) {
  const resolvedMode = resolveMode(mode);
  const dbPath = resolveDbPath({ mode: resolvedMode, dataDir, dbFile });
  const resolvedUploadsDir = resolveUploadsDir({
    dataDir: path.dirname(dbPath),
    uploadsDir,
    mode: resolvedMode,
    dbFile,
  });
  const bakPath = `${dbPath}.bak`;

  let dirty = false;
  let saveTimer = null;
  let lastKnownMtimeMs = 0;

  function ensureParentDir() {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  }

  function updateMtime() {
    try {
      lastKnownMtimeMs = fs.statSync(dbPath).mtimeMs;
    } catch {
      lastKnownMtimeMs = 0;
    }
  }

  function atomicWriteSync(targetStore) {
    pruneStore(targetStore);
    ensureParentDir();
    if (fs.existsSync(dbPath)) {
      try {
        const existingRaw = fs.readFileSync(dbPath, 'utf8');
        JSON.parse(existingRaw);
        fs.writeFileSync(bakPath, existingRaw, { mode: 0o600, encoding: 'utf8' });
      } catch {
        // Do not overwrite a good .bak with corrupted primary content.
      }
    }
    const payload = JSON.stringify(targetStore, null, 2);
    const tmpPath = `${dbPath}.tmp.${process.pid}.${++tmpSeq}`;
    fs.writeFileSync(tmpPath, payload, { mode: 0o600, encoding: 'utf8' });
    fs.renameSync(tmpPath, dbPath);
    try {
      fs.chmodSync(dbPath, 0o600);
    } catch {
      // Best-effort permission lock on platforms supporting POSIX chmod.
    }
    updateMtime();
    dirty = false;
  }

  let db;
  if (!fs.existsSync(dbPath)) {
    db = createEmptyStore(resolvedMode);
    atomicWriteSync(db);
  } else {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    } catch (primaryErr) {
      if (fs.existsSync(bakPath)) {
        try {
          parsed = JSON.parse(fs.readFileSync(bakPath, 'utf8'));
          if (parsed?.meta?.mode && parsed.meta.mode !== resolvedMode) {
            throw new Error(`Database belongs to ${parsed.meta.mode} mode`);
          }
          const corruptPath = `${dbPath}.corrupt.${Date.now()}`;
          try {
            fs.renameSync(dbPath, corruptPath);
          } catch {
            // Ignore rename error if already moved
          }
          db = hydrateStore(parsed, resolvedMode);
          atomicWriteSync(db);
        } catch (bakErr) {
          throw new Error(
            `Failed to parse ${dbPath} (${primaryErr.message}) and backup ${bakPath} (${bakErr.message})`
          );
        }
      } else {
        throw new Error(`Failed to parse ${dbPath}: ${primaryErr.message}`);
      }
    }
    if (!db) {
      if (parsed?.meta?.mode && parsed.meta.mode !== resolvedMode) {
        throw new Error(`Database ${dbPath} belongs to ${parsed.meta.mode} mode`);
      }
      db = hydrateStore(parsed, resolvedMode);
      pruneStore(db);
      updateMtime();
    }
  }

  function saveSync(overrideDb) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (overrideDb && overrideDb !== db) {
      db = overrideDb;
    }
    atomicWriteSync(db);
    return db;
  }

  function scheduleSave(overrideDb, delayMs = 50) {
    if (overrideDb && overrideDb !== db) {
      db = overrideDb;
    }
    dirty = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        atomicWriteSync(db);
      } catch (err) {
        console.error('Scheduled DB save failed:', err.message);
      }
    }, delayMs);
    if (typeof saveTimer.unref === 'function') {
      saveTimer.unref();
    }
  }

  function flushSync() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (dirty || !fs.existsSync(dbPath)) {
      atomicWriteSync(db);
    }
  }

  function flushOnExit() {
    flushSync();
  }

  function saveUploadedPhoto(base64DataUrl, reportId) {
    return savePhotoBuffer(resolvedUploadsDir, base64DataUrl, reportId);
  }

  function reloadAdminsIfModified() {
    try {
      const stat = fs.statSync(dbPath);
      if (stat.mtimeMs <= lastKnownMtimeMs) return false;
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      if (parsed?.meta?.mode && parsed.meta.mode !== resolvedMode) return false;
      const diskAdmins = toSafeDict(parsed?.admins);
      for (const email of Object.keys(diskAdmins)) {
        if (safeKey(email)) {
          safeSet(db.admins, email, diskAdmins[email]);
        }
      }
      lastKnownMtimeMs = stat.mtimeMs;
      return true;
    } catch {
      return false;
    }
  }

  const handle = {
    get db() {
      return db;
    },
    set db(nextDb) {
      db = nextDb;
    },
    mode: resolvedMode,
    dbPath,
    uploadsDir: resolvedUploadsDir,
    saveSync,
    scheduleSave,
    flushSync,
    flushOnExit,
    saveUploadedPhoto,
    pruneStore: () => pruneStore(db),
    reloadAdminsIfModified,
  };

  if (registerSignals) {
    signalHandles.add(handle);
    hookSignalsOnce();
  }

  return handle;
}

function initStore(opts = {}) {
  activeHandle = createStore(opts);
  return activeHandle.db;
}

function getStore() {
  if (!activeHandle) {
    return initStore();
  }
  return activeHandle.db;
}

function saveSync(dbArg) {
  if (!activeHandle) initStore();
  return activeHandle.saveSync(dbArg);
}

function scheduleSave(dbArg, delayMs) {
  if (!activeHandle) initStore();
  return activeHandle.scheduleSave(dbArg, delayMs);
}

function flushSync() {
  if (activeHandle) activeHandle.flushSync();
}

function flushOnExit() {
  if (activeHandle) activeHandle.flushOnExit();
}

function saveUploadedPhoto(base64DataUrl, reportId, opts = {}) {
  if (opts.uploadsDir || opts.dataDir || !activeHandle) {
    const dir = resolveUploadsDir(opts);
    return savePhotoBuffer(dir, base64DataUrl, reportId);
  }
  return activeHandle.saveUploadedPhoto(base64DataUrl, reportId);
}

function writeServerPid(dbPath) {
  if (!dbPath) return;
  const pidPath = `${dbPath}.pid`;
  fs.mkdirSync(path.dirname(pidPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    pidPath,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
    { mode: 0o600, encoding: 'utf8' }
  );
}

function removeServerPid(dbPath) {
  if (!dbPath) return;
  const pidPath = `${dbPath}.pid`;
  try {
    if (fs.existsSync(pidPath)) fs.unlinkSync(pidPath);
  } catch {
    // Ignore cleanup errors
  }
}

function isServerRunning(dbPath) {
  if (!dbPath) return { running: false, pid: null };
  const pidPath = `${dbPath}.pid`;
  if (!fs.existsSync(pidPath)) return { running: false, pid: null };
  try {
    const data = JSON.parse(fs.readFileSync(pidPath, 'utf8'));
    const pid = Number(data?.pid);
    if (!Number.isInteger(pid) || pid <= 0) return { running: false, pid: null };
    process.kill(pid, 0);
    return { running: true, pid };
  } catch {
    return { running: false, pid: null };
  }
}

module.exports = {
  createStore,
  initStore,
  getStore,
  saveSync,
  scheduleSave,
  flushSync,
  flushOnExit,
  saveUploadedPhoto,
  pruneStore,
  resolveMode,
  resolveDbPath,
  resolveUploadsDir,
  loadEnvSafe,
  isServerRunning,
  writeServerPid,
  removeServerPid,
  createEmptyStore,
};
