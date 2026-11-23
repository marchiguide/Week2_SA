'use strict';
// B04 · แคตตาล็อก + ค่าธรรมเนียม + ร่าง (โดเมนล้วน ไม่มี route)
//   REQUIREMENTS BR-04 BR-05 BR-11 · DECISIONS §3 · CONTRACT §5 (ข้อความ error) · BUGS B01
//
//   const fees = require('../domain/fees');
//   const r = fees.quote(db, 'SV-03', { areaSqm: 101 });
//   if (!r.ok) return sendError(res, 400, r.code);   // INVALID_QTY / INVALID_AREA / AREA_TOO_LARGE
//   r.fee === 1010 · fees.formatBaht(r.fee) === '฿1,010'
//
//   ร่างไม่มีเลขคำขอ (BR-09 · FR-07): ใช้ fees.draftFields(service, input) → { caseNo: null, ... }
//   ยอดล็อกตอนเข้า PENDING_PAYMENT (BR-11): เก็บ fee ลงคำขอ ณ ตอนนั้นด้วย lockFee() แล้วใช้ค่าที่เก็บไว้ ไม่คำนวณใหม่
//
// รันตารางค่าขอบ: node --test server/domain/fees.js   (หรือ node server/domain/fees.js)

const { bug } = require('../lib/bugs');
const { HttpError, MESSAGES } = require('../lib/errors');

// ค่าตั้งต้นตาม DECISIONS §3 (ผู้ดูแลแก้ในตาราง services ได้ — ค่าจริงอ่านจาก DB)
const DEFAULTS = Object.freeze({
  'SV-01': { fee: 20, feePerSqm: null },   // ต่อฉบับ
  'SV-02': { fee: 500, feePerSqm: null },  // คงที่
  'SV-03': { fee: 1000, feePerSqm: 10 },   // ฐาน 1–100 ตร.ม. + ต่อ ตร.ม. ส่วนเกิน 100
});

const QTY_MIN = 1;
const QTY_MAX = 5;
const AREA_MIN = 1;
const AREA_BASE = 100;
const AREA_MAX = 500;

// แปลงค่าที่กรอก (number หรือ string) เป็นจำนวนเต็ม · ไม่ใช่จำนวนเต็ม → null
function toInt(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!/^[+-]?\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

// แถว services (snake_case จาก DB หรือ camelCase จาก API) → { id, fee, feePerSqm }
function normService(svc) {
  if (!svc) return null;
  if (typeof svc === 'string') return { id: svc, ...DEFAULTS[svc] };
  const id = svc.id || svc.serviceId;
  const d = DEFAULTS[id] || {};
  const fee = svc.fee ?? svc.feeBase ?? d.fee;
  const feePerSqm = svc.fee_per_sqm ?? svc.feePerSqm ?? d.feePerSqm ?? null;
  return { id, fee: Number(fee), feePerSqm: feePerSqm == null ? null : Number(feePerSqm) };
}

function fail(code) {
  return { ok: false, status: 400, code, message: MESSAGES[code] };
}

// BR-04 · SV-01 ฿fee × qty · qty 1–5
function feeSV01(svc, qty) {
  const q = toInt(qty);
  if (q == null || q < QTY_MIN || q > QTY_MAX) return fail('INVALID_QTY');
  return { ok: true, fee: svc.fee * q, qty: q, areaSqm: null };
}

// BR-05 · SV-03 1–100 → ฐาน · 101–500 → ฐาน + perSqm × (พื้นที่ − 100) · ≤0/ว่าง/ไม่ใช่จำนวนเต็ม → INVALID_AREA · >500 → AREA_TOO_LARGE
function feeSV03(svc, areaSqm) {
  const a = toInt(areaSqm);
  if (a == null || a < AREA_MIN) return fail('INVALID_AREA');
  if (a > AREA_MAX) return fail('AREA_TOO_LARGE');
  const perSqm = svc.feePerSqm ?? DEFAULTS['SV-03'].feePerSqm;
  // B01: ใช้ `> 101` แทน `>= 101` → พื้นที่ 101 คิดแค่ฐาน (฿1,000) · 102 ยังถูก (฿1,020)
  const overBase = bug('B01') ? a > AREA_BASE + 1 : a >= AREA_BASE + 1;
  const fee = overBase ? svc.fee + perSqm * (a - AREA_BASE) : svc.fee;
  return { ok: true, fee, qty: null, areaSqm: a };
}

// คำนวณค่าธรรมเนียมจากแถวบริการ + ค่าที่กรอก · คืน {ok:true, fee, qty, areaSqm} หรือ {ok:false, status:400, code, message}
// SV-02 ไม่สนใจ qty/areaSqm (ไม่ error)
function computeFee(service, input = {}) {
  const svc = normService(service);
  if (!svc || !svc.id) return { ok: false, status: 404, code: 'NOT_FOUND', message: MESSAGES.NOT_FOUND };
  const qty = input.qty;
  const area = input.areaSqm ?? input.area_sqm ?? input.area;
  switch (svc.id) {
    case 'SV-01': return feeSV01(svc, qty);
    case 'SV-02': return { ok: true, fee: svc.fee, qty: null, areaSqm: null };
    case 'SV-03': return feeSV03(svc, area);
    default: return { ok: false, status: 404, code: 'NOT_FOUND', message: MESSAGES.NOT_FOUND };
  }
}

// เหมือน computeFee แต่โยน HttpError(400, code) เมื่อค่าไม่ถูกต้อง (ใช้ใน route ที่ห่อด้วย wrap())
function computeFeeOrThrow(service, input) {
  const r = computeFee(service, input);
  if (!r.ok) throw new HttpError(r.status, r.code);
  return r;
}

// ---- อ่านแคตตาล็อกจาก DB (ค่าที่ผู้ดูแลแก้แล้ว) ----
function getService(db, serviceId) {
  return db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) || null;
}

function listServices(db) {
  return db.prepare('SELECT * FROM services ORDER BY sort, id').all();
}

// คำนวณจากค่าปัจจุบันใน DB · บริการไม่มีจริง → 404 NOT_FOUND
function quote(db, serviceId, input) {
  const row = getService(db, serviceId);
  if (!row) return { ok: false, status: 404, code: 'NOT_FOUND', message: MESSAGES.NOT_FOUND };
  return computeFee(row, input);
}

// ---- ร่าง (FR-07 · BR-09: ร่างยังไม่มีเลขคำขอ) ----
// คืนฟิลด์สำหรับ INSERT ร่าง/อัปเดตร่าง · caseNo = null เสมอ (เลขออกตอนชำระสำเร็จเท่านั้น)
function draftFields(service, input = {}) {
  const svc = normService(service);
  const r = computeFee(service, input);
  if (!r.ok) return r;
  return { ok: true, serviceId: svc.id, qty: r.qty, areaSqm: r.areaSqm, fee: r.fee, caseNo: null };
}

// BR-11: ยอดถูกล็อกตอนเข้า PENDING_PAYMENT · ถ้ามียอดล็อกไว้แล้ว (เช่น QR ใหม่ของคำขอเดิม) ใช้ค่าเดิม
function lockFee(existingLockedFee, service, input) {
  if (existingLockedFee != null) return { ok: true, fee: Number(existingLockedFee), locked: true };
  const r = computeFee(service, input);
  return r.ok ? { ...r, locked: false } : r;
}

// BR-11: ยอดชำระต้องเท่าค่าธรรมเนียมพอดี
function amountMatches(amount, lockedFee) {
  const n = typeof amount === 'string' ? Number(amount.trim()) : amount;
  return typeof n === 'number' && Number.isFinite(n) && n === Number(lockedFee);
}

// ---- การแสดงผล (CONTRACT: fee-total `฿1,010` · ค่าไม่ถูกต้อง → `–`) ----
const DASH = '–';
function formatBaht(n) {
  if (n == null || !Number.isFinite(Number(n))) return DASH;
  return '฿' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

// แสดงผลสำหรับหน้าแบบฟอร์ม: { total: '฿1,010' | '–', error: '' | ข้อความ CONTRACT §5 }
function feeDisplay(service, input) {
  const r = computeFee(service, input);
  return r.ok ? { total: formatBaht(r.fee), error: '' } : { total: DASH, error: r.message };
}

module.exports = {
  DEFAULTS, QTY_MIN, QTY_MAX, AREA_MIN, AREA_BASE, AREA_MAX,
  toInt, normService, computeFee, computeFeeOrThrow,
  getService, listServices, quote,
  draftFields, lockFee, amountMatches,
  formatBaht, feeDisplay, DASH,
};

// ======================= unit test ตารางค่าขอบ (REQUIREMENTS BR-04 BR-05 · DECISIONS §3) =======================
if (require.main === module) {
  const test = require('node:test');
  const assert = require('node:assert/strict');
  const bugsLib = require('../lib/bugs');
  const B01 = bugsLib.bug('B01');

  const EXPECT_QTY = 'จำนวนฉบับต้อง 1–5 ฉบับ';
  const EXPECT_AREA = 'กรุณาระบุพื้นที่ 1–500 ตร.ม.';
  const EXPECT_BIG = 'พื้นที่เกิน 500 ตร.ม. กรุณายื่นที่สำนักงาน';

  test('ข้อความ error ตรงตัวอักษร (en dash U+2013)', () => {
    assert.equal(MESSAGES.INVALID_QTY, EXPECT_QTY);
    assert.equal(MESSAGES.INVALID_AREA, EXPECT_AREA);
    assert.equal(MESSAGES.AREA_TOO_LARGE, EXPECT_BIG);
  });

  // BR-04 · SV-01
  const sv01 = [
    [0, null, 'INVALID_QTY'], [1, 20], [2, 40], [5, 100], [6, null, 'INVALID_QTY'],
    [-1, null, 'INVALID_QTY'], ['3', 60], [2.5, null, 'INVALID_QTY'], ['', null, 'INVALID_QTY'],
    [undefined, null, 'INVALID_QTY'], ['abc', null, 'INVALID_QTY'],
  ];
  for (const [qty, fee, code] of sv01) {
    test(`BR-04 SV-01 qty=${JSON.stringify(qty)} → ${code || fee}`, () => {
      const r = computeFee({ id: 'SV-01', fee: 20 }, { qty });
      if (code) {
        assert.equal(r.ok, false); assert.equal(r.status, 400); assert.equal(r.code, code);
        assert.equal(r.message, EXPECT_QTY);
        assert.deepEqual(feeDisplay('SV-01', { qty }), { total: '–', error: EXPECT_QTY });
      } else {
        assert.equal(r.ok, true); assert.equal(r.fee, fee);
      }
    });
  }

  // BR-05 · SV-03
  const sv03 = [
    [0, null, 'INVALID_AREA', EXPECT_AREA], [-5, null, 'INVALID_AREA', EXPECT_AREA],
    [1, 1000], [100, 1000], [101, B01 ? 1000 : 1010], [102, 1020], [120, 1200], [500, 5000],
    [501, null, 'AREA_TOO_LARGE', EXPECT_BIG], ['', null, 'INVALID_AREA', EXPECT_AREA],
    [undefined, null, 'INVALID_AREA', EXPECT_AREA], [100.5, null, 'INVALID_AREA', EXPECT_AREA],
    ['101', B01 ? 1000 : 1010],
  ];
  for (const [areaSqm, fee, code, msg] of sv03) {
    test(`BR-05 SV-03 area=${JSON.stringify(areaSqm)} → ${code || fee}`, () => {
      const r = computeFee({ id: 'SV-03', fee: 1000, fee_per_sqm: 10 }, { areaSqm });
      if (code) {
        assert.equal(r.ok, false); assert.equal(r.status, 400); assert.equal(r.code, code);
        assert.equal(r.message, msg);
      } else {
        assert.equal(r.ok, true); assert.equal(r.fee, fee);
      }
    });
  }

  test('SV-03 แสดงผล ฿1,010 / ฿5,000 / – ', () => {
    assert.equal(feeDisplay('SV-03', { areaSqm: 101 }).total, B01 ? '฿1,000' : '฿1,010');
    assert.equal(feeDisplay('SV-03', { areaSqm: 500 }).total, '฿5,000');
    assert.deepEqual(feeDisplay('SV-03', { areaSqm: 501 }), { total: '–', error: EXPECT_BIG });
  });

  test('SV-02 ฿500 คงที่ (ไม่สน qty/area)', () => {
    assert.equal(computeFee({ id: 'SV-02', fee: 500 }, {}).fee, 500);
    assert.equal(computeFee({ id: 'SV-02', fee: 500 }, { qty: 9, areaSqm: 999 }).fee, 500);
    assert.equal(formatBaht(500), '฿500');
  });

  test('ใช้ค่าที่ผู้ดูแลแก้ (SV-01 ฿25 · SV-02 ฿600 · SV-03 ฐาน/ต่อ ตร.ม.)', () => {
    assert.equal(computeFee({ id: 'SV-01', fee: 25 }, { qty: 2 }).fee, 50);
    assert.equal(computeFee({ id: 'SV-02', fee: 600 }).fee, 600);
    assert.equal(computeFee({ id: 'SV-03', feeBase: 2000, feePerSqm: 20 }, { areaSqm: 150 }).fee, 3000);
  });

  test('ร่างไม่มีเลขคำขอ', () => {
    const d = draftFields({ id: 'SV-01', fee: 20 }, { qty: 2 });
    assert.equal(d.ok, true); assert.equal(d.caseNo, null); assert.equal(d.fee, 40); assert.equal(d.serviceId, 'SV-01');
    assert.equal(draftFields({ id: 'SV-01', fee: 20 }, { qty: 6 }).code, 'INVALID_QTY');
  });

  test('BR-11 ยอดล็อก + ยอดต้องตรงพอดี', () => {
    assert.equal(lockFee(500, { id: 'SV-02', fee: 600 }).fee, 500);
    assert.equal(lockFee(null, { id: 'SV-02', fee: 600 }).fee, 600);
    assert.equal(amountMatches(500, 500), true);
    assert.equal(amountMatches(499, 500), false);
    assert.equal(amountMatches(501, 500), false);
  });

  test('computeFeeOrThrow โยน HttpError 400', () => {
    assert.throws(() => computeFeeOrThrow('SV-03', { areaSqm: 501 }), (e) => e.status === 400 && e.code === 'AREA_TOO_LARGE');
  });
}
