'use strict';
// B10 · Audit Trail + ผู้ดูแลระบบ + แสดงเลขเต็ม (UNMASK)
//   BR-27 Audit: อ่าน/กรอง (ผู้ทำ เหตุการณ์ ช่วงวันที่ตามเวลาไทย รวมวันเริ่ม-วันจบ) · ส่งออก CSV (+ Audit EXPORT `audit-csv`)
//         เพิ่มได้อย่างเดียว: PUT/PATCH/DELETE (และ POST) ที่ /api/audit และ /api/audit/:id → 405 METHOD_NOT_ALLOWED ทุกบทบาท
//   BR-24 UNMASK: officer/head ต้องกรอกเหตุผล (ว่าง/ช่องว่างล้วน → 400 REASON_REQUIRED ไม่บันทึก) · สำเร็จ → Audit UNMASK 1 แถว
//         บั๊ก B11: เปิดแล้ว unmask สำเร็จแต่ "ไม่บันทึก" Audit UNMASK
//   BR-28 ผู้ดูแล: ค่าธรรมเนียมจำนวนเต็ม 0–100,000 (INVALID_FEE) · SLA จำนวนเต็ม 1–60 (INVALID_SLA)
//         วันหยุดซ้ำ → 409 DUPLICATE_HOLIDAY · เปลี่ยนบทบาทตัวเอง → 409 SELF_ROLE_CHANGE
//         Audit ADMIN_CHANGE เฉพาะฟิลด์ที่ค่าเปลี่ยนจริง (CONTRACT §6.8 เช่น `SV-01 fee 20 → 25`)
//
// API
//   GET  /api/audit?actor=&event=&from=YYYY-MM-DD&to=YYYY-MM-DD   auditor → {count, items:[{id,time,username,role,event,caseNo,fromStatus,toStatus,detail}]}
//   GET  /api/audit/export.csv?...                                auditor → text/csv (UTF-8 BOM) + Audit EXPORT 'audit-csv'
//   PUT|PATCH|DELETE|POST /api/audit[/...]                        ทุกคน → 405
//   POST /api/officer/cases/:caseNo/unmask {reason}               officer/head → {idNo, idFormatted}
//   GET  /api/admin/services                                      → {items:[{id,name,fee,feeBase,feePerSqm,sla}]}
//   PUT  /api/admin/services/:id  {fee,sla} · SV-03 {feeBase|fee, feePerSqm, sla}
//   GET  /api/admin/holidays · POST {date,name} (201) · DELETE /api/admin/holidays/:date (200)
//   GET  /api/admin/users · PUT /api/admin/users/:username {role, dept}
//
// หมายเหตุลำดับโหลด: ไฟล์นี้ชื่อเรียงก่อน auth.js → ตัวกันกลางของ B03 ยังไม่ทำงาน จึงตรวจสิทธิ์เองด้วย requireApi
// และ route unmask ที่นี่ถูกลงทะเบียนก่อน workflow.js (ถ้ามีซ้ำ ตัวนี้ชนะ)
//
// export ให้หน้าเว็บ (B12): queryAudit(filters) · listServices() · listHolidays() · listUsers() · AUDIT_EVENTS · STAFF_ROLES
const express = require('express');
const { db } = require('../db');
const clock = require('../lib/clock');
const time = require('../lib/time');
const pii = require('../lib/pii');
const audit = require('../lib/audit');
const { bug } = require('../lib/bugs');
const { sendError, HttpError } = require('../lib/errors');
const { requireApi } = require('../lib/session');
const { AUDIT_EVENTS, ROLES } = require('../lib/labels');

const router = express.Router();

const FEE_MIN = 0;
const FEE_MAX = 100000;
const SLA_MIN = 1;
const SLA_MAX = 60;
const DEPTS = ['registry', 'works'];
const STAFF_ROLES = ['officer', 'head', 'executive', 'auditor', 'admin'];

const str = (v) => (v == null ? '' : String(v));

// ---------------------------------------------------------------------------------------------
// วันที่ 'YYYY-MM-DD' ที่มีจริง
function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function nextDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}`;
}

// ---------------------------------------------------------------------------------------------
// BR-27 อ่าน/กรอง Audit
//   time เก็บเป็น ISO +07:00 เสมอ → เทียบสตริงได้ตรงกับเวลาไทย
//   from = วันเริ่ม 00:00:00 (รวม) · to = ก่อน 00:00:00 ของวันถัดไป (รวมทั้งวันจบ)
function parseFilters(q = {}) {
  const actor = str(q.actor).trim();
  const event = str(q.event).trim().toUpperCase();
  const from = str(q.from).trim();
  const to = str(q.to).trim();
  if (event && !AUDIT_EVENTS.includes(event)) throw new HttpError(400, 'BAD_REQUEST', { message: 'เหตุการณ์ไม่ถูกต้อง' });
  if (from && !isValidDate(from)) throw new HttpError(400, 'BAD_REQUEST', { message: 'วันที่เริ่มต้องเป็น YYYY-MM-DD' });
  if (to && !isValidDate(to)) throw new HttpError(400, 'BAD_REQUEST', { message: 'วันที่สิ้นสุดต้องเป็น YYYY-MM-DD' });
  return { actor, event, from, to };
}

function queryAudit(q = {}) {
  const f = parseFilters(q);
  const where = [];
  const args = [];
  if (f.actor) { where.push('username = ?'); args.push(f.actor); }
  if (f.event) { where.push('event = ?'); args.push(f.event); }
  if (f.from) { where.push('time >= ?'); args.push(`${f.from}T00:00:00+07:00`); }
  if (f.to) { where.push('time < ?'); args.push(`${nextDate(f.to)}T00:00:00+07:00`); }
  const sql = `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY time DESC, id DESC`;
  const items = db.prepare(sql).all(...args).map(audit.toApi);
  return { filters: f, count: items.length, items };
}

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function auditCsv(items) {
  const head = 'time,username,role,event,caseNo,fromStatus,toStatus,detail';
  const lines = items.map((i) => [i.time, i.username, i.role, i.event, i.caseNo, i.fromStatus, i.toStatus, i.detail]
    .map(csvCell).join(','));
  return `﻿${[head, ...lines].join('\r\n')}\r\n`;
}

// เพิ่มได้อย่างเดียว: ทุก method ที่ไม่ใช่ GET/HEAD → 405 (ทุกบทบาท แม้ไม่ล็อกอิน · แม้ :id ไม่มีจริง)
router.all(['/api/audit', '/api/audit/*'], (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.set('Allow', 'GET, HEAD');
  return sendError(res, 405, 'METHOD_NOT_ALLOWED');
});

router.get('/api/audit', requireApi('auditor'), (req, res) => {
  const r = queryAudit(req.query);
  res.json({ count: r.count, items: r.items });
});

router.get(['/api/audit/export.csv', '/api/audit/export'], requireApi('auditor'), (req, res) => {
  const r = queryAudit(req.query); // อ่านก่อนบันทึก EXPORT → ไฟล์ตรงกับจอ ณ ตอนกด
  const body = auditCsv(r.items);
  audit.log({ user: req.user, event: 'EXPORT', detail: 'audit-csv' });
  const stamp = time.bkkDate(clock.now()).replace(/-/g, '');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="audit-${stamp}.csv"`);
  res.send(body);
});

// GET /api/audit/:id → 404 (ไม่มีรายละเอียดรายแถว · กันไหลไป route อื่น)
router.get('/api/audit/:id', requireApi('auditor'), (req, res) => sendError(res, 404, 'NOT_FOUND', { message: 'Not Found' }));

// ---------------------------------------------------------------------------------------------
// BR-24 แสดงเลขเต็ม (officer/head) + Audit UNMASK · บั๊ก B11
router.post('/api/officer/cases/:caseNo/unmask', requireApi('officer', 'head'), (req, res) => {
  const reason = str(req.body && req.body.reason).trim();
  if (!reason) return sendError(res, 400, 'REASON_REQUIRED');
  const c = db.prepare(`SELECT c.case_no, c.status, u.id_no_enc
                        FROM cases c JOIN users u ON u.id = c.applicant_id
                        WHERE c.case_no = ?`).get(str(req.params.caseNo));
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  const idNo = pii.decrypt(c.id_no_enc);
  if (!bug('B11')) {
    audit.log({ user: req.user, event: 'UNMASK', caseNo: c.case_no, detail: reason.slice(0, 500) });
  }
  // บั๊ก B11: ข้ามการบันทึก Audit UNMASK (ผู้ใช้ยังเห็นเลขเต็มตามปกติ)
  res.set('Cache-Control', 'no-store');
  return res.json({ idNo, idFormatted: pii.formatId(idNo) });
});

// ---------------------------------------------------------------------------------------------
// BR-28 ผู้ดูแลระบบ
const admin = express.Router();
admin.use(requireApi('admin'));

// รับ number หรือสตริงตัวเลขจำนวนเต็ม · อื่น ๆ (ทศนิยม ว่าง ข้อความ) → NaN
function toInt(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  const s = str(v).trim().replace(/,/g, '');
  return /^[+-]?\d+$/.test(s) ? Number(s) : NaN;
}
const has = (o, k) => o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null;

function feeOk(v) { return Number.isInteger(v) && v >= FEE_MIN && v <= FEE_MAX; }
function slaOk(v) { return Number.isInteger(v) && v >= SLA_MIN && v <= SLA_MAX; }

function serviceToApi(s) {
  return {
    id: s.id,
    name: s.name,
    fee: s.fee,
    feeBase: s.fee_per_sqm == null ? null : s.fee,
    feePerSqm: s.fee_per_sqm,
    sla: s.sla_days,
  };
}

function listServices() {
  return db.prepare('SELECT * FROM services ORDER BY sort, id').all().map(serviceToApi);
}

admin.get('/api/admin/services', (req, res) => res.json({ items: listServices() }));

admin.put('/api/admin/services/:id', (req, res) => {
  const b = req.body || {};
  const s = db.prepare('SELECT * FROM services WHERE id = ?').get(str(req.params.id));
  if (!s) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบบริการ' });
  const isArea = s.fee_per_sqm != null; // SV-03: ฐาน + ต่อ ตร.ม.

  const next = { fee: s.fee, fee_per_sqm: s.fee_per_sqm, sla_days: s.sla_days };
  const feeKey = isArea && has(b, 'feeBase') ? 'feeBase' : 'fee';
  if (has(b, feeKey)) {
    const v = toInt(b[feeKey]);
    if (!feeOk(v)) return sendError(res, 400, 'INVALID_FEE');
    next.fee = v;
  }
  if (isArea && has(b, 'feePerSqm')) {
    const v = toInt(b.feePerSqm);
    if (!feeOk(v)) return sendError(res, 400, 'INVALID_FEE');
    next.fee_per_sqm = v;
  }
  if (has(b, 'sla')) {
    const v = toInt(b.sla);
    if (!slaOk(v)) return sendError(res, 400, 'INVALID_SLA');
    next.sla_days = v;
  }

  const changes = [];
  if (next.fee !== s.fee) changes.push(`${s.id} fee ${s.fee} → ${next.fee}`);
  if (next.fee_per_sqm !== s.fee_per_sqm) changes.push(`${s.id} feePerSqm ${s.fee_per_sqm} → ${next.fee_per_sqm}`);
  if (next.sla_days !== s.sla_days) changes.push(`${s.id} sla ${s.sla_days} → ${next.sla_days}`);

  db.transaction(() => {
    if (!changes.length) return;
    db.prepare('UPDATE services SET fee = ?, fee_per_sqm = ?, sla_days = ?, updated_at = ? WHERE id = ?')
      .run(next.fee, next.fee_per_sqm, next.sla_days, clock.nowIso(), s.id);
    for (const d of changes) audit.log({ user: req.user, event: 'ADMIN_CHANGE', detail: d });
  })();
  const row = db.prepare('SELECT * FROM services WHERE id = ?').get(s.id);
  return res.json({ ...serviceToApi(row), changes });
});

// ---- วันหยุด ----
function listHolidays() {
  return db.prepare('SELECT date, name FROM holidays ORDER BY date').all();
}

admin.get('/api/admin/holidays', (req, res) => res.json({ items: listHolidays() }));

admin.post('/api/admin/holidays', (req, res) => {
  const b = req.body || {};
  const date = str(b.date).trim();
  if (!isValidDate(date)) return sendError(res, 400, 'BAD_REQUEST', { message: 'วันที่ต้องเป็น YYYY-MM-DD (ค.ศ.)' });
  const name = str(b.name).trim().slice(0, 200) || 'วันหยุด';
  const created = db.transaction(() => {
    if (db.prepare('SELECT 1 FROM holidays WHERE date = ?').get(date)) return false;
    db.prepare('INSERT INTO holidays (date, name, created_at) VALUES (?, ?, ?)').run(date, name, clock.nowIso());
    audit.log({ user: req.user, event: 'ADMIN_CHANGE', detail: `holiday add ${date}` });
    return true;
  })();
  if (!created) return sendError(res, 409, 'DUPLICATE_HOLIDAY');
  return res.status(201).json({ date, name });
});

admin.delete('/api/admin/holidays/:date', (req, res) => {
  const date = str(req.params.date).trim();
  const removed = db.transaction(() => {
    const r = db.prepare('DELETE FROM holidays WHERE date = ?').run(date);
    if (!r.changes) return false;
    audit.log({ user: req.user, event: 'ADMIN_CHANGE', detail: `holiday delete ${date}` });
    return true;
  })();
  if (!removed) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบวันหยุดนี้' });
  return res.json({ ok: true, date });
});

// ---- ผู้ใช้/บทบาท (เฉพาะบัญชีเจ้าหน้าที่ที่มี username · ไม่ส่งข้อมูลส่วนบุคคลของประชาชน) ----
const userToApi = (u) => ({ username: u.username, name: u.name, role: u.role, dept: u.dept || '', active: !!u.active });

function listUsers() {
  return db.prepare('SELECT * FROM users WHERE username IS NOT NULL ORDER BY id').all().map(userToApi);
}

admin.get('/api/admin/users', (req, res) => res.json({ items: listUsers() }));

admin.put('/api/admin/users/:username', (req, res) => {
  const b = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(str(req.params.username));
  if (!u) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบผู้ใช้' });
  if (u.id === req.user.id) return sendError(res, 409, 'SELF_ROLE_CHANGE');

  const role = has(b, 'role') ? str(b.role).trim() : u.role;
  if (!ROLES.includes(role)) return sendError(res, 400, 'BAD_REQUEST', { message: 'บทบาทไม่ถูกต้อง' });
  let dept = has(b, 'dept') ? str(b.dept).trim() : (u.dept || '');
  if (role === 'officer') {
    if (!DEPTS.includes(dept)) return sendError(res, 400, 'BAD_REQUEST', { message: 'เจ้าหน้าที่ต้องระบุแผนก (registry หรือ works)' });
  } else {
    if (dept && !DEPTS.includes(dept)) return sendError(res, 400, 'BAD_REQUEST', { message: 'แผนกไม่ถูกต้อง' });
    dept = ''; // แผนกใช้กับ officer เท่านั้น
  }

  const changes = [];
  if (role !== u.role) changes.push(`${u.username} role ${u.role} → ${role}`);
  if (dept !== (u.dept || '')) changes.push(`${u.username} dept ${u.dept || '-'} → ${dept || '-'}`);

  db.transaction(() => {
    if (!changes.length) return;
    // session เดิม snapshot บทบาทไว้ → มีผลกับล็อกอินครั้งถัดไป
    db.prepare('UPDATE users SET role = ?, dept = ?, updated_at = ? WHERE id = ?').run(role, dept, clock.nowIso(), u.id);
    for (const d of changes) audit.log({ user: req.user, event: 'ADMIN_CHANGE', detail: d });
  })();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  return res.json({ ...userToApi(row), changes });
});

// /api/admin/* อื่น ๆ → 404 ภายใต้ตัวกัน admin
router.use((req, res, next) => {
  if (req.path === '/api/admin' || req.path.startsWith('/api/admin/')) return admin(req, res, next);
  return next();
});

module.exports = {
  router,
  queryAudit,
  parseFilters,
  auditCsv,
  listServices,
  listHolidays,
  listUsers,
  isValidDate,
  AUDIT_EVENTS,
  STAFF_ROLES,
  FEE_MIN,
  FEE_MAX,
  SLA_MIN,
  SLA_MAX,
};
