'use strict';
// ข้อความ error ตรงตัวอักษรตาม CONTRACT §5 · รูปแบบ API {"code":"...","message":"..."} (CONTRACT §0.6)
//
//   const { sendError, HttpError, MESSAGES } = require('../lib/errors');
//   return sendError(res, 409, 'ALREADY_CLAIMED');
//   return sendError(res, 401, 'OTP_INVALID', { attemptsLeft: 1 });
//   return sendError(res, 409, 'MISSING_DOCS', { message: 'ยังขาดเอกสาร: แบบแปลน, โฉนด', missing: ['แบบแปลน', 'โฉนด'] });
//   throw new HttpError(403, 'FORBIDDEN');          // ภายใน route ที่ห่อด้วย wrap() หรือ handler sync

const MESSAGES = Object.freeze({
  INVALID_ID: 'เลขบัตรประชาชนไม่ถูกต้อง',
  OTP_INVALID: 'รหัส OTP ไม่ถูกต้อง',
  LOCKED: 'ผิดเกินกำหนด เลขบัตรนี้ถูกล็อก 15 นาที',
  INVALID_CREDENTIALS: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
  INVALID_MOBILE: 'เบอร์มือถือต้องเป็นตัวเลข 10 หลักขึ้นต้นด้วย 0',
  CONSENT_REQUIRED: 'กรุณายินยอมการประมวลผลข้อมูลส่วนบุคคล (PDPA)',
  INVALID_QTY: 'จำนวนฉบับต้อง 1–5 ฉบับ', // en dash U+2013
  INVALID_AREA: 'กรุณาระบุพื้นที่ 1–500 ตร.ม.', // en dash U+2013
  AREA_TOO_LARGE: 'พื้นที่เกิน 500 ตร.ม. กรุณายื่นที่สำนักงาน',
  FILE_TOO_LARGE: 'ไฟล์ใหญ่เกิน 5 MB',
  FILE_TYPE: 'รองรับเฉพาะไฟล์ PDF, JPG, PNG',
  FILE_COUNT: 'แนบได้สูงสุด 5 ไฟล์ต่อคำขอ',
  PLAN_NOT_PDF: 'แบบแปลนต้องเป็นไฟล์ PDF เท่านั้น',
  MISSING_DOCS: 'ยังขาดเอกสาร:', // ใช้ missingDocsMessage() เพื่อได้ 'ยังขาดเอกสาร: แบบแปลน, โฉนด'
  QR_EXPIRED: 'QR หมดอายุ กรุณาสร้าง QR ใหม่',
  AMOUNT_MISMATCH: 'ยอดเงินไม่ตรงกับค่าธรรมเนียม',
  NOT_FOUND: 'ไม่พบคำขอ',
  CANNOT_CANCEL: 'ยกเลิกไม่ได้ คำขอมีเจ้าหน้าที่รับเรื่องแล้ว',
  FIX_WINDOW_EXPIRED: 'หมดเวลาแก้ไขแล้ว คำขอถูกยกเลิก',
  ALREADY_CLAIMED: 'มีเจ้าหน้าที่รับเรื่องนี้แล้ว',
  WORKLOAD_LIMIT: 'รับงานได้สูงสุด 10 เรื่อง',
  RETURN_LIMIT: 'ตีกลับได้สูงสุด 2 ครั้ง',
  REASON_TOO_SHORT: 'กรุณากรอกเหตุผลอย่างน้อย 10 ตัวอักษร',
  REASON_REQUIRED: 'กรุณากรอกเหตุผล',
  INVALID_STATE: 'สถานะคำขอไม่ถูกต้องสำหรับรายการนี้',
  FORBIDDEN: 'ไม่มีสิทธิ์ทำรายการนี้',
  FORBIDDEN_PAGE: 'ไม่มีสิทธิ์เข้าถึงหน้านี้',
  UNAUTHENTICATED: 'กรุณาเข้าสู่ระบบ',
  INVALID_FEE: 'ค่าธรรมเนียมต้องเป็นจำนวนเต็ม 0–100,000 บาท', // en dash
  INVALID_SLA: 'SLA ต้องเป็นจำนวนเต็ม 1–60 วันทำการ', // en dash
  DUPLICATE_HOLIDAY: 'มีวันหยุดนี้อยู่แล้ว',
  SELF_ROLE_CHANGE: 'ไม่สามารถเปลี่ยนบทบาทของตัวเองได้',
  METHOD_NOT_ALLOWED: 'Method Not Allowed',
  // ไม่อยู่ในตาราง 5 (test ตรวจเฉพาะ code)
  INVALID_TIME: 'รูปแบบเวลาไม่ถูกต้อง (ต้องเป็น ISO 8601 พร้อม offset เช่น 2026-12-01T09:00:00+07:00)',
  BAD_REQUEST: 'ข้อมูลที่ส่งมาไม่ถูกต้อง',
  INTERNAL: 'เกิดข้อผิดพลาดภายในระบบ',
});

// 'ยังขาดเอกสาร: แบบแปลน, โฉนด'
function missingDocsMessage(names) {
  return `ยังขาดเอกสาร: ${names.join(', ')}`;
}

class HttpError extends Error {
  constructor(status, code, extra = {}) {
    const message = extra.message || MESSAGES[code] || code;
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
  toJSON() {
    const { message: _m, ...rest } = this.extra || {};
    return { code: this.code, message: this.message, ...rest };
  }
}

function errorBody(code, extra = {}) {
  const { message, ...rest } = extra;
  return { code, message: message || MESSAGES[code] || code, ...rest };
}

function sendError(res, status, code, extra = {}) {
  return res.status(status).json(errorBody(code, extra));
}

// ห่อ handler async ของ Express 4 ให้ส่ง error ต่อ next()
const wrap = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.catch === 'function') r.catch(next);
  } catch (e) {
    next(e);
  }
};

module.exports = { MESSAGES, HttpError, sendError, errorBody, missingDocsMessage, wrap };
