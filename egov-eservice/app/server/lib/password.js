'use strict';
// รหัสผ่านเจ้าหน้าที่ (SSO จำลอง) · scrypt + salt · รูปแบบ 'scrypt$<salt hex>$<hash hex>'
//   B02 seed: password_hash = hashPassword('Test@1234')
//   B03 login: verifyPassword('Test@1234', row.password_hash)
const crypto = require('crypto');

const PARAMS = { N: 4096, r: 8, p: 1 }; // เบาพอให้ reset เร็ว (ระบบทดสอบ)
const memo = new Map();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 32, PARAMS).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(pw, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const key = `${salt}|${pw}`;
  let calc = memo.get(key);
  if (!calc) {
    calc = crypto.scryptSync(String(pw), salt, 32, PARAMS).toString('hex');
    if (memo.size > 1000) memo.clear();
    memo.set(key, calc);
  }
  const a = Buffer.from(calc, 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { hashPassword, verifyPassword };
