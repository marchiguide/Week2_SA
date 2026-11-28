// Authentication: single admin account, cookie sessions, PIN-locked password vault
const crypto = require('node:crypto');
const { db } = require('./db');

const SESSION_IDLE_MS = Number(process.env.SESSION_IDLE_HOURS || 8) * 3600_000;
const VAULT_MS = Number(process.env.VAULT_UNLOCK_MINUTES || 5) * 60_000;
const COOKIE = 'wms_session';
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';

// ---------- hashing ----------
function hashSecret(plain) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(plain), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifySecret(plain, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(String(plain ?? ''), Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---------- brute-force protection ----------
const failures = new Map(); // key -> { count, until }
const MAX_FAILS = 5;
const LOCK_MS = 60_000;
function checkLock(key) {
  const f = failures.get(key);
  if (f && f.until > Date.now()) return Math.ceil((f.until - Date.now()) / 1000);
  return 0;
}
function recordFail(key) {
  const f = failures.get(key) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILS) { f.until = Date.now() + LOCK_MS; f.count = 0; }
  failures.set(key, f);
}
const clearFails = (key) => failures.delete(key);

// ---------- validation ----------
function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 8) return 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร';
  if (p.length > 200) return 'รหัสผ่านยาวเกินไป';
  return null;
}
function validatePin(p) {
  if (typeof p !== 'string' || !/^\d{4,8}$/.test(p)) return 'PIN ต้องเป็นตัวเลข 4–8 หลัก';
  return null;
}
function validateUsername(u) {
  if (typeof u !== 'string' || !/^[\p{L}\p{N}._@-]{3,50}$/u.test(u.trim())) return 'ชื่อผู้ใช้ 3–50 ตัว (ตัวอักษร ตัวเลข . _ - @)';
  return null;
}

// ---------- users ----------
const userCount = () => db.prepare('SELECT COUNT(*) c FROM users').get().c;
const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const findUser = (username) => db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());

function createUser(username, password, pin, nowLocal) {
  const r = db.prepare('INSERT INTO users (username, pass_hash, pin_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(username.trim(), hashSecret(password), hashSecret(pin), nowLocal);
  return Number(r.lastInsertRowid);
}

// ---------- sessions ----------
function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((p) => p.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
function cookieHeader(value, maxAgeSec) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${COOKIE_SECURE ? '; Secure' : ''}`;
}
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, vault_until, created_at) VALUES (?, ?, ?, 0, ?)')
    .run(sha256(token), userId, now + SESSION_IDLE_MS, now);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  return cookieHeader(token, Math.floor(SESSION_IDLE_MS / 1000));
}
/** Returns { session, user, setCookie? } or null. Slides the idle timeout. */
function getSession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash);
  if (!s) return null;
  const now = Date.now();
  if (s.expires_at < now) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash); return null; }
  const user = getUser(s.user_id);
  if (!user) return null;
  let setCookie;
  // refresh at most once a minute to avoid a write per request
  if (s.expires_at - now < SESSION_IDLE_MS - 60_000) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(now + SESSION_IDLE_MS, hash);
    setCookie = cookieHeader(token, Math.floor(SESSION_IDLE_MS / 1000));
  }
  return { session: { ...s, token_hash: hash }, user, setCookie };
}
function destroySession(hash) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash); }
const clearCookie = () => cookieHeader('', 0);

function unlockVault(hash) {
  const until = Date.now() + VAULT_MS;
  db.prepare('UPDATE sessions SET vault_until = ? WHERE token_hash = ?').run(until, hash);
  return until;
}
function lockVault(hash) { db.prepare('UPDATE sessions SET vault_until = 0 WHERE token_hash = ?').run(hash); }

module.exports = {
  hashSecret, verifySecret, checkLock, recordFail, clearFails,
  validatePassword, validatePin, validateUsername,
  userCount, findUser, getUser, createUser,
  createSession, getSession, destroySession, clearCookie, unlockVault, lockVault,
  VAULT_MS,
};
