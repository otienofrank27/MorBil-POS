import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createSqliteDatabase } from '../database/sqlite.ts';
import {
  hashPassword,
  isValidEmail,
  newId,
  validatePasswordStrength,
} from '../services/security.ts';

function generateStrongPassword(): string {
  const randomPart = crypto.randomBytes(9).toString('base64url');
  const digits = String(crypto.randomInt(100, 999));
  return `MbAdmin!${randomPart}${digits}`;
}

function generatePin(): string {
  return String(crypto.randomInt(1000, 10000));
}

function removeFileIfExists(filePath: string): boolean {
  if (fs.existsSync(filePath)) {
    fs.rmSync(filePath, { force: true });
    return true;
  }
  return false;
}

const dbPath = process.env.MORBIL_DB_PATH
  ? path.resolve(process.env.MORBIL_DB_PATH)
  : path.resolve(process.cwd(), 'data', 'morbil_pos.sqlite');
const backupDir = process.env.MORBIL_BACKUP_DIR
  ? path.resolve(process.env.MORBIL_BACKUP_DIR)
  : path.resolve(path.dirname(dbPath), 'backups');

const email = (process.env.INITIAL_ADMIN_EMAIL ?? 'admin@morbil.local').trim().toLowerCase();
const username = (process.env.INITIAL_ADMIN_USERNAME ?? 'admin').trim().toLowerCase();
const fullName = (process.env.INITIAL_ADMIN_NAME ?? 'Platform Administrator').trim();
const password = process.env.INITIAL_ADMIN_PASSWORD ?? generateStrongPassword();
const pin = process.env.INITIAL_ADMIN_PIN ?? generatePin();

if (!isValidEmail(email)) {
  throw new Error(`Invalid INITIAL_ADMIN_EMAIL: ${email}`);
}
if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username)) {
  throw new Error(`Invalid INITIAL_ADMIN_USERNAME: ${username}`);
}
if (fullName.length < 2) {
  throw new Error('INITIAL_ADMIN_NAME must be at least 2 characters.');
}
const passwordError = validatePasswordStrength(password);
if (passwordError) {
  throw new Error(passwordError);
}
if (!/^\d{4}$/.test(pin)) {
  throw new Error('INITIAL_ADMIN_PIN must be exactly 4 digits.');
}

// 1. Wipe existing SQLite database, WAL/SHM files, and test backup snapshots
for (const target of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
  removeFileIfExists(target);
}
if (fs.existsSync(backupDir)) {
  for (const entry of fs.readdirSync(backupDir)) {
    if (entry.endsWith('.sqlite') || entry.endsWith('.sqlite-wal') || entry.endsWith('.sqlite-shm')) {
      removeFileIfExists(path.join(backupDir, entry));
    }
  }
}

// Clear Tauri desktop local settings JSON if present on Windows/macOS/Linux
const tauriSettingsCandidates = [
  process.env.APPDATA ? path.join(process.env.APPDATA, 'com.morbil.pos', 'morbil_pos_settings.json') : '',
  process.env.HOME ? path.join(process.env.HOME, 'Library', 'Application Support', 'com.morbil.pos', 'morbil_pos_settings.json') : '',
  process.env.HOME ? path.join(process.env.HOME, '.config', 'com.morbil.pos', 'morbil_pos_settings.json') : '',
].filter(Boolean);

const clearedTauriFiles: string[] = [];
for (const settingsPath of tauriSettingsCandidates) {
  if (removeFileIfExists(settingsPath)) {
    clearedTauriFiles.push(settingsPath);
  }
}

// 2. Initialize fresh schema + system seeds, then seed one clean Platform Admin account
const db = createSqliteDatabase(dbPath);
const now = new Date().toISOString();
const adminId = newId('usr');
const passwordRecord = hashPassword(password);
const pinRecord = hashPassword(pin);

try {
  db.exec('BEGIN IMMEDIATE;');
  db.prepare(`
    INSERT INTO users (
      id, email, username, full_name, password_hash, password_salt,
      pin_hash, pin_salt, is_super_admin, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
  `).run(
    adminId,
    email,
    username,
    fullName,
    passwordRecord.hash,
    passwordRecord.salt,
    pinRecord.hash,
    pinRecord.salt,
    now,
    now
  );
  db.exec('COMMIT;');

  // 3. Verify clean database state
  const users = db
    .prepare('SELECT id, email, username, full_name, is_super_admin, is_active FROM users')
    .all();
  const counts = {
    users: (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c,
    businesses: (db.prepare('SELECT COUNT(*) AS c FROM businesses').get() as { c: number }).c,
    branches: (db.prepare('SELECT COUNT(*) AS c FROM branches').get() as { c: number }).c,
    business_members: (db.prepare('SELECT COUNT(*) AS c FROM business_members').get() as { c: number }).c,
    user_sessions: (db.prepare('SELECT COUNT(*) AS c FROM user_sessions').get() as { c: number }).c,
    terminal_pairings: (db.prepare('SELECT COUNT(*) AS c FROM terminal_pairings').get() as { c: number }).c,
    login_attempts: (db.prepare('SELECT COUNT(*) AS c FROM login_attempts').get() as { c: number }).c,
    password_reset_tokens: (db.prepare('SELECT COUNT(*) AS c FROM password_reset_tokens').get() as { c: number }).c,
    audit_logs: (db.prepare('SELECT COUNT(*) AS c FROM audit_logs').get() as { c: number }).c,
  };

  if (counts.users !== 1 || counts.businesses !== 0 || counts.user_sessions !== 0) {
    throw new Error(`Unexpected database state after reset: ${JSON.stringify(counts)}`);
  }

  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');

  console.log('=== MorBil POS Authentication Reset Complete ===');
  console.log(`Database path: ${dbPath}`);
  console.log(
    `Cleared Tauri settings: ${clearedTauriFiles.length > 0 ? clearedTauriFiles.join(', ') : 'none present'}`
  );
  console.log('--- Initial Platform Admin Credentials ---');
  console.log(`Email:    ${email}`);
  console.log(`Username: ${username}`);
  console.log(`Password: ${password}`);
  console.log(`PIN:      ${pin}`);
  console.log('--- Verified Table Counts ---');
  console.log(JSON.stringify(counts, null, 2));
  console.log('--- Seeded User Record ---');
  console.log(JSON.stringify(users, null, 2));
} finally {
  db.close();
}
