'use strict';
// session ด้วย cookie 'sid' (HttpOnly · SameSite=Lax) เก็บในตาราง sessions → POST /api/test/reset ล้างทุกคน
//
// middleware loadSession (ติดตั้งใน app.js แล้ว) ใส่ให้ทุก request:
//   req.user = { id, username, name, role, dept, registered, idMasked } | null   (role/dept = snapshot ตอนล็อกอิน)
//   req.session = { id, scope: 'full'|'register', data } | null
//
// สร้าง/ลบ (B03):
//   const sessions = require('../lib/session');
//   sessions.createSession(res, userRow, { scope: 'full' });   // userRow จากตาราง users
//   sessions.destroySession(req, res);
//
// ตัวกันสิทธิ์พื้นฐาน (ใช้ได้ทันที · B03 ขยายตามตาราง route ได้):
//   router.get('/api/x', requireApi('officer', 'head'), handler)   // ไม่ล็อกอิน 401 UNAUTHENTICATED · บทบาทไม่ตรง 403 FORBIDDEN
//   router.get('/x', requirePage('citizen'), handler)               // ไม่ล็อกอิน → redirect /login · ไม่ตรง → 403 หน้า forbidden-msg
//   ไม่ระบุบทบาท = ล็อกอินแล้วบทบาทใดก็ได้
const crypto = require('crypto');
const { db } = require('../db');
const clock = require('./clock');
const { sendError } = require('./errors');

const COOKIE = 'sid';

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

const SQL_LOAD = `
  SELECT s.id AS sid, s.role AS s_role, s.dept AS s_dept, s.scope, s.data,
         u.id, u.username, u.name, u.registered, u.id_masked, u.active
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = ?`;

function loadSession(req, res, next) {
  req.user = null;
  req.session = null;
  const sid = parseCookies(req.headers.cookie)[COOKIE];
  if (sid) {
    const r = db.prepare(SQL_LOAD).get(sid);
    if (r && r.active) {
      let data = {};
      try { data = JSON.parse(r.data || '{}'); } catch { data = {}; }
      req.session = { id: r.sid, scope: r.scope, data };
      req.user = {
        id: r.id,
        username: r.username,
        name: r.name,
        role: r.s_role,
        dept: r.s_dept || '',
        registered: !!r.registered,
        idMasked: r.id_masked,
      };
    }
  }
  next();
}

function setCookie(res, value, maxAge) {
  const parts = [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
  res.append('Set-Cookie', parts.join('; '));
}

function createSession(res, user, { scope = 'full', data = {} } = {}) {
  const id = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (id, user_id, role, dept, scope, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, user.id, user.role, user.dept || '', scope, JSON.stringify(data), clock.nowIso());
  setCookie(res, id);
  return id;
}

function updateSessionData(req, patch) {
  if (!req.session) return;
  req.session.data = { ...req.session.data, ...patch };
  db.prepare('UPDATE sessions SET data = ? WHERE id = ?').run(JSON.stringify(req.session.data), req.session.id);
}

function destroySession(req, res) {
  if (req.session) db.prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
  clearCookie(res);
  req.user = null;
  req.session = null;
}

function clearCookie(res) {
  setCookie(res, '', 0);
}

const isFull = (req) => req.user && req.session && req.session.scope === 'full';

function requireApi(...roles) {
  return (req, res, next) => {
    if (!isFull(req)) return sendError(res, 401, 'UNAUTHENTICATED');
    if (roles.length && !roles.includes(req.user.role)) return sendError(res, 403, 'FORBIDDEN');
    return next();
  };
}

function requirePage(...roles) {
  return (req, res, next) => {
    if (req.user && req.session && req.session.scope === 'register') return res.redirect('/register');
    if (!isFull(req)) return res.redirect('/login');
    if (roles.length && !roles.includes(req.user.role)) {
      // eslint-disable-next-line global-require
      return require('../../web/layout').sendForbidden(req, res);
    }
    return next();
  };
}

module.exports = {
  COOKIE, parseCookies, loadSession, createSession, destroySession, clearCookie, updateSessionData,
  requireApi, requirePage, isLoggedIn: isFull,
};
