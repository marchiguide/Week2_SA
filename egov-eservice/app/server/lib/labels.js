'use strict';
// ป้ายข้อความไทยกลาง (CONTRACT §2.1 §4) · ใช้ทั้งหน้าเว็บและ API เพื่อให้ตรงตัวอักษรทุกที่

const STATUS_TH = Object.freeze({
  DRAFT: 'ร่าง',
  PENDING_PAYMENT: 'รอชำระเงิน',
  SUBMITTED: 'ส่งคำขอแล้ว',
  IN_REVIEW: 'กำลังตรวจสอบ',
  NEED_FIX: 'รอแก้ไขเอกสาร',
  PENDING_APPROVAL: 'รออนุมัติ',
  APPROVED: 'อนุมัติ',
  COMPLETED: 'เสร็จสิ้น',
  REJECTED: 'ไม่อนุมัติ',
  CANCELLED: 'ยกเลิก',
});
const STATUSES = Object.keys(STATUS_TH);
// สถานะที่ "ปิดแล้ว" (sla-level = closed)
const CLOSED_STATUSES = ['COMPLETED', 'REJECTED', 'CANCELLED'];
// งานคงค้าง (BR-25)
const BACKLOG_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'NEED_FIX', 'PENDING_APPROVAL', 'APPROVED'];

const LEVEL_TH = Object.freeze({
  normal: 'ปกติ',
  near: 'ใกล้ครบกำหนด',
  overdue: 'เกินกำหนด',
  paused: 'หยุดนับ',
  closed: 'ปิดแล้ว',
});

const ROLE_TH = Object.freeze({
  citizen: 'ประชาชน',
  officer: 'เจ้าหน้าที่',
  head: 'หัวหน้าฝ่าย',
  executive: 'ผู้บริหาร',
  auditor: 'ผู้ตรวจสอบภายใน',
  admin: 'ผู้ดูแลระบบ',
});
const ROLES = Object.keys(ROLE_TH);

const DEPT_TH = Object.freeze({ registry: 'ฝ่ายทะเบียน', works: 'ฝ่ายโยธา' });

// หน้าตั้งต้นหลังล็อกอิน (CONTRACT §1)
const LANDING = Object.freeze({
  citizen: '/citizen',
  officer: '/officer/queue',
  head: '/head/approvals',
  executive: '/dashboard',
  auditor: '/audit',
  admin: '/admin/services',
});

const SERVICE_NAME = Object.freeze({
  'SV-01': 'ขอหนังสือรับรอง',
  'SV-02': 'ขออนุญาตประกอบกิจการ',
  'SV-03': 'ขออนุญาตก่อสร้าง/ต่อเติมอาคาร',
});

// เอกสารตามบริการ (CONTRACT §4.3) · ลำดับ = ลำดับใน missing-docs
const SERVICE_DOCS = Object.freeze({
  'SV-01': [{ docKey: 'id-card', name: 'บัตรประชาชน', required: true, pdfOnly: false }],
  'SV-02': [
    { docKey: 'id-card', name: 'บัตรประชาชน', required: true, pdfOnly: false },
    { docKey: 'map', name: 'แผนที่ตั้ง', required: true, pdfOnly: false },
    { docKey: 'site-photo', name: 'ภาพสถานที่', required: false, pdfOnly: false },
  ],
  'SV-03': [
    { docKey: 'id-card', name: 'บัตรประชาชน', required: true, pdfOnly: false },
    { docKey: 'plan', name: 'แบบแปลน', required: true, pdfOnly: true },
    { docKey: 'deed', name: 'โฉนด', required: true, pdfOnly: false },
  ],
});

// เหตุการณ์ Audit 10 แบบ (BR-27)
const AUDIT_EVENTS = Object.freeze([
  'STAFF_LOGIN', 'CLAIM', 'RETURN', 'FORWARD', 'APPROVE', 'REJECT', 'ISSUE', 'UNMASK', 'EXPORT', 'ADMIN_CHANGE',
]);

module.exports = {
  STATUS_TH, STATUSES, CLOSED_STATUSES, BACKLOG_STATUSES,
  LEVEL_TH, ROLE_TH, ROLES, DEPT_TH, LANDING,
  SERVICE_NAME, SERVICE_DOCS, AUDIT_EVENTS,
};
