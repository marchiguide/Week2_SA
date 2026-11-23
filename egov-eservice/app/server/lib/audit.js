'use strict';
// helper Audit Trail (BR-27 · CONTRACT §6.8) · ตาราง audit_log เพิ่มได้อย่างเดียว
//
//   const audit = require('../lib/audit');
//   audit.log({ user: req.user, event: 'CLAIM', caseNo: 'EG-2569-000028', fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW' });
//   audit.log({ user: req.user, event: 'RETURN', caseNo, fromStatus: 'IN_REVIEW', toStatus: 'NEED_FIX', detail: reason });
//   audit.log({ user: req.user, event: 'EXPORT', detail: 'xlsx 2026-11 ALL' });
//   audit.log({ username: 'admin1', role: 'admin', event: 'ADMIN_CHANGE', detail: 'SV-01 fee 20 → 25' });
//
// เวลา = clock.nowIso() เสมอ (ส่ง at เองได้เฉพาะกรณีพิเศษ) · event ต้องเป็น 1 ใน 10 เหตุการณ์ ไม่เช่นนั้น throw
// เรียกใน transaction เดียวกับการเปลี่ยนสถานะได้ (sync)
const { db } = require('../db');
const clock = require('./clock');
const { AUDIT_EVENTS } = require('./labels');

function log({ user, username, role, event, caseNo = null, fromStatus = null, toStatus = null, detail = '', at } = {}) {
  if (!AUDIT_EVENTS.includes(event)) throw new Error(`audit event ไม่รู้จัก: ${event}`);
  const u = username ?? (user && user.username) ?? null;
  const r = role ?? (user && user.role) ?? null;
  const time = at || clock.nowIso();
  const info = db.prepare(
    `INSERT INTO audit_log (time, username, role, event, case_no, from_status, to_status, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(time, u, r, event, caseNo, fromStatus, toStatus, detail == null ? '' : String(detail));
  return Number(info.lastInsertRowid);
}

// แปลงแถวเป็นรูป API (CONTRACT §6.4)
function toApi(row) {
  return {
    id: row.id,
    time: row.time,
    username: row.username,
    role: row.role,
    event: row.event,
    caseNo: row.case_no,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    detail: row.detail,
  };
}

module.exports = { log, toApi, EVENTS: AUDIT_EVENTS };
