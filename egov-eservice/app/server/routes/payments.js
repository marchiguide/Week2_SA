'use strict';
// B06 · ร่างคำขอ + ชำระเงิน PromptPay QR (จำลอง) + ออกเลขคำขอ/ใบเสร็จ
//
// อ้างอิง: REQUIREMENTS BR-09 BR-10 BR-11 · CONTRACT §2.5 §5 §6.2 §8 · DECISIONS §6 §7 §18 (A-42) · BUGS B05
//
// API (CONTRACT §6.2 · §8)
//   POST   /api/drafts                    citizen  {"serviceId","qty"?,"areaSqm"?} → 201 {"draftId","fee"}
//   GET    /api/drafts                    citizen  → {"items":[{draftId,serviceId,status,fee}]} (เฉพาะที่ยังไม่มีเลขคำขอ)
//   GET    /api/drafts/:id                citizen  → รายละเอียดร่าง + files + missing + payment ล่าสุด (ของคนอื่น/ไม่มี → 404)
//   PUT    /api/drafts/:id  (PATCH ด้วย)  citizen  แก้ qty/areaSqm ได้เฉพาะ DRAFT (ยอดยังไม่ล็อก)
//   DELETE /api/drafts/:id                citizen  DRAFT/PENDING_PAYMENT ที่ยังไม่ชำระ → 204 (ref ชำระของร่างนั้นกลายเป็น 404) · ชำระแล้ว → 409
//   POST   /api/drafts/:id/payment        citizen  → 201 {"ref","amount","qrCreatedAt","qrExpiresAt",...} · เอกสารไม่ครบ → 409 MISSING_DOCS
//   GET    /api/payments/:ref             citizen เจ้าของ → {"ref","amount","status","qrCreatedAt","qrExpiresAt","caseNo","receiptNo",...}
//   GET    /api/payments/:ref/qr.png      citizen เจ้าของ → รูป QR จำลอง (สำหรับ qr-image)
//   POST   /api/test/payments/:ref/pay    (TEST_MODE) {"amount"} = ธนาคารจำลองยิง callback
//
// กฎ
//   BR-09 เลข EG-<พ.ศ.>-<6 หลัก> ออกตอนชำระสำเร็จ · ปี พ.ศ. ของ "เวลาชำระ" (ตัวนับ case:<พ.ศ.> แยกปี → เริ่ม 000001 ทุกปี)
//         ใบเสร็จ RC-<พ.ศ.>-<6 หลัก> (ตัวนับ receipt:<พ.ศ.>) · ออกเลขใน transaction เดียวกับการเปลี่ยนสถานะ → ชำระพร้อมกันไม่ซ้ำ
//   BR-10 QR ใช้ได้ถ้า (เวลาชำระ − เวลาสร้าง) < 15:00 นาที · ≥ 15:00 → 410 QR_EXPIRED
//         B05 (BUG_MODE): ใช้ ≤ แทน < → อายุ 15:00 พอดียังจ่ายได้ (15:01 ยัง 410)
//   BR-11 ยอดถูกล็อกตอนเข้า PENDING_PAYMENT (cases.fee + fee_locked_at) · QR ใหม่ของคำขอเดิมใช้ยอดที่ล็อก
//         ยอดต้องเท่าพอดี ไม่เช่นนั้น 422 AMOUNT_MISMATCH · callback ซ้ำ ref เดิม → 200 duplicate:true เลขเดิม ไม่ออกเลขใหม่
//   สร้าง QR ใหม่ → ref เดิมที่ยังรอชำระถูกยกเลิก (VOID · แสดงเป็น EXPIRED · จ่ายแล้วได้ 410) กันจ่ายซ้อน 2 ref
//   กำหนดเสร็จ (BR-12) คำนวณครั้งเดียวตอนชำระ ด้วย server/domain/sla.js (B07) · ถ้ายังไม่มีใช้ตัวคำนวณสำรองในไฟล์นี้
const express = require('express');
const { db, nextSeq } = require('../db');
const clock = require('../lib/clock');
const time = require('../lib/time');
const labels = require('../lib/labels');
const { bug } = require('../lib/bugs');
const { sendError, HttpError, wrap } = require('../lib/errors');
const { requireApi } = require('../lib/session');
const fees = require('../domain/fees');
const files = require('./files');

const QR_TTL_MS = 15 * 60 * 1000; // 15:00 นาที (BR-10 · A-15)
const EDITABLE = ['DRAFT', 'PENDING_PAYMENT'];

const pad6 = (n) => String(n).padStart(6, '0');
const pad4 = (n) => String(n).padStart(4, '0');

// ---------------------------------------------------------------------------------------------
// BR-10 อายุ QR
function ageMs(p, nowMs) {
  return nowMs - time.parseIso(p.qr_created_at).getTime();
}
function isExpired(p, nowMs) {
  const age = ageMs(p, nowMs);
  // B05: ใช้ `>` (อายุ 15:00 พอดียังจ่ายได้) แทน `>=`
  return bug('B05') ? age > QR_TTL_MS : age >= QR_TTL_MS;
}

// สถานะที่แสดงต่อภายนอก: PENDING / PAID / EXPIRED (VOID = ถูกแทนด้วย QR ใหม่ → EXPIRED)
function publicStatus(p, nowMs = clock.nowMs()) {
  if (p.status === 'PAID') return 'PAID';
  if (p.status === 'VOID' || p.status === 'EXPIRED') return 'EXPIRED';
  return isExpired(p, nowMs) ? 'EXPIRED' : 'PENDING';
}

// ---------------------------------------------------------------------------------------------
// BR-12 กำหนดเสร็จ · ใช้ของ B07 ถ้ามี (ชื่อฟังก์ชันที่รองรับด้านล่าง) ไม่เช่นนั้นใช้ตัวสำรอง
function slaModule() {
  try {
    // eslint-disable-next-line global-require
    return require('../domain/sla');
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && /domain[\\/]sla/.test(String(e.message))) return null;
    throw e;
  }
}

function holidaySet() {
  try {
    return new Set(db.prepare('SELECT date FROM holidays').all().map((r) => r.date));
  } catch {
    return new Set();
  }
}

// ตัวสำรอง (ตรง BR-12): D0 = วันชำระถ้าเป็นวันทำการและก่อน 16:30:00 ไม่เช่นนั้นวันทำการถัดไป · กำหนด = วันทำการที่ N หลัง D0 เวลา 16:30
// B03 (ของ B07) ถูกเคารพด้วย: เปิดบั๊กแล้วข้ามแค่เสาร์-อาทิตย์
function fallbackDueAt(paidAtIso, slaDays) {
  const hol = bug('B03') ? new Set() : holidaySet();
  const isWork = (d) => { const w = time.dayOfWeek(d); return w !== 0 && w !== 6 && !hol.has(d); };
  const p = time.bkkParts(paidAtIso);
  let d = time.bkkDate(paidAtIso);
  const beforeCutoff = p.hh * 3600 + p.mm * 60 + p.ss < 16 * 3600 + 30 * 60;
  if (!(isWork(d) && beforeCutoff)) {
    do { d = time.addDays(d, 1); } while (!isWork(d));
  }
  for (let i = 0; i < slaDays; i += 1) {
    do { d = time.addDays(d, 1); } while (!isWork(d));
  }
  return `${d}T16:30:00+07:00`;
}

function computeDueAt(paidAtIso, svc) {
  const slaDays = Number(svc.sla_days);
  const mod = slaModule();
  // B07: dueAtForPayment(paidAt, slaDays) ใช้ตารางวันหยุด ณ ตอนนี้ (A-42) และเคารพ B03
  if (mod && typeof mod.dueAtForPayment === 'function') return mod.dueAtForPayment(paidAtIso, slaDays);
  if (mod && typeof mod.computeDueAt === 'function' && typeof mod.loadHolidays === 'function') {
    return mod.computeDueAt(paidAtIso, slaDays, mod.loadHolidays());
  }
  return fallbackDueAt(paidAtIso, slaDays);
}

// ---------------------------------------------------------------------------------------------
// ตัวช่วยข้อมูล
function serviceRow(id) {
  return db.prepare('SELECT * FROM services WHERE id = ?').get(String(id || ''));
}

function serviceRoute(svc) {
  try {
    const arr = JSON.parse(svc.route);
    if (Array.isArray(arr) && arr.length) return arr.map(String);
  } catch { /* ค่าเริ่มต้น */ }
  return ['registry'];
}

function ownDraft(req) {
  const c = db.prepare('SELECT * FROM cases WHERE draft_id = ?').get(String(req.params.id));
  return c && c.applicant_id === req.user.id ? c : null;
}

const latestPayment = (caseId) => db.prepare(
  'SELECT * FROM payments WHERE case_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
).get(caseId);

function paymentToApi(p, c, nowMs = clock.nowMs()) {
  const status = publicStatus(p, nowMs);
  const paid = status === 'PAID';
  return {
    ref: p.ref,
    amount: p.amount,
    amountText: time.money(p.amount),
    status,
    statusText: { PENDING: 'รอชำระ', PAID: 'ชำระแล้ว', EXPIRED: 'QR หมดอายุ' }[status],
    qrCreatedAt: p.qr_created_at,
    qrExpiresAt: p.qr_expires_at,
    qrExpiresText: `หมดอายุ ${time.thaiDateTime(p.qr_expires_at)}`,
    qrPayload: `PROMPTPAY-SIM|${p.ref}|${p.amount}`,
    paidAt: paid ? p.paid_at : null,
    caseNo: paid && c ? c.case_no : null,
    receiptNo: paid && c ? c.receipt_no : null,
    draftId: c ? c.draft_id : null,
  };
}

function draftToApi(c, { detail = false } = {}) {
  const base = { draftId: c.draft_id, serviceId: c.service_id, status: c.status, fee: c.fee };
  if (!detail) return base;
  const p = latestPayment(c.id);
  const missing = files.missingDocs(c);
  return {
    ...base,
    serviceName: labels.SERVICE_NAME ? labels.SERVICE_NAME[c.service_id] : undefined,
    statusText: labels.STATUS_TH ? labels.STATUS_TH[c.status] : undefined,
    qty: c.qty,
    areaSqm: c.area_sqm,
    feeText: time.money(c.fee),
    feeLocked: !!c.fee_locked_at,
    feeLockedAt: c.fee_locked_at,
    caseNo: c.case_no,
    receiptNo: c.receipt_no,
    paidAt: c.paid_at,
    dueAt: c.due_at,
    files: files.listFiles(c.id),
    missing,
    missingMessage: missing.length ? `ยังขาดเอกสาร: ${missing.join(', ')}` : null,
    payment: p ? paymentToApi(p, c) : null,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  };
}

// คืน { qty, areaSqm, fee } ตามบริการ (ค่าที่ไม่ใช้กับบริการนั้นเป็น null) · ผิด → HttpError 400 ตาม CONTRACT §5
function priceInput(svc, body) {
  const input = { qty: body.qty, areaSqm: body.areaSqm };
  if (svc.id === 'SV-01' && (input.qty === undefined || input.qty === null || input.qty === '')) input.qty = 1; // A-56
  const r = fees.computeFee(svc, input);
  if (!r.ok) throw new HttpError(r.status || 400, r.code, { message: r.message });
  return {
    qty: svc.id === 'SV-01' ? r.qty : null,
    areaSqm: svc.id === 'SV-03' ? r.areaSqm : null,
    fee: r.fee,
  };
}

// ---------------------------------------------------------------------------------------------
// ร่าง
function createDraft(user, body) {
  const svc = serviceRow(body.serviceId);
  if (!svc) throw new HttpError(404, 'NOT_FOUND');
  const v = priceInput(svc, body);
  const now = clock.nowIso();
  return db.transaction(() => {
    const draftId = `DR-${pad4(nextSeq('draft'))}`;
    const info = db.prepare(`INSERT INTO cases (draft_id, case_no, service_id, applicant_id, status, qty, area_sqm, fee,
        fee_locked_at, return_count, version, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'DRAFT', ?, ?, ?, NULL, 0, 0, ?, ?)`)
      .run(draftId, svc.id, user.id, v.qty, v.areaSqm, v.fee, now, now);
    db.prepare(`INSERT INTO case_events (case_id, at, event, from_status, to_status, actor_id, actor_name, note)
      VALUES (?, ?, 'CREATED', NULL, 'DRAFT', ?, ?, ?)`).run(Number(info.lastInsertRowid), now, user.id, user.name, 'สร้างร่าง');
    return { draftId, fee: v.fee };
  })();
}

function updateDraft(c, body) {
  if (c.status !== 'DRAFT' || c.case_no) throw new HttpError(409, 'INVALID_STATE');
  const svc = serviceRow(c.service_id);
  const v = priceInput(svc, {
    qty: body.qty !== undefined ? body.qty : c.qty,
    areaSqm: body.areaSqm !== undefined ? body.areaSqm : c.area_sqm,
  });
  db.prepare("UPDATE cases SET qty = ?, area_sqm = ?, fee = ?, updated_at = ? WHERE id = ? AND status = 'DRAFT'")
    .run(v.qty, v.areaSqm, v.fee, clock.nowIso(), c.id);
  return db.prepare('SELECT * FROM cases WHERE id = ?').get(c.id);
}

// ---------------------------------------------------------------------------------------------
// สร้าง QR (DRAFT → PENDING_PAYMENT ล็อกยอด · PENDING_PAYMENT → ใช้ยอดที่ล็อก)
function createQr(caseId, user) {
  return db.transaction(() => {
    const c = db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
    if (!c || c.applicant_id !== user.id) throw new HttpError(404, 'NOT_FOUND');
    if (c.case_no || !EDITABLE.includes(c.status)) throw new HttpError(409, 'INVALID_STATE');
    files.assertDocsComplete(c); // 409 MISSING_DOCS (+ missing)

    const nowMs = clock.nowMs();
    const nowIso = time.toIso(nowMs);
    let amount;
    if (c.status === 'PENDING_PAYMENT' && c.fee_locked_at) {
      amount = c.fee; // BR-11 · A-42 ยอดที่ล็อกไว้
    } else {
      const svc = serviceRow(c.service_id);
      amount = priceInput(svc, { qty: c.qty, areaSqm: c.area_sqm }).fee; // ราคา ณ ตอนเข้า PENDING_PAYMENT
      db.prepare(`UPDATE cases SET status = 'PENDING_PAYMENT', fee = ?, fee_locked_at = ?, version = version + 1, updated_at = ?
        WHERE id = ?`).run(amount, nowIso, nowIso, c.id);
      db.prepare(`INSERT INTO case_events (case_id, at, event, from_status, to_status, actor_id, actor_name, note)
        VALUES (?, ?, 'QR_CREATED', ?, 'PENDING_PAYMENT', ?, ?, ?)`)
        .run(c.id, nowIso, c.status, user.id, user.name, `ล็อกยอด ${time.money(amount)}`);
    }
    // QR เดิมที่ยังรอชำระ → ยกเลิก (กันจ่าย 2 ref)
    db.prepare("UPDATE payments SET status = 'VOID' WHERE case_id = ? AND status = 'PENDING'").run(c.id);

    const ref = `PP-${pad4(nextSeq('payment'))}`;
    const expIso = time.toIso(nowMs + QR_TTL_MS);
    db.prepare(`INSERT INTO payments (ref, case_id, amount, status, qr_created_at, qr_expires_at, created_at)
      VALUES (?, ?, ?, 'PENDING', ?, ?, ?)`).run(ref, c.id, amount, nowIso, expIso, nowIso);
    const p = db.prepare('SELECT * FROM payments WHERE ref = ?').get(ref);
    return paymentToApi(p, db.prepare('SELECT * FROM cases WHERE id = ?').get(c.id), nowMs);
  }).immediate();
}

// ---------------------------------------------------------------------------------------------
// callback ธนาคารจำลอง (BR-09 BR-10 BR-11) · ทั้งหมดใน transaction เดียว (IMMEDIATE) → เลขไม่ซ้ำแม้ยิงพร้อมกัน
function payCallback(ref, rawAmount) {
  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM payments WHERE ref = ?').get(String(ref));
    if (!p) throw new HttpError(404, 'NOT_FOUND', { message: 'ไม่พบรายการชำระ' });
    const c = db.prepare('SELECT * FROM cases WHERE id = ?').get(p.case_id);
    if (!c) throw new HttpError(404, 'NOT_FOUND', { message: 'ไม่พบรายการชำระ' });

    // callback ซ้ำ ref เดิม → idempotent
    if (p.status === 'PAID') {
      return { status: 'PAID', caseNo: c.case_no, receiptNo: c.receipt_no, duplicate: true };
    }

    const nowMs = clock.nowMs();
    if (p.status === 'VOID' || p.status === 'EXPIRED' || isExpired(p, nowMs)) {
      throw new HttpError(410, 'QR_EXPIRED');
    }
    if (!fees.amountMatches(rawAmount, p.amount)) {
      throw new HttpError(422, 'AMOUNT_MISMATCH');
    }
    // คำขอนี้ชำระด้วย ref อื่นไปแล้ว (ไม่ควรเกิดเพราะ VOID แต่กันไว้) → ไม่ออกเลขใหม่
    if (c.case_no || c.status !== 'PENDING_PAYMENT') throw new HttpError(409, 'INVALID_STATE');

    const paidAt = time.toIso(nowMs);
    const be = time.buddhistYear(nowMs); // ปี พ.ศ. ของเวลาชำระ
    const caseNo = `EG-${be}-${pad6(nextSeq(`case:${be}`))}`;
    const receiptNo = `RC-${be}-${pad6(nextSeq(`receipt:${be}`))}`;
    const svc = serviceRow(c.service_id);
    const route = serviceRoute(svc);
    const firstDept = ['registry', 'works'].includes(route[0]) ? route[0] : 'registry';
    const step = c.service_id === 'SV-03' ? 1 : null;
    const dueAt = computeDueAt(paidAt, svc);

    const upd = db.prepare(`UPDATE cases SET case_no = ?, receipt_no = ?, status = 'SUBMITTED', paid_at = ?, due_at = ?,
        dept = ?, step = ?, owner_id = NULL, version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'PENDING_PAYMENT' AND case_no IS NULL`)
      .run(caseNo, receiptNo, paidAt, dueAt, firstDept, step, paidAt, c.id);
    if (upd.changes !== 1) throw new HttpError(409, 'INVALID_STATE');
    db.prepare("UPDATE payments SET status = 'PAID', paid_at = ?, paid_amount = ? WHERE ref = ?")
      .run(paidAt, p.amount, p.ref);
    const applicant = db.prepare('SELECT id, name FROM users WHERE id = ?').get(c.applicant_id);
    db.prepare(`INSERT INTO case_events (case_id, at, event, from_status, to_status, actor_id, actor_name, step, dept, note)
      VALUES (?, ?, 'PAID', 'PENDING_PAYMENT', 'SUBMITTED', ?, ?, ?, NULL, ?)`)
      .run(c.id, paidAt, applicant ? applicant.id : null, applicant ? applicant.name : null, step,
        `ชำระเงิน ${time.money(p.amount)} · ${receiptNo}`);
    return { status: 'PAID', caseNo, receiptNo, duplicate: false };
  }).immediate();
}

// ---------------------------------------------------------------------------------------------
const router = express.Router();
const citizen = requireApi('citizen');

router.post('/api/drafts', citizen, wrap((req, res) => {
  res.status(201).json(createDraft(req.user, req.body || {}));
}));

router.get('/api/drafts', citizen, (req, res) => {
  const rows = db.prepare(`SELECT * FROM cases WHERE applicant_id = ? AND case_no IS NULL AND status IN ('DRAFT','PENDING_PAYMENT')
    ORDER BY draft_id`).all(req.user.id);
  res.json({ items: rows.map((c) => draftToApi(c)) });
});

router.get('/api/drafts/:id', citizen, (req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  return res.json(draftToApi(c, { detail: true }));
});

const putDraft = wrap((req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  return res.json(draftToApi(updateDraft(c, req.body || {}), { detail: true }));
});
router.put('/api/drafts/:id', citizen, putDraft);
router.patch('/api/drafts/:id', citizen, putDraft);

router.delete('/api/drafts/:id', citizen, wrap((req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  if (c.case_no || !EDITABLE.includes(c.status)) return sendError(res, 409, 'INVALID_STATE');
  const r = db.prepare(`DELETE FROM cases WHERE id = ? AND case_no IS NULL AND status IN ('DRAFT','PENDING_PAYMENT')`).run(c.id);
  if (r.changes !== 1) return sendError(res, 409, 'INVALID_STATE'); // ชำระไปพร้อมกันพอดี
  return res.status(204).end();
}));

router.post('/api/drafts/:id/payment', citizen, wrap((req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  return res.status(201).json(createQr(c.id, req.user));
}));

function ownPayment(req) {
  const p = db.prepare('SELECT * FROM payments WHERE ref = ?').get(String(req.params.ref));
  if (!p) return null;
  const c = db.prepare('SELECT * FROM cases WHERE id = ?').get(p.case_id);
  if (!c || c.applicant_id !== req.user.id) return null;
  return { p, c };
}

router.get('/api/payments/:ref', citizen, (req, res) => {
  const r = ownPayment(req);
  if (!r) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบรายการชำระ' });
  return res.json(paymentToApi(r.p, r.c));
});

router.get('/api/payments/:ref/qr.png', citizen, wrap(async (req, res) => {
  const r = ownPayment(req);
  if (!r) return sendError(res, 404, 'NOT_FOUND', { message: 'ไม่พบรายการชำระ' });
  // eslint-disable-next-line global-require
  const QRCode = require('qrcode');
  const buf = await QRCode.toBuffer(`PROMPTPAY-SIM|${r.p.ref}|${r.p.amount}`, { type: 'png', margin: 1, width: 220 });
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'no-store');
  return res.send(buf);
}));

// test hook (app.js กัน /api/test/* ด้วย TEST_MODE แล้ว)
router.post('/api/test/payments/:ref/pay', wrap((req, res) => {
  const amount = req.body ? req.body.amount : undefined;
  res.json(payCallback(req.params.ref, amount));
}));

module.exports = {
  router,
  // ให้บล็อกอื่น (เช่น หน้าเว็บ B11) ใช้ซ้ำ
  createDraft, updateDraft, createQr, payCallback, draftToApi, paymentToApi, publicStatus, isExpired,
  computeDueAt, fallbackDueAt, latestPayment, QR_TTL_MS,
};
