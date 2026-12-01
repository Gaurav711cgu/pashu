/**
 * Create a real Pashu Mitra admin account — this is the ONLY supported way
 * to create one (§39: admin is never selectable during normal registration,
 * and there is no public API endpoint that creates an admin).
 *
 * Usage:
 *   node create-admin.js "Full Name" admin@example.com
 *   node create-admin.js "Full Name" admin@example.com --mfa
 *   node create-admin.js "Full Name" admin@example.com --demo --mfa
 *
 * A strong random password (and, with --mfa, a TOTP secret) is generated and
 * printed ONCE. Store it in a password manager — it is not stored anywhere
 * in recoverable form (only a salted scrypt hash is saved to the database).
 */
const crypto = require('crypto');
const {
  loadEnvSafe,
  initStore,
  saveSync,
  resolveDbPath,
  resolveMode,
  isServerRunning,
} = require('./lib/store');
const {
  hashPassword,
  generateTotpSecret,
  buildOtpAuthUri,
} = require('./lib/security');
const {
  normalizeEmail,
  sanitizeString,
  safeGet,
  safeSet,
} = require('./lib/validators');

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function generateStrongPassword() {
  return crypto.randomBytes(16).toString('base64url');
}

async function main() {
  loadEnvSafe();

  const args = process.argv.slice(2);
  const positional = args.filter((a) => !a.startsWith('--'));
  const flags = args.filter((a) => a.startsWith('--'));

  const rawName = positional[0];
  const rawEmail = positional[1];

  if (!rawName || !rawEmail) {
    console.log('Usage: node create-admin.js "Full Name" admin@example.com [--mfa] [--demo]');
    process.exit(1);
  }

  const nameRes = sanitizeString(rawName, { field: 'name', minLen: 2, maxLen: 120, required: true });
  if (!nameRes.ok) {
    console.error(`Invalid name: ${nameRes.error}`);
    process.exit(1);
  }

  const emailRes = normalizeEmail(rawEmail);
  if (!emailRes.ok) {
    console.error(`Invalid email: ${emailRes.error}`);
    process.exit(1);
  }

  const enableMfa = flags.includes('--mfa');
  const modeArg = flags.find((f) => f.startsWith('--mode='))?.split('=')[1];
  const mode = resolveMode(flags.includes('--demo') ? 'demo' : modeArg);
  const dbPath = resolveDbPath({ mode });

  const serverState = isServerRunning(dbPath);
  if (serverState.running) {
    console.warn(
      `\nWarning: Pashu Mitra server appears to be running (PID ${serverState.pid}) against ${dbPath}.\n` +
        'The server will reload newly added admins on next admin login, or you may restart it cleanly.\n'
    );
  }

  const db = initStore({ mode, registerSignals: false });
  const key = emailRes.email;
  if (safeGet(db.admins, key)) {
    console.error(`An admin with email ${key} already exists.`);
    process.exit(1);
  }

  const password = generateStrongPassword();
  const passwordHash = await hashPassword(password);
  const mfaSecret = enableMfa ? generateTotpSecret() : null;

  safeSet(db.admins, key, {
    id: uid('admin'),
    name: nameRes.value,
    email: key,
    passwordHash,
    mfaEnabled: enableMfa,
    mfaSecret,
    disabled: false,
    createdAt: new Date().toISOString(),
  });

  saveSync(db);

  const port = process.env.PORT || 8080;
  console.log('\nAdmin account created. Save these now — the password cannot be recovered later:\n');
  console.log(`  Mode:     ${mode}`);
  console.log(`  DB File:  ${dbPath}`);
  console.log(`  URL:      http://localhost:${port}/admin`);
  console.log(`  Email:    ${key}`);
  console.log(`  Password: ${password}`);
  if (enableMfa) {
    const otpauth = buildOtpAuthUri(key, mfaSecret, 'PashuMitra');
    console.log(`  MFA secret (add to Google Authenticator/Authy manually): ${mfaSecret}`);
    console.log(`  Or add via URI: ${otpauth}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error('Failed to create admin:', err.message);
  process.exit(1);
});
