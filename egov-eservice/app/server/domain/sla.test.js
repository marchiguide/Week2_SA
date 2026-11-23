'use strict';
// unit test ของบล็อก B07 (SLA · ระดับเตือน · แจ้งเตือน · ยกเลิกอัตโนมัติ) · รัน: npm run test:unit
// ตารางค่าขอบทุกแถวจาก REQUIREMENTS BR-12..15 BR-20 · DECISIONS §8 · TEST-PLAN SLA-01..03 NOTI-01..02 WORKFLOW-06 · TEST-DATA §4 §8 · BUGS B03 B04
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// ฐานข้อมูลชั่วคราวของ test นี้ (ตั้งก่อน require ใด ๆ ที่อ่าน config)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'b07-sla-'));
process.env.DB_PATH = path.join(TMP, 'test.db');
process.env.TEST_MODE = '1';
delete process.env.BUG_MODE;

const test = require('node:test');
const assert = require('node:assert/strict');
const sla = require('./sla');
const clock = require('../lib/clock');
const hooks = require('../lib/hooks');
const { db, resetDatabase } = require('../db');

const HOL = new Set(['2026-12-07', '2026-12-10', '2026-12-31', '2027-01-01']);
const OK = { bugs: { B03: false, B04: false } };
const B03 = { bugs: { B03: true, B04: false } };
const B04 = { bugs: { B03: false, B04: true } };
const T = (s) => `${s}+07:00`;

test.after(() => { try { db.close(); } catch { /* ignore */ } fs.rmSync(TMP, { recursive: true, force: true }); });

// ─── BR-12 · TC-SLA-01 · DECISIONS §8 ────────────────────────────────────────────────
test('BR-12 กำหนดเสร็จ ตาราง TC-SLA-01 ทุกแถว (a–i)', () => {
  const rows = [
    ['a', '2026-12-01T09:00:00', 3, '2026-12-01', '2026-12-04T16:30:00'],
    ['b', '2026-12-01T16:29:00', 3, '2026-12-01', '2026-12-04T16:30:00'],
    ['c', '2026-12-01T16:30:00', 3, '2026-12-02', '2026-12-08T16:30:00'],
    ['d', '2026-12-04T10:00:00', 3, '2026-12-04', '2026-12-11T16:30:00'],
    ['e', '2026-12-05T10:00:00', 3, '2026-12-08', '2026-12-14T16:30:00'],
    ['f', '2026-12-01T09:00:00', 10, '2026-12-01', '2026-12-17T16:30:00'],
    ['g', '2026-12-01T09:00:00', 15, '2026-12-01', '2026-12-24T16:30:00'],
    ['h', '2026-12-29T10:00:00', 3, '2026-12-29', '2027-01-05T16:30:00'],
    ['i', '2026-12-31T23:59:00', 3, '2027-01-04', '2027-01-07T16:30:00'],
  ];
  for (const [label, paid, n, d0, due] of rows) {
    assert.equal(sla.startDay(T(paid), HOL, OK), d0, `แถว ${label} D0`);
    assert.equal(sla.computeDueAt(T(paid), n, HOL, OK), T(due), `แถว ${label} dueAt`);
  }
});

test('BR-12 ขอบวินาทีตัดรอบ 16:29:59 / 16:30:00 / 16:30:01', () => {
  assert.equal(sla.computeDueAt(T('2026-12-01T16:29:59'), 3, HOL, OK), T('2026-12-04T16:30:00'));
  assert.equal(sla.computeDueAt(T('2026-12-01T16:30:00'), 3, HOL, OK), T('2026-12-08T16:30:00'));
  assert.equal(sla.computeDueAt(T('2026-12-01T16:30:01'), 3, HOL, OK), T('2026-12-08T16:30:00'));
  // รับ ISO แบบ UTC ได้ (16:29:59+07:00 = 09:29:59Z)
  assert.equal(sla.computeDueAt('2026-12-01T09:29:59Z', 3, HOL, OK), T('2026-12-04T16:30:00'));
  assert.equal(sla.computeDueAt('2026-12-01T09:30:00Z', 3, HOL, OK), T('2026-12-08T16:30:00'));
  // ชำระวันหยุดก่อน 16:30 → วันทำการถัดไป
  assert.equal(sla.startDay(T('2026-12-07T09:00:00'), HOL, OK), '2026-12-08');
  assert.equal(sla.startDay(T('2026-12-06T09:00:00'), HOL, OK), '2026-12-08');
});

test('BR-12 + A-42: เพิ่มวันหยุด 2 ธ.ค. แล้วชำระใหม่ → 8 ธ.ค. (TC-RBAC-04 ขั้น 7)', () => {
  const h = new Set([...HOL, '2026-12-02']);
  assert.equal(sla.computeDueAt(T('2026-12-01T09:00:00'), 3, h, OK), T('2026-12-08T16:30:00'));
});

test('B03: ไม่ข้ามวันหยุดในตาราง (ค่าผิดตาม BUGS.md)', () => {
  const rows = [
    ['2026-12-01T09:00:00', 3, '2026-12-04T16:30:00'], // a ยังถูก (ไม่มีวันหยุดคั่น)
    ['2026-12-01T16:30:00', 3, '2026-12-07T16:30:00'], // c
    ['2026-12-04T10:00:00', 3, '2026-12-09T16:30:00'], // d
    ['2026-12-05T10:00:00', 3, '2026-12-10T16:30:00'], // e
    ['2026-12-29T10:00:00', 3, '2027-01-01T16:30:00'], // h
    ['2026-12-31T23:59:00', 3, '2027-01-06T16:30:00'], // i
  ];
  for (const [paid, n, due] of rows) assert.equal(sla.computeDueAt(T(paid), n, HOL, B03), T(due), paid);
  // RBAC-04: วันหยุดที่เพิ่ม (2 ธ.ค.) ไม่ถูกนับ
  assert.equal(sla.computeDueAt(T('2026-12-01T09:00:00'), 3, new Set([...HOL, '2026-12-02']), B03), T('2026-12-04T16:30:00'));
  // หยุดนับแถวที่ 6 → 7 ธ.ค. แทน 8 ธ.ค.
  const r = sla.resubmitDue({ dueAt: T('2026-12-04T16:30:00'), returnedAt: T('2026-12-02T11:00:00'), resubmittedAt: T('2026-12-03T10:00:00') }, HOL, B03);
  assert.equal(r.dueAt, T('2026-12-07T16:30:00'));
});

// ─── BR-13 · TC-SLA-02 · TEST-DATA 4.4 ──────────────────────────────────────────────
test('BR-13 หยุดนับ (วันตีกลับ, วันส่งแก้] ทุกส่วนของ TC-SLA-02 + ประวัติ F01/F02', () => {
  const rows = [
    // [ชื่อ, dueAt เดิม, ตีกลับ, ส่งแก้, วันหยุดนับ, dueAt ใหม่]
    ['DECISIONS แถว 6 / ส่วน 1', '2026-12-04T16:30:00', '2026-12-02T11:00:00', '2026-12-03T10:00:00', 1, '2026-12-08T16:30:00'],
    ['ส่วน 2 F01 ส่ง 1 ธ.ค.', '2026-11-27T16:30:00', '2026-11-27T14:00:00', '2026-12-01T09:00:00', 2, '2026-12-01T16:30:00'],
    ['ส่วน 3 F01 ส่ง 4 ธ.ค.', '2026-11-27T16:30:00', '2026-11-27T14:00:00', '2026-12-04T10:00:00', 5, '2026-12-04T16:30:00'],
    ['ส่วน 4 วันเดียวกัน', '2026-12-04T16:30:00', '2026-12-02T09:00:00', '2026-12-02T15:00:00', 0, '2026-12-04T16:30:00'],
    ['ส่วน 5 คร่อมวันหยุด ส่งหลัง 16:30', '2026-12-04T16:30:00', '2026-12-04T10:00:00', '2026-12-08T17:00:00', 1, '2026-12-08T16:30:00'],
    ['F01 ครั้งที่ 1', '2026-11-26T16:30:00', '2026-11-24T11:00:00', '2026-11-25T10:00:00', 1, '2026-11-27T16:30:00'],
    ['F02 ครั้งที่ 1', '2026-12-01T16:30:00', '2026-11-27T10:00:00', '2026-11-30T10:00:00', 1, '2026-12-02T16:30:00'],
    ['F02 ครั้งที่ 2', '2026-12-02T16:30:00', '2026-11-30T14:00:00', '2026-12-01T08:30:00', 1, '2026-12-03T16:30:00'],
  ];
  for (const [name, due, ret, resub, days, newDue] of rows) {
    const r = sla.resubmitDue({ dueAt: T(due), returnedAt: T(ret), resubmittedAt: T(resub) }, HOL, OK);
    assert.equal(r.pausedDays, days, `${name} pausedDays`);
    assert.equal(r.dueAt, T(newDue), `${name} dueAt`);
  }
  // ที่มาของ due เดิมของ F01/F02: ชำระ + 3 วันทำการ
  assert.equal(sla.computeDueAt(T('2026-11-23T10:00:00'), 3, HOL, OK), T('2026-11-26T16:30:00'));
  assert.equal(sla.computeDueAt(T('2026-11-26T10:30:00'), 3, HOL, OK), T('2026-12-01T16:30:00'));
  // ส่วน 5: ส่งแก้หลัง 16:30 → เกินกำหนดทันที
  assert.equal(sla.slaLevel({ status: 'IN_REVIEW', dueAt: T('2026-12-08T16:30:00') }, T('2026-12-08T17:00:00'), HOL, OK), 'overdue');
});

test('B04: ส่งแก้แล้วไม่ขยายกำหนด (ค่าผิดตาม BUGS.md)', () => {
  const r1 = sla.resubmitDue({ dueAt: T('2026-12-04T16:30:00'), returnedAt: T('2026-12-02T11:00:00'), resubmittedAt: T('2026-12-03T10:00:00') }, HOL, B04);
  assert.deepEqual(r1, { pausedDays: 0, dueAt: T('2026-12-04T16:30:00') });
  const r2 = sla.resubmitDue({ dueAt: T('2026-11-27T16:30:00'), returnedAt: T('2026-11-27T14:00:00'), resubmittedAt: T('2026-12-01T09:00:00') }, HOL, B04);
  assert.equal(r2.dueAt, T('2026-11-27T16:30:00'));
  assert.equal(sla.slaLevel({ status: 'IN_REVIEW', dueAt: r2.dueAt }, T('2026-12-01T09:00:00'), HOL, B04), 'overdue');
});

// ─── BR-14 · TC-SLA-03 · DECISIONS §8 ───────────────────────────────────────────────
test('BR-14 ระดับเตือน ส่วน A (กำหนด ศ.4 ธ.ค. 16:30) ขอบ 16:30:00 / 16:30:01', () => {
  const row = { status: 'IN_REVIEW', due_at: T('2026-12-04T16:30:00') };
  const rows = [
    ['2026-12-01T09:00:00', 3, 'normal'],
    ['2026-12-02T09:00:00', 2, 'normal'],
    ['2026-12-03T09:00:00', 1, 'near'],
    ['2026-12-04T16:30:00', 0, 'near'],
    ['2026-12-04T16:30:01', null, 'overdue'],
    ['2026-12-04T16:31:00', null, 'overdue'],
    ['2026-12-05T10:00:00', null, 'overdue'],
  ];
  for (const [now, rem, lvl] of rows) {
    if (rem != null) assert.equal(sla.remainingBusinessDays(T(now), row.due_at, HOL, OK), rem, `${now} วันคงเหลือ`);
    assert.equal(sla.slaLevel(row, T(now), HOL, OK), lvl, now);
  }
});

test('BR-14 ระดับเตือน ส่วน B (กำหนด อ.8 ธ.ค. คั่น ส-อา และ จ.7 วันหยุด) + B03', () => {
  const row = { status: 'IN_REVIEW', dueAt: T('2026-12-08T16:30:00') };
  const rows = [
    ['2026-12-03T09:00:00', 2, 'normal'],
    ['2026-12-04T09:00:00', 1, 'near'],
    ['2026-12-08T16:30:00', 0, 'near'],
    ['2026-12-08T16:31:00', null, 'overdue'],
  ];
  for (const [now, rem, lvl] of rows) {
    if (rem != null) assert.equal(sla.remainingBusinessDays(T(now), row.dueAt, HOL, OK), rem, `${now} วันคงเหลือ`);
    assert.equal(sla.slaLevel(row, T(now), HOL, OK), lvl, now);
  }
  // B03 (BUGS: "อาจล้มด้วย" TC-SLA-03 ส่วน B) · ศ.4 09:00 ได้ ปกติ แทน ใกล้ครบกำหนด
  assert.equal(sla.slaLevel(row, T('2026-12-04T09:00:00'), HOL, B03), 'normal');
});

test('BR-14 ระดับเตือน ส่วน C (seed ณ 1 ธ.ค. 09:00) + paused/closed/null', () => {
  const now = T('2026-12-01T09:00:00');
  const rows = [
    [{ status: 'IN_REVIEW', due_at: T('2026-11-30T16:30:00') }, 'overdue'],
    [{ status: 'IN_REVIEW', due_at: T('2026-12-01T16:30:00') }, 'near'],
    [{ status: 'SUBMITTED', due_at: T('2026-12-02T16:30:00') }, 'near'],
    [{ status: 'IN_REVIEW', due_at: T('2026-12-03T16:30:00') }, 'normal'],
    [{ status: 'PENDING_APPROVAL', due_at: T('2026-12-04T16:30:00') }, 'normal'],
    [{ status: 'APPROVED', due_at: T('2026-12-09T16:30:00') }, 'normal'],
    [{ status: 'NEED_FIX', due_at: T('2026-11-27T16:30:00') }, 'paused'],
    [{ status: 'COMPLETED', due_at: T('2026-10-19T16:30:00') }, 'closed'],
    [{ status: 'REJECTED', due_at: T('2026-11-12T16:30:00') }, 'closed'],
    [{ status: 'CANCELLED', due_at: T('2026-11-12T16:30:00') }, 'closed'],
    [{ status: 'DRAFT', due_at: null }, null],
    [{ status: 'PENDING_PAYMENT', due_at: null }, null],
  ];
  for (const [row, lvl] of rows) assert.equal(sla.slaLevel(row, now, HOL, OK), lvl, `${row.status} ${row.due_at}`);
  assert.equal(sla.slaLevel({ status: 'IN_REVIEW', due_at: T('2026-12-01T16:30:00') }, T('2026-12-01T16:30:00'), HOL, OK), 'near');
  assert.equal(sla.slaLevel({ status: 'IN_REVIEW', due_at: T('2026-12-01T16:30:00') }, T('2026-12-01T16:31:00'), HOL, OK), 'overdue');
  assert.equal(sla.levelLabel('near'), 'ใกล้ครบกำหนด');
  assert.equal(sla.levelLabel('paused'), 'หยุดนับ');
  assert.equal(sla.levelLabel('closed'), 'ปิดแล้ว');
});

// ─── BR-20 · ทันกำหนด (DECISIONS §18) ─────────────────────────────────────────────────
test('BR-20 เส้นตายแก้ไข +168 ชม. ขอบ 167:59 / 168:00', () => {
  const row = { status: 'NEED_FIX', returned_at: T('2026-11-27T14:00:00') };
  assert.equal(sla.fixDeadlineFor(T('2026-11-27T14:00:00')), T('2026-12-04T14:00:00'));
  assert.equal(sla.fixDeadlineFor(T('2026-12-02T11:00:00')), T('2026-12-09T11:00:00')); // TC-SLA-02 ส่วน 1
  assert.equal(sla.fixDeadlineOf(row), T('2026-12-04T14:00:00'));
  assert.equal(sla.isFixExpired(row, T('2026-12-04T13:59:00')), false);
  assert.equal(sla.isFixExpired(row, T('2026-12-04T13:59:59')), false);
  assert.equal(sla.isFixExpired(row, T('2026-12-04T14:00:00')), true);
  assert.equal(sla.isFixExpired({ fixDeadline: T('2026-12-04T14:00:00') }, T('2026-12-04T14:00:00')), true);
});

test('ทันกำหนด closed_at ≤ due_at ขอบ 16:29:59 / 16:30:00 / 16:30:01', () => {
  const due = T('2026-12-03T16:30:00');
  assert.equal(sla.isOnTime(T('2026-12-03T16:29:59'), due), true);
  assert.equal(sla.isOnTime(T('2026-12-03T16:30:00'), due), true);
  assert.equal(sla.isOnTime(T('2026-12-03T16:30:01'), due), false);
});

// ─── ส่วนที่ใช้ฐานข้อมูล: fixture ตาม TEST-DATA §1 §2 §3 §4.1 ─────────────────────────────
const NOW0 = '2026-12-01T09:00:00+07:00';
// [เลข, บริการ, สถานะ, ผู้ถือ, แผนก, ขั้น, ผู้ออกเอกสาร, ชำระ, กำหนดเสร็จ]
const CASES = [
  [1, 'SV-01', 'COMPLETED', null, null, null, null, '2026-10-14T10:00', '2026-10-19'],
  [2, 'SV-03', 'COMPLETED', null, null, null, null, '2026-11-02T09:00', '2026-11-23'],
  [3, 'SV-01', 'COMPLETED', null, null, null, null, '2026-11-02T09:30', '2026-11-05'],
  [4, 'SV-02', 'COMPLETED', null, null, null, null, '2026-11-02T14:00', '2026-11-16'],
  [5, 'SV-01', 'COMPLETED', null, null, null, null, '2026-11-03T11:00', '2026-11-06'],
  [6, 'SV-02', 'COMPLETED', null, null, null, null, '2026-11-03T15:00', '2026-11-17'],
  [7, 'SV-02', 'COMPLETED', null, null, null, null, '2026-11-04T10:00', '2026-11-18'],
  [8, 'SV-01', 'REJECTED', null, null, null, null, '2026-11-09T10:00', '2026-11-12'],
  [9, 'SV-01', 'CANCELLED', null, null, null, null, '2026-11-09T14:30', '2026-11-12'],
  [10, 'SV-03', 'IN_REVIEW', null, 'works', 2, 'off.reg1', '2026-11-12T10:00', '2026-12-03'],
  [11, 'SV-03', 'PENDING_APPROVAL', null, null, 3, 'off.reg1', '2026-11-16T10:00', '2026-12-08'],
  [12, 'SV-03', 'IN_REVIEW', 'off.reg2', 'registry', 1, 'off.reg2', '2026-11-18T10:00', '2026-12-11'],
  [13, 'SV-02', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-20T10:00', '2026-12-04'],
  [14, 'SV-02', 'PENDING_APPROVAL', 'off.reg1', null, null, 'off.reg1', '2026-11-20T11:00', '2026-12-04'],
  [15, 'SV-02', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-20T15:00', '2026-12-04'],
  [16, 'SV-02', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-23T09:00', '2026-12-08'],
  [17, 'SV-01', 'NEED_FIX', 'off.reg1', 'registry', null, 'off.reg1', '2026-11-23T10:00', '2026-11-27'],
  [18, 'SV-02', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-24T10:00', '2026-12-09'],
  [19, 'SV-02', 'APPROVED', 'off.reg2', null, null, 'off.reg1', '2026-11-24T14:00', '2026-12-09'],
  [20, 'SV-01', 'IN_REVIEW', 'off.reg1', 'registry', null, 'off.reg1', '2026-11-25T10:00', '2026-11-30'],
  [21, 'SV-02', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-25T12:00', '2026-12-11'],
  [22, 'SV-01', 'IN_REVIEW', 'off.reg1', 'registry', null, 'off.reg1', '2026-11-26T10:00', '2026-12-01'],
  [23, 'SV-01', 'IN_REVIEW', 'off.reg1', 'registry', null, 'off.reg1', '2026-11-26T10:30', '2026-12-03'],
  [24, 'SV-01', 'SUBMITTED', null, 'registry', null, null, '2026-11-27T11:00', '2026-12-02'],
  [25, 'SV-01', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-30T10:00', '2026-12-03'],
  [26, 'SV-01', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-30T16:29', '2026-12-03'],
  [27, 'SV-01', 'IN_REVIEW', 'off.reg2', 'registry', null, 'off.reg2', '2026-11-30T16:30', '2026-12-04'],
  [28, 'SV-01', 'SUBMITTED', null, null, null, null, '2026-12-01T08:10', '2026-12-04'], // dept ว่าง → ทะเบียน (ค่าตั้งต้น)
  [29, 'SV-01', 'SUBMITTED', null, 'registry', null, null, '2026-12-01T08:20', '2026-12-04'],
  [30, 'SV-01', 'SUBMITTED', null, 'registry', null, null, '2026-12-01T08:30', '2026-12-04'],
];
const caseNo = (n) => `EG-2569-${String(n).padStart(6, '0')}`;
const SLA_DAYS = { 'SV-01': 3, 'SV-02': 10, 'SV-03': 15 };
const uid = {};

function seedFixture() {
  clock.reset();
  resetDatabase({ seed: false });
  const u = db.prepare(`INSERT INTO users (username, role, dept, name, registered, created_at) VALUES (?, ?, ?, ?, 1, ?)`);
  for (const [un, role, dept, name] of [
    [null, 'citizen', '', 'สมชาย ใจดี'],
    ['off.reg1', 'officer', 'registry', 'เจ้าหน้าที่ทะเบียน 1'],
    ['off.reg2', 'officer', 'registry', 'เจ้าหน้าที่ทะเบียน 2'],
    ['off.works1', 'officer', 'works', 'เจ้าหน้าที่โยธา 1'],
    ['head1', 'head', '', 'หัวหน้าฝ่าย'],
    ['exec1', 'executive', '', 'ผู้บริหาร'],
    ['audit1', 'auditor', '', 'ผู้ตรวจสอบภายใน'],
    ['admin1', 'admin', '', 'ผู้ดูแลระบบ'],
  ]) uid[un || 'citizen'] = Number(u.run(un, role, dept, name, NOW0).lastInsertRowid);
  const s = db.prepare('INSERT INTO services (id, name, fee, fee_per_sqm, sla_days, route, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
  s.run('SV-01', 'ขอหนังสือรับรอง', 20, null, 3, '["registry"]', 1);
  s.run('SV-02', 'ขออนุญาตประกอบกิจการ', 500, null, 10, '["registry","head"]', 2);
  s.run('SV-03', 'ขออนุญาตก่อสร้าง/ต่อเติมอาคาร', 1000, 10, 15, '["registry","works","head"]', 3);
  const h = db.prepare('INSERT INTO holidays (date, name, created_at) VALUES (?, ?, ?)');
  for (const d of HOL) h.run(d, 'ทดสอบ', NOW0);
  const c = db.prepare(`INSERT INTO cases (case_no, service_id, applicant_id, status, fee, step, dept, owner_id, issuer_id,
      return_count, paid_at, due_at, returned_at, fix_deadline, created_at)
    VALUES (?, ?, ?, ?, 20, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const [n, svc, st, owner, dept, step, issuer, paid, due] of CASES) {
    const nf = st === 'NEED_FIX';
    c.run(caseNo(n), svc, uid.citizen, st, step, dept, owner ? uid[owner] : null, issuer ? uid[issuer] : null,
      n === 17 || n === 23 ? 2 : 0, T(`${paid}:00`), T(`${due}T16:30:00`),
      nf ? T('2026-11-27T14:00:00') : null, nf ? T('2026-12-04T14:00:00') : null, T(`${paid}:00`));
  }
  const id17 = db.prepare('SELECT id FROM cases WHERE case_no = ?').get(caseNo(17)).id;
  const r = db.prepare(`INSERT INTO case_returns (case_id, seq, returned_at, returned_by, reason, resubmitted_at, paused_days)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  r.run(id17, 1, T('2026-11-24T11:00:00'), uid['off.reg1'], 'ภาพบัตรประชาชนไม่ชัด กรุณาถ่ายใหม่', T('2026-11-25T10:00:00'), 1);
  r.run(id17, 2, T('2026-11-27T14:00:00'), uid['off.reg1'], 'ชื่อในเอกสารไม่ตรงกับบัตร กรุณาแก้ไข', null, null);
}

// จำลอง "มี request" (CONTRACT §0.7): เรียก hook ที่ลงทะเบียนไว้จริงตามลำดับ
function request(at) {
  if (at) clock.set(at);
  hooks.runRequestHooks({ now: clock.now(), nowIso: clock.nowIso() });
}
const items = (un) => sla.listNotifications(uid[un]).map((x) => `${x.caseNo.slice(-6)}:${x.level}`).sort();
const statusOf = (n) => db.prepare('SELECT * FROM cases WHERE case_no = ?').get(caseNo(n));

test('hook ลงทะเบียนครบตามลำดับ', () => {
  const names = hooks.list().request;
  assert.ok(names.indexOf('sla-fill-due') < names.indexOf('auto-cancel'));
  assert.ok(names.indexOf('auto-cancel') < names.indexOf('sla-notify'));
});

test('กำหนดเสร็จของ seed ทุกใบสอดคล้อง BR-12/BR-13 (TEST-DATA 4.1 · 4.4)', () => {
  for (const [n, svc, , , , , , paid, due] of CASES) {
    if (n === 17 || n === 23) continue; // มีหยุดนับ ตรวจด้านล่าง
    assert.equal(sla.computeDueAt(T(`${paid}:00`), SLA_DAYS[svc], HOL, OK), T(`${due}T16:30:00`), caseNo(n));
  }
});

test('BR-15 TC-NOTI-01: request แรกหลัง reset ที่ 09:00 · ไม่ซ้ำ · 16:31 ได้ overdue เพิ่ม', () => {
  seedFixture();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notifications').get().n, 0, 'หลัง reset ยังไม่มีแจ้งเตือน');
  request(NOW0);
  assert.deepEqual(items('off.reg1'), ['000020:overdue', '000022:near', '000024:near']);
  assert.deepEqual(items('off.reg2'), ['000024:near']);
  assert.deepEqual(items('head1'), ['000020:overdue']);
  assert.deepEqual(items('off.works1'), []);
  assert.equal(sla.bellCount(uid['off.reg1']), 3);
  const list = sla.listNotifications(uid['off.reg1']);
  assert.deepEqual(list.map((x) => x.caseNo), [caseNo(24), caseNo(22), caseNo(20)], 'ใหม่สุดก่อน');
  assert.equal(list.find((x) => x.caseNo === caseNo(24)).text, 'คำขอ EG-2569-000024 ใกล้ครบกำหนด');
  assert.equal(list.find((x) => x.caseNo === caseNo(20)).text, 'คำขอ EG-2569-000020 เกินกำหนด');
  assert.equal(list[0].createdAt, NOW0);
  // ต่อ: 16:31 → …000022 overdue
  request('2026-12-01T16:31:00+07:00');
  assert.equal(sla.bellCount(uid['off.reg1']), 4);
  assert.deepEqual(items('head1'), ['000020:overdue', '000022:overdue']);
  assert.equal(sla.bellCount(uid['off.reg2']), 1);
  // TC-NOTI-02 ส่วน A: เรียกซ้ำหลายรอบ → ไม่เพิ่ม
  for (let i = 0; i < 8; i += 1) request();
  assert.equal(sla.bellCount(uid['off.reg1']), 4);
  assert.equal(sla.bellCount(uid['head1']), 2);
  const dup = db.prepare('SELECT COUNT(*) AS n FROM (SELECT user_id, case_id, level, COUNT(*) c FROM notifications GROUP BY 1,2,3 HAVING c > 1)').get().n;
  assert.equal(dup, 0);
});

test('BR-15 TC-NOTI-02 ส่วน B: request แรกที่ ส. 5 ธ.ค. 10:00 (TEST-DATA 8.1) ข้ามระดับ + ยกเลิก F01', () => {
  seedFixture();
  request('2026-12-05T10:00:00+07:00');
  const ov = (...ns) => ns.map((n) => `${String(n).padStart(6, '0')}:overdue`);
  const nr = (...ns) => ns.map((n) => `${String(n).padStart(6, '0')}:near`);
  assert.deepEqual(items('off.reg1'), ov(20, 22, 23, 24, 28, 29, 30).sort());
  assert.deepEqual(items('off.reg2'), [...ov(13, 15, 24, 25, 26, 27, 28, 29, 30), ...nr(16)].sort());
  assert.deepEqual(items('off.works1'), ov(10));
  assert.deepEqual(items('head1'), [...ov(10, 13, 14, 15, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30), ...nr(11)].sort());
  assert.equal(sla.bellCount(uid['off.reg1']), 7);
  assert.equal(sla.bellCount(uid['off.reg2']), 10);
  assert.equal(sla.bellCount(uid['off.works1']), 1);
  assert.equal(sla.bellCount(uid['head1']), 15);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE level = 'near' AND case_no = ?").get(caseNo(24)).n, 0, 'ไม่ย้อนแจ้ง near');
  assert.equal(statusOf(17).status, 'CANCELLED');
  // ระดับ ณ วันนั้น (TEST-DATA 8.1)
  const ctx = sla.context();
  for (const n of [12, 18, 19, 21]) assert.equal(sla.level(statusOf(n), ctx), 'normal', caseNo(n));
  for (const n of [11, 16]) assert.equal(sla.level(statusOf(n), ctx), 'near', caseNo(n));
});

test('BR-15 TC-NOTI-02 ส่วน C: PENDING_APPROVAL → head · APPROVED → ผู้ออกเอกสาร (TEST-DATA 8.2)', () => {
  seedFixture();
  const of = (un, n) => items(un).filter((x) => x.startsWith(String(n).padStart(6, '0')));
  request('2026-12-04T09:00:00+07:00');
  assert.deepEqual(of('head1', 14), ['000014:near']);
  assert.deepEqual(of('off.reg1', 14), []);
  assert.deepEqual(of('off.reg2', 14), []);
  request('2026-12-04T16:31:00+07:00');
  assert.deepEqual(of('head1', 14), ['000014:near', '000014:overdue']);
  assert.deepEqual(of('off.reg1', 14), []);
  assert.deepEqual(of('off.reg2', 14), []);
  request('2026-12-08T09:00:00+07:00');
  assert.deepEqual(of('off.reg1', 19), ['000019:near']);
  assert.deepEqual(of('off.reg2', 19), []);
  assert.deepEqual(of('head1', 19), []);
  request('2026-12-09T16:31:00+07:00');
  assert.deepEqual(of('off.reg1', 19), ['000019:near', '000019:overdue']);
  assert.deepEqual(of('head1', 19), ['000019:overdue']);
  assert.deepEqual(of('off.reg2', 19), []);
});

test('BR-20 TC-WORKFLOW-06: 167:59 ยังส่งแก้ได้ · 168:00 ยกเลิกอัตโนมัติ (เวลาไทม์ไลน์ = เส้นตาย)', () => {
  seedFixture();
  request('2026-12-04T13:59:00+07:00');
  assert.equal(statusOf(17).status, 'NEED_FIX');
  assert.equal(sla.isFixExpired(statusOf(17)), false);
  seedFixture();
  request('2026-12-04T14:00:00+07:00');
  const c = statusOf(17);
  assert.equal(c.status, 'CANCELLED');
  assert.equal(c.cancelled_at, '2026-12-04T14:00:00+07:00');
  assert.equal(c.cancel_reason, 'AUTO_FIX_EXPIRED');
  assert.equal(sla.level(c), 'closed');
  request(); request();
  const ev = db.prepare("SELECT * FROM case_events WHERE case_id = ? AND event = 'AUTO_CANCEL'").all(c.id);
  assert.equal(ev.length, 1, 'idempotent');
  assert.equal(ev[0].at, '2026-12-04T14:00:00+07:00');
  assert.equal(ev[0].to_status, 'CANCELLED');
  // งานคงค้างลดจาก 21 → 20 (TC-WORKFLOW-06 รอบ B)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cases WHERE status IN ('SUBMITTED','IN_REVIEW','NEED_FIX','PENDING_APPROVAL','APPROVED')").get().n, 20);
});

test('BR-13 applyResubmit บน DB: F01 ส่งแก้ 1 ธ.ค. 09:00 → 1 ธ.ค. 16:30 (TC-SLA-02 ส่วน 2)', () => {
  seedFixture();
  request(NOW0);
  assert.equal(sla.level(statusOf(17)), 'paused');
  const r = sla.applyResubmit(caseNo(17), clock.nowIso());
  assert.deepEqual(r, { caseNo: caseNo(17), prevDueAt: T('2026-11-27T16:30:00'), dueAt: T('2026-12-01T16:30:00'), pausedDays: 2, returnedAt: T('2026-11-27T14:00:00') });
  const row = statusOf(17);
  assert.equal(row.due_at, T('2026-12-01T16:30:00'));
  const ret = db.prepare('SELECT * FROM case_returns WHERE case_id = ? AND seq = 2').get(row.id);
  assert.equal(ret.resubmitted_at, NOW0);
  assert.equal(ret.paused_days, 2);
  db.prepare("UPDATE cases SET status = 'IN_REVIEW' WHERE id = ?").run(row.id); // ผู้เรียก (B08) เปลี่ยนสถานะเอง
  assert.equal(sla.level(statusOf(17)), 'near');
  // ส่งซ้ำ: ไม่มีแถว case_returns ค้างแล้ว แต่ returned_at ยังอยู่ → ผู้เรียกต้องกันเอง · ที่นี่ตรวจว่าไม่ throw
  assert.ok(sla.applyResubmit({ id: row.id }, clock.nowIso()));
});

test('BR-13 applyResubmit ส่วน 3 (4 ธ.ค. 10:00 → หยุด 5 วัน) · B04 บน DB ไม่ขยาย', () => {
  seedFixture();
  clock.set('2026-12-04T10:00:00+07:00');
  assert.equal(sla.applyResubmit(caseNo(17), clock.nowIso()).dueAt, T('2026-12-04T16:30:00'));
  seedFixture();
  clock.set(NOW0);
  const r = sla.applyResubmit(caseNo(17), clock.nowIso(), B04);
  assert.equal(r.dueAt, T('2026-11-27T16:30:00'));
  assert.equal(statusOf(17).due_at, T('2026-11-27T16:30:00'));
});

test('dueAtForPayment ใช้ SLA ของบริการ + ตารางวันหยุด ณ ตอนชำระ · A-42 ไม่คำนวณใหม่', () => {
  seedFixture();
  assert.equal(sla.dueAtForPayment(NOW0, 'SV-01'), T('2026-12-04T16:30:00'));
  assert.equal(sla.dueAtForPayment(NOW0, 'SV-02'), T('2026-12-17T16:30:00'));
  assert.equal(sla.dueAtForPayment(NOW0, 'SV-03'), T('2026-12-24T16:30:00'));
  assert.equal(sla.dueAtForPayment(NOW0, 3), T('2026-12-04T16:30:00'));
  db.prepare("INSERT INTO holidays (date, name) VALUES ('2026-12-02', 'วันหยุดทดสอบ')").run();
  assert.equal(sla.dueAtForPayment(NOW0, 'SV-01'), T('2026-12-08T16:30:00'));
  request(NOW0);
  assert.equal(statusOf(28).due_at, T('2026-12-04T16:30:00'), 'due ที่เก็บไว้ไม่เปลี่ยน');
});

test('hook sla-fill-due เติม due_at ที่ว่างของคำขอที่ชำระแล้ว', () => {
  seedFixture();
  db.prepare(`INSERT INTO cases (case_no, service_id, applicant_id, status, fee, dept, paid_at, created_at)
    VALUES ('EG-2569-000031', 'SV-01', ?, 'SUBMITTED', 20, 'registry', ?, ?)`).run(uid.citizen, T('2026-12-01T16:30:00'), NOW0);
  request(NOW0);
  assert.equal(statusOf(31).due_at, T('2026-12-08T16:30:00'));
});

test('BUG_MODE จากตัวแปรสภาพแวดล้อมจริง: B03 / B04 / ปิด', () => {
  const code = `
    const s = require(${JSON.stringify(path.join(__dirname, 'sla.js'))});
    const h = new Set(${JSON.stringify([...HOL])});
    process.stdout.write(JSON.stringify([
      s.computeDueAt('2026-12-01T16:30:00+07:00', 3, h),
      s.resubmitDue({ dueAt: '2026-12-04T16:30:00+07:00', returnedAt: '2026-12-02T11:00:00+07:00', resubmittedAt: '2026-12-03T10:00:00+07:00' }, h).dueAt,
    ]));`;
  const run = (bugMode) => {
    const env = { ...process.env, DB_PATH: path.join(TMP, `child-${bugMode || 'none'}.db`) };
    if (bugMode) env.BUG_MODE = bugMode; else delete env.BUG_MODE;
    const r = spawnSync(process.execPath, ['-e', code], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.deepEqual(run(''), [T('2026-12-08T16:30:00'), T('2026-12-08T16:30:00')]);
  assert.deepEqual(run('B03'), [T('2026-12-07T16:30:00'), T('2026-12-07T16:30:00')]);
  assert.deepEqual(run('B04'), [T('2026-12-08T16:30:00'), T('2026-12-04T16:30:00')]);
  assert.deepEqual(run('B03,B04'), [T('2026-12-07T16:30:00'), T('2026-12-04T16:30:00')]);
  assert.deepEqual(run('B07'), [T('2026-12-08T16:30:00'), T('2026-12-08T16:30:00')]);
});
