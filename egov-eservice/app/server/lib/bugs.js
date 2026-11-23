'use strict';
// ตัวอ่าน BUG_MODE (BUGS.md · DECISIONS §15-16)
//   BUG_MODE=B03,B07  → เปิดบั๊ก B03 และ B07 · ไม่ตั้ง/ว่าง → เว็บถูกต้อง 100%
//
//   const { bug } = require('../lib/bugs');
//   if (bug('B05')) { ... พฤติกรรมผิดตาม BUGS.md ... } else { ... ถูกต้อง ... }
//
// กติกา (BUGS.md §1): เปลี่ยนเฉพาะจุดที่ระบุ · ไม่เปลี่ยนข้อความ · ไม่เปลี่ยน seed · อยู่ในตรรกะฝั่งเซิร์ฟเวอร์
const config = require('../config');

const KNOWN = ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B09', 'B10', 'B11', 'B12'];

function parse(raw) {
  return [...new Set(String(raw || '')
    .split(/[,\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .map((s) => (/^B\d$/.test(s) ? `B0${s.slice(1)}` : s)))]
    .filter((s) => KNOWN.includes(s));
}

const active = new Set(parse(config.bugModeRaw));

function bug(code) {
  const c = String(code).toUpperCase();
  if (!KNOWN.includes(c)) throw new Error(`รหัสบั๊กไม่รู้จัก: ${code}`);
  return active.has(c);
}

module.exports = {
  bug,
  isOn: bug,
  list: () => KNOWN.filter((c) => active.has(c)),
  parse,
  KNOWN,
};
