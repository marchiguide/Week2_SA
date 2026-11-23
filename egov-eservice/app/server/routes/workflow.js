'use strict';
// B08 · งานเจ้าหน้าที่ + เอกสารดิจิทัล + PDPA
// ต้อง require sla เป็นบรรทัดแรก: ลงทะเบียน hook ก่อนทุก request (ยกเลิกอัตโนมัติ 168 ชม. + แจ้งเตือน) ตั้งแต่ request แรก
const sla = require('../domain/sla');
//
// ที่มา: REQUIREMENTS BR-16..BR-24 + แผนภาพสถานะ · CONTRACT §2.6–2.8 §2.13 §3 §5 §6.2 §6.3 §6.4 §6.7 §6.8 §8
//        DECISIONS §5 §9 §10 §11 §18 · A-27 A-28 A-29 A-34 A-40 A-43 A-54 A-61 A-62 · BUGS B07 B08 B09 B12
//
// API
//   GET  /api/officer/queue?filter=all|unclaimed|mine   officer·head → {items:[{caseNo,serviceId,applicantName,idMasked,status,step,owner,dueAt,slaLevel,…}], workload}
//   POST /api/officer/cases/:caseNo/claim               officer แผนกที่เรื่องอยู่ → 200 {owner} · 409 ALREADY_CLAIMED → WORKLOAD_LIMIT · 403 · 409 INVALID_STATE
//   POST /api/officer/cases/:caseNo/return {reason}     ผู้ถือ → 200 {status:'NEED_FIX', returnCount, fixDeadline} · 409 RETURN_LIMIT · 400 REASON_TOO_SHORT
//   POST /api/officer/cases/:caseNo/forward {note}      ผู้ถือ → 200 {status:'IN_REVIEW', step:2} | {status:'PENDING_APPROVAL'}
//   POST /api/cases/:caseNo/approve                     SV-01 ผู้ถือ · SV-02/03 head ที่ PENDING_APPROVAL → 200 {status:'APPROVED'}
//   POST /api/cases/:caseNo/reject {reason}             เหมือน approve → 200 {status:'REJECTED', closedAt}
//   POST /api/officer/cases/:caseNo/issue               ผู้ออกเอกสาร (A-27) → 200 {docNo, verifyCode, status:'COMPLETED'}
//   GET  /api/head/approvals                            head → {items} (PENDING_APPROVAL เรียง BR-16)
//   GET  /api/notifications                             officer·head → {items:[{id,caseNo,level,text,createdAt}], count}
//   GET  /api/cases                                     citizen → {items:[{caseNo,serviceId,status,dueAt,slaLevel,…}]} (ของฉันที่มีเลขแล้ว เลขมาก → น้อย)
//   GET  /api/cases/:caseNo                             citizen เจ้าของ (idNo เต็ม) · officer·head (idMasked เท่านั้น) → รูป CONTRACT §6.7 + timeline/actions
//   POST /api/cases/:caseNo/cancel                      citizen เจ้าของ → 200 {status:'CANCELLED'} · 409 CANNOT_CANCEL
//   POST /api/cases/:caseNo/resubmit (multipart ไม่บังคับ: file, docKey) → 200 {status:'IN_REVIEW', dueAt} · 409 FIX_WINDOW_EXPIRED / INVALID_STATE
//   GET  /api/documents/:docNo/pdf                      citizen เจ้าของ · officer · head → application/pdf (บรรทัด ASCII docNo=… caseNo=… verify=… validUntil=…)
//   GET  /api/verify/:code   (สาธารณะ)                  → 200 {result:'VALID'|'EXPIRED', docNo, applicantMasked, …} · {result:'TAMPERED'} · 404 {result:'NOT_FOUND'}
//   GET  /verify/:code       (หน้า สาธารณะ)              → verify-result/verify-doc-no/verify-applicant/verify-service/verify-issued/verify-expires/verify-signer
//   POST /api/test/documents/:docNo/tamper              (TEST_MODE) แก้ applicant ที่เก็บโดยไม่เซ็นใหม่ → {ok:true}
//   (unmask อยู่ที่ audit-admin.js ของ B10)
//
// สถานะใน cases (ตรงกับ seed ของ B02)
//   SUBMITTED  dept=แผนกแรกของเส้นทาง owner=NULL · IN_REVIEW dept=แผนกที่ถือ owner=ผู้รับ (SV-03 ขั้นโยธาก่อนรับ owner=NULL)
//   NEED_FIX   owner/dept/step เดิม · PENDING_APPROVAL dept=NULL owner=NULL (SV-03 step=3)
//   APPROVED   dept=แผนกแรก (ทะเบียน) owner=NULL issuer=ผู้ออกเอกสาร · COMPLETED/REJECTED dept=NULL owner=NULL closed_at
//   CANCELLED  (ประชาชนยกเลิก) dept เดิม → รับเรื่องที่ชนกันได้ 409 INVALID_STATE (A-62)
//   issuer_id: SV-02/03 = เจ้าหน้าที่ที่รับเรื่องขั้นแรก (ตั้งตอน claim จาก SUBMITTED) · SV-01 = ผู้ถือที่กดอนุมัติ (A-27)
//
// BUG_MODE
//   B07: approve ของบริการที่ผู้อนุมัติคือหัวหน้า ไม่ตรวจบทบาท (เจ้าหน้าที่อนุมัติ PENDING_APPROVAL ได้) · ปุ่มบนจอยังซ่อน
//   B08: claim ข้ามการตรวจว่ามีผู้ถือแล้ว → คนที่ 2 ได้ 200 และเป็นผู้ถือแทน (ไม่พึ่ง race)
//   B09: GET /api/officer/queue ใส่ idNo เลขเต็มในทุกแถว (บนจอยังใช้ idMasked)
//   B12: ตีกลับครั้งที่ 3 ได้ (ไม่ตรวจ RETURN_LIMIT) และ actions.return ยังเป็น true → ปุ่มยังแสดง
//
// ใช้จากหน้าเว็บ (B11 web/citizen.js · B12 web/staff.js): require('../server/routes/workflow')
//   caseDetail(user, caseRow, {baseUrl}) → ข้อมูลเดียวกับ GET /api/cases/:caseNo (ปิดบังเลขบัตรสำหรับเจ้าหน้าที่แล้ว)
//   allowedActions(user, caseRow)        → {claim, return, forward, approve, reject, issue, unmask, cancel, resubmit, download}
//   queueItems(user, filter) · approvalItems() · workloadOf(userId) · myCases(user) · verifyByCode(code) · verifyUrl(req, code)
//   stepLabel(caseRow) · validUntilFor(serviceId, issuedAt) · documentPdf(docNo, {baseUrl}) · caseByNo(caseNo)
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { db, nextSeq } = require('../db');
const config = require('../config');
const clock = require('../lib/clock');
const time = require('../lib/time');
const pii = require('../lib/pii');
const audit = require('../lib/audit');
const labels = require('../lib/labels');
const { bug } = require('../lib/bugs');
const { sendError, HttpError, wrap } = require('../lib/errors');
const { requireApi } = require('../lib/session');
const auth = require('./auth');
const files = require('./files');

const L = () => require('../../web/layout'); // eslint-disable-line global-require

// ---------------------------------------------------------------------------------------------
// ค่าคงที่ (DECISIONS §9 §10)
const MAX_WORKLOAD = 10; // BR-18 · A-19
const MAX_RETURNS = 2; // BR-19 · A-20
const MIN_REASON_CHARS = 10; // BR-19 · A-12 A-44 (นับหลังตัดช่องว่างหัวท้าย)
const QUEUE_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'APPROVED']; // A-34
const OFFICER_STAGE_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'NEED_FIX', 'APPROVED'];
const DEPTS = ['registry', 'works'];
const DEFAULT_ROUTE = { 'SV-01': ['registry'], 'SV-02': ['registry', 'head'], 'SV-03': ['registry', 'works', 'head'] };
const STAGE_TH = { registry: 'ฝ่ายทะเบียน', works: 'ฝ่ายโยธา', head: 'หัวหน้าฝ่าย' };
const DOC_VALIDITY = { 'SV-01': { days: 90 }, 'SV-02': { years: 1 }, 'SV-03': { years: 1 } }; // A-23
const VERIFY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const EVENT_TH = {
  CREATED: 'สร้างร่าง',
  QR_CREATED: 'สร้าง QR ชำระเงิน',
  PAID: 'ชำระเงินสำเร็จ · ส่งคำขอแล้ว',
  CLAIM: 'เจ้าหน้าที่รับเรื่อง',
  RETURN: 'ตีกลับให้แก้ไขเอกสาร',
  RESUBMIT: 'ผู้ยื่นส่งแก้ไขแล้ว',
  FORWARD: 'ส่งต่อ',
  APPROVE: 'อนุมัติ',
  REJECT: 'ไม่อนุมัติ',
  ISSUE: 'ออกเอกสารดิจิทัล',
  CANCEL: 'ผู้ยื่นยกเลิกคำขอ',
  AUTO_CANCEL: 'ยกเลิกอัตโนมัติ (เลยเวลาแก้ไข 168 ชั่วโมง)',
};

const str = (v) => (v == null ? '' : String(v));
const pad6 = (n) => String(n).padStart(6, '0');
const OK = Object.freeze({ ok: true });
const deny = (status, code) => ({ ok: false, status, code });

// ---------------------------------------------------------------------------------------------
// ตัวช่วยข้อมูล
const caseByNo = (no) => db.prepare('SELECT * FROM cases WHERE case_no = ?').get(str(no).trim());
const caseById = (id) => db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
const userById = (id) => (id == null ? null : db.prepare('SELECT id, username, name, role, dept FROM users WHERE id = ?').get(id));
const docOfCase = (caseId) => db.prepare('SELECT * FROM documents WHERE case_id = ? ORDER BY issued_at DESC, rowid DESC LIMIT 1').get(caseId);

function serviceRoute(serviceId) {
  try {
    const r = db.prepare('SELECT route FROM services WHERE id = ?').get(serviceId);
    const arr = r && r.route ? JSON.parse(r.route) : null;
    if (Array.isArray(arr) && arr.length) return arr.map(String);
  } catch { /* ค่าเริ่มต้น */ }
  return DEFAULT_ROUTE[serviceId] || ['registry'];
}

// ผู้มีอำนาจอนุมัติ/ไม่อนุมัติ (BR-21): เส้นทางมีขั้นหัวหน้า → head · ไม่มี (SV-01) → เจ้าหน้าที่ผู้ถือ
const approverRoleOf = (c) => (serviceRoute(c.service_id).includes('head') ? 'head' : 'officer');

// ตำแหน่งปัจจุบันในเส้นทาง (0-based)
function stageIndex(c) {
  const route = serviceRoute(c.service_id);
  if (c.step != null && Number(c.step) >= 1) return Math.min(Number(c.step) - 1, route.length - 1);
  if (c.status === 'PENDING_APPROVAL') { const i = route.indexOf('head'); return i >= 0 ? i : route.length - 1; }
  if (c.dept && route.indexOf(c.dept) >= 0) return route.indexOf(c.dept);
  return 0;
}

// แผนกเจ้าหน้าที่ที่เรื่องอยู่ตอนนี้ ('registry' | 'works' | null)
function currentDept(c) {
  if (c.dept && DEPTS.includes(c.dept)) return c.dept;
  if (!OFFICER_STAGE_STATUSES.includes(c.status)) return null;
  const route = serviceRoute(c.service_id);
  if (c.status === 'APPROVED') return DEPTS.includes(route[0]) ? route[0] : 'registry';
  const s = route[stageIndex(c)];
  return DEPTS.includes(s) ? s : null;
}

// ขั้นถัดไปของเส้นทาง (ส่งต่ออัตโนมัติ FR-15 · ผู้ใช้เลือกปลายทางไม่ได้) · ไม่มี → undefined
const nextStage = (c) => serviceRoute(c.service_id)[stageIndex(c) + 1];

// ป้ายขั้นตอน SV-03 (A-40) · บริการที่ไม่มี step → null
function stepLabel(c) {
  if (!c || c.step == null) return null;
  const route = serviceRoute(c.service_id);
  const n = Number(c.step);
  const stage = route[n - 1];
  if (!stage) return null;
  return `ขั้นตอน ${n}/${route.length} · ${STAGE_TH[stage] || stage}`;
}

// งานในมือ = IN_REVIEW ที่ตัวเองถือ (BR-18)
function workloadOf(userId) {
  return db.prepare("SELECT COUNT(*) AS n FROM cases WHERE owner_id = ? AND status = 'IN_REVIEW'").get(userId).n;
}

// เหตุผล ≥ 10 ตัวอักษรหลังตัดช่องว่างหัวท้าย (BR-19 · A-44)
const reasonOk = (reason) => Array.from(str(reason).trim()).length >= MIN_REASON_CHARS;

function addEvent(c, { event, from = null, to = null, user = null, actorName, step, dept, note = null, at }) {
  db.prepare(`INSERT INTO case_events (case_id, at, event, from_status, to_status, actor_id, actor_name, step, dept, note)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(c.id, at || clock.nowIso(), event, from, to, user ? user.id : null,
      actorName !== undefined ? actorName : (user ? user.name : null),
      step !== undefined ? step : (c.step ?? null), dept !== undefined ? dept : (c.dept ?? null), note);
}

// UPDATE แบบกันชน (version) · ไม่สำเร็จ = มีคนเปลี่ยนสถานะไปก่อน
function updateCase(c, fields) {
  const keys = Object.keys(fields);
  const sets = keys.map((k) => `${k} = @${k}`).join(', ');
  const info = db.prepare(`UPDATE cases SET ${sets}, version = version + 1, updated_at = @__now
                           WHERE id = @__id AND version = @__ver`)
    .run({ ...fields, __now: clock.nowIso(), __id: c.id, __ver: c.version });
  if (info.changes !== 1) throw new HttpError(409, 'INVALID_STATE');
  return caseById(c.id);
}

// ---------------------------------------------------------------------------------------------
// สิทธิ์และสถานะของแต่ละการกระทำ (BR-17..BR-22 · A-27 A-28) · คืน {ok} | {status, code}

// รับเรื่อง: สิทธิ์ (officer แผนกที่เรื่องอยู่) → ALREADY_CLAIMED → (WORKLOAD_LIMIT ตรวจแยก)
function checkClaim(user, c, { skipOwnerCheck = false } = {}) {
  if (!user || user.role !== 'officer') return deny(403, 'FORBIDDEN');
  const dept = currentDept(c);
  if (dept && dept !== user.dept) return deny(403, 'FORBIDDEN');
  if (c.status === 'SUBMITTED' || c.status === 'IN_REVIEW') {
    if (c.owner_id != null && !skipOwnerCheck) return deny(409, 'ALREADY_CLAIMED');
    return OK;
  }
  if (c.status === 'NEED_FIX' && c.owner_id != null) return deny(409, 'ALREADY_CLAIMED');
  return deny(409, 'INVALID_STATE');
}

// ผู้ถือเรื่อง (ตีกลับ/ส่งต่อ)
function checkHolder(user, c) {
  if (!user || user.role !== 'officer') return deny(403, 'FORBIDDEN');
  if (c.owner_id !== user.id) return deny(403, 'FORBIDDEN');
  if (c.status !== 'IN_REVIEW') return deny(409, 'INVALID_STATE');
  return OK;
}

const returnLimitReached = (c) => Number(c.return_count || 0) >= MAX_RETURNS && !bug('B12'); // B12: ตีกลับครั้งที่ 3 ได้

function checkReturn(user, c) {
  const h = checkHolder(user, c);
  if (!h.ok) return h;
  if (returnLimitReached(c)) return deny(409, 'RETURN_LIMIT');
  return OK;
}

function checkForward(user, c) {
  const h = checkHolder(user, c);
  if (!h.ok) return h;
  if (!nextStage(c)) return deny(409, 'INVALID_STATE'); // SV-01 ไม่มีขั้นถัดไป (เจ้าหน้าที่อนุมัติเอง)
  return OK;
}

// อนุมัติ/ไม่อนุมัติ: SV-01 ผู้ถือเรื่อง (IN_REVIEW) · SV-02/03 head (PENDING_APPROVAL)
function checkDecision(user, c, action, { forUi = false } = {}) {
  if (!user || !['officer', 'head'].includes(user.role)) return deny(403, 'FORBIDDEN');
  if (approverRoleOf(c) === 'head') {
    // B07: API อนุมัติไม่ตรวจบทบาท (เจ้าหน้าที่อนุมัติขั้นหัวหน้าได้) · หน้าจอไม่ได้รับผล (ปุ่มยังซ่อน)
    const skipRole = !forUi && action === 'approve' && bug('B07');
    if (user.role !== 'head' && !skipRole) return deny(403, 'FORBIDDEN');
    if (c.status !== 'PENDING_APPROVAL') return deny(409, 'INVALID_STATE');
    return OK;
  }
  if (user.role !== 'officer') return deny(403, 'FORBIDDEN'); // หัวหน้าไม่อนุมัติแทน SV-01
  if (c.status === 'IN_REVIEW') return c.owner_id === user.id ? OK : deny(403, 'FORBIDDEN');
  if (c.owner_id != null && c.owner_id !== user.id) return deny(403, 'FORBIDDEN');
  return deny(409, 'INVALID_STATE');
}

// ผู้ออกเอกสาร (A-27)
function issuerIdOf(c) {
  if (c.issuer_id != null) return c.issuer_id;
  const ap = userById(c.approved_by);
  return ap && ap.role === 'officer' ? ap.id : null;
}

function checkIssue(user, c) {
  if (!user || user.role !== 'officer') return deny(403, 'FORBIDDEN');
  if (issuerIdOf(c) !== user.id) return deny(403, 'FORBIDDEN');
  if (c.status !== 'APPROVED') return deny(409, 'INVALID_STATE');
  return OK;
}

// ประชาชนยกเลิก: เฉพาะ SUBMITTED ที่ยังไม่มีผู้รับ (BR-22)
function checkCancel(user, c) {
  if (!user || user.role !== 'citizen' || c.applicant_id !== user.id) return deny(404, 'NOT_FOUND');
  if (c.status === 'SUBMITTED' && c.owner_id == null) return OK;
  return deny(409, 'CANNOT_CANCEL');
}

// ส่งแก้ไข: NEED_FIX และยังไม่เลย 168 ชม. (BR-20)
function checkResubmit(user, c) {
  if (!user || user.role !== 'citizen' || c.applicant_id !== user.id) return deny(404, 'NOT_FOUND');
  if (c.status === 'NEED_FIX') return sla.isFixExpired(c) ? deny(409, 'FIX_WINDOW_EXPIRED') : OK;
  if (c.status === 'CANCELLED' && c.cancel_reason === 'AUTO_FIX_EXPIRED') return deny(409, 'FIX_WINDOW_EXPIRED');
  return deny(409, 'INVALID_STATE');
}

// ปุ่มที่หน้าเว็บควร render (CONTRACT §0.5 · §2.6 · §2.7) · ไม่ขึ้นกับ BUG_MODE ยกเว้น B12 (BUGS: ปุ่มตีกลับยังแสดง)
function allowedActions(user, c) {
  const a = {
    claim: false, return: false, forward: false, approve: false, reject: false, issue: false,
    unmask: false, cancel: false, resubmit: false, download: false,
  };
  if (!user || !c || !c.case_no) return a;
  if (user.role === 'officer' || user.role === 'head') {
    a.unmask = true;
    a.claim = checkClaim(user, c).ok;
    a.return = checkReturn(user, c).ok;
    a.forward = checkForward(user, c).ok;
    a.approve = checkDecision(user, c, 'approve', { forUi: true }).ok;
    a.reject = checkDecision(user, c, 'reject', { forUi: true }).ok;
    a.issue = checkIssue(user, c).ok;
  } else if (user.role === 'citizen' && c.applicant_id === user.id) {
    a.cancel = checkCancel(user, c).ok;
    a.resubmit = checkResubmit(user, c).ok;
    a.download = c.status === 'COMPLETED' && !!docOfCase(c.id);
  }
  return a;
}

// ---------------------------------------------------------------------------------------------
// เอกสารดิจิทัล (BR-23 · DECISIONS §10 · CONTRACT §3)

// วันสุดท้ายที่ใช้ได้ 'YYYY-MM-DD' · SV-01 ออก + 89 วัน · SV-02/03 วันครบรอบปีถัดไป − 1 วัน (29 ก.พ. → ใช้ 28 ก.พ. เป็นวันครบรอบ)
function validUntilFor(serviceId, issuedAt) {
  const d = time.bkkDate(issuedAt);
  const rule = DOC_VALIDITY[serviceId] || DOC_VALIDITY['SV-02'];
  if (rule.days) return time.addDays(d, rule.days - 1);
  const [y, m, day] = d.split('-').map(Number);
  const ny = y + rule.years;
  const dim = new Date(Date.UTC(ny, m, 0)).getUTCDate();
  const anniv = `${ny}-${time.pad(m)}-${time.pad(Math.min(day, dim))}`;
  return time.addDays(anniv, -1);
}

// หมดอายุตั้งแต่ 00:00 ของวันถัดจากวันสุดท้าย (A-43)
const isDocExpired = (validUntil, now = clock.now()) => time.bkkDate(now) > validUntil;

function signatureOf(d) {
  return crypto.createHmac('sha256', config.docSignKey)
    .update([d.doc_no, d.case_no, d.applicant_name, d.service_id, d.issued_at, d.valid_until, d.signer].join('|'))
    .digest('hex');
}

function signatureOk(d) {
  const a = Buffer.from(str(d.signature), 'utf8');
  const b = Buffer.from(signatureOf(d), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function newVerifyCode() {
  for (;;) {
    let s = '';
    for (let i = 0; i < 8; i += 1) s += VERIFY_ALPHABET[crypto.randomInt(VERIFY_ALPHABET.length)];
    if (!db.prepare('SELECT 1 FROM documents WHERE verify_code = ?').get(s)) return s;
  }
}

function baseUrlOf(req) {
  if (config.baseUrl) return config.baseUrl;
  if (!req) return '';
  const host = req.get && req.get('host');
  return host ? `${req.protocol}://${host}` : '';
}
const verifyUrl = (req, code) => `${typeof req === 'string' ? req : baseUrlOf(req)}/verify/${code}`;

// ผลตรวจ (A-43): ไม่พบ → NOT_FOUND · ลายเซ็นไม่ตรง (มาก่อนหมดอายุ) → TAMPERED · เลยวันสุดท้าย → EXPIRED · อื่น ๆ VALID
function verifyByCode(code, now = clock.now()) {
  const c = str(code).trim().toUpperCase();
  const d = /^[A-Z0-9]{1,32}$/.test(c) ? db.prepare('SELECT * FROM documents WHERE verify_code = ?').get(c) : null;
  if (!d) return { result: 'NOT_FOUND' };
  if (!signatureOk(d)) return { result: 'TAMPERED' };
  return {
    result: isDocExpired(d.valid_until, now) ? 'EXPIRED' : 'VALID',
    docNo: d.doc_no,
    applicantMasked: pii.maskName(d.applicant_name),
    serviceId: d.service_id,
    serviceName: labels.SERVICE_NAME[d.service_id] || d.service_id,
    issuedAt: d.issued_at,
    validUntil: d.valid_until,
    signer: d.signer,
  };
}

const VERIFY_TH = {
  VALID: 'เอกสารถูกต้อง', EXPIRED: 'เอกสารหมดอายุ', TAMPERED: 'ลายเซ็นไม่ถูกต้อง', NOT_FOUND: 'ไม่พบเอกสาร',
};

// PDF เอกสาร (สร้างเองแบบ sync · ฟอนต์มาตรฐาน Helvetica → ข้อความ ASCII · ข้อความไทยตรวจที่หน้า /verify ตาม A-63)
const pdfStr = (s) => String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');

function buildPdf({ title, lines, qrText }) {
  let content = '';
  for (const l of lines) {
    content += `BT /F1 ${l.size || 10} Tf ${l.x || 50} ${l.y} Td (${pdfStr(l.text)}) Tj ET\n`;
  }
  if (qrText) {
    const qr = QRCode.create(qrText, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const cell = 4;
    const x0 = 50;
    const y0 = 420;
    content += '0 g\n';
    for (let r = 0; r < n; r += 1) {
      for (let col = 0; col < n; col += 1) {
        if (qr.modules.get(r, col)) content += `${x0 + col * cell} ${y0 + (n - 1 - r) * cell} ${cell} ${cell} re\n`;
      }
    }
    content += 'f\n';
  }
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`,
    `<< /Title (${pdfStr(title)}) /Producer (egov-eservice simulated signature) >>`,
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function documentPdf(docNo, { baseUrl = '' } = {}) {
  const d = db.prepare('SELECT * FROM documents WHERE doc_no = ?').get(str(docNo));
  if (!d) return null;
  const signer = userById(d.signer_id);
  const url = `${baseUrl}/verify/${d.verify_code}`;
  const lines = [
    { y: 790, size: 16, text: 'e-Service Klang - Example Municipality (simulated agency)' },
    { y: 768, size: 12, text: `Digital document ${d.doc_no}` },
    // บรรทัด ASCII ที่ test อ่าน (CONTRACT §3) · ต้องอยู่ใน Tj เดียว
    { y: 740, size: 9, text: `docNo=${d.doc_no} caseNo=${d.case_no} verify=${d.verify_code} validUntil=${d.valid_until}` },
    { y: 722, size: 9, text: `service=${d.service_id} issuedAt=${d.issued_at} signer=${signer && signer.username ? signer.username : '-'}` },
    { y: 704, size: 9, text: `verifyUrl=${url}` },
    { y: 686, size: 7, text: `signature=HMAC-SHA256:${d.signature}` },
    { y: 660, size: 9, text: 'Applicant name, service name and signer (Thai) are shown on the verification page.' },
    { y: 646, size: 9, text: 'Scan the QR code below or open the verifyUrl to check this document.' },
    { y: 400, size: 8, text: 'Simulated digital signature for testing only (not a real CA / ETA signature).' },
  ];
  return { buffer: buildPdf({ title: d.doc_no, lines, qrText: url }), doc: d };
}

// ---------------------------------------------------------------------------------------------
// แปลงเป็นรูป API

// แถวคำขอ + ข้อมูลผู้ยื่น/ผู้ถือ (ใช้ร่วมคิว/รายการรออนุมัติ)
const LIST_SQL = `
  SELECT c.*, a.name AS applicant_name, a.id_masked AS applicant_id_masked, a.id_no_enc AS applicant_id_enc,
         o.username AS owner_username, o.name AS owner_name
  FROM cases c
  JOIN users a ON a.id = c.applicant_id
  LEFT JOIN users o ON o.id = c.owner_id`;

function listRow(user, r, ctx, { withClaim = false } = {}) {
  const lvl = sla.level(r, ctx);
  const item = {
    caseNo: r.case_no,
    serviceId: r.service_id,
    serviceName: labels.SERVICE_NAME[r.service_id] || r.service_id,
    applicantName: r.applicant_name,
    idMasked: r.applicant_id_masked || pii.maskId(''),
    status: r.status,
    statusText: labels.STATUS_TH[r.status] || r.status,
    step: r.service_id === 'SV-03' && r.step != null ? Number(r.step) : null,
    stepLabel: stepLabel(r),
    dept: r.dept || null,
    owner: r.owner_username || null,
    ownerName: r.owner_name || null,
    dueAt: r.due_at,
    slaLevel: lvl,
    slaLabel: sla.levelLabel(lvl),
    fee: r.fee,
  };
  if (withClaim) item.canClaim = checkClaim(user, r).ok;
  return item;
}

// คิวเจ้าหน้าที่ (FR-12 · BR-16 · A-34): SUBMITTED + IN_REVIEW + APPROVED ที่แผนกตัวเอง · head เห็นทุกแผนก (อ่านอย่างเดียว)
function queueItems(user, filter = 'all') {
  const f = ['all', 'unclaimed', 'mine'].includes(filter) ? filter : 'all';
  const where = [`c.case_no IS NOT NULL`, `c.status IN (${QUEUE_STATUSES.map(() => '?').join(',')})`];
  const params = [...QUEUE_STATUSES];
  if (user.role !== 'head') { where.push('c.dept = ?'); params.push(user.dept || '__none__'); }
  if (f === 'unclaimed') where.push("c.status IN ('SUBMITTED','IN_REVIEW') AND c.owner_id IS NULL");
  if (f === 'mine') { where.push("c.status = 'IN_REVIEW' AND c.owner_id = ?"); params.push(user.id); }
  const rows = db.prepare(`${LIST_SQL} WHERE ${where.join(' AND ')} ORDER BY c.due_at ASC, c.case_no ASC`).all(...params);
  const ctx = sla.context();
  return rows.map((r) => {
    const item = listRow(user, r, ctx, { withClaim: true });
    if (bug('B09')) item.idNo = pii.decrypt(r.applicant_id_enc); // บั๊ก B09: ส่งเลขบัตรเต็มใน API คิว
    return item;
  });
}

// รายการรออนุมัติของหัวหน้า (/head/approvals · BR-16)
function approvalItems() {
  const rows = db.prepare(`${LIST_SQL} WHERE c.case_no IS NOT NULL AND c.status = 'PENDING_APPROVAL'
                           ORDER BY c.due_at ASC, c.case_no ASC`).all();
  const ctx = sla.context();
  return rows.map((r) => listRow(null, r, ctx));
}

// คำขอของประชาชน (มีเลขแล้ว · เลขมาก → น้อย)
function myCases(user) {
  const rows = db.prepare(`SELECT * FROM cases WHERE applicant_id = ? AND case_no IS NOT NULL ORDER BY case_no DESC`).all(user.id);
  const ctx = sla.context();
  return rows.map((c) => {
    const lvl = sla.level(c, ctx);
    return {
      caseNo: c.case_no,
      serviceId: c.service_id,
      serviceName: labels.SERVICE_NAME[c.service_id] || c.service_id,
      status: c.status,
      statusText: labels.STATUS_TH[c.status] || c.status,
      dueAt: c.due_at,
      slaLevel: lvl,
      slaLabel: sla.levelLabel(lvl),
      fee: c.fee,
      paidAt: c.paid_at,
      closedAt: c.closed_at,
    };
  });
}

function timelineOf(c) {
  return db.prepare('SELECT * FROM case_events WHERE case_id = ? ORDER BY at ASC, id ASC').all(c.id).map((e) => ({
    at: e.at,
    event: e.event,
    eventText: EVENT_TH[e.event] || e.event,
    fromStatus: e.from_status,
    toStatus: e.to_status,
    actor: e.actor_name || null,
    step: e.step,
    dept: e.dept,
    note: e.note || '',
  }));
}

function returnsOf(c) {
  return db.prepare('SELECT * FROM case_returns WHERE case_id = ? ORDER BY seq ASC').all(c.id).map((r) => ({
    seq: r.seq, returnedAt: r.returned_at, reason: r.reason, resubmittedAt: r.resubmitted_at, pausedDays: r.paused_days,
  }));
}

// GET /api/cases/:caseNo (CONTRACT §6.7) · ประชาชนเจ้าของได้ idNo เต็ม · เจ้าหน้าที่/หัวหน้าได้ idMasked เท่านั้น (BR-24)
function caseDetail(user, c, { baseUrl = '' } = {}) {
  const applicant = db.prepare('SELECT name, id_no_enc, id_masked FROM users WHERE id = ?').get(c.applicant_id) || {};
  const owner = userById(c.owner_id);
  const issuer = userById(issuerIdOf(c));
  const doc = docOfCase(c.id);
  const lvl = sla.level(c);
  const returns = returnsOf(c);
  const lastReturn = returns.length ? returns[returns.length - 1] : null;
  const out = {
    caseNo: c.case_no,
    serviceId: c.service_id,
    serviceName: labels.SERVICE_NAME[c.service_id] || c.service_id,
    status: c.status,
    statusText: labels.STATUS_TH[c.status] || c.status,
    step: c.service_id === 'SV-03' && c.step != null ? Number(c.step) : null,
    stepLabel: stepLabel(c),
    fee: c.fee,
    feeText: time.money(c.fee),
    qty: c.qty,
    areaSqm: c.area_sqm,
    paidAt: c.paid_at,
    receiptNo: c.receipt_no,
    dueAt: c.due_at,
    slaLevel: lvl,
    slaLabel: sla.levelLabel(lvl),
    owner: owner ? owner.username : null,
    ownerName: owner ? owner.name : null,
    issuer: issuer ? issuer.username : null,
    returnCount: Number(c.return_count || 0),
    closedAt: ['COMPLETED', 'REJECTED'].includes(c.status) ? c.closed_at : null,
    applicantName: applicant.name || null,
  };
  if (user && user.role === 'citizen' && c.applicant_id === user.id) {
    const idNo = applicant.id_no_enc ? pii.decrypt(applicant.id_no_enc) : null;
    out.idNo = idNo;
    out.idFormatted = idNo ? pii.formatId(idNo) : null;
  } else {
    out.idMasked = applicant.id_masked || pii.maskId('');
  }
  Object.assign(out, {
    fixDeadline: c.status === 'NEED_FIX' ? sla.fixDeadlineOf(c) : null,
    returnReason: c.status === 'NEED_FIX' && lastReturn ? lastReturn.reason : null,
    returns,
    rejectReason: c.status === 'REJECTED' ? c.reject_reason : null,
    cancelledAt: c.status === 'CANCELLED' ? c.cancelled_at : null,
    cancelReason: c.status === 'CANCELLED' ? c.cancel_reason : null,
    noRefund: ['REJECTED', 'CANCELLED'].includes(c.status),
    noRefundNote: ['REJECTED', 'CANCELLED'].includes(c.status) ? 'ค่าธรรมเนียมที่ชำระแล้วไม่คืน' : null,
    docNo: doc ? doc.doc_no : null,
    verifyCode: doc ? doc.verify_code : null,
    verifyUrl: doc ? verifyUrl(baseUrl, doc.verify_code) : null,
    validUntil: doc ? doc.valid_until : null,
    pdfUrl: doc ? `/api/documents/${doc.doc_no}/pdf` : null,
    timeline: timelineOf(c),
    actions: allowedActions(user, c),
  });
  if (user && user.role === 'officer') out.workload = workloadOf(user.id);
  return out;
}

// ---------------------------------------------------------------------------------------------
const router = express.Router();
const staff = requireApi('officer', 'head');
const loadCase = (no) => {
  const c = caseByNo(no);
  if (!c) throw new HttpError(404, 'NOT_FOUND');
  return c;
};
const must = (r) => { if (!r.ok) throw new HttpError(r.status, r.code); };
const immediate = (fn) => db.transaction(fn).immediate();

// ===== คิว / รออนุมัติ / แจ้งเตือน =====
router.get('/api/officer/queue', staff, (req, res) => {
  const filter = str(req.query.filter || 'all');
  const items = queueItems(req.user, filter);
  res.json({
    filter: ['all', 'unclaimed', 'mine'].includes(filter) ? filter : 'all',
    count: items.length,
    workload: req.user.role === 'officer' ? workloadOf(req.user.id) : null,
    items,
  });
});

router.get('/api/head/approvals', requireApi('head'), (req, res) => {
  const items = approvalItems();
  res.json({ count: items.length, items });
});

router.get('/api/notifications', staff, (req, res) => {
  const items = sla.listNotifications(req.user.id);
  res.json({ count: items.length, items });
});

// ===== รับเรื่อง (BR-17 BR-18 · B08) =====
router.post('/api/officer/cases/:caseNo/claim', staff, wrap((req, res) => {
  const user = req.user;
  const out = immediate(() => {
    const c = loadCase(req.params.caseNo);
    // B08: ข้ามการตรวจว่ามีผู้ถือแล้ว → คนที่ 2 ได้ 200 และกลายเป็นผู้ถือแทน
    must(checkClaim(user, c, { skipOwnerCheck: bug('B08') }));
    if (workloadOf(user.id) >= MAX_WORKLOAD) throw new HttpError(409, 'WORKLOAD_LIMIT');
    const fields = { status: 'IN_REVIEW', owner_id: user.id, dept: currentDept(c) || user.dept };
    // ผู้ออกเอกสาร SV-02/03 = เจ้าหน้าที่ที่รับเรื่องขั้นแรก (A-27) · SV-01 ตั้งตอนอนุมัติ
    if (c.status === 'SUBMITTED') fields.issuer_id = user.id;
    const u = updateCase(c, fields);
    addEvent(u, { event: 'CLAIM', from: c.status, to: 'IN_REVIEW', user });
    audit.log({ user, event: 'CLAIM', caseNo: c.case_no, fromStatus: c.status, toStatus: 'IN_REVIEW' });
    return { caseNo: c.case_no, status: 'IN_REVIEW', owner: user.username, ownerName: user.name, workload: workloadOf(user.id) };
  });
  res.json(out);
}));

// ===== ตีกลับ (BR-19 · B12) =====
router.post('/api/officer/cases/:caseNo/return', staff, wrap((req, res) => {
  const user = req.user;
  const reason = str(req.body && req.body.reason).trim();
  const out = immediate(() => {
    const c = loadCase(req.params.caseNo);
    must(checkReturn(user, c));
    if (!reasonOk(reason)) throw new HttpError(400, 'REASON_TOO_SHORT');
    const now = clock.nowIso();
    const seq = Number(c.return_count || 0) + 1;
    const fixDeadline = sla.fixDeadlineFor(now);
    const u = updateCase(c, { status: 'NEED_FIX', return_count: seq, returned_at: now, fix_deadline: fixDeadline });
    db.prepare(`INSERT INTO case_returns (case_id, seq, returned_at, returned_by, reason, resubmitted_at, paused_days)
                VALUES (?, ?, ?, ?, ?, NULL, NULL)`).run(c.id, seq, now, user.id, reason);
    addEvent(u, { event: 'RETURN', from: 'IN_REVIEW', to: 'NEED_FIX', user, note: reason });
    audit.log({ user, event: 'RETURN', caseNo: c.case_no, fromStatus: 'IN_REVIEW', toStatus: 'NEED_FIX', detail: reason });
    return { caseNo: c.case_no, status: 'NEED_FIX', returnCount: seq, fixDeadline, workload: workloadOf(user.id) };
  });
  res.json(out);
}));

// ===== ส่งต่อ (FR-15 · BR-21) =====
router.post('/api/officer/cases/:caseNo/forward', staff, wrap((req, res) => {
  const user = req.user;
  const note = str(req.body && req.body.note).trim().slice(0, 1000);
  const out = immediate(() => {
    const c = loadCase(req.params.caseNo);
    must(checkForward(user, c));
    const route = serviceRoute(c.service_id);
    const next = nextStage(c);
    const nextIdx = route.indexOf(next, stageIndex(c) + 1);
    const step = c.service_id === 'SV-03' || c.step != null ? nextIdx + 1 : null;
    let u;
    let result;
    if (next === 'head') {
      u = updateCase(c, { status: 'PENDING_APPROVAL', owner_id: null, dept: null, step });
      result = { status: 'PENDING_APPROVAL' };
      if (step != null) result.step = step;
    } else {
      u = updateCase(c, { status: 'IN_REVIEW', owner_id: null, dept: next, step });
      result = { status: 'IN_REVIEW', step };
    }
    addEvent(u, {
      event: 'FORWARD', from: 'IN_REVIEW', to: u.status, user, step, dept: next === 'head' ? null : next,
      note: note || `ส่งต่อ${STAGE_TH[next] || next}`,
    });
    audit.log({ user, event: 'FORWARD', caseNo: c.case_no, fromStatus: 'IN_REVIEW', toStatus: u.status, detail: note });
    return { caseNo: c.case_no, ...result, stepLabel: stepLabel(u), workload: workloadOf(user.id) };
  });
  res.json(out);
}));

// ===== อนุมัติ (BR-21 · B07) =====
router.post('/api/cases/:caseNo/approve', staff, wrap((req, res) => {
  const user = req.user;
  const out = immediate(() => {
    const c = loadCase(req.params.caseNo);
    must(checkDecision(user, c, 'approve'));
    const now = clock.nowIso();
    const route = serviceRoute(c.service_id);
    const fields = {
      status: 'APPROVED', approved_at: now, approved_by: user.id, owner_id: null,
      dept: DEPTS.includes(route[0]) ? route[0] : 'registry', // รอออกเอกสารที่ทะเบียน (A-34 แถว APPROVED data-owner ว่าง)
    };
    if (approverRoleOf(c) === 'officer') fields.issuer_id = user.id; // SV-01 ผู้ออกเอกสาร = ผู้ถือที่อนุมัติ (A-27)
    const u = updateCase(c, fields);
    addEvent(u, { event: 'APPROVE', from: c.status, to: 'APPROVED', user, dept: null });
    audit.log({ user, event: 'APPROVE', caseNo: c.case_no, fromStatus: c.status, toStatus: 'APPROVED' });
    const res2 = { caseNo: c.case_no, status: 'APPROVED', approvedAt: now };
    if (user.role === 'officer') res2.workload = workloadOf(user.id);
    return res2;
  });
  res.json(out);
}));

// ===== ไม่อนุมัติ (BR-19 BR-21) =====
router.post('/api/cases/:caseNo/reject', staff, wrap((req, res) => {
  const user = req.user;
  const reason = str(req.body && req.body.reason).trim();
  const out = immediate(() => {
    const c = loadCase(req.params.caseNo);
    must(checkDecision(user, c, 'reject'));
    if (!reasonOk(reason)) throw new HttpError(400, 'REASON_TOO_SHORT');
    const now = clock.nowIso();
    const u = updateCase(c, { status: 'REJECTED', closed_at: now, reject_reason: reason, owner_id: null, dept: null });
    addEvent(u, { event: 'REJECT', from: c.status, to: 'REJECTED', user, dept: null, note: reason });
    audit.log({ user, event: 'REJECT', caseNo: c.case_no, fromStatus: c.status, toStatus: 'REJECTED', detail: reason });
    const r = { caseNo: c.case_no, status: 'REJECTED', closedAt: now };
    if (user.role === 'officer') r.workload = workloadOf(user.id);
    return r;
  });
  res.json(out);
}));

// ===== ออกเอกสาร (BR-23 · A-27 A-48) =====
router.post('/api/officer/cases/:caseNo/issue', staff, wrap((req, res) => {
  const user = req.user;
  const base = baseUrlOf(req);
  const out = immediate(() => {
    const c = loadCase(req.params.caseNo);
    must(checkIssue(user, c));
    const now = clock.nowIso();
    const be = time.buddhistYear(now);
    const applicant = db.prepare('SELECT name FROM users WHERE id = ?').get(c.applicant_id);
    const signerUser = userById(c.approved_by) || user; // ผู้ลงนาม = ผู้อนุมัติ (DECISIONS §10)
    const d = {
      doc_no: `DOC-${be}-${pad6(nextSeq(`doc:${be}`))}`,
      case_no: c.case_no,
      applicant_name: applicant ? applicant.name : '',
      service_id: c.service_id,
      issued_at: now,
      valid_until: validUntilFor(c.service_id, now),
      signer: signerUser.name,
    };
    d.verify_code = newVerifyCode();
    d.signature = signatureOf(d);
    const u = updateCase(c, { status: 'COMPLETED', closed_at: now, owner_id: null, dept: null });
    db.prepare(`INSERT INTO documents (doc_no, case_id, case_no, verify_code, applicant_name, service_id, issued_at,
                  valid_until, signer, signer_id, signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(d.doc_no, c.id, d.case_no, d.verify_code, d.applicant_name, d.service_id, d.issued_at, d.valid_until,
        d.signer, signerUser.id, d.signature);
    addEvent(u, { event: 'ISSUE', from: 'APPROVED', to: 'COMPLETED', user, dept: 'registry', note: d.doc_no });
    audit.log({ user, event: 'ISSUE', caseNo: c.case_no, fromStatus: 'APPROVED', toStatus: 'COMPLETED', detail: d.doc_no });
    return {
      caseNo: c.case_no, status: 'COMPLETED', closedAt: now, docNo: d.doc_no, verifyCode: d.verify_code,
      validUntil: d.valid_until, verifyUrl: verifyUrl(base, d.verify_code), pdfUrl: `/api/documents/${d.doc_no}/pdf`,
    };
  });
  res.json(out);
}));

// ===== ประชาชน: รายการ / รายละเอียด / ยกเลิก / ส่งแก้ไข =====
router.get('/api/cases', requireApi('citizen'), (req, res) => {
  res.json({ items: myCases(req.user) });
});

router.get('/api/cases/:caseNo', requireApi('citizen', 'officer', 'head'), (req, res) => {
  // ตัวกันกลางของ B03 ตรวจเจ้าของ (และบั๊ก B06) แล้วใส่ req.caseRow ให้ประชาชน · ใช้ canViewCase ซ้ำสำหรับบทบาทอื่น
  const c = req.caseRow || caseByNo(req.params.caseNo);
  const r = auth.canViewCase(req.user, c);
  if (!r.ok) return sendError(res, r.status, r.code);
  res.set('Cache-Control', 'no-store');
  return res.json(caseDetail(req.user, c, { baseUrl: baseUrlOf(req) }));
});

router.post('/api/cases/:caseNo/cancel', requireApi('citizen'), wrap((req, res) => {
  const user = req.user;
  const out = immediate(() => {
    const c = caseByNo(req.params.caseNo);
    if (!c || c.applicant_id !== user.id) throw new HttpError(404, 'NOT_FOUND');
    must(checkCancel(user, c));
    const now = clock.nowIso();
    // dept คงเดิม → รับเรื่องที่ชนกันได้ 409 INVALID_STATE (A-62)
    const u = updateCase(c, { status: 'CANCELLED', cancelled_at: now, cancel_reason: 'CITIZEN' });
    addEvent(u, { event: 'CANCEL', from: 'SUBMITTED', to: 'CANCELLED', user, note: 'ค่าธรรมเนียมที่ชำระแล้วไม่คืน' });
    return { caseNo: c.case_no, status: 'CANCELLED', cancelledAt: now };
  });
  res.json(out);
}));

router.post('/api/cases/:caseNo/resubmit', requireApi('citizen'), files.parseUpload, wrap((req, res) => {
  const user = req.user;
  const out = immediate(() => {
    const c = caseByNo(req.params.caseNo);
    if (!c || c.applicant_id !== user.id) throw new HttpError(404, 'NOT_FOUND');
    must(checkResubmit(user, c));
    const now = clock.nowIso();
    // ไฟล์ใหม่ไม่บังคับ (A-29) · ตรวจขนาด/ชนิด/จำนวนแบบเดียวกับตอนยื่น (B05) · ผิด → ยกเลิกทั้ง transaction
    let added = [];
    const upl = (req.files || []).filter(Boolean);
    if (upl.length) added = files.storeFiles(c, upl, user, (req.body && req.body.docKey) || 'extra');
    // ขยายกำหนดเสร็จตามวันทำการที่หยุดนับ (BR-13 · B04 อยู่ใน sla.applyResubmit)
    const r = sla.applyResubmit(c, now);
    const fresh = caseById(c.id);
    // คืนผู้ถือเดิมในขั้นเดิมโดยอัตโนมัติ ไม่ตรวจเพดาน 10 งาน (A-19 A-29)
    const u = updateCase(fresh, { status: 'IN_REVIEW', fix_deadline: null });
    addEvent(u, {
      event: 'RESUBMIT', from: 'NEED_FIX', to: 'IN_REVIEW', user,
      note: added.length ? `แนบไฟล์ใหม่ ${added.length} ไฟล์` : null,
    });
    const owner = userById(u.owner_id);
    return {
      caseNo: c.case_no, status: 'IN_REVIEW', dueAt: u.due_at, prevDueAt: r.prevDueAt, pausedDays: r.pausedDays,
      owner: owner ? owner.username : null, files: added,
    };
  });
  res.json(out);
}));

// ===== เอกสาร PDF / ตรวจเอกสาร =====
router.get('/api/documents/:docNo/pdf', requireApi('citizen', 'officer', 'head'), (req, res) => {
  const d = db.prepare('SELECT * FROM documents WHERE doc_no = ?').get(str(req.params.docNo));
  if (!d) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบเอกสาร' });
  if (req.user.role === 'citizen') {
    const c = caseById(d.case_id);
    if (!c || c.applicant_id !== req.user.id) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบเอกสาร' });
  }
  const pdf = documentPdf(d.doc_no, { baseUrl: baseUrlOf(req) });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${d.doc_no}.pdf"`);
  res.set('Cache-Control', 'no-store');
  return res.send(pdf.buffer);
});

router.get('/api/verify/:code', (req, res) => {
  const v = verifyByCode(req.params.code);
  res.set('Cache-Control', 'no-store');
  return res.status(v.result === 'NOT_FOUND' ? 404 : 200).json(v);
});

// หน้า /verify/:code (ไม่ต้องล็อกอิน · CONTRACT §2.13) · TAMPERED/NOT_FOUND แสดงเฉพาะ verify-result
router.get('/verify/:code', (req, res) => {
  const layout = L();
  const v = verifyByCode(req.params.code);
  const resultClass = v.result === 'VALID' ? 'msg msg-success' : 'msg msg-error';
  let body = `<h1>ตรวจสอบเอกสารดิจิทัล</h1>
<p>รหัสตรวจสอบ: <code>${layout.esc(str(req.params.code).toUpperCase().slice(0, 32))}</code></p>
<p data-testid="verify-result" data-result="${v.result}" class="${resultClass}">${VERIFY_TH[v.result]}</p>`;
  if (v.result === 'VALID' || v.result === 'EXPIRED') {
    body += `
<section class="card" aria-labelledby="verify-detail-h">
<h2 id="verify-detail-h">รายละเอียดเอกสาร</h2>
<dl>
  <dt>เลขเอกสาร</dt><dd data-testid="verify-doc-no">${layout.esc(v.docNo)}</dd>
  <dt>ผู้ยื่น</dt><dd data-testid="verify-applicant">${layout.esc(v.applicantMasked)}</dd>
  <dt>บริการ</dt><dd data-testid="verify-service">${layout.esc(`${v.serviceId} ${v.serviceName}`)}</dd>
  <dt>วันที่ออก</dt><dd>${layout.timeEl(v.issuedAt, 'verify-issued')}</dd>
  <dt>ใช้ได้ถึง</dt><dd>${layout.timeEl(v.validUntil, 'verify-expires', { dateOnly: true })}</dd>
  <dt>ผู้ลงนาม</dt><dd data-testid="verify-signer">${layout.esc(v.signer)}</dd>
</dl>
<p>ลายเซ็นดิจิทัลจำลอง (HMAC-SHA256) ใช้เพื่อการทดสอบเท่านั้น</p>
</section>`;
  }
  res.set('Cache-Control', 'no-store');
  return layout.sendPage(req, res, {
    status: v.result === 'NOT_FOUND' ? 404 : 200,
    title: 'ตรวจสอบเอกสาร',
    body,
  });
});

// ===== test hook (app.js กัน /api/test/* ด้วย TEST_MODE แล้ว) =====
router.post('/api/test/documents/:docNo/tamper', (req, res) => {
  const d = db.prepare('SELECT * FROM documents WHERE doc_no = ?').get(str(req.params.docNo));
  if (!d) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบเอกสาร' });
  // แก้ข้อมูลที่เก็บโดยไม่คำนวณลายเซ็นใหม่ (CONTRACT §3) · เรียกซ้ำยังไม่ตรงเสมอ
  db.prepare('UPDATE documents SET applicant_name = ? WHERE doc_no = ?').run(`${d.applicant_name} (แก้ไข)`, d.doc_no);
  return res.json({ ok: true });
});

module.exports = {
  router,
  // ให้หน้าเว็บ (B11/B12) ใช้ซ้ำ
  caseByNo, caseDetail, allowedActions, queueItems, approvalItems, myCases, workloadOf, timelineOf,
  stepLabel, currentDept, nextStage, approverRoleOf, serviceRoute,
  verifyByCode, verifyUrl, baseUrlOf, validUntilFor, isDocExpired, signatureOf, signatureOk, documentPdf, buildPdf,
  checkClaim, checkReturn, checkForward, checkDecision, checkIssue, checkCancel, checkResubmit,
  MAX_WORKLOAD, MAX_RETURNS, MIN_REASON_CHARS, VERIFY_TH, EVENT_TH,
};
