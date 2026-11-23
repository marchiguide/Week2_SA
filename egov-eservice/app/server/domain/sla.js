'use strict';
// B07 · SLA วันทำการ + ระดับเตือน + แจ้งเตือน + ยกเลิกอัตโนมัติ 168 ชม.
// ที่มา: REQUIREMENTS BR-12 BR-13 BR-14 BR-15 BR-20 · DECISIONS §0 §8 §9 §18 · CONTRACT §0.7 §4.2 · TEST-DATA §8 · BUGS B03 B04
//
// ── ใช้งานจากบล็อกอื่น ─────────────────────────────────────────────────────────────
//   const sla = require('../domain/sla');      // require ครั้งแรกจะลงทะเบียน hook ก่อนทุก request ให้เอง
//
//   ชำระสำเร็จ (B06):     due_at = sla.dueAtForPayment(paidAtIso, serviceId)          // คำนวณครั้งเดียว (A-42)
//   ตีกลับ (B08):         fix_deadline = sla.fixDeadlineFor(returnedAtIso)             // + 168 ชม.
//   ส่งแก้ไข (B08/B11):   if (sla.isFixExpired(row)) → 409 · ไม่งั้น const r = sla.applyResubmit(row, nowIso)
//                         → อัปเดต cases.due_at + case_returns (resubmitted_at, paused_days) ให้แล้ว · ผู้เรียกเปลี่ยนสถานะเอง
//   ระดับเตือน (ทุกหน้า/API): sla.level(row) → 'normal'|'near'|'overdue'|'paused'|'closed'|null
//                         หลายแถว: const ctx = sla.context(); rows.map((r) => sla.level(r, ctx))
//                         ข้อความไทย: sla.levelLabel(level) ('ปกติ' 'ใกล้ครบกำหนด' 'เกินกำหนด' 'หยุดนับ' 'ปิดแล้ว')
//   กระดิ่ง (B12):        sla.listNotifications(userId) → [{id, caseNo, level, text, createdAt}] · sla.bellCount(userId)
//   ทันกำหนด (B09):       sla.isOnTime(closedAt, dueAt)  (closed_at ≤ due_at รวมวินาทีที่ 16:30:00)
//
//   row รับได้ทั้งแถว DB (status, due_at, ...) และรูป API (status, dueAt, ...)
//
// ── hook ก่อนทุก request (ยกเว้น /api/test/* · /static/*) ── CONTRACT §0.7 · A-30 A-46
//   order  5 'sla-fill-due'  : คำขอที่ชำระแล้วแต่ due_at ว่าง → คำนวณจาก paid_at (กันลืม · ปกติ B06 ตั้งเองตอนชำระ)
//   order 10 'auto-cancel'   : NEED_FIX ที่ ตอนนี้ ≥ ตีกลับ + 168 ชม. → CANCELLED (cancelled_at = เส้นตาย · ไทม์ไลน์ AUTO_CANCEL)
//   order 20 'sla-notify'    : ประเมินระดับปัจจุบันของคำขอที่ยังไม่ปิด → INSERT OR IGNORE แจ้งเตือน (1 ครั้งต่อระดับต่อคำขอต่อคน)
//
// ── BUG_MODE ──
//   B03: วันทำการ = จันทร์–ศุกร์ อย่างเดียว (ไม่ข้ามวันหยุดในตาราง) · ใช้ฟังก์ชันเดียวทั้งกำหนดเสร็จ วันหยุดนับ และวันคงเหลือ
//        (DECISIONS §18 "B03 กระทบอะไร") · ไม่แตะ due_at ของ seed (A-35)
//   B04: ส่งแก้ไขแล้วไม่ขยายกำหนดเสร็จ (หยุดนับ 0 วัน) · จุดอื่นเหมือนเดิม
//   ฟังก์ชันบริสุทธิ์รับ opts.bugs = { B03: true/false, B04: true/false } เพื่อ override BUG_MODE ใน unit test ได้
const clock = require('../lib/clock');
const time = require('../lib/time');
const hooks = require('../lib/hooks');
const bugs = require('../lib/bugs');
const { LEVEL_TH, CLOSED_STATUSES } = require('../lib/labels');

// ─── ค่าคงที่ ───────────────────────────────────────────────────────────────────────────
const CUTOFF_SECONDS = 16 * 3600 + 30 * 60; // 16:30:00 (A-03) · ตั้งแต่ 16:30:00 นับเป็นวันทำการถัดไป
const DUE_HH = 16;
const DUE_MM = 30;
const FIX_WINDOW_HOURS = 168; // 7 วันปฏิทิน (A-21)
const FIX_WINDOW_MS = FIX_WINDOW_HOURS * 3600 * 1000;
// คำขอที่ยังเดิน SLA (ไม่ปิด ไม่หยุดนับ) → มีระดับ normal/near/overdue และถูกประเมินแจ้งเตือน
const ACTIVE_STATUSES = Object.freeze(['SUBMITTED', 'IN_REVIEW', 'PENDING_APPROVAL', 'APPROVED']);
const LEVELS = Object.freeze(['normal', 'near', 'overdue', 'paused', 'closed']);
const NOTIFY_LEVELS = Object.freeze(['near', 'overdue']);
const MAX_SCAN_DAYS = 3660; // กันวนไม่รู้จบถ้าตารางวันหยุดผิดปกติ

// ─── ตัวช่วยภายใน ──────────────────────────────────────────────────────────────────────
function bugOn(code, opts) {
  if (opts && opts.bugs && Object.prototype.hasOwnProperty.call(opts.bugs, code)) return !!opts.bugs[code];
  return bugs.bug(code);
}

function toHolidaySet(holidays) {
  if (holidays instanceof Set) return holidays;
  if (!holidays) return new Set();
  return new Set([...holidays].map((h) => (typeof h === 'string' ? h : h.date)));
}

function ms(v) {
  if (v == null || v === '') return NaN;
  if (typeof v === 'string') {
    const d = time.parseIso(v);
    return d ? d.getTime() : NaN;
  }
  return time.toDate(v).getTime();
}

// 'YYYY-MM-DD' → ISO เวลา 16:30:00 +07:00
function dueIsoOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return time.toIso(time.fromBkk(y, m, d, DUE_HH, DUE_MM, 0));
}

const pick = (row, snake, camel) => {
  if (!row) return undefined;
  if (row[snake] !== undefined) return row[snake];
  return row[camel];
};

// ─── วันทำการ (BR-12) · ฟังก์ชันตัวเดียวใช้ทุกที่ (B03 กระทบทั้งหมด) ──────────────────────────
// วันทำการ = จันทร์–ศุกร์ ที่ไม่อยู่ในตารางวันหยุด (A-02) · B03: ไม่ดูตารางวันหยุด
function isBusinessDay(dateStr, holidays, opts) {
  const dow = time.dayOfWeek(dateStr);
  if (dow === 0 || dow === 6) return false;
  if (bugOn('B03', opts)) return true; // BUG B03: ข้ามแค่เสาร์-อาทิตย์
  return !toHolidaySet(holidays).has(dateStr);
}

// วันทำการแรกที่ "หลัง" dateStr (ไม่รวม dateStr)
function nextBusinessDay(dateStr, holidays, opts) {
  const hs = toHolidaySet(holidays);
  let d = dateStr;
  for (let i = 0; i < MAX_SCAN_DAYS; i += 1) {
    d = time.addDays(d, 1);
    if (isBusinessDay(d, hs, opts)) return d;
  }
  throw new Error(`ไม่พบวันทำการหลัง ${dateStr}`);
}

// วันทำการที่ n หลัง dateStr (n = 0 → dateStr เดิม)
function addBusinessDays(dateStr, n, holidays, opts) {
  const hs = toHolidaySet(holidays);
  let d = dateStr;
  for (let i = 0; i < n; i += 1) d = nextBusinessDay(d, hs, opts);
  return d;
}

// จำนวนวันทำการในช่วง (fromDate, toDate] ตามวันที่ (ไม่นับวันแรก นับวันสุดท้าย) · toDate ≤ fromDate → 0
function countBusinessDays(fromDate, toDate, holidays, opts) {
  if (!(toDate > fromDate)) return 0;
  const hs = toHolidaySet(holidays);
  let n = 0;
  let d = fromDate;
  for (let i = 0; i < MAX_SCAN_DAYS && d < toDate; i += 1) {
    d = time.addDays(d, 1);
    if (isBusinessDay(d, hs, opts)) n += 1;
  }
  return n;
}

// D0: วันที่ชำระ ถ้าเป็นวันทำการและก่อน 16:30:00 · ไม่เช่นนั้นวันทำการถัดไป (BR-12 · A-03)
function startDay(paidAt, holidays, opts) {
  const p = time.bkkParts(paidAt);
  const date = time.bkkDate(paidAt);
  const secs = p.hh * 3600 + p.mm * 60 + p.ss;
  if (isBusinessDay(date, holidays, opts) && secs < CUTOFF_SECONDS) return date;
  return nextBusinessDay(date, holidays, opts);
}

// กำหนดเสร็จ = วันทำการที่ N หลัง D0 เวลา 16:30 (BR-12) → ISO +07:00
function computeDueAt(paidAt, slaDays, holidays, opts) {
  const n = Number(slaDays);
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`SLA ไม่ถูกต้อง: ${slaDays}`);
  const hs = toHolidaySet(holidays);
  const d0 = startDay(paidAt, hs, opts);
  return dueIsoOf(addBusinessDays(d0, n, hs, opts));
}

// ─── หยุดนับระหว่าง NEED_FIX (BR-13) ─────────────────────────────────────────────────────
// วันทำการใน (วันที่ตีกลับ, วันที่ส่งแก้ไข] นับตามวันที่ ไม่ขึ้นกับเวลา
function pausedBusinessDays(returnedAt, resubmittedAt, holidays, opts) {
  return countBusinessDays(time.bkkDate(returnedAt), time.bkkDate(resubmittedAt), holidays, opts);
}

// กำหนดเดิม + n วันทำการ (คงเวลา 16:30)
function extendDueAt(dueAt, n, holidays, opts) {
  if (!n) return time.toIso(dueAt);
  return dueIsoOf(addBusinessDays(time.bkkDate(dueAt), n, holidays, opts));
}

// คำนวณผลการส่งแก้ไข → { pausedDays, dueAt } · B04: ไม่หยุดนับ (0 วัน กำหนดเดิม)
function resubmitDue({ dueAt, returnedAt, resubmittedAt }, holidays, opts) {
  if (!dueAt) return { pausedDays: 0, dueAt: dueAt || null };
  if (bugOn('B04', opts) || !returnedAt) return { pausedDays: 0, dueAt: time.toIso(dueAt) }; // BUG B04
  const hs = toHolidaySet(holidays);
  const pausedDays = pausedBusinessDays(returnedAt, resubmittedAt, hs, opts);
  return { pausedDays, dueAt: extendDueAt(dueAt, pausedDays, hs, opts) };
}

// ─── ระดับเตือน (BR-14 · CONTRACT §4.2 · A-17 A-33) ──────────────────────────────────────
// วันคงเหลือ = จำนวนวันทำการหลังวันนี้ถึงวันกำหนดเสร็จ (รวมวันกำหนด)
function remainingBusinessDays(now, dueAt, holidays, opts) {
  return countBusinessDays(time.bkkDate(now), time.bkkDate(dueAt), holidays, opts);
}

// → 'closed' | 'paused' | 'overdue' | 'near' | 'normal' | null (ร่าง/รอชำระ/ไม่มีกำหนด)
function slaLevel(row, now, holidays, opts) {
  const status = pick(row, 'status', 'status');
  if (CLOSED_STATUSES.includes(status)) return 'closed';
  if (status === 'NEED_FIX') return 'paused';
  const dueAt = pick(row, 'due_at', 'dueAt');
  if (!dueAt || !ACTIVE_STATUSES.includes(status)) return null;
  const nowMs = ms(now);
  if (nowMs > ms(dueAt)) return 'overdue'; // 16:30:00 ยังไม่เกิน · 16:30:01 เกิน
  return remainingBusinessDays(now, dueAt, holidays, opts) <= 1 ? 'near' : 'normal';
}

const levelLabel = (level) => (level ? LEVEL_TH[level] || '' : '');

// ─── เวลาแก้ไข 168 ชม. (BR-20 · A-21 A-46) ──────────────────────────────────────────────
function fixDeadlineFor(returnedAt) {
  return time.toIso(ms(returnedAt) + FIX_WINDOW_MS);
}

function fixDeadlineOf(row) {
  const fd = pick(row, 'fix_deadline', 'fixDeadline');
  if (fd) return time.toIso(fd);
  const ra = pick(row, 'returned_at', 'returnedAt');
  return ra ? fixDeadlineFor(ra) : null;
}

// เลยเวลาแก้ไขแล้ว ⇔ ตอนนี้ ≥ ตีกลับ + 168:00 (167:59 ยังส่งได้ · 168:00 ยกเลิก)
function isFixExpired(row, now = clock.now()) {
  const fd = fixDeadlineOf(row);
  if (!fd) return false;
  return ms(now) >= ms(fd);
}

// ทันกำหนด ⇔ closed_at ≤ กำหนดเสร็จ (DECISIONS §18)
function isOnTime(closedAt, dueAt) {
  if (!closedAt || !dueAt) return false;
  return ms(closedAt) <= ms(dueAt);
}

// ─── ส่วนที่ใช้ฐานข้อมูล ─────────────────────────────────────────────────────────────────
// require แบบหน่วงเวลา: ฟังก์ชันบริสุทธิ์ด้านบนใช้ได้โดยไม่เปิด DB
let dbMod = null;
function getDb() {
  // eslint-disable-next-line global-require
  if (!dbMod) dbMod = require('../db');
  return dbMod.db;
}

function loadHolidays() {
  try {
    return new Set(getDb().prepare('SELECT date FROM holidays').all().map((r) => r.date));
  } catch (e) {
    if (/no such table/i.test(String(e && e.message))) return new Set();
    throw e;
  }
}

// ชุดค่าสำหรับคำนวณหลายแถวในครั้งเดียว: { now, holidays }
function context(now = clock.now()) {
  return { now, holidays: loadHolidays() };
}

// ระดับของแถวคำขอ (ใช้นาฬิกากลาง + ตารางวันหยุดปัจจุบัน)
function level(row, ctx = context(), opts) {
  return slaLevel(row, ctx.now, ctx.holidays, opts);
}

function levelInfo(row, ctx = context(), opts) {
  const lv = level(row, ctx, opts);
  const dueAt = pick(row, 'due_at', 'dueAt') || null;
  const remainingDays = (lv === 'normal' || lv === 'near')
    ? remainingBusinessDays(ctx.now, dueAt, ctx.holidays, opts) : null;
  return { level: lv, label: levelLabel(lv), dueAt, remainingDays };
}

// กำหนดเสร็จตอนชำระ (ใช้ตารางวันหยุด ณ ตอนนี้ · ไม่คำนวณใหม่ภายหลัง A-42)
// serviceOrSla: 'SV-01' (อ่าน services.sla_days) หรือจำนวนวันทำการ
function dueAtForPayment(paidAt, serviceOrSla, opts) {
  let n = serviceOrSla;
  if (typeof serviceOrSla === 'string' && !/^\d+$/.test(serviceOrSla)) {
    const s = getDb().prepare('SELECT sla_days FROM services WHERE id = ?').get(serviceOrSla);
    if (!s) throw new Error(`ไม่พบบริการ ${serviceOrSla}`);
    n = s.sla_days;
  }
  return computeDueAt(paidAt, Number(n), loadHolidays(), opts);
}

// ส่งแก้ไข: ขยาย due_at ตามวันทำการที่หยุดนับ (ใช้ตารางวันหยุด ณ เวลาที่ส่งแก้ · A-42)
// อัปเดต cases.due_at และแถว case_returns ล่าสุดที่ยังไม่ส่งแก้ · ไม่เปลี่ยนสถานะ/ผู้ถือ (ผู้เรียกทำเอง)
// เรียกใน transaction เดียวกับการเปลี่ยนสถานะได้ (sync)
function applyResubmit(caseOrId, resubmittedAt = clock.nowIso(), opts) {
  const db = getDb();
  let row = null;
  if (caseOrId && typeof caseOrId === 'object') {
    if (caseOrId.id != null) row = db.prepare('SELECT * FROM cases WHERE id = ?').get(caseOrId.id);
    const no = caseOrId.case_no || caseOrId.caseNo;
    if (!row && no) row = db.prepare('SELECT * FROM cases WHERE case_no = ?').get(no);
  } else if (caseOrId != null) {
    row = db.prepare('SELECT * FROM cases WHERE id = ? OR case_no = ?').get(caseOrId, String(caseOrId));
  }
  if (!row) throw new Error(`ไม่พบคำขอ ${typeof caseOrId === 'object' ? JSON.stringify(caseOrId) : caseOrId}`);
  const at = time.toIso(resubmittedAt);
  const ret = db.prepare(
    'SELECT * FROM case_returns WHERE case_id = ? AND resubmitted_at IS NULL ORDER BY seq DESC LIMIT 1',
  ).get(row.id);
  const returnedAt = row.returned_at || (ret && ret.returned_at) || null;
  const r = resubmitDue({ dueAt: row.due_at, returnedAt, resubmittedAt: at }, loadHolidays(), opts);
  if (r.dueAt !== row.due_at) db.prepare('UPDATE cases SET due_at = ? WHERE id = ?').run(r.dueAt, row.id);
  if (ret) {
    db.prepare('UPDATE case_returns SET resubmitted_at = ?, paused_days = ? WHERE id = ?')
      .run(at, r.pausedDays, ret.id);
  }
  return { caseNo: row.case_no, prevDueAt: row.due_at, dueAt: r.dueAt, pausedDays: r.pausedDays, returnedAt };
}

// ─── hook: เติม due_at ที่ว่าง (กันลืม) ─────────────────────────────────────────────────────
function fillMissingDue(opts) {
  const db = getDb();
  const rows = db.prepare(
    `SELECT c.id, c.paid_at, s.sla_days FROM cases c JOIN services s ON s.id = c.service_id
     WHERE c.case_no IS NOT NULL AND c.paid_at IS NOT NULL AND (c.due_at IS NULL OR c.due_at = '')`,
  ).all();
  if (!rows.length) return 0;
  const hs = loadHolidays();
  const upd = db.prepare('UPDATE cases SET due_at = ? WHERE id = ? AND (due_at IS NULL OR due_at = \'\')');
  for (const r of rows) upd.run(computeDueAt(r.paid_at, r.sla_days, hs, opts), r.id);
  return rows.length;
}

// ─── hook: ยกเลิกอัตโนมัติเมื่อเลย 168 ชม. (BR-20 · A-46) ───────────────────────────────────
function runAutoCancel(now = clock.now()) {
  const db = getDb();
  const nowIso = time.toIso(now);
  const rows = db.prepare("SELECT * FROM cases WHERE status = 'NEED_FIX'").all();
  let n = 0;
  for (const row of rows) {
    if (!isFixExpired(row, now)) continue;
    const deadline = fixDeadlineOf(row);
    const info = db.prepare(
      `UPDATE cases SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = 'AUTO_FIX_EXPIRED',
         fix_deadline = COALESCE(fix_deadline, ?), version = version + 1, updated_at = ?
       WHERE id = ? AND status = 'NEED_FIX'`,
    ).run(deadline, deadline, nowIso, row.id);
    if (info.changes !== 1) continue;
    db.prepare(
      `INSERT INTO case_events (case_id, at, event, from_status, to_status, actor_id, actor_name, step, dept, note)
       VALUES (?, ?, 'AUTO_CANCEL', 'NEED_FIX', 'CANCELLED', NULL, 'ระบบ', ?, ?, ?)`,
    ).run(row.id, deadline, row.step ?? null, row.dept ?? null, `ยกเลิกอัตโนมัติ: เลยเวลาแก้ไข ${FIX_WINDOW_HOURS} ชั่วโมง`);
    n += 1;
  }
  return n;
}

// ─── ผู้รับแจ้งเตือน (BR-15 · A-31 · DECISIONS §18) ───────────────────────────────────────
// มีผู้ถือ → ผู้ถือ · ไม่มีผู้ถือ → เจ้าหน้าที่ทุกคนของแผนกที่เรื่องอยู่ · PENDING_APPROVAL → head
// APPROVED → ผู้ออกเอกสาร · overdue → + head เสมอ (ไม่ซ้ำ)
function caseDept(row) {
  if (row.dept) return row.dept;
  return row.service_id === 'SV-03' && Number(row.step) === 2 ? 'works' : 'registry';
}

function recipientsFor(row, lvl, lookups) {
  const db = getDb();
  const heads = lookups ? lookups.heads()
    : db.prepare("SELECT id FROM users WHERE role = 'head' AND active = 1 ORDER BY id").all().map((u) => u.id);
  const deptOfficers = (dept) => (lookups ? lookups.officers(dept)
    : db.prepare("SELECT id FROM users WHERE role = 'officer' AND dept = ? AND active = 1 ORDER BY id")
      .all(dept).map((u) => u.id));
  const out = [];
  if (row.status === 'PENDING_APPROVAL') {
    out.push(...heads);
  } else if (row.status === 'APPROVED') {
    const issuer = row.issuer_id ?? row.owner_id;
    if (issuer != null) out.push(issuer); else out.push(...deptOfficers(caseDept(row)));
  } else if (row.owner_id != null) {
    out.push(row.owner_id);
  } else {
    out.push(...deptOfficers(caseDept(row)));
  }
  if (lvl === 'overdue') out.push(...heads);
  return [...new Set(out)];
}

function makeLookups() {
  const db = getDb();
  let heads = null;
  const officers = new Map();
  return {
    heads() {
      if (!heads) heads = db.prepare("SELECT id FROM users WHERE role = 'head' AND active = 1 ORDER BY id").all().map((u) => u.id);
      return heads;
    },
    officers(dept) {
      if (!officers.has(dept)) {
        officers.set(dept, db.prepare("SELECT id FROM users WHERE role = 'officer' AND dept = ? AND active = 1 ORDER BY id")
          .all(dept).map((u) => u.id));
      }
      return officers.get(dept);
    },
  };
}

const notificationText = (caseNo, lvl) => `คำขอ ${caseNo} ${LEVEL_TH[lvl]}`;

// ─── hook: ประเมินแจ้งเตือน (A-30: เฉพาะระดับปัจจุบัน ไม่ย้อนแจ้งระดับที่ข้าม) ─────────────────────
function evaluateNotifications(now = clock.now(), opts) {
  const db = getDb();
  const nowIso = time.toIso(now);
  const placeholders = ACTIVE_STATUSES.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT id, case_no, service_id, status, step, dept, owner_id, issuer_id, due_at FROM cases
     WHERE case_no IS NOT NULL AND due_at IS NOT NULL AND status IN (${placeholders})
     ORDER BY case_no`,
  ).all(...ACTIVE_STATUSES);
  if (!rows.length) return 0;
  const hs = loadHolidays();
  const lookups = makeLookups();
  const ins = db.prepare(
    `INSERT OR IGNORE INTO notifications (user_id, case_id, case_no, level, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  let created = 0;
  for (const row of rows) {
    const lvl = slaLevel(row, now, hs, opts);
    if (!NOTIFY_LEVELS.includes(lvl)) continue;
    const text = notificationText(row.case_no, lvl);
    for (const uid of recipientsFor(row, lvl, lookups)) {
      created += ins.run(uid, row.id, row.case_no, lvl, text, nowIso).changes;
    }
  }
  return created;
}

// รายการกระดิ่งของผู้ใช้ (ใหม่สุดก่อน) · CONTRACT §6.3 GET /api/notifications
function listNotifications(userId) {
  return getDb().prepare(
    'SELECT id, case_no, level, text, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC',
  ).all(userId).map((r) => ({ id: r.id, caseNo: r.case_no, level: r.level, text: r.text, createdAt: r.created_at }));
}

// bell-count = จำนวนรายการทั้งหมดของผู้ใช้ (ไม่มีสถานะอ่านแล้ว · A-30)
function bellCount(userId) {
  return getDb().prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(userId).n;
}

// ─── ลงทะเบียน hook (idempotent: hooks.upsert ตามชื่อ) ───────────────────────────────────────
function onRequest(ctx = {}) {
  const now = ctx.now || clock.now();
  const db = getDb();
  db.transaction(() => {
    fillMissingDue();
    runAutoCancel(now);
    evaluateNotifications(now);
  })();
}

function register() {
  const inTx = (fn) => (ctx) => getDb().transaction(() => fn((ctx && ctx.now) || clock.now()))();
  hooks.onRequest('sla-fill-due', inTx(() => fillMissingDue()), 5);
  hooks.onRequest('auto-cancel', inTx((now) => runAutoCancel(now)), 10);
  hooks.onRequest('sla-notify', inTx((now) => evaluateNotifications(now)), 20);
}
register();

module.exports = {
  // ค่าคงที่
  CUTOFF_SECONDS, FIX_WINDOW_HOURS, ACTIVE_STATUSES, LEVELS, NOTIFY_LEVELS,
  // ฟังก์ชันบริสุทธิ์ (holidays = Set/Array ของ 'YYYY-MM-DD' · opts.bugs override BUG_MODE)
  isBusinessDay, nextBusinessDay, addBusinessDays, countBusinessDays, startDay, computeDueAt,
  pausedBusinessDays, extendDueAt, resubmitDue, remainingBusinessDays, slaLevel, levelLabel,
  fixDeadlineFor, fixDeadlineOf, isFixExpired, isOnTime, notificationText,
  // ใช้ฐานข้อมูล
  loadHolidays, context, level, levelInfo, dueAtForPayment, applyResubmit,
  fillMissingDue, runAutoCancel, recipientsFor, evaluateNotifications, listNotifications, bellCount,
  onRequest, register,
};
