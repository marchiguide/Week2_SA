'use strict';
// นาฬิกากลาง: กฎธุรกิจทุกข้อต้องอ่านเวลาจากที่นี่เท่านั้น (README กติกาข้อ 5 · CONTRACT §8)
// ห้ามเรียก Date.now() / new Date() ตรง ๆ ในกฎ (SLA, QR, ล็อก OTP, หมดอายุเอกสาร, 168 ชม., เวลา Audit/ไทม์ไลน์)
//
//   const clock = require('../lib/clock');
//   clock.now()      → Date (ค่าปัจจุบันของนาฬิกา)
//   clock.nowMs()    → number (ms)
//   clock.nowIso()   → '2026-12-01T09:00:00+07:00'
//
// TEST_MODE=1: นาฬิกาแช่แข็ง เริ่มที่ 2026-12-01T09:00:00+07:00 · PUT /api/test/clock ตั้งค่าใหม่ (A-37)
// ไม่ตั้ง TEST_MODE: ใช้เวลาจริงของเครื่อง
const config = require('../config');
const time = require('./time');

const DEFAULT_MS = time.parseIso(config.defaultClock).getTime();
let frozenMs = config.testMode ? DEFAULT_MS : null;

function nowMs() {
  return frozenMs != null ? frozenMs : Date.now();
}

module.exports = {
  now: () => new Date(nowMs()),
  nowMs,
  nowIso: () => time.toIso(nowMs()),
  isFrozen: () => frozenMs != null,
  // ตั้งค่า (รับ Date/ms/ISO ที่มี offset) · คืนค่า ISO +07:00 · ISO ผิด → throw
  set(v) {
    const d = typeof v === 'string' ? time.parseIso(v) : time.toDate(v);
    if (!d || Number.isNaN(d.getTime())) throw new RangeError('INVALID_TIME');
    frozenMs = d.getTime();
    return time.toIso(frozenMs);
  },
  // กลับค่าเริ่มต้น 2026-12-01T09:00:00+07:00 (แช่แข็ง)
  reset() {
    frozenMs = DEFAULT_MS;
    return time.toIso(frozenMs);
  },
  DEFAULT_ISO: config.defaultClock,
};
