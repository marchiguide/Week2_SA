'use strict';
// ค่าตั้งจากตัวแปรสภาพแวดล้อม (อ่านครั้งเดียวตอนเริ่ม) · ใช้ร่วมทุกบล็อก
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..');

function flag(v) {
  return v === '1' || v === 'true' || v === 'TRUE' || v === 'yes';
}

const config = {
  appRoot: APP_ROOT,
  port: Number(process.env.PORT || 3000),
  // CONTRACT §0.11: DB_PATH ชี้ไฟล์ฐานข้อมูล (TC-NFR-04 inspection)
  dbPath: path.resolve(process.env.DB_PATH || path.join(APP_ROOT, 'data', 'app.db')),
  // CONTRACT §0.8: TEST_MODE=1 เปิด /api/test/* · ไม่ตั้ง → 404
  testMode: flag(process.env.TEST_MODE),
  // BUG_MODE อ่านผ่าน server/lib/bugs.js เท่านั้น
  bugModeRaw: process.env.BUG_MODE || '',
  // ที่อยู่เว็บสำหรับสร้างลิงก์ (เช่น QR /verify/<รหัส>) · ถ้าไม่ตั้งใช้ host ของ request
  baseUrl: (process.env.BASE_URL || '').replace(/\/+$/, ''),
  // คีย์ทดสอบ (ตัวจำลองทั้งหมด · ไม่ใช่ความลับจริง) · เปลี่ยนแล้วข้อมูลเข้ารหัสเดิมอ่านไม่ได้ → reset ใหม่
  piiKey: process.env.PII_KEY || 'egov-eservice-test-pii-key-v1',
  docSignKey: process.env.DOC_SIGN_KEY || 'egov-eservice-test-doc-sign-key-v1',
  // CONTRACT §0.10: รับ body ได้อย่างน้อย 6 MB (เผื่อไว้ 12 MB)
  bodyLimitBytes: 12 * 1024 * 1024,
  // ค่าเริ่มต้นนาฬิกาหลัง reset (DECISIONS §0 · A-01)
  defaultClock: '2026-12-01T09:00:00+07:00',
  logRequests: process.env.LOG_REQUESTS !== '0',
};

module.exports = config;
