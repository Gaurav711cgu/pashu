'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '../..');
const REPO_DATA_DIR = path.join(REPO_ROOT, 'data');
const REPO_UPLOADS_DIR = path.join(REPO_ROOT, 'uploads');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const DB_SCHEMA_PATH = path.join(REPO_ROOT, 'db', 'schema.sql');

const activeServers = new Set();
let exitCleanupRegistered = false;

function registerExitCleanup() {
  if (exitCleanupRegistered) return;
  exitCleanupRegistered = true;
  process.on('exit', () => {
    for (const entry of activeServers) {
      try {
        if (entry.child && !entry.child.killed) {
          entry.child.kill('SIGKILL');
        }
      } catch {}
      try {
        if (entry.tmpDir) {
          fs.rmSync(entry.tmpDir, { recursive: true, force: true });
        }
      } catch {}
    }
    activeServers.clear();
  });
}

function isInsideDir(targetPath, baseDir) {
  if (!targetPath) return false;
  const resolved = path.resolve(String(targetPath));
  const base = path.resolve(baseDir);
  return resolved === base || resolved.startsWith(base + path.sep);
}

function readTextIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Pre-flight isolation safeguard: verifies that server.js / lib/store.js
 * (and seed.js / create-admin.js when requested) honor DATA_DIR or DB_PATH
 * before any test spawns a child process, preventing accidental writes to
 * <repo>/data/.
 */
function ensureDataDirIsolationSupported({ requireSeed = false, requireCreateAdmin = false } = {}) {
  const storeSrc = readTextIfExists(path.join(REPO_ROOT, 'lib', 'store.js'));
  const serverSrc = readTextIfExists(path.join(REPO_ROOT, 'server.js'));
  if (!serverSrc) {
    throw new Error(`ISOLATION_GUARD: server.js missing at ${REPO_ROOT}`);
  }
  const hasEnvPath = (src) => Boolean(src && /\bprocess\.env\.(DATA_DIR|DB_PATH|DB_FILE)\b/.test(src));
  const hasFullEnvIsolation = (src) =>
    Boolean(
      src &&
        /\bprocess\.env\.DATA_DIR\b/.test(src) &&
        /\bprocess\.env\.(DB_PATH|DB_FILE)\b/.test(src) &&
        /\bprocess\.env\.(UPLOAD_DIR|UPLOADS_DIR)\b/.test(src)
    );
  const storeSupportsIsolation =
    (hasEnvPath(storeSrc) || hasEnvPath(serverSrc)) &&
    (hasFullEnvIsolation(storeSrc) || hasFullEnvIsolation(serverSrc));

  if (!storeSupportsIsolation) {
    throw new Error(
      'DATA_DIR_ISOLATION_UNSUPPORTED: neither lib/store.js nor server.js reads process.env.DATA_DIR, DB_PATH, or DB_FILE; ' +
      'refusing to spawn server to prevent polluting repo data/ directory.'
    );
  }

  if (requireSeed) {
    const seedSrc = readTextIfExists(path.join(REPO_ROOT, 'seed.js'));
    const seedUsesStore = Boolean(seedSrc && /lib\/store/.test(seedSrc) && hasEnvPath(storeSrc));
    if (!hasEnvPath(seedSrc) && !seedUsesStore) {
      throw new Error(
        'DATA_DIR_ISOLATION_UNSUPPORTED: seed.js does not honor DATA_DIR/DB_PATH/DB_FILE; ' +
        'refusing to run seed.js to prevent polluting repo data/ directory.'
      );
    }
  }

  if (requireCreateAdmin) {
    const caSrc = readTextIfExists(path.join(REPO_ROOT, 'create-admin.js'));
    const caUsesStore = Boolean(caSrc && /lib\/store/.test(caSrc) && hasEnvPath(storeSrc));
    if (!hasEnvPath(caSrc) && !caUsesStore) {
      throw new Error(
        'DATA_DIR_ISOLATION_UNSUPPORTED: create-admin.js does not honor DATA_DIR/DB_PATH/DB_FILE; ' +
        'refusing to run create-admin.js to prevent polluting repo data/ directory.'
      );
    }
  }
}

function probeFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close((err) => {
        if (err) return reject(err);
        if (!port) return reject(new Error('Failed to probe free port'));
        resolve(port);
      });
    });
  });
}

function base32Decode(str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid base32 character: ${ch}`);
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

/**
 * RFC 6238 HMAC-SHA1 TOTP generator (zero external dependencies).
 */
function generateTotp(base32Secret, { timeMs = Date.now(), stepSec = 30, digits = 6 } = {}) {
  const key = base32Decode(base32Secret);
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binCode % (10 ** digits)).padStart(digits, '0');
}

// --- CRC32 for synthetic PNG ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

/**
 * Generates a valid CRC-verified minimal PNG data URL.
 */
function createSyntheticPngBase64({ width = 16, height = 16, r = 185, g = 88, b = 72 } = {}) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 3;
      raw[idx] = Math.min(255, Math.max(0, r + ((x + y) % 15)));
      raw[idx + 1] = Math.min(255, Math.max(0, g));
      raw[idx + 2] = Math.min(255, Math.max(0, b));
    }
  }
  const compressed = zlib.deflateSync(raw);
  const png = Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

/**
 * Generates a minimal valid JPEG data URL (FF D8 FF ... FF D9) with JFIF + SOF0 markers.
 */
function createSyntheticJpegBase64({ width = 16, height = 16 } = {}) {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, // JFIF\0
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff; sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8; // 8-bit precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 1; sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0x00]);
  const eoi = Buffer.from([0xff, 0xd9]);
  const jpg = Buffer.concat([soi, app0, sof0, sos, eoi]);
  return `data:image/jpeg;base64,${jpg.toString('base64')}`;
}

/**
 * Generates a minimal valid RIFF/WEBP data URL (VP8 keyframe header with dimensions).
 */
function createSyntheticWebpBase64({ width = 16, height = 16 } = {}) {
  const vp8Payload = Buffer.alloc(24, 0);
  // VP8 uncompressed chunk header (3-byte frame tag + 3-byte start code 9d 01 2a + dims)
  vp8Payload[0] = 0x10; vp8Payload[1] = 0x00; vp8Payload[2] = 0x00;
  vp8Payload[3] = 0x9d; vp8Payload[4] = 0x01; vp8Payload[5] = 0x2a;
  vp8Payload.writeUInt16LE(width & 0x3fff, 6);
  vp8Payload.writeUInt16LE(height & 0x3fff, 8);

  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 'ascii');
  riffHeader.writeUInt32LE(4 + 8 + vp8Payload.length, 4);
  riffHeader.write('WEBP', 8, 'ascii');

  const vp8ChunkHeader = Buffer.alloc(8);
  vp8ChunkHeader.write('VP8 ', 0, 'ascii');
  vp8ChunkHeader.writeUInt32LE(vp8Payload.length, 4);

  const webp = Buffer.concat([riffHeader, vp8ChunkHeader, vp8Payload]);
  return `data:image/webp;base64,${webp.toString('base64')}`;
}

/**
 * Generates a valid 16-bit mono PCM RIFF/WAVE data URL.
 * When bursts > 0, injects impulsive broadband cough/rale bursts so DSP
 * features (burstCount, crestFactor, spectralCentroidHz, rmsDb) distinguish
 * symptomatic respiratory audio from a quiet baseline.
 */
function createSyntheticWavBase64({ bursts = 0, durationSec = 1.2, sampleRate = 16000 } = {}) {
  const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20);  // PCM format
  buf.writeUInt16LE(1, 22);  // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buf.writeUInt16LE(2, 32);  // Block align
  buf.writeUInt16LE(16, 34); // Bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  const burstCenters = [];
  if (bursts > 0) {
    const usable = numSamples - Math.floor(sampleRate * 0.16);
    const startOffset = Math.floor(sampleRate * 0.08);
    for (let k = 0; k < bursts; k++) {
      burstCenters.push(startOffset + Math.floor(((k + 0.5) / bursts) * usable));
    }
  }
  const halfWidth = Math.floor(sampleRate * 0.025); // 50ms total burst width

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Quiet low-amplitude ambient floor
    let sample = 0.008 * Math.sin(2 * Math.PI * 180 * t);

    for (let b = 0; b < burstCenters.length; b++) {
      const dist = Math.abs(i - burstCenters[b]);
      if (dist <= halfWidth) {
        const env = Math.cos((dist / halfWidth) * (Math.PI / 2));
        // Multi-harmonic high-frequency cough impulse (900Hz + 1850Hz + 3100Hz)
        const wave =
          0.45 * Math.sin(2 * Math.PI * 900 * t) +
          0.35 * Math.sin(2 * Math.PI * 1850 * t) +
          0.20 * Math.sin(2 * Math.PI * 3100 * t);
        sample += 0.85 * env * wave;
      }
    }

    const clamped = Math.max(-0.99, Math.min(0.99, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  return `data:audio/wav;base64,${buf.toString('base64')}`;
}

function decodeDataUrl(dataUrl) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ''));
  if (!m) return null;
  return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
}

async function httpRaw(baseUrl, reqPath, { method = 'GET', body, token, headers = {}, timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`HTTP timeout after ${timeoutMs}ms: ${method} ${reqPath}`)), timeoutMs);
  try {
    const reqHeaders = { ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;

    let payload = body;
    if (body !== undefined && body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) {
      if (!reqHeaders['Content-Type'] && !reqHeaders['content-type']) {
        reqHeaders['Content-Type'] = 'application/json';
      }
      payload = JSON.stringify(body);
    }

    const res = await fetch(`${baseUrl}${reqPath}`, {
      method,
      headers: reqHeaders,
      body: payload,
      signal: controller.signal,
    });

    const ab = await res.arrayBuffer();
    const buffer = Buffer.from(ab);
    const text = buffer.toString('utf8');
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    return {
      status: res.status,
      ok: res.ok,
      headers: res.headers,
      buffer,
      text,
      json,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function httpJson(baseUrl, reqPath, options = {}) {
  const res = await httpRaw(baseUrl, reqPath, options);
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    body: res.json,
    text: res.text,
    buffer: res.buffer,
  };
}

function rawTcpRequest(port, rawHttpString, { host = '127.0.0.1', timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const raw = Buffer.concat(chunks).toString('utf8');
      const sepIdx = raw.indexOf('\r\n\r\n');
      const headersText = sepIdx >= 0 ? raw.slice(0, sepIdx) : raw;
      const bodyText = sepIdx >= 0 ? raw.slice(sepIdx + 4) : '';
      const firstLine = headersText.split('\r\n')[0] || '';
      const m = /^HTTP\/\d\.\d\s+(\d{3})/.exec(firstLine);
      const statusCode = m ? Number(m[1]) : null;
      resolve({ raw, statusCode, headersText, bodyText });
    };

    const timer = setTimeout(() => {
      socket.destroy();
      finish();
    }, timeoutMs);

    socket.on('connect', () => {
      socket.write(rawHttpString);
    });
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', finish);
    socket.on('close', finish);
    socket.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

function runCliScript(scriptName, args, env) {
  if (scriptName === 'seed.js' || scriptName === 'create-admin.js') {
    const hasIsolatedTarget = Boolean(
      env && (
        (typeof env.DATA_DIR === 'string' && env.DATA_DIR.trim() !== '') ||
        (typeof env.DB_FILE === 'string' && env.DB_FILE.trim() !== '') ||
        (typeof env.DB_PATH === 'string' && env.DB_PATH.trim() !== '')
      )
    );
    if (!hasIsolatedTarget) {
      throw new Error(
        `ISOLATION_GUARD: refusing to run ${scriptName} without isolated temp DATA_DIR, DB_FILE, or DB_PATH`
      );
    }
    for (const key of ['DATA_DIR', 'DB_FILE', 'DB_PATH', 'UPLOAD_DIR', 'UPLOADS_DIR']) {
      if (env[key] && (isInsideDir(env[key], REPO_DATA_DIR) || isInsideDir(env[key], REPO_UPLOADS_DIR))) {
        throw new Error(
          `ISOLATION_GUARD: refusing to run ${scriptName} with ${key}=${env[key]} inside repo data/uploads`
        );
      }
    }
  }
  const scriptPath = path.join(REPO_ROOT, scriptName);
  return execFileSync(process.execPath, [scriptPath, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout: 15000,
  });
}

function parseCreateAdminOutput(stdout, { name, email }) {
  const pwMatch = /Password:\s+(\S+)/.exec(stdout);
  const mfaMatch = /MFA secret[^:]*:\s+([A-Z2-7]+)/i.exec(stdout);
  return {
    name,
    email: email.toLowerCase().trim(),
    password: pwMatch ? pwMatch[1].trim() : null,
    mfaSecret: mfaMatch ? mfaMatch[1].trim().toUpperCase() : null,
    stdout,
  };
}

async function waitForServerReady(port, child, getState, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  const baseUrl = `http://127.0.0.1:${port}`;
  let lastErr = null;
  while (Date.now() < deadline) {
    const state = getState();
    if (state.exited) {
      throw new Error(
        `Server exited prematurely (code=${state.exitCode}, signal=${state.signal}).\nLogs:\n${state.logs.join('\n')}`
      );
    }
    try {
      const res = await httpRaw(baseUrl, '/api/health', { timeoutMs: 800 });
      if (res.status > 0) return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(
    `Timed out waiting ${timeoutMs}ms for server on ${baseUrl} (${lastErr ? lastErr.message : 'no response'}).\nLogs:\n${getState().logs.join('\n')}`
  );
}

/**
 * Spawns an isolated `node server.js` instance backed by a fresh os.tmpdir()/pm-e2e-*
 * directory and an ephemeral 127.0.0.1 port.
 */
async function startIsolatedServer({
  mode = 'live',
  seedDemo = false,
  seedForce = false,
  createAdmin = false,
  adminName = 'Test Admin',
  adminEmail = 'admin@pashu.test',
  env = {},
  timeoutMs = 8000,
} = {}) {
  ensureDataDirIsolationSupported({ requireSeed: seedDemo, requireCreateAdmin: createAdmin });

  registerExitCleanup();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-e2e-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const dbFileForMode = (m) => path.join(tmpDir, m === 'demo' ? 'db.demo.json' : 'db.json');

  const baseEnv = {
    ...process.env,
    DATA_DIR: tmpDir,
    DB_FILE: dbFileForMode(mode),
    DB_PATH: dbFileForMode(mode),
    UPLOAD_DIR: uploadsDir,
    UPLOADS_DIR: uploadsDir,
    APP_MODE: mode,
    ...env,
  };

  let adminCreds = null;
  try {
    if (seedDemo) {
      const seedArgs = ['--demo'];
      if (seedForce) seedArgs.push('--force');
      const seedEnv = mode === 'demo'
        ? baseEnv
        : {
            ...baseEnv,
            APP_MODE: 'demo',
            DB_FILE: env.DB_FILE || dbFileForMode('demo'),
            DB_PATH: env.DB_PATH || dbFileForMode('demo'),
          };
      runCliScript('seed.js', seedArgs, seedEnv);
    }

    if (createAdmin) {
      const caArgs = [adminName, adminEmail, '--mfa'];
      if (mode === 'demo') caArgs.push('--demo');
      const caOut = runCliScript('create-admin.js', caArgs, baseEnv);
      adminCreds = parseCreateAdminOutput(caOut, { name: adminName, email: adminEmail });
    }
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  let currentChild = null;
  let currentPort = null;
  let currentMode = mode;
  let currentExtraEnv = { ...env };
  const logs = [];
  let state = { exited: false, exitCode: null, signal: null, logs };
  const trackedEntry = { child: null, tmpDir };
  activeServers.add(trackedEntry);

  const pushLog = (prefix, chunk) => {
    const lines = String(chunk).split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      if (logs.length >= 200) logs.shift();
      logs.push(`${prefix}${line}`);
    }
  };

  const spawnServer = async (spawnMode, extraEnv) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const port = await probeFreePort();
      currentPort = port;
      logs.length = 0;
      state = { exited: false, exitCode: null, signal: null, logs };

      const childEnv = {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: tmpDir,
        DB_FILE: dbFileForMode(spawnMode),
        DB_PATH: dbFileForMode(spawnMode),
        UPLOAD_DIR: uploadsDir,
        UPLOADS_DIR: uploadsDir,
        APP_MODE: spawnMode,
        ...extraEnv,
      };

      const child = spawn(process.execPath, [path.join(REPO_ROOT, 'server.js')], {
        cwd: REPO_ROOT,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      currentChild = child;
      trackedEntry.child = child;

      child.stdout.on('data', (d) => pushLog('[stdout] ', d));
      child.stderr.on('data', (d) => pushLog('[stderr] ', d));
      child.on('exit', (code, signal) => {
        state.exited = true;
        state.exitCode = code;
        state.signal = signal;
      });

      try {
        await waitForServerReady(port, child, () => state, timeoutMs);
        return port;
      } catch (err) {
        if (currentChild && !state.exited) {
          currentChild.kill('SIGKILL');
        }
        const isAddrInUse = state.exited && /EADDRINUSE|already in use/i.test(logs.join('\n'));
        if (isAddrInUse && attempt < 3) {
          continue;
        }
        throw err;
      }
    }
  };

  try {
    await spawnServer(currentMode, currentExtraEnv);
  } catch (err) {
    if (currentChild && !state.exited) {
      currentChild.kill('SIGKILL');
    }
    trackedEntry.child = null;
    activeServers.delete(trackedEntry);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  const stop = async ({ removeDir = true } = {}) => {
    let result = { exitCode: state.exitCode, signal: state.signal };
    if (currentChild && !state.exited) {
      result = await new Promise((resolve) => {
        let done = false;
        const onExit = (code, signal) => {
          if (done) return;
          done = true;
          clearTimeout(killTimer);
          resolve({ exitCode: code, signal });
        };
        currentChild.once('exit', onExit);
        currentChild.kill('SIGTERM');
        const killTimer = setTimeout(() => {
          if (!done && !state.exited) {
            currentChild.kill('SIGKILL');
          }
        }, 3000);
      });
    }
    trackedEntry.child = null;
    if (removeDir) {
      activeServers.delete(trackedEntry);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    return result;
  };

  const handle = {
    get baseUrl() {
      return `http://127.0.0.1:${currentPort}`;
    },
    get port() {
      return currentPort;
    },
    tmpDir,
    uploadsDir,
    adminCreds,
    logs,
    getLogs: () => [...logs],
    getExitState: () => ({ ...state }),
    stop,
    async restart({ mode: nextMode = currentMode, env: nextEnv } = {}) {
      const stopRes = await stop({ removeDir: false });
      if (nextEnv) {
        currentExtraEnv = { ...currentExtraEnv, ...nextEnv };
      } else if (nextMode !== currentMode) {
        const cleaned = { ...currentExtraEnv };
        delete cleaned.DB_FILE;
        delete cleaned.DB_PATH;
        currentExtraEnv = cleaned;
      }
      currentMode = nextMode;
      await spawnServer(currentMode, currentExtraEnv);
      return stopRes;
    },
  };

  return handle;
}

/**
 * Branch-exact verifier for keyless live external APIs (Open-Meteo, Nominatim, Overpass):
 * asserts EITHER valid 200 live schema/provenance OR explicit fail-closed 503 unavailable error.
 */
async function probeLiveOrUnavailable(res, onlineCheckFn, offlineCheckFn) {
  if (res.status === 200) {
    await onlineCheckFn(res);
    return 'online';
  }
  if (res.status === 503) {
    assert.ok(res.body && res.body.ok === false, `Expected { ok: false } on 503, got: ${res.text}`);
    assert.ok(typeof res.body.error === 'string' && res.body.error.length > 0, `Expected non-empty error on 503, got: ${res.text}`);
    if (offlineCheckFn) await offlineCheckFn(res);
    return 'unavailable';
  }
  assert.fail(`Expected HTTP 200 (live) or 503 (unavailable), got HTTP ${res.status}: ${res.text}`);
}

async function registerAndLoginFarmer(baseUrl, {
  name = 'Test Farmer',
  phone = '9861100001',
  password = 'FarmerPass@123',
} = {}) {
  const reg = await httpJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name, phone, password, role: 'farmer' },
  });
  assert.ok([200, 201].includes(reg.status), `Farmer register failed (${reg.status}): ${reg.text}`);
  assert.ok(reg.body && reg.body.token && reg.body.user, `Missing token/user in register: ${reg.text}`);
  return reg.body;
}

async function registerAndLoginVet(baseUrl, {
  name = 'Dr. Test Vet',
  phone = '9861100002',
  password = 'VetPass@123',
  qualification = 'BVSc & AH',
  licenseNumber = 'OSVC-1001',
  clinic = 'Block Veterinary Dispensary',
  govOrPrivate = 'government',
  address = 'Khordha, Odisha',
  lat = 20.182,
  lng = 85.616,
} = {}) {
  const reg = await httpJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      name,
      phone,
      password,
      role: 'vet',
      qualification,
      licenseNumber,
      clinic,
      govOrPrivate,
      address,
      lat,
      lng,
    },
  });
  assert.ok([200, 201].includes(reg.status), `Vet register failed (${reg.status}): ${reg.text}`);
  assert.ok(reg.body && reg.body.token && reg.body.user, `Missing token/user in vet register: ${reg.text}`);
  return reg.body;
}

async function adminLogin(baseUrl, adminCreds) {
  assert.ok(adminCreds && adminCreds.email && adminCreds.password, 'adminCreds required for adminLogin');
  const payload = {
    email: adminCreds.email,
    password: adminCreds.password,
  };
  if (adminCreds.mfaSecret) {
    payload.mfaCode = generateTotp(adminCreds.mfaSecret);
  }
  const res = await httpJson(baseUrl, '/api/admin/login', {
    method: 'POST',
    body: payload,
  });
  assert.equal(res.status, 200, `Admin login failed (${res.status}): ${res.text}`);
  assert.ok(res.body && res.body.token, `Missing admin token: ${res.text}`);
  return res.body;
}

async function verifyVetViaAdmin(baseUrl, adminToken, vetId, status = 'verified') {
  const res = await httpJson(baseUrl, `/api/admin/vets/${encodeURIComponent(vetId)}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status },
  });
  assert.equal(res.status, 200, `Admin vet status update failed (${res.status}): ${res.text}`);
  return res.body;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// --- Verhoeff checksum generator for valid 12-digit Pashu Aadhaar IDs ---
const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
  [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0],
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
  [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8],
];
const VERHOEFF_INV = [0,4,3,2,1,5,6,7,8,9];

function generateVerhoeffTag(prefix11 = '52918473625') {
  const digits = String(prefix11).replace(/\D/g, '').slice(0, 11).padEnd(11, '1');
  let c = 0;
  const rev = digits.split('').reverse().map(Number);
  for (let i = 0; i < rev.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[(i + 1) % 8][rev[i]]];
  }
  return digits + String(VERHOEFF_INV[c]);
}

function getVetIdForUser(vetsList, user) {
  const match = (vetsList || []).find((v) => v.userId === user.id || v.phone === user.phone);
  return match ? match.id : null;
}

module.exports = {
  REPO_ROOT,
  REPO_DATA_DIR,
  REPO_UPLOADS_DIR,
  PUBLIC_DIR,
  DOCS_DIR,
  DB_SCHEMA_PATH,
  ensureDataDirIsolationSupported,
  probeFreePort,
  generateTotp,
  createSyntheticPngBase64,
  createSyntheticJpegBase64,
  createSyntheticWebpBase64,
  createSyntheticWavBase64,
  decodeDataUrl,
  httpRaw,
  httpJson,
  rawTcpRequest,
  runCliScript,
  startIsolatedServer,
  probeLiveOrUnavailable,
  registerAndLoginFarmer,
  registerAndLoginVet,
  adminLogin,
  verifyVetViaAdmin,
  haversineKm,
  generateVerhoeffTag,
  getVetIdForUser,
};
