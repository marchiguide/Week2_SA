'use strict';
// ข้อมูลส่วนบุคคล (NFR-04 · DECISIONS §11 · BR-24)
// เลขบัตรและเบอร์โทรเก็บเข้ารหัส AES-256-GCM เท่านั้น · ค้นหาด้วย blind index (HMAC-SHA256)
// ห้ามเขียนเลขบัตร/เบอร์ตรง ๆ ลงตารางใด ๆ หรือ log (TC-NFR-04 grep ไฟล์ DB_PATH)
//
//   const pii = require('../lib/pii');
//   users.id_no_enc  = pii.encrypt('1101700123456')
//   users.id_no_hash = pii.blindIndex('1101700123456')     // ใช้ WHERE id_no_hash = ?
//   users.id_masked  = pii.maskId('1101700123456')         // 'X-XXXX-XXXXX-45-6' (เก็บได้ ไม่ใช่ข้อมูลเต็ม)
//   pii.decrypt(row.id_no_enc) → '1101700123456'
const crypto = require('crypto');
const config = require('../config');

const ENC_KEY = crypto.createHash('sha256').update(`enc:${config.piiKey}`).digest(); // 32 bytes
const IDX_KEY = crypto.createHash('sha256').update(`idx:${config.piiKey}`).digest();

function encrypt(plain) {
  if (plain == null || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`;
}

function decrypt(enc) {
  if (enc == null || enc === '') return null;
  const raw = Buffer.from(String(enc).replace(/^v1:/, ''), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

function blindIndex(value) {
  if (value == null || value === '') return null;
  return crypto.createHmac('sha256', IDX_KEY).update(String(value)).digest('hex');
}

// BR-01: 13 หลัก และหลักที่ 13 = (11 − (Σ หลักที่ 1..12 × น้ำหนัก 13..2) mod 11) mod 10
// (ตรวจกับ seed แล้ว: 1101700123456 ✓ 3100600987659 ✓ 5500400111221 ✓ 1909900555015 ✓ 1101700123457 ✗)
function isValidThaiId(id) {
  const s = String(id ?? '');
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
}

// '1101700123456' → '1-1017-00123-45-6'
function formatId(id) {
  const s = String(id ?? '');
  if (!/^\d{13}$/.test(s)) return s;
  return `${s[0]}-${s.slice(1, 5)}-${s.slice(5, 10)}-${s.slice(10, 12)}-${s[12]}`;
}

// '1101700123456' → 'X-XXXX-XXXXX-45-6' (BR-24 เห็น 3 หลักท้าย)
function maskId(id) {
  const s = String(id ?? '');
  if (!/^\d{13}$/.test(s)) return 'X-XXXX-XXXXX-XX-X';
  return `X-XXXX-XXXXX-${s.slice(10, 12)}-${s[12]}`;
}

// 'สมชาย ใจดี' → 'สมชาย ใ***' · ไม่มีนามสกุล → 'สมชาย ***' (BR-23 · A-54)
function maskName(full) {
  const parts = String(full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '***';
  if (parts.length === 1) return `${parts[0]} ***`;
  const last = parts[parts.length - 1];
  return `${parts.slice(0, -1).join(' ')} ${Array.from(last)[0]}***`;
}

module.exports = { encrypt, decrypt, blindIndex, isValidThaiId, formatId, maskId, maskName };
