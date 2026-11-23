'use strict';
// B03 · ยืนยันตัวตน + ลงทะเบียน + RBAC
//   BR-01 เลขบัตร 13 หลัก + checksum · BR-02 OTP ผิด 3 ครั้งล็อก 15 นาที · BR-03 ลงทะเบียนครั้งแรก
//   SSO เจ้าหน้าที่ (A-08) + หน้าตั้งต้นตามบทบาท · ตัวกันสิทธิ์ตามตาราง route (CONTRACT §1 · DECISIONS §1)
//   บั๊ก B06 (IDOR): ประชาชนเปิดคำขอของคนอื่นได้ทั้งหน้า /citizen/cases/:caseNo และ GET /api/cases/:caseNo
//
// API (CONTRACT §6.1)
//   POST /api/auth/thaid/start   {idNo}               → 200 {status:'OTP_SENT'} · 400 INVALID_ID · 423 LOCKED {lockedUntil}
//   POST /api/auth/thaid/verify  {idNo, otp}          → 200 {registered, landing} + cookie (ยังไม่ลงทะเบียน → cookie scope 'register')
//                                                        401 OTP_INVALID {attemptsLeft} · 423 LOCKED {lockedUntil} · 400 INVALID_ID
//   GET  /api/auth/register                           → 200 {name} (ชื่อจาก ThaiD สำหรับ reg-name) · ใช้ได้เฉพาะ cookie scope 'register'
//   POST /api/auth/register      {mobile,email,consent} → 201 {registered:true, landing:'/citizen'} · 400 INVALID_MOBILE · 400 CONSENT_REQUIRED
//   POST /api/auth/staff/login   {username,password}  → 200 {role, dept, landing} + Audit STAFF_LOGIN · 401 INVALID_CREDENTIALS
//   POST /api/auth/logout                             → 204 (ลบ session + cookie) · GET /logout → redirect /login
//   GET  /api/me                                      → 200 {username,name,role,dept} · 401
//
// ใช้จากบล็อกอื่น (require('./auth') จาก server/routes · require('../server/routes/auth') จาก web/)
//   landingFor(user)                 → '/citizen' | '/register' | '/officer/queue' | '/head/approvals' | '/dashboard' | '/audit' | '/admin/services'
//   canViewCase(user, caseRow)       → {ok:true} | {status, code}   ← **หน้า /citizen/cases/:caseNo และ GET /api/cases/:caseNo ต้องใช้ตัวนี้**
//                                      (บั๊ก B06 อยู่ในฟังก์ชันนี้ + ตัวกันกลางด้านล่าง · ถ้าเช็กเจ้าของเอง B06 จะไม่ทำงาน)
//   pageRoles(path) / apiRoles(method, path) → บทบาทที่เข้าได้ตามตาราง (null = ไม่ต้องตรวจที่นี่)
//   isValidThaiId(id) · isValidMobile(m)
//   req.caseRow                      → แถว cases ที่ตัวกันกลางโหลดไว้แล้ว (เฉพาะ /citizen/cases/:caseNo · /api/cases/:caseNo… ของ citizen)
//
// ตัวกันกลาง (router.use · ทำงานก่อน route ของ server/routes/ ที่ชื่อเรียงหลัง auth.js และก่อน web/*.js ทั้งหมด):
//   หน้า: ไม่ล็อกอิน → 302 /login · cookie scope 'register' → 302 /register · บทบาทไม่ตรง → 403 forbidden-msg
//   API : ไม่ล็อกอิน → 401 UNAUTHENTICATED · บทบาทไม่ตรง → 403 FORBIDDEN
//   ประชาชนกับคำขอ/ร่าง/เอกสาร/ref ชำระ ที่ไม่ใช่ของตัวเอง (หรือไม่มี) → 404 NOT_FOUND / หน้า not-found-msg (BR-22)
const express = require('express');
const { db } = require('../db');
const clock = require('../lib/clock');
const time = require('../lib/time');
const pii = require('../lib/pii');
const audit = require('../lib/audit');
const { bug } = require('../lib/bugs');
const { verifyPassword } = require('../lib/password');
const { sendError } = require('../lib/errors');
const sessions = require('../lib/session');

// ---------------------------------------------------------------------------------------------
// ค่าคงที่ตาม DECISIONS §2
const TEST_OTP = '123456'; // A-05
const MAX_OTP_FAILS = 3; // A-06
const LOCK_MS = 15 * 60 * 1000; // 15 นาที นับจากครั้งที่ 3

const ROLES = ['citizen', 'officer', 'head', 'executive', 'auditor', 'admin'];
const STAFF_ROLES = ['officer', 'head', 'executive', 'auditor', 'admin'];

// CONTRACT §1 หน้าตั้งต้นหลังล็อกอิน
const LANDING = {
  citizen: '/citizen',
  officer: '/officer/queue',
  head: '/head/approvals',
  executive: '/dashboard',
  auditor: '/audit',
  admin: '/admin/services',
};

function landingFor(user, session) {
  if (!user) return '/login';
  if (session && session.scope === 'register') return '/register';
  if (user.role === 'citizen' && !user.registered) return '/register';
  return LANDING[user.role] || '/login';
}

// BR-01 (checksum อยู่ใน lib/pii เพื่อใช้ร่วมกับ seed)
const isValidThaiId = (id) => typeof id === 'string' && pii.isValidThaiId(id);
// BR-03 เบอร์มือถือ 10 หลักขึ้นต้น 0
const isValidMobile = (m) => typeof m === 'string' && /^0\d{9}$/.test(m);

const str = (v) => (v == null ? '' : String(v));
const isTrue = (v) => v === true || v === 1 || ['true', 'on', '1', 'yes'].includes(String(v).toLowerCase());

// ---------------------------------------------------------------------------------------------
// ตารางสิทธิ์หน้า (CONTRACT §1) · คืน array บทบาท หรือ null (หน้าสาธารณะ/ไม่ใช่หน้าที่ต้องตรวจ)
const PAGE_RULES = [
  [/^\/citizen(\/.*)?$/, ['citizen']],
  [/^\/officer(\/.*)?$/, ['officer', 'head']],
  [/^\/head(\/.*)?$/, ['head']],
  [/^\/dashboard(\/.*)?$/, ['executive']],
  [/^\/audit(\/.*)?$/, ['auditor']],
  [/^\/admin(\/.*)?$/, ['admin']],
  [/^\/notifications(\/.*)?$/, ['officer', 'head']],
];

function pageRoles(p) {
  for (const [re, roles] of PAGE_RULES) if (re.test(p)) return roles;
  return null;
}

// ตารางสิทธิ์ API (CONTRACT §6 · BR-21 BR-29) · null = ไม่ตรวจที่นี่ (สาธารณะ หรือให้ route ปลายทางตรวจเอง)
const PUBLIC_API = [/^\/api\/health$/, /^\/api\/auth\//, /^\/api\/verify(\/.*)?$/, /^\/api\/test(\/.*)?$/];

function apiRoles(method, p) {
  const m = method.toUpperCase();
  if (PUBLIC_API.some((re) => re.test(p))) return null;
  if (p === '/api/me') return ROLES;
  if (/^\/api\/officer(\/.*)?$/.test(p)) return ['officer', 'head'];
  if (/^\/api\/notifications(\/.*)?$/.test(p)) return ['officer', 'head'];
  if (/^\/api\/dashboard(\/.*)?$/.test(p)) return ['executive'];
  if (/^\/api\/audit(\/.*)?$/.test(p)) {
    // PUT/PATCH/DELETE → 405 ทุกบทบาท (BR-27) ให้ route ของ audit ตอบเอง
    return m === 'GET' || m === 'HEAD' || m === 'POST' ? ['auditor'] : null;
  }
  if (/^\/api\/admin(\/.*)?$/.test(p)) return ['admin'];
  if (/^\/api\/drafts(\/.*)?$/.test(p)) return ['citizen'];
  if (/^\/api\/payments(\/.*)?$/.test(p)) return ['citizen'];
  if (p === '/api/cases') return ['citizen'];
  let mm = /^\/api\/cases\/[^/]+$/.exec(p);
  if (mm) return ['citizen', 'officer', 'head'];
  mm = /^\/api\/cases\/[^/]+\/([^/]+)$/.exec(p);
  if (mm) {
    const action = mm[1];
    if (action === 'cancel' || action === 'resubmit') return ['citizen'];
    if (action === 'approve' || action === 'reject') return ['officer', 'head'];
    if (action === 'files') return ['citizen', 'officer', 'head'];
    return ['citizen', 'officer', 'head'];
  }
  if (/^\/api\/documents(\/.*)?$/.test(p)) return ['citizen', 'officer', 'head'];
  if (/^\/api\/files(\/.*)?$/.test(p)) return ROLES;
  return null;
}

// ---------------------------------------------------------------------------------------------
// BR-22 · B06: สิทธิ์ดูรายละเอียดคำขอ
//   citizen = เจ้าของเท่านั้น (ของคนอื่น/ไม่มี → 404 เหมือนกันทุกตัวอักษร) · B06 เปิด → เปิดของคนอื่นได้ (ยัง 404 ถ้าไม่มีจริง)
//   officer/head = ดูได้ · executive/auditor/admin = 403 · ไม่ล็อกอิน 401
function canViewCase(user, c) {
  if (!user) return { status: 401, code: 'UNAUTHENTICATED' };
  if (user.role === 'citizen') {
    if (!c || !c.case_no) return { status: 404, code: 'NOT_FOUND' };
    if (c.applicant_id === user.id) return { ok: true };
    if (bug('B06')) return { ok: true }; // บั๊ก B06: ไม่ตรวจเจ้าของ (IDOR)
    return { status: 404, code: 'NOT_FOUND' };
  }
  if (user.role === 'officer' || user.role === 'head') {
    return c && c.case_no ? { ok: true } : { status: 404, code: 'NOT_FOUND' };
  }
  return { status: 403, code: 'FORBIDDEN' };
}

const caseByNo = (no) => db.prepare('SELECT * FROM cases WHERE case_no = ?').get(str(no));

// เป็นของ citizen คนนี้หรือไม่ (ใช้กับร่าง/เอกสาร/ref ชำระ/การกระทำกับคำขอ · B06 ไม่กระทบ)
function citizenOwnsCaseId(user, caseId) {
  if (caseId == null) return false;
  const r = db.prepare('SELECT applicant_id FROM cases WHERE id = ?').get(caseId);
  return !!r && r.applicant_id === user.id;
}

// ---------------------------------------------------------------------------------------------
// BR-02 ตัวนับ OTP ผิด/การล็อก ต่อเลขบัตร (คีย์ = blind index ไม่ใช่เลขบัตร)
function otpState(hash) {
  return db.prepare('SELECT * FROM otp_state WHERE id_no_hash = ?').get(hash)
    || { id_no_hash: hash, fail_count: 0, locked_until: null, pending: 0 };
}

function saveOtpState(s) {
  db.prepare(`INSERT INTO otp_state (id_no_hash, fail_count, locked_until, pending, updated_at)
              VALUES (@id_no_hash, @fail_count, @locked_until, @pending, @updated_at)
              ON CONFLICT(id_no_hash) DO UPDATE SET fail_count = excluded.fail_count,
                locked_until = excluded.locked_until, pending = excluded.pending, updated_at = excluded.updated_at`)
    .run({ ...s, updated_at: clock.nowIso() });
}

// คืนสถานะหลังตรวจล็อก: ยังล็อก → {locked:true, lockedUntil} · หมดล็อกแล้ว → ตัวนับเริ่มที่ 0
function checkLock(hash) {
  const s = otpState(hash);
  if (s.locked_until) {
    const until = time.parseIso(s.locked_until);
    if (until && clock.nowMs() < until.getTime()) return { locked: true, lockedUntil: s.locked_until, state: s };
    // ครบ 15:00 แล้ว → ปลดล็อก ตัวนับเริ่มใหม่
    s.locked_until = null;
    s.fail_count = 0;
    saveOtpState(s);
  }
  return { locked: false, state: s };
}

const sendLocked = (res, lockedUntil) => sendError(res, 423, 'LOCKED', { lockedUntil });

// ประชาชนจาก ThaiD จำลอง: มีใน seed → ใช้แถวนั้น · ไม่มี → สร้างผู้ใช้ใหม่ (ยังไม่ลงทะเบียน · ชื่อจำลอง)
function findOrCreateCitizen(idNo) {
  const hash = pii.blindIndex(idNo);
  let u = db.prepare('SELECT * FROM users WHERE id_no_hash = ?').get(hash);
  if (u) return u;
  const now = clock.nowIso();
  const name = `ผู้ใช้ ThaiD ${idNo.slice(-4)}`;
  const info = db.prepare(`INSERT INTO users
      (username, password_hash, role, dept, name, id_no_enc, id_no_hash, id_masked, mobile_enc, email, registered, consent_at, active, created_at, updated_at)
      VALUES (NULL, NULL, 'citizen', '', ?, ?, ?, ?, NULL, '', 0, NULL, 1, ?, ?)`)
    .run(name, pii.encrypt(idNo), hash, pii.maskId(idNo), now, now);
  u = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  return u;
}

// ---------------------------------------------------------------------------------------------
const router = express.Router();

// ===== ตัวกันกลาง (ต้องอยู่ก่อน route อื่นในไฟล์นี้) =====
const L = () => require('../../web/layout'); // eslint-disable-line global-require

router.use((req, res, next) => {
  const p = req.path;
  const user = req.user;
  const full = sessions.isLoggedIn(req);

  // ---- API ----
  if (p === '/api' || p.startsWith('/api/')) {
    const roles = apiRoles(req.method, p);
    if (!roles) return next();
    if (!full) return sendError(res, 401, 'UNAUTHENTICATED');
    if (!roles.includes(user.role)) return sendError(res, 403, 'FORBIDDEN');
    if (user.role !== 'citizen') return next();

    // BR-22: ประชาชนกับทรัพยากรของคนอื่น → 404 (แยกไม่ออกจากของที่ไม่มีจริง)
    let m = /^\/api\/cases\/(EG-[^/]+)(\/.*)?$/i.exec(p);
    if (m) {
      const c = caseByNo(decodeURIComponent(m[1]));
      if (!m[2]) {
        // GET /api/cases/:caseNo → canViewCase (B06 อยู่ที่นี่)
        const r = canViewCase(user, c);
        if (!r.ok) return sendError(res, r.status, r.code);
      } else if (!c || c.applicant_id !== user.id) {
        return sendError(res, 404, 'NOT_FOUND');
      }
      req.caseRow = c;
      return next();
    }
    m = /^\/api\/drafts\/(DR-[^/]+)(\/.*)?$/i.exec(p);
    if (m) {
      const d = db.prepare('SELECT id, applicant_id FROM cases WHERE draft_id = ?').get(decodeURIComponent(m[1]));
      if (!d || d.applicant_id !== user.id) return sendError(res, 404, 'NOT_FOUND');
      return next();
    }
    m = /^\/api\/documents\/(DOC-[^/]+)(\/.*)?$/i.exec(p);
    if (m) {
      const d = db.prepare('SELECT case_id FROM documents WHERE doc_no = ?').get(decodeURIComponent(m[1]));
      if (!d || !citizenOwnsCaseId(user, d.case_id)) return sendError(res, 404, 'NOT_FOUND');
      return next();
    }
    m = /^\/api\/payments\/(PP-[^/]+)(\/.*)?$/i.exec(p);
    if (m) {
      const pay = db.prepare('SELECT case_id FROM payments WHERE ref = ?').get(decodeURIComponent(m[1]));
      if (!pay || !citizenOwnsCaseId(user, pay.case_id)) return sendError(res, 404, 'NOT_FOUND');
      return next();
    }
    return next();
  }

  // ---- หน้า HTML ----
  if (p === '/register') {
    if (!user || !req.session) return res.redirect('/login');
    if (req.session.scope === 'register') return next();
    return res.redirect(landingFor(user, req.session)); // ลงทะเบียนแล้ว/เจ้าหน้าที่ → หน้าตั้งต้น
  }
  const roles = pageRoles(p);
  if (!roles) return next();
  if (user && req.session && req.session.scope === 'register') return res.redirect('/register');
  if (!full) return res.redirect('/login');
  if (!roles.includes(user.role)) return L().sendForbidden(req, res);

  // /citizen/cases/:caseNo ของคนอื่น/ไม่มี → 404 not-found-msg (B06 เปิด → ผ่าน)
  const m = /^\/citizen\/cases\/([^/]+)\/?$/.exec(p);
  if (m) {
    const c = caseByNo(decodeURIComponent(m[1]));
    const r = canViewCase(user, c);
    if (!r.ok) return L().sendNotFound(req, res);
    req.caseRow = c;
  }
  return next();
});

// ===== / → หน้าตั้งต้น =====
router.get('/', (req, res) => {
  if (!req.user || !req.session) return res.redirect('/login');
  return res.redirect(landingFor(req.user, req.session));
});

// ===== ThaiD จำลอง =====
router.post('/api/auth/thaid/start', (req, res) => {
  const idNo = str(req.body && req.body.idNo).trim();
  if (!isValidThaiId(idNo)) return sendError(res, 400, 'INVALID_ID');
  const hash = pii.blindIndex(idNo);
  const lk = checkLock(hash);
  if (lk.locked) return sendLocked(res, lk.lockedUntil);
  lk.state.pending = 1;
  saveOtpState(lk.state);
  return res.json({ status: 'OTP_SENT' });
});

router.post('/api/auth/thaid/verify', (req, res) => {
  const idNo = str(req.body && req.body.idNo).trim();
  const otp = str(req.body && req.body.otp).trim();
  if (!isValidThaiId(idNo)) return sendError(res, 400, 'INVALID_ID');
  const hash = pii.blindIndex(idNo);

  const result = db.transaction(() => {
    const lk = checkLock(hash);
    if (lk.locked) return { locked: lk.lockedUntil }; // ล็อกอยู่ แม้ OTP ถูก
    const s = lk.state;
    if (otp !== TEST_OTP) {
      s.fail_count += 1;
      if (s.fail_count >= MAX_OTP_FAILS) {
        s.locked_until = time.toIso(clock.nowMs() + LOCK_MS);
        s.pending = 0;
        saveOtpState(s);
        return { locked: s.locked_until };
      }
      saveOtpState(s);
      return { invalid: MAX_OTP_FAILS - s.fail_count };
    }
    // OTP ถูก → รีเซ็ตตัวนับ
    s.fail_count = 0;
    s.locked_until = null;
    s.pending = 0;
    saveOtpState(s);
    return { user: findOrCreateCitizen(idNo) };
  })();

  if (result.locked) return sendLocked(res, result.locked);
  if (result.invalid != null) return sendError(res, 401, 'OTP_INVALID', { attemptsLeft: result.invalid });

  const u = result.user;
  if (!u.active) return sendError(res, 401, 'UNAUTHENTICATED');
  if (req.session) sessions.destroySession(req, res);
  const needRegister = u.role === 'citizen' && !u.registered;
  sessions.createSession(res, u, { scope: needRegister ? 'register' : 'full' });
  return res.json({
    registered: !needRegister,
    landing: needRegister ? '/register' : landingFor({ ...u, registered: !!u.registered }),
  });
});

// ===== ลงทะเบียนครั้งแรก (BR-03) =====
function registerUser(req) {
  if (!req.user || !req.session) return null;
  if (req.session.scope === 'register') return req.user;
  return null;
}

router.get('/api/auth/register', (req, res) => {
  const u = registerUser(req);
  if (!u) return sendError(res, 401, 'UNAUTHENTICATED');
  return res.json({ name: u.name, idMasked: u.idMasked });
});

router.post('/api/auth/register', (req, res) => {
  const b = req.body || {};
  if (sessions.isLoggedIn(req) && req.user.registered) return sendError(res, 409, 'INVALID_STATE');
  const u = registerUser(req);
  if (!u) return sendError(res, 401, 'UNAUTHENTICATED');
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  if (!row) return sendError(res, 401, 'UNAUTHENTICATED');
  if (row.registered) return sendError(res, 409, 'INVALID_STATE');

  const mobile = str(b.mobile).trim();
  if (!isValidMobile(mobile)) return sendError(res, 400, 'INVALID_MOBILE');
  if (!isTrue(b.consent)) return sendError(res, 400, 'CONSENT_REQUIRED');
  const email = str(b.email).trim().slice(0, 200);

  const now = clock.nowIso();
  db.prepare('UPDATE users SET mobile_enc = ?, email = ?, registered = 1, consent_at = ?, updated_at = ? WHERE id = ?')
    .run(pii.encrypt(mobile), email, now, now, row.id);
  sessions.destroySession(req, res);
  sessions.createSession(res, { ...row, registered: 1 }, { scope: 'full' });
  return res.status(201).json({ registered: true, landing: LANDING.citizen });
});

// ===== SSO เจ้าหน้าที่จำลอง (A-08) =====
router.post('/api/auth/staff/login', (req, res) => {
  const username = str(req.body && req.body.username).trim();
  const password = str(req.body && req.body.password);
  const u = username
    ? db.prepare('SELECT * FROM users WHERE username = ? AND password_hash IS NOT NULL').get(username)
    : null;
  // username ไม่มี / รหัสผิด / เลขบัตรในช่อง username → ข้อความเดียวกัน
  if (!u || !u.active || !STAFF_ROLES.includes(u.role) || !verifyPassword(password, u.password_hash)) {
    return sendError(res, 401, 'INVALID_CREDENTIALS');
  }
  if (req.session) sessions.destroySession(req, res);
  sessions.createSession(res, u, { scope: 'full' }); // บทบาท/แผนก snapshot ตอนนี้ (admin เปลี่ยนมีผลครั้งถัดไป)
  audit.log({ username: u.username, role: u.role, event: 'STAFF_LOGIN' });
  return res.json({ role: u.role, dept: u.dept || '', landing: LANDING[u.role] });
});

// ===== ออกจากระบบ =====
router.post('/api/auth/logout', (req, res) => {
  sessions.destroySession(req, res);
  return res.status(204).end();
});

router.get('/logout', (req, res) => {
  sessions.destroySession(req, res);
  return res.redirect('/login');
});

// ===== ผู้ใช้ปัจจุบัน =====
router.get('/api/me', (req, res) => {
  const u = req.user;
  return res.json({
    username: u.username ?? null,
    name: u.name,
    role: u.role,
    dept: u.dept || '',
    registered: u.role === 'citizen' ? !!u.registered : true,
    landing: landingFor(u, req.session),
  });
});

module.exports = {
  router,
  landingFor,
  canViewCase,
  pageRoles,
  apiRoles,
  isValidThaiId,
  isValidMobile,
  LANDING,
  TEST_OTP,
  MAX_OTP_FAILS,
  LOCK_MS,
};
