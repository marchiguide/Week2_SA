'use strict';
// เวลา Asia/Bangkok (+07:00 ตายตัว ไม่มี DST) · ไม่พึ่ง TZ ของเครื่องหรือ ICU
// ทุกค่าเวลาใน API/DB เป็นสตริง ISO รูป 'YYYY-MM-DDTHH:mm:ss+07:00' (เรียงตามตัวอักษร = เรียงตามเวลา)

const OFFSET_MS = 7 * 60 * 60 * 1000;
const MONTHS_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const pad = (n, w = 2) => String(n).padStart(w, '0');

function toDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return fromBkk(...v.split('-').map(Number));
    const d = parseIso(v);
    if (d) return d;
  }
  throw new TypeError(`ไม่ใช่เวลา: ${v}`);
}

// ส่วนประกอบเวลาไทย: { y, m(1-12), d, hh, mm, ss, dow(0=อา..6=ส) }
function bkkParts(v) {
  const t = new Date(toDate(v).getTime() + OFFSET_MS);
  return {
    y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(),
    hh: t.getUTCHours(), mm: t.getUTCMinutes(), ss: t.getUTCSeconds(), ms: t.getUTCMilliseconds(),
    dow: t.getUTCDay(),
  };
}

// สร้าง Date จากเวลาไทย (เดือน 1-12)
function fromBkk(y, m, d, hh = 0, mm = 0, ss = 0, ms = 0) {
  return new Date(Date.UTC(y, m - 1, d, hh, mm, ss, ms) - OFFSET_MS);
}

// '2026-12-04T16:30:00+07:00'
function toIso(v) {
  if (v == null) return null;
  const p = bkkParts(v);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.hh)}:${pad(p.mm)}:${pad(p.ss)}+07:00`;
}

// '2026-12-04' (วันที่ตามเวลาไทย)
function bkkDate(v) {
  const p = bkkParts(v);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

// ISO แบบเข้ม: ต้องมีวัน+เวลา และ offset (Z หรือ ±HH:MM) · วันที่ต้องมีจริง · ผิด → null
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;
function parseIso(s) {
  if (typeof s !== 'string') return null;
  const m = ISO_RE.exec(s.trim());
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss = '0', ms = '0', off] = m;
  const Y = +y, M = +mo, D = +d, H = +hh, MI = +mi, S = +ss;
  if (M < 1 || M > 12 || D < 1 || H > 23 || MI > 59 || S > 59) return null;
  const dim = new Date(Date.UTC(Y, M, 0)).getUTCDate();
  if (D > dim) return null;
  let offMs = 0;
  if (off !== 'Z') {
    const sign = off[0] === '-' ? -1 : 1;
    const [oh, om] = off.slice(1).split(':').map(Number);
    if (oh > 14 || om > 59) return null;
    offMs = sign * (oh * 60 + om) * 60000;
  }
  const t = Date.UTC(Y, M - 1, D, H, MI, S, Number(ms.padEnd(3, '0'))) - offMs;
  return new Date(t);
}

const buddhistYear = (v) => bkkParts(v).y + 543;

// '4 ธ.ค. 2569 16:30' (CONTRACT §0.2)
function thaiDateTime(v) {
  if (v == null || v === '') return '';
  const p = bkkParts(v);
  return `${p.d} ${MONTHS_TH[p.m - 1]} ${p.y + 543} ${pad(p.hh)}:${pad(p.mm)}`;
}

// '2 ก.พ. 2570' · รับ 'YYYY-MM-DD' หรือเวลา
function thaiDate(v) {
  if (v == null || v === '') return '';
  const p = bkkParts(v);
  return `${p.d} ${MONTHS_TH[p.m - 1]} ${p.y + 543}`;
}

// '฿1,010' (จำนวนเต็มบาท · A-04)
function money(n) {
  if (n == null || n === '') return '';
  const v = Math.round(Number(n));
  const s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${v < 0 ? '-' : ''}฿${s}`;
}

// บวก/ลบวันปฏิทินของวันที่ 'YYYY-MM-DD'
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// วันในสัปดาห์ของ 'YYYY-MM-DD' (0=อา..6=ส)
function dayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

module.exports = {
  OFFSET_MS, MONTHS_TH, pad,
  toDate, bkkParts, fromBkk, toIso, bkkDate, parseIso, buddhistYear,
  thaiDateTime, thaiDate, money, addDays, dayOfWeek,
};
