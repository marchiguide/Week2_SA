'use strict';
// B09 · Dashboard ผู้บริหาร + รายงานรายเดือน/รายปี + ส่งออก Excel/PDF
// ที่มา: REQUIREMENTS FR-22 FR-23 BR-24 BR-25 BR-26 · DECISIONS §12 §18 · CONTRACT §1 §2.9 §6.4 §6.8 §7 · A-41 A-50
//        TEST-DATA §7 · TEST-PLAN TC-DASH-01..04 · BUGS B10
//
// ── ตัวชี้วัด (BR-25 · DECISIONS §12) ─────────────────────────────────────────────────────────
//   รับเรื่อง        = คำขอที่ชำระสำเร็จ (มีเลขคำขอ) และ paid_at อยู่ในช่วง (รวม CANCELLED ที่เคยชำระ)
//   ปิดงาน          = COMPLETED + REJECTED ที่ closed_at อยู่ในช่วง (CANCELLED ไม่ใช่ปิดงาน)
//   ทันกำหนด        = ปิดงานที่ closed_at ≤ due_at (รวมวินาทีที่ 16:30:00) · นับทั้ง COMPLETED และ REJECTED (sla.isOnTime)
//   ทันกำหนด %      = ทัน ÷ ปิดงาน × 100 ทศนิยม 1 ตำแหน่ง ปัดครึ่งขึ้น (คิดด้วยจำนวนเต็ม ไม่มีปัญหาทศนิยมลอยตัว)
//                     ปิดงาน 0 → จอ/ไฟล์ `–` (U+2013) · API ontimePct = null · PDF `ontime=-`
//   งานคงค้าง        = SUBMITTED + IN_REVIEW + NEED_FIX + PENDING_APPROVAL + APPROVED ณ ตอนนี้ (ไม่ขึ้นกับช่วง · ขึ้นกับบริการ A-41)
//   เกินกำหนดคงค้าง   = งานคงค้างที่ไม่ใช่ NEED_FIX และ ตอนนี้ > due_at
//   งานในมือ         = IN_REVIEW ที่เจ้าหน้าที่ (role officer) แต่ละคนถือ · แสดงทุกคนแม้ 0 · ไม่ขึ้นกับตัวกรอง (A-41)
//   ช่วง (period)    = 'YYYY-MM' (ค.ศ. เวลาไทย) หรือ 'YYYY' = ทั้งปี · รายปีรวมยอดทุกเดือนแล้วคิด % จากยอดรวม (BR-26 ไม่เฉลี่ย %)
//   บริการ (service) = 'ALL' หรือรหัสบริการ (SV-01 SV-02 SV-03) ใช้กับทุกตัวชี้วัดยกเว้นงานในมือ
//
// ── API / หน้า ───────────────────────────────────────────────────────────────────────────────
//   GET /api/dashboard?period=2026-11&service=ALL       executive → {received,closed,onTime,ontimePct,backlog,overdue,workload:[{username,name,count}],
//                                                                   period,service,asOf,display:{received,closed,ontimePct,backlog,overdue}}
//   GET /api/dashboard/export?format=xlsx|pdf&period=…&service=…  executive → ไฟล์ (CONTRACT §7) + Audit EXPORT `<format> <period> <service>`
//   GET /dashboard?period=…&service=…                    executive → หน้า Dashboard (testid ตาม CONTRACT §2.9)
//       เปลี่ยน period-select / service-select แล้วหน้าอัปเดตตัวเลข + ลิงก์ส่งออกผ่าน fetch (ไม่โหลดหน้าใหม่ → ไม่ชนกับการเลือกต่อเนื่อง)
//   ช่วง/บริการ/รูปแบบไม่ถูกต้อง → API 400 BAD_REQUEST · หน้าใช้ค่าเริ่มต้นแทน
//   ไม่ล็อกอิน → 401 UNAUTHENTICATED · บทบาทอื่น → 403 FORBIDDEN (ตัวกันกลางใน auth.js ตรวจก่อนแล้ว ที่นี่ตรวจซ้ำกันพลาด)
//
// ── BR-24 ผู้บริหารไม่เห็นข้อมูลส่วนบุคคล ───────────────────────────────────────────────────────────
//   หน้า/API/ไฟล์ส่งออกมีแต่ตัวเลขรวม + username/ชื่อเจ้าหน้าที่ · ไม่อ่านชื่อผู้ยื่น เลขบัตร หรือเบอร์โทรเลย
//
// ── BUG_MODE ─────────────────────────────────────────────────────────────────────────────────
//   B10: ทันกำหนด % หารด้วย "รับเรื่อง" แทน "ปิดงาน" (พ.ย. 6÷26 = 23.1% · ปี 7÷30 = 23.3% · ธ.ค. 0÷3 = 0.0% · ต.ค. 1÷1 = 100.0%)
//        จอ API และไฟล์ส่งออกใช้สูตรเดียวกัน · onTime/closed ยังถูกต้อง · opts.bugs = { B10: true/false } override ใน unit test ได้
//
// ── export ให้บล็อกอื่น (เช่น B12 web/staff.js) ────────────────────────────────────────────────────
//   computeDashboard({ period, service, now, bugs }) · displayValues(stats) · kpiRows(stats) · parsePeriod(s) · periodLabel(s)
//   periodOptions(now) · serviceOptions() · renderDashboardBody(stats, opts) · sendDashboardPage(req, res)
//   buildXlsx(stats) → Promise<Buffer> · buildPdf(stats) → Promise<Buffer> · kpiAsciiLine(stats)
//   หน้า /dashboard ลงทะเบียนในไฟล์นี้แล้ว (server/routes โหลดก่อน web/) → บล็อกหน้าเว็บไม่ต้องทำซ้ำ
//
// ── unit test (ตารางค่าขอบทุกแถวของ BR-25 BR-26 + TC-DASH-01..04 + B10 + HTTP/ส่งออก/Audit) ─────────────────
//   node --test server/routes/dashboard.js      (ใช้ DB ชั่วคราว ไม่แตะ data/app.db)

// ถ้ารันไฟล์นี้ตรง ๆ (unit test) → ใช้ DB ชั่วคราวก่อน require ใด ๆ ที่อ่าน config
if (require.main === module) {
  /* eslint-disable global-require */
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b09-dash-'));
  process.env.DB_PATH = path.join(tmp, 'test.db');
  process.env.TEST_MODE = '1';
  process.env.LOG_REQUESTS = '0';
  delete process.env.BUG_MODE;
  process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } });
  /* eslint-enable global-require */
}

const express = require('express');
const { db } = require('../db');
const clock = require('../lib/clock');
const time = require('../lib/time');
const audit = require('../lib/audit');
const bugs = require('../lib/bugs');
const { sendError } = require('../lib/errors');
const { requireApi, requirePage } = require('../lib/session');
const { BACKLOG_STATUSES } = require('../lib/labels');
// require ที่บรรทัดบนสุดเพื่อให้ hook ก่อนทุก request ของ B07 ลงทะเบียนตั้งแต่เริ่ม (board B07)
const sla = require('../domain/sla');

const router = express.Router();

// ─── ค่าคงที่ ────────────────────────────────────────────────────────────────────────────────
const DASH = '–'; // en dash U+2013 (CONTRACT ตาราง 5 / §2.9)
const CLOSED_FOR_KPI = ['COMPLETED', 'REJECTED'];
const FORMATS = ['xlsx', 'pdf'];
const KPI_KEYS = ['received', 'closed', 'ontimePct', 'backlog', 'overdue'];
const KPI_LABELS = Object.freeze({
  received: 'รับเรื่อง',
  closed: 'ปิดงาน',
  ontimePct: 'ทันกำหนด %',
  backlog: 'งานคงค้าง',
  overdue: 'เกินกำหนดคงค้าง',
});
const KPI_TESTID = Object.freeze({
  received: 'kpi-received',
  closed: 'kpi-closed',
  ontimePct: 'kpi-ontime-pct',
  backlog: 'kpi-backlog',
  overdue: 'kpi-overdue',
});
const MIME = Object.freeze({
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
});

const str = (v) => (v == null ? '' : String(v));

// ─── ช่วงเวลา ────────────────────────────────────────────────────────────────────────────────
// 'YYYY-MM' → {kind:'month', y, m, key} · 'YYYY' → {kind:'year', y, key} · อื่น → null
function parsePeriod(s) {
  const v = str(s).trim();
  let m = /^(\d{4})-(\d{2})$/.exec(v);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (y < 1900 || mo < 1 || mo > 12) return null;
    return { kind: 'month', y, m: mo, key: v };
  }
  m = /^(\d{4})$/.exec(v);
  if (m) {
    const y = Number(m[1]);
    if (y < 1900) return null;
    return { kind: 'year', y, key: v };
  }
  return null;
}

// ค่าเริ่มต้น = เดือนของนาฬิกา (เวลาไทย)
function defaultPeriod(now = clock.now()) {
  const p = time.bkkParts(now);
  return `${p.y}-${time.pad(p.m)}`;
}

// เวลา ISO อยู่ในช่วงไหม (ตามเวลาไทย)
function inPeriod(iso, period) {
  if (!iso || !period) return false;
  let p;
  try { p = time.bkkParts(iso); } catch { return false; }
  if (p.y !== period.y) return false;
  return period.kind === 'year' || p.m === period.m;
}

// 'ธ.ค. 2569' · 'ทั้งปี 2569'
function periodLabel(s) {
  const p = typeof s === 'string' ? parsePeriod(s) : s;
  if (!p) return str(s);
  return p.kind === 'year' ? `ทั้งปี ${p.y + 543}` : `${time.MONTHS_TH[p.m - 1]} ${p.y + 543}`;
}

// ตัวเลือกใน period-select: เดือนปัจจุบันย้อนหลัง 12 เดือน + ทั้งปีนี้ + ทั้งปีก่อน (+ ค่าที่เลือกอยู่ถ้าไม่อยู่ในรายการ)
function periodOptions(now = clock.now(), selected) {
  const p = time.bkkParts(now);
  const out = [];
  let y = p.y;
  let m = p.m;
  for (let i = 0; i < 13; i += 1) {
    out.push(`${y}-${time.pad(m)}`);
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  out.push(String(p.y), String(p.y - 1));
  if (selected && parsePeriod(selected) && !out.includes(selected)) out.unshift(selected);
  return out.map((v) => ({ value: v, label: periodLabel(v) }));
}

// ─── บริการ ──────────────────────────────────────────────────────────────────────────────────
function serviceRows() {
  return db.prepare('SELECT id, name FROM services ORDER BY sort, id').all();
}

function serviceOptions() {
  return [{ value: 'ALL', label: 'ทุกบริการ' }, ...serviceRows().map((s) => ({ value: s.id, label: `${s.id} ${s.name}` }))];
}

function normalizeService(s) {
  const v = str(s).trim();
  if (v === '' || v.toUpperCase() === 'ALL') return 'ALL';
  const ids = serviceRows().map((r) => r.id);
  const up = v.toUpperCase();
  return ids.includes(up) ? up : null;
}

// ─── การคำนวณ ────────────────────────────────────────────────────────────────────────────────
function bugOn(code, opts) {
  if (opts && opts.bugs && Object.prototype.hasOwnProperty.call(opts.bugs, code)) return Boolean(opts.bugs[code]);
  return bugs.bug(code);
}

// ร้อยละ × 10 ปัดครึ่งขึ้น ด้วยจำนวนเต็มล้วน (6/7 → 857 · 2/3 → 667 · 1/16 → 63) · ตัวหาร 0 → null
function pctTenths(num, den) {
  const n = Number(num);
  const d = Number(den);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return null;
  return Math.floor((2 * n * 1000 + d) / (2 * d));
}

function tenthsToNumber(t) {
  return t == null ? null : t / 10;
}

// 857 → '85.7%' · 1000 → '100.0%' · null → '–'
function formatPct(t) {
  if (t == null) return DASH;
  return `${Math.floor(t / 10)}.${t % 10}%`;
}

const msOf = (iso) => {
  if (!iso) return NaN;
  const d = time.parseIso(String(iso));
  return d ? d.getTime() : NaN;
};

// ฟังก์ชันบริสุทธิ์: rows = แถวคำขอ {case_no, service_id, status, paid_at, due_at, closed_at, owner_id}
// officers = [{id, username, name}] · คืนตัวเลขดิบ (ไม่ format)
function aggregate(rows, { period, service = 'ALL', now = clock.now(), officers = [], bugs: bugOpts } = {}) {
  const per = typeof period === 'string' ? parsePeriod(period) : period;
  if (!per) throw new RangeError(`period ไม่ถูกต้อง: ${period}`);
  const nowMs = time.toDate(now).getTime();
  const svcOk = (r) => service === 'ALL' || r.service_id === service;

  let received = 0;
  let closed = 0;
  let onTime = 0;
  let backlog = 0;
  let overdue = 0;
  for (const r of rows) {
    if (!r.case_no) continue; // ร่าง/รอชำระ (ไม่มีเลขคำขอ) ไม่นับทุกตัวชี้วัด
    if (!svcOk(r)) continue;
    if (r.paid_at && inPeriod(r.paid_at, per)) received += 1;
    if (CLOSED_FOR_KPI.includes(r.status) && r.closed_at && inPeriod(r.closed_at, per)) {
      closed += 1;
      if (sla.isOnTime(r.closed_at, r.due_at)) onTime += 1;
    }
    if (BACKLOG_STATUSES.includes(r.status)) {
      backlog += 1;
      if (r.status !== 'NEED_FIX' && r.due_at && nowMs > msOf(r.due_at)) overdue += 1;
    }
  }

  // BR-25: ทัน ÷ ปิดงาน · B10: ÷ รับเรื่อง (ผิด)
  const denominator = bugOn('B10', { bugs: bugOpts }) ? received : closed;
  const tenths = pctTenths(onTime, denominator);

  const counts = new Map();
  for (const r of rows) {
    if (r.status === 'IN_REVIEW' && r.owner_id != null) counts.set(r.owner_id, (counts.get(r.owner_id) || 0) + 1);
  }
  const workload = officers.map((o) => ({ username: o.username, name: o.name, count: counts.get(o.id) || 0 }));

  return {
    period: per.key,
    service,
    received,
    closed,
    onTime,
    ontimePct: tenthsToNumber(tenths),
    ontimeTenths: tenths,
    backlog,
    overdue,
    workload,
    asOf: time.toIso(nowMs),
  };
}

function loadCaseRows() {
  return db.prepare(
    `SELECT case_no, service_id, status, paid_at, due_at, closed_at, owner_id
       FROM cases WHERE case_no IS NOT NULL`,
  ).all();
}

function loadOfficers() {
  return db.prepare(
    "SELECT id, username, name FROM users WHERE role = 'officer' AND active = 1 AND username IS NOT NULL ORDER BY username",
  ).all();
}

// ตัวเลข Dashboard จากฐานข้อมูล (ช่วง/บริการผิด → RangeError)
function computeDashboard({ period, service = 'ALL', now = clock.now(), bugs: bugOpts } = {}) {
  const per = parsePeriod(period == null || period === '' ? defaultPeriod(now) : period);
  if (!per) throw new RangeError('BAD_PERIOD');
  const svc = normalizeService(service);
  if (!svc) throw new RangeError('BAD_SERVICE');
  return aggregate(loadCaseRows(), { period: per, service: svc, now, officers: loadOfficers(), bugs: bugOpts });
}

// ค่าที่แสดงบนจอ = ค่าในไฟล์ส่งออก (ข้อความ)
function displayValues(s) {
  return {
    received: String(s.received),
    closed: String(s.closed),
    ontimePct: formatPct(s.ontimeTenths !== undefined ? s.ontimeTenths : (s.ontimePct == null ? null : Math.round(s.ontimePct * 10))),
    backlog: String(s.backlog),
    overdue: String(s.overdue),
  };
}

// [[ป้าย, ค่า], ...] 5 แถวตามลำดับ CONTRACT §7
function kpiRows(s) {
  const d = displayValues(s);
  return KPI_KEYS.map((k) => [KPI_LABELS[k], d[k]]);
}

// บรรทัด ASCII ใน PDF (CONTRACT §7) · ปิดงาน 0 → ontime=-
function kpiAsciiLine(s) {
  const d = displayValues(s);
  const pct = d.ontimePct === DASH ? '-' : d.ontimePct;
  return `kpi received=${d.received} closed=${d.closed} ontime=${pct} backlog=${d.backlog} overdue=${d.overdue}`;
}

function toApi(s) {
  return {
    received: s.received,
    closed: s.closed,
    onTime: s.onTime,
    ontimePct: s.ontimePct,
    backlog: s.backlog,
    overdue: s.overdue,
    workload: s.workload.map((w) => ({ username: w.username, name: w.name, count: w.count })),
    period: s.period,
    service: s.service,
    asOf: s.asOf,
    display: displayValues(s),
  };
}

// ─── ไฟล์ส่งออก ──────────────────────────────────────────────────────────────────────────────
function exportFileName(s, format) {
  return `dashboard-${s.period}-${s.service}.${format}`;
}

// .xlsx ชีตแรก: แถว 1 หัว `ตัวชี้วัด` `ค่า` · แถว 2–6 ป้าย/ค่าเป็นข้อความตามจอ (CONTRACT §7 · A-50)
// ชีตที่ 2 เก็บข้อมูลประกอบ (ช่วง บริการ เวลา งานในมือ) · ไม่มีข้อมูลส่วนบุคคล
async function buildXlsx(s) {
  // eslint-disable-next-line global-require
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const at = time.toDate(s.asOf);
  wb.creator = 'e-Service กลาง';
  wb.created = at;
  wb.modified = at;
  const ws = wb.addWorksheet('Dashboard');
  ws.columns = [{ width: 22 }, { width: 14 }];
  ws.addRow(['ตัวชี้วัด', 'ค่า']).font = { bold: true };
  for (const [label, value] of kpiRows(s)) {
    const row = ws.addRow([label, value]);
    row.getCell(2).numFmt = '@';
    row.getCell(2).alignment = { horizontal: 'right' };
  }

  const info = wb.addWorksheet('รายละเอียด');
  info.columns = [{ width: 28 }, { width: 28 }];
  info.addRow(['รายการ', 'ค่า']).font = { bold: true };
  info.addRow(['ช่วง', `${periodLabel(s.period)} (${s.period})`]);
  info.addRow(['บริการ', s.service === 'ALL' ? 'ทุกบริการ' : s.service]);
  info.addRow(['ข้อมูล ณ', time.thaiDateTime(s.asOf)]);
  info.addRow([]);
  info.addRow(['งานในมือรายเจ้าหน้าที่', 'จำนวน']).font = { bold: true };
  for (const w of s.workload) info.addRow([w.username, String(w.count)]);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

// .pdf: บรรทัด ASCII ที่เครื่องอ่านได้ `kpi received=… closed=… ontime=… backlog=… overdue=…` (CONTRACT §7)
// ใช้ฟอนต์มาตรฐาน Helvetica (ASCII ล้วน · ไม่ต้องฝังฟอนต์ไทย · ป้ายไทยไม่บังคับ A-63)
function buildPdf(s) {
  // eslint-disable-next-line global-require
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const at = time.toDate(s.asOf);
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      info: { Title: `Dashboard ${s.period} ${s.service}`, Author: 'e-Service', CreationDate: at, ModDate: at },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const line = (text, size = 11) => { doc.font('Helvetica').fontSize(size).text(text, { lineBreak: false }); doc.moveDown(0.6); };
    doc.font('Helvetica-Bold').fontSize(16).text('e-Service Dashboard Report', { lineBreak: false });
    doc.moveDown(0.8);
    line(`period=${s.period} service=${s.service}`);
    line(`asOf=${s.asOf}`);
    doc.moveDown(0.4);
    line(kpiAsciiLine(s), 12);
    doc.moveDown(0.4);
    line(`workload ${s.workload.map((w) => `${w.username}=${w.count}`).join(' ')}`);
    doc.moveDown(0.4);
    line('received=paid in period; closed=COMPLETED+REJECTED closed in period; ontime=closed_at<=due_at', 9);
    line('backlog/overdue = as of now (not filtered by period)', 9);
    doc.end();
  });
}

// ─── หน้าเว็บ ────────────────────────────────────────────────────────────────────────────────
function layout() {
  // eslint-disable-next-line global-require
  return require('../../web/layout');
}

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function exportHref(format, s) {
  return `/api/dashboard/export?format=${format}&period=${encodeURIComponent(s.period)}&service=${encodeURIComponent(s.service)}`;
}

function renderDashboardBody(s, { now = clock.now() } = {}) {
  const d = displayValues(s);
  const popts = periodOptions(now, s.period)
    .map((o) => `<option value="${esc(o.value)}"${o.value === s.period ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  const sopts = serviceOptions()
    .map((o) => `<option value="${esc(o.value)}"${o.value === s.service ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  const kpis = KPI_KEYS.map((k) => `
    <div class="card kpi">
      <p class="kpi-label" id="lbl-${KPI_TESTID[k]}">${esc(KPI_LABELS[k])}</p>
      <p class="kpi-value" data-testid="${KPI_TESTID[k]}" aria-labelledby="lbl-${KPI_TESTID[k]}">${esc(d[k])}</p>
    </div>`).join('');
  const wl = s.workload.map((w) => `
        <tr data-testid="workload-row" data-username="${esc(w.username)}">
          <th scope="row">${esc(w.name)} <span class="muted">(${esc(w.username)})</span></th>
          <td data-testid="workload-value">${esc(w.count)}</td>
        </tr>`).join('');
  return `
<h1>Dashboard ผู้บริหาร</h1>
<form class="card dash-filter" method="get" action="/dashboard" id="dash-form">
  <div class="grid">
    <div>
      <label for="period-select">เดือน/ปี</label>
      <select id="period-select" name="period" data-testid="period-select">${popts}</select>
    </div>
    <div>
      <label for="service-select">บริการ</label>
      <select id="service-select" name="service" data-testid="service-select">${sopts}</select>
    </div>
  </div>
  <noscript><button type="submit" class="btn">แสดงผล</button></noscript>
</form>
<section aria-labelledby="kpi-heading">
  <h2 id="kpi-heading">ตัวชี้วัด <span class="muted" id="dash-period-label">${esc(periodLabel(s.period))}</span></h2>
  <div class="grid kpi-grid" id="kpi-grid" aria-live="polite">${kpis}
  </div>
  <p class="muted">ทันกำหนด % = ปิดงานที่ทันกำหนด ÷ ปิดงาน × 100 (ปิดงาน 0 แสดง ${DASH}) · งานคงค้างและเกินกำหนดคงค้างคิด ณ ตอนนี้
    (<time id="dash-asof" datetime="${esc(s.asOf)}" data-iso="${esc(s.asOf)}">${esc(time.thaiDateTime(s.asOf))}</time>)</p>
  <div class="actions">
    <a class="btn" data-testid="export-xlsx-btn" id="export-xlsx-btn" href="${esc(exportHref('xlsx', s))}" download>ส่งออก Excel</a>
    <a class="btn btn-secondary" data-testid="export-pdf-btn" id="export-pdf-btn" href="${esc(exportHref('pdf', s))}" download>ส่งออก PDF</a>
  </div>
</section>
<section aria-labelledby="wl-heading">
  <h2 id="wl-heading">งานในมือรายเจ้าหน้าที่</h2>
  <div class="table-wrap card">
    <table class="table">
      <thead><tr><th scope="col">เจ้าหน้าที่</th><th scope="col">งานในมือ (กำลังตรวจสอบ)</th></tr></thead>
      <tbody id="workload-body">${wl}
      </tbody>
    </table>
  </div>
</section>
<script>
(function () {
  'use strict';
  var form = document.getElementById('dash-form');
  var ps = document.getElementById('period-select');
  var ss = document.getElementById('service-select');
  var map = ${JSON.stringify(KPI_TESTID)};
  var seq = 0;
  function q(p, s) { return 'period=' + encodeURIComponent(p) + '&service=' + encodeURIComponent(s); }
  function setText(tid, v) { var el = document.querySelector('[data-testid="' + tid + '"]'); if (el) el.textContent = v; }
  function refresh() {
    var p = ps.value, s = ss.value, my = ++seq;
    document.getElementById('export-xlsx-btn').setAttribute('href', '/api/dashboard/export?format=xlsx&' + q(p, s));
    document.getElementById('export-pdf-btn').setAttribute('href', '/api/dashboard/export?format=pdf&' + q(p, s));
    var label = ps.options[ps.selectedIndex] ? ps.options[ps.selectedIndex].text : p;
    document.getElementById('dash-period-label').textContent = label;
    document.getElementById('kpi-grid').setAttribute('aria-busy', 'true');
    fetch('/api/dashboard?' + q(p, s), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (my !== seq) return;
        document.getElementById('kpi-grid').removeAttribute('aria-busy');
        if (!res.ok) { if (window.App) App.showError(res.d && res.d.message); return; }
        var d = res.d.display;
        Object.keys(map).forEach(function (k) { setText(map[k], d[k]); });
        (res.d.workload || []).forEach(function (w) {
          var row = document.querySelector('[data-testid="workload-row"][data-username="' + w.username + '"] [data-testid="workload-value"]');
          if (row) row.textContent = String(w.count);
        });
        var t = document.getElementById('dash-asof');
        if (t && res.d.asOf) { t.setAttribute('datetime', res.d.asOf); t.setAttribute('data-iso', res.d.asOf); if (window.App) t.textContent = App.thaiDateTime(res.d.asOf); }
        if (window.history && history.replaceState) history.replaceState(null, '', '/dashboard?' + q(p, s));
      })
      .catch(function () { if (my === seq && window.App) App.showError('โหลดข้อมูล Dashboard ไม่สำเร็จ'); });
  }
  ps.addEventListener('change', refresh);
  ss.addEventListener('change', refresh);
  form.addEventListener('submit', function (ev) { ev.preventDefault(); refresh(); });
}());
</script>`;
}

const PAGE_HEAD = `<style>
.kpi-grid { grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
.kpi .kpi-label { margin: 0; font-weight: 600; color: #333; }
.kpi .kpi-value { margin: .25rem 0 0; font-size: 2rem; font-weight: 700; color: #0b3d6e; }
.muted { color: #555; font-weight: 400; }
.dash-filter .grid { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.table { width: 100%; border-collapse: collapse; }
.table th, .table td { text-align: left; padding: .5rem; border-bottom: 1px solid #d6d9de; }
</style>`;

function sendDashboardPage(req, res) {
  const now = clock.now();
  const per = parsePeriod(req.query.period) ? str(req.query.period).trim() : defaultPeriod(now);
  const svc = normalizeService(req.query.service) || 'ALL';
  const s = computeDashboard({ period: per, service: svc, now });
  layout().sendPage(req, res, { title: 'Dashboard', head: PAGE_HEAD, body: renderDashboardBody(s, { now }) });
}

// ─── route ───────────────────────────────────────────────────────────────────────────────────
// อ่าน period/service จาก query · ผิด → null + ส่ง 400 แล้ว
function statsFromQuery(req, res) {
  const now = clock.now();
  const rawP = req.query.period;
  const period = rawP == null || str(rawP).trim() === '' ? defaultPeriod(now) : str(rawP).trim();
  if (!parsePeriod(period)) {
    sendError(res, 400, 'BAD_REQUEST', { message: 'ช่วงเวลาต้องเป็น YYYY-MM หรือ YYYY' });
    return null;
  }
  const service = normalizeService(req.query.service);
  if (!service) {
    sendError(res, 400, 'BAD_REQUEST', { message: 'บริการต้องเป็น ALL SV-01 SV-02 หรือ SV-03' });
    return null;
  }
  return computeDashboard({ period, service, now });
}

router.get('/api/dashboard', requireApi('executive'), (req, res, next) => {
  try {
    const s = statsFromQuery(req, res);
    if (!s) return undefined;
    return res.json(toApi(s));
  } catch (e) { return next(e); }
});

router.get('/api/dashboard/export', requireApi('executive'), async (req, res, next) => {
  try {
    const format = str(req.query.format).trim().toLowerCase();
    if (!FORMATS.includes(format)) return sendError(res, 400, 'BAD_REQUEST', { message: 'รูปแบบไฟล์ต้องเป็น xlsx หรือ pdf' });
    const s = statsFromQuery(req, res);
    if (!s) return undefined;
    const buf = format === 'xlsx' ? await buildXlsx(s) : await buildPdf(s);
    // BR-26 · CONTRACT §6.8: บันทึกหลังสร้างไฟล์สำเร็จ 1 แถวต่อการส่งออก 1 ครั้ง
    audit.log({ user: req.user, event: 'EXPORT', detail: `${format} ${s.period} ${s.service}` });
    res.set('Content-Type', MIME[format]);
    res.set('Content-Disposition', `attachment; filename="${exportFileName(s, format)}"`);
    res.set('Cache-Control', 'no-store');
    return res.send(buf);
  } catch (e) { return next(e); }
});

router.get('/dashboard', requirePage('executive'), (req, res, next) => {
  try { return sendDashboardPage(req, res); } catch (e) { return next(e); }
});

module.exports = {
  router,
  // คำนวณ
  computeDashboard, aggregate, pctTenths, formatPct, displayValues, kpiRows, kpiAsciiLine, toApi,
  parsePeriod, defaultPeriod, inPeriod, periodLabel, periodOptions, serviceOptions, normalizeService,
  // ไฟล์/หน้า
  buildXlsx, buildPdf, exportFileName, renderDashboardBody, sendDashboardPage,
  KPI_KEYS, KPI_LABELS, KPI_TESTID, DASH,
};

// ═════════════════════════════════════════════════════════════════════════════════════════════
// unit test · node --test server/routes/dashboard.js
// ═════════════════════════════════════════════════════════════════════════════════════════════
if (require.main === module) {
  /* eslint-disable global-require */
  const test = require('node:test');
  const assert = require('node:assert/strict');
  const zlib = require('zlib');
  const { resetDatabase } = require('../db');

  const T = (s) => `${s}+07:00`;
  const OK = { B10: false };
  const B10 = { B10: true };
  const NO_PII = (text, label) => {
    assert.equal((text.match(/\d{13}/) || [null])[0], null, `${label}: พบเลข 13 หลัก`);
    assert.equal((text.match(/0\d{9}/) || [null])[0], null, `${label}: พบเบอร์โทร`);
    for (const n of ['สมชาย', 'สมหญิง', 'ปิติ', 'มานะ']) assert.equal(text.includes(n), false, `${label}: พบชื่อ ${n}`);
  };
  const reset = () => { clock.reset(); resetDatabase(); };
  const kpi = (s) => [s.received, s.closed, displayValues(s).ontimePct, s.backlog, s.overdue];

  // ตัวดึงข้อความจาก PDF แบบเดียวกับ e2e/helpers/api.ts pdfText (inflate stream + Tj/TJ)
  function pdfText(buf) {
    const raw = buf.toString('latin1');
    const parts = [];
    const re = /stream\r?\n/g;
    let m;
    while ((m = re.exec(raw))) {
      const start = m.index + m[0].length;
      const end = raw.indexOf('endstream', start);
      if (end < 0) break;
      const data = buf.subarray(start, end);
      for (const cut of [0, 1, 2]) {
        try { parts.push(zlib.inflateSync(data.subarray(0, data.length - cut)).toString('latin1')); break; } catch { /* next */ }
      }
    }
    const lines = [];
    const tj = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|(<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\))\s*Tj/g;
    const hex = (h) => { const c = h.replace(/\s+/g, ''); let o = ''; for (let i = 0; i < c.length; i += 2) o += String.fromCharCode(parseInt(c.substr(i, 2), 16)); return o; };
    const lit = (x) => x.replace(/\\([nrtbf()\\])/g, '$1');
    const all = parts.join('\n');
    while ((m = tj.exec(all))) {
      if (m[1] !== undefined) {
        const seg = m[1].match(/<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\)/g) || [];
        lines.push(seg.map((x) => (x.startsWith('<') ? hex(x.slice(1, -1)) : lit(x.slice(1, -1)))).join(''));
      } else {
        lines.push(m[2].startsWith('<') ? hex(m[2].slice(1, -1)) : lit(m[2].slice(1, -1)));
      }
    }
    return lines;
  }

  async function xlsxRows(buf) {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    const rows = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = [];
      for (let c = 1; c <= Math.max(row.cellCount, 2); c += 1) vals.push(String(row.getCell(c).text ?? '').trim());
      rows[n - 1] = vals;
    });
    return { rows, all: wb.worksheets.flatMap((w) => { const o = []; w.eachRow((r) => r.eachCell((c) => o.push(String(c.text)))); return o; }) };
  }

  test.before(() => reset());

  // ─── BR-25 สูตร % ปัดครึ่งขึ้น + `–` ───────────────────────────────────────────────────────
  test('BR-25 ทันกำหนด % ทศนิยม 1 ตำแหน่ง ปัดครึ่งขึ้น · ปิดงาน 0 → –', () => {
    const rows = [
      // [ทัน, ปิด, จอ, API]
      [6, 7, '85.7%', 85.7], // พ.ย. ALL
      [2, 3, '66.7%', 66.7], // พ.ย. SV-02
      [1, 1, '100.0%', 100], // ต.ค.
      [7, 8, '87.5%', 87.5], // ปี 2569
      [0, 0, '–', null], // ธ.ค. (ปิดงาน 0)
      [0, 3, '0.0%', 0],
      [1, 16, '6.3%', 6.3], // 6.25 → ปัดครึ่งขึ้น
      [1, 80, '1.3%', 1.3], // 1.25 → ปัดครึ่งขึ้น
      [1, 40, '2.5%', 2.5],
      [2, 3, '66.7%', 66.7],
      [6, 26, '23.1%', 23.1], // ค่าที่ B10 ให้
      [7, 30, '23.3%', 23.3],
    ];
    for (const [n, d, screen, api] of rows) {
      const t = pctTenths(n, d);
      assert.equal(formatPct(t), screen, `${n}/${d}`);
      assert.equal(t == null ? null : t / 10, api, `${n}/${d} API`);
    }
    assert.equal(DASH, '–', 'ต้องเป็น en dash U+2013');
  });

  // ─── BR-25 ค่าขอบ "ทัน" 16:29:59 / 16:30:00 / 16:30:01 (16:31) ─────────────────────────────
  test('BR-25 ค่าขอบทันกำหนด (กำหนด 3 ธ.ค. 16:30) · COMPLETED และ REJECTED นับทั้งคู่ · CANCELLED ไม่ใช่ปิดงาน', () => {
    const due = T('2026-12-03T16:30:00');
    const base = { service_id: 'SV-01', paid_at: T('2026-11-30T10:00:00'), due_at: due };
    const table = [
      ['16:29:59 ก่อนขอบ', 'COMPLETED', T('2026-12-03T16:29:59'), true],
      ['16:30:00 ที่ขอบ', 'REJECTED', T('2026-12-03T16:30:00'), true],
      ['16:30:00 ที่ขอบ (COMPLETED)', 'COMPLETED', T('2026-12-03T16:30:00'), true],
      ['16:30:01 เกินขอบ', 'COMPLETED', T('2026-12-03T16:30:01'), false],
      ['16:31 เกินขอบ', 'REJECTED', T('2026-12-03T16:31:00'), false],
    ];
    for (const [label, status, closedAt, expected] of table) {
      assert.equal(sla.isOnTime(closedAt, due), expected, label);
      const s = aggregate([{ ...base, case_no: 'X', status, closed_at: closedAt }], { period: '2026-12', now: T('2026-12-04T09:00:00'), bugs: OK });
      assert.deepEqual([s.closed, s.onTime], [1, expected ? 1 : 0], `${label} aggregate`);
    }
    // สะสมตาม TC-DASH-04: 1/1 → 2/2 → 3/2
    const acc = [];
    const steps = [
      ['COMPLETED', T('2026-12-03T16:29:59'), [1, 1]],
      ['REJECTED', T('2026-12-03T16:30:00'), [2, 2]],
      ['COMPLETED', T('2026-12-03T16:30:01'), [3, 2]],
    ];
    steps.forEach(([status, closedAt, exp], i) => {
      acc.push({ ...base, case_no: `C${i}`, status, closed_at: closedAt });
      const s = aggregate(acc, { period: '2026-12', now: closedAt, bugs: OK });
      assert.deepEqual([s.closed, s.onTime], exp, `ขั้น ${i + 2}`);
    });
    // CANCELLED: รับเรื่องนับ · ปิดงานไม่นับ · ร่าง (ไม่มีเลข) ไม่นับ
    const s = aggregate([
      { ...base, case_no: 'Y', status: 'CANCELLED', paid_at: T('2026-12-01T10:00:00'), closed_at: null },
      { ...base, case_no: null, status: 'DRAFT', paid_at: null },
    ], { period: '2026-12', now: T('2026-12-02T09:00:00'), bugs: OK });
    assert.deepEqual([s.received, s.closed, s.ontimePct, displayValues(s).ontimePct], [1, 0, null, '–']);
  });

  // ─── เกินกำหนดคงค้าง: ตอนนี้ > กำหนด (เท่ากันไม่เกิน) · NEED_FIX ไม่นับ ────────────────────────────
  test('BR-25 เกินกำหนดคงค้าง: now > due_at (16:30:00 พอดียังไม่เกิน) · NEED_FIX ไม่นับ', () => {
    const due = T('2026-12-03T16:30:00');
    const rows = [
      { case_no: 'A', service_id: 'SV-01', status: 'IN_REVIEW', paid_at: T('2026-11-30T10:00:00'), due_at: due },
      { case_no: 'B', service_id: 'SV-01', status: 'NEED_FIX', paid_at: T('2026-11-30T10:00:00'), due_at: T('2026-11-27T16:30:00') },
    ];
    const at = (iso) => aggregate(rows, { period: '2026-12', now: iso, bugs: OK });
    assert.deepEqual([at(T('2026-12-03T16:30:00')).backlog, at(T('2026-12-03T16:30:00')).overdue], [2, 0]);
    assert.equal(at(T('2026-12-03T16:30:01')).overdue, 1);
  });

  // ─── TC-DASH-01 · TEST-DATA 7.1 7.2 ──────────────────────────────────────────────────────
  test('TC-DASH-01 ตัวเลขเริ่มต้น ธ.ค. 2569 (ALL + ตัวกรองบริการ + งานในมือ)', () => {
    reset();
    assert.equal(defaultPeriod(), '2026-12');
    const all = computeDashboard({ bugs: OK });
    assert.equal(all.period, '2026-12');
    assert.deepEqual(kpi(all), [3, 0, '–', 21, 1]);
    assert.equal(all.ontimePct, null);
    assert.deepEqual(all.workload.map((w) => [w.username, w.count]), [['off.reg1', 3], ['off.reg2', 9], ['off.works1', 0]]);
    const table = [
      ['SV-01', [3, 0, '–', 11, 1]],
      ['SV-02', [0, 0, '–', 7, 0]],
      ['SV-03', [0, 0, '–', 3, 0]],
    ];
    for (const [svc, exp] of table) {
      const s = computeDashboard({ period: '2026-12', service: svc, bugs: OK });
      assert.deepEqual(kpi(s), exp, svc);
      assert.equal(s.workload.length, 3, `${svc} งานในมือไม่ขึ้นกับตัวกรอง`);
    }
  });

  // ─── TC-DASH-02 · BR-26 · TEST-DATA 7.3 ─────────────────────────────────────────────────
  test('TC-DASH-02 ย้อนหลัง ต.ค. พ.ย. รายปี (ทุกแถว) · คงค้าง/เกินกำหนดคิด ณ ตอนนี้', () => {
    reset();
    const now = { ALL: [21, 1], 'SV-01': [11, 1], 'SV-02': [7, 0], 'SV-03': [3, 0] };
    const rows = [
      ['2026-10', 'ALL', 1, 1, 1, '100.0%'],
      ['2026-11', 'ALL', 26, 7, 6, '85.7%'],
      ['2026-11', 'SV-01', 12, 3, 3, '100.0%'],
      ['2026-11', 'SV-02', 10, 3, 2, '66.7%'],
      ['2026-11', 'SV-03', 4, 1, 1, '100.0%'],
      ['2026', 'ALL', 30, 8, 7, '87.5%'],
      ['2026', 'SV-01', 16, 4, 4, '100.0%'],
      ['2026', 'SV-02', 10, 3, 2, '66.7%'],
      ['2026', 'SV-03', 4, 1, 1, '100.0%'],
    ];
    for (const [period, svc, rec, closed, onTime, pct] of rows) {
      const s = computeDashboard({ period, service: svc, bugs: OK });
      assert.deepEqual([s.received, s.closed, s.onTime, displayValues(s).ontimePct, s.backlog, s.overdue],
        [rec, closed, onTime, pct, ...now[svc]], `${period} ${svc}`);
      assert.equal(s.ontimePct, Number(pct.replace('%', '')), `${period} ${svc} API`);
    }
  });

  test('BR-26 รายปี = รวมยอดแล้วคิด % (87.5%) ไม่ใช่เฉลี่ย % รายเดือน (92.9%)', () => {
    reset();
    const oct = computeDashboard({ period: '2026-10', bugs: OK });
    const nov = computeDashboard({ period: '2026-11', bugs: OK });
    const year = computeDashboard({ period: '2026', bugs: OK });
    assert.equal(year.closed, oct.closed + nov.closed);
    assert.equal(year.onTime, oct.onTime + nov.onTime);
    assert.equal(displayValues(year).ontimePct, '87.5%');
    const avg = formatPct(pctTenths((oct.ontimePct + nov.ontimePct) / 2, 100));
    assert.equal(avg, '92.9%', 'ค่าผิดแบบเฉลี่ยตามโจทย์');
    assert.notEqual(displayValues(year).ontimePct, avg);
  });

  // ─── BUGS B10 ────────────────────────────────────────────────────────────────────────────
  test('B10 หารด้วยรับเรื่อง: พ.ย. 23.1% · ปี 23.3% · ธ.ค. 0.0% · ต.ค. 100.0% · ปิด = ถูกต้อง', () => {
    reset();
    const rows = [['2026-11', '23.1%', '85.7%'], ['2026', '23.3%', '87.5%'], ['2026-12', '0.0%', '–'], ['2026-10', '100.0%', '100.0%']];
    for (const [period, buggy, good] of rows) {
      assert.equal(displayValues(computeDashboard({ period, bugs: B10 })).ontimePct, buggy, `B10 ${period}`);
      assert.equal(displayValues(computeDashboard({ period, bugs: OK })).ontimePct, good, `ปกติ ${period}`);
    }
    const s = computeDashboard({ period: '2026-11', bugs: B10 });
    assert.deepEqual([s.received, s.closed, s.onTime], [26, 7, 6], 'B10 เปลี่ยนเฉพาะ %');
    assert.equal(bugs.bug('B10'), false, 'ไม่ตั้ง BUG_MODE → ปิด');
  });

  // ─── TC-DASH-04 (ผ่านฐานข้อมูล: ปิดงานที่เวลานาฬิกาของแต่ละขั้น) ─────────────────────────────────
  test('TC-DASH-04 ค่าขอบ 16:29:59 / 16:30:00 / 16:30:01 กับข้อมูล seed (…25 …26 …23)', () => {
    reset();
    const close = (no, status, iso) => {
      clock.set(iso);
      db.prepare('UPDATE cases SET status = ?, closed_at = ?, owner_id = owner_id WHERE case_no = ?').run(status, iso, no);
    };
    const due = (no) => db.prepare('SELECT due_at FROM cases WHERE case_no = ?').get(no).due_at;
    for (const n of ['EG-2569-000025', 'EG-2569-000026', 'EG-2569-000023']) assert.equal(due(n), T('2026-12-03T16:30:00'), n);
    clock.set(T('2026-12-03T16:00:00'));
    db.prepare("UPDATE cases SET status = 'APPROVED' WHERE case_no IN ('EG-2569-000025','EG-2569-000023')").run();
    const steps = [
      ['EG-2569-000025', 'COMPLETED', T('2026-12-03T16:29:59'), 1, 1],
      ['EG-2569-000026', 'REJECTED', T('2026-12-03T16:30:00'), 2, 2],
      ['EG-2569-000023', 'COMPLETED', T('2026-12-03T16:30:01'), 3, 2],
    ];
    for (const [no, status, iso, closed, onTime] of steps) {
      close(no, status, iso);
      const s = computeDashboard({ period: '2026-12', service: 'ALL', bugs: OK });
      assert.deepEqual([s.closed, s.onTime], [closed, onTime], `${no} ${iso}`);
    }
    const s = computeDashboard({ period: '2026-12', bugs: OK });
    assert.equal(s.backlog, 18, '21 − 3');
    assert.equal(displayValues(s).ontimePct, '66.7%');
    reset();
  });

  // ─── HTTP: API + ส่งออก + Audit + หน้า + สิทธิ์ (TC-DASH-01 03 · BR-24 BR-26) ───────────────────────
  test('HTTP: API ตาม CONTRACT · ส่งออก xlsx/pdf เท่าจอ · Audit EXPORT · ไม่มีข้อมูลส่วนบุคคล · สิทธิ์', async () => {
    reset();
    const { createApp } = require('../app');
    const app = createApp();
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const login = async (username) => {
        const r = await fetch(`${base}/api/auth/staff/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Test@1234' }),
        });
        assert.equal(r.status, 200, `login ${username}`);
        return r.headers.get('set-cookie').split(';')[0];
      };
      const get = (path, cookie) => fetch(`${base}${path}`, { headers: cookie ? { Cookie: cookie, Accept: 'application/json' } : { Accept: 'application/json' }, redirect: 'manual' });
      const exec = await login('exec1');

      // API ตาม CONTRACT §6.4
      const nov = await (await get('/api/dashboard?period=2026-11&service=ALL', exec)).json();
      assert.deepEqual(
        { received: nov.received, closed: nov.closed, onTime: nov.onTime, ontimePct: nov.ontimePct, backlog: nov.backlog, overdue: nov.overdue },
        { received: 26, closed: 7, onTime: 6, ontimePct: 85.7, backlog: 21, overdue: 1 },
      );
      assert.deepEqual(Object.fromEntries(nov.workload.map((w) => [w.username, w.count])), { 'off.reg1': 3, 'off.reg2': 9, 'off.works1': 0 });
      const dec = await (await get('/api/dashboard', exec)).json();
      assert.deepEqual([dec.period, dec.received, dec.closed, dec.ontimePct, dec.display.ontimePct], ['2026-12', 3, 0, null, '–']);
      assert.equal((await get('/api/dashboard?period=2026-13', exec)).status, 400);
      assert.equal((await get('/api/dashboard?period=2026-11&service=SV-09', exec)).status, 400);
      NO_PII(JSON.stringify(nov), 'API JSON');

      // หน้า /dashboard (ค่าบนจอ)
      const screen = async (q) => {
        const html = await (await get(`/dashboard?${q}`, exec)).text();
        NO_PII(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' '), `/dashboard ${q}`);
        const v = (tid) => (new RegExp(`data-testid="${tid}"[^>]*>([^<]*)<`).exec(html) || [])[1];
        return { html, vals: ['kpi-received', 'kpi-closed', 'kpi-ontime-pct', 'kpi-backlog', 'kpi-overdue'].map(v) };
      };
      const p0 = await screen('');
      assert.deepEqual(p0.vals, ['3', '0', '–', '21', '1']);
      assert.match(p0.html, /data-testid="period-select"[\s\S]*?<option value="2026-12" selected>/);
      assert.match(p0.html, /data-testid="service-select"[\s\S]*?<option value="ALL" selected>/);
      for (const v of ['2026-11', '2026-10', '2026']) assert.match(p0.html, new RegExp(`<option value="${v}"`));
      assert.equal((p0.html.match(/<tr data-testid="workload-row"/g) || []).length, 3);
      for (const [u, n] of [['off.reg1', '3'], ['off.reg2', '9'], ['off.works1', '0']]) {
        assert.match(p0.html, new RegExp(`data-username="${u.replace('.', '\\.')}">[\\s\\S]*?data-testid="workload-value">${n}<`), u);
      }
      for (const t of ['export-xlsx-btn', 'export-pdf-btn']) assert.match(p0.html, new RegExp(`data-testid="${t}"`));
      assert.match(p0.html, />ส่งออก Excel</);
      assert.match(p0.html, />ส่งออก PDF</);
      const pNov = await screen('period=2026-11&service=ALL');
      assert.deepEqual(pNov.vals, ['26', '7', '85.7%', '21', '1']);

      // ส่งออก xlsx พ.ย. = จอ
      const LABELS = ['รับเรื่อง', 'ปิดงาน', 'ทันกำหนด %', 'งานคงค้าง', 'เกินกำหนดคงค้าง'];
      const rx = await get('/api/dashboard/export?format=xlsx&period=2026-11&service=ALL', exec);
      assert.equal(rx.status, 200);
      assert.match(rx.headers.get('content-type'), /spreadsheetml/);
      assert.match(rx.headers.get('content-disposition'), /attachment; filename="dashboard-2026-11-ALL\.xlsx"/);
      const x1 = await xlsxRows(Buffer.from(await rx.arrayBuffer()));
      assert.deepEqual(x1.rows[0].slice(0, 2), ['ตัวชี้วัด', 'ค่า']);
      assert.deepEqual(x1.rows.slice(1, 6).map((r) => r.slice(0, 2)), LABELS.map((l, i) => [l, pNov.vals[i]]));
      NO_PII(x1.all.join('\n'), 'xlsx พ.ย.');

      // ส่งออก pdf พ.ย.
      const rp = await get('/api/dashboard/export?format=pdf&period=2026-11&service=ALL', exec);
      assert.equal(rp.status, 200);
      assert.match(rp.headers.get('content-type'), /application\/pdf/);
      const pdf = Buffer.from(await rp.arrayBuffer());
      assert.equal(pdf.subarray(0, 4).toString('latin1'), '%PDF');
      const lines = pdfText(pdf);
      assert.ok(lines.includes('kpi received=26 closed=7 ontime=85.7% backlog=21 overdue=1'), lines.join(' | '));
      NO_PII(lines.join('\n'), 'pdf');

      // ส่งออก xlsx ธ.ค. (ปิดงาน 0 → –)
      const x2 = await xlsxRows(Buffer.from(await (await get('/api/dashboard/export?format=xlsx&period=2026-12&service=ALL', exec)).arrayBuffer()));
      assert.deepEqual(x2.rows.slice(1, 6).map((r) => r[1]), ['3', '0', '–', '21', '1']);
      assert.deepEqual(x2.rows.slice(1, 6).map((r) => r[1]), p0.vals);
      // pdf ธ.ค. → ontime=-
      const pdfDec = pdfText(Buffer.from(await (await get('/api/dashboard/export?format=pdf&period=2026-12&service=SV-02', exec)).arrayBuffer()));
      assert.ok(pdfDec.includes('kpi received=0 closed=0 ontime=- backlog=7 overdue=0'), pdfDec.join(' | '));

      // รูปแบบผิด → 400 ไม่บันทึก Audit
      assert.equal((await get('/api/dashboard/export?format=csv&period=2026-11', exec)).status, 400);
      assert.equal((await get('/api/dashboard/export?format=xlsx&period=abc', exec)).status, 400);

      // Audit EXPORT: ส่งออก 4 ครั้ง → 4 แถว · ผู้ทำ exec1/executive · detail `<format> <period> <service>`
      const rowsA = db.prepare("SELECT username, role, detail, case_no FROM audit_log WHERE event = 'EXPORT' ORDER BY id").all();
      assert.deepEqual(rowsA.map((r) => r.detail), ['xlsx 2026-11 ALL', 'pdf 2026-11 ALL', 'xlsx 2026-12 ALL', 'pdf 2026-12 SV-02']);
      assert.ok(rowsA.every((r) => r.username === 'exec1' && r.role === 'executive' && r.case_no == null));
      const auditor = await login('audit1');
      const ap = await (await get('/api/audit?event=EXPORT', auditor)).json();
      assert.equal(ap.count, 4);

      // สิทธิ์: ไม่ล็อกอิน 401 · บทบาทอื่น 403 (API) · หน้า 403 / redirect
      const r401 = await get('/api/dashboard');
      assert.equal(r401.status, 401);
      assert.equal((await r401.json()).code, 'UNAUTHENTICATED');
      const off = await login('off.reg1');
      for (const p of ['/api/dashboard', '/api/dashboard/export?format=xlsx']) {
        const r = await get(p, off);
        assert.equal(r.status, 403, p);
        assert.equal((await r.json()).code, 'FORBIDDEN');
      }
      for (const u of ['head1', 'audit1', 'admin1']) assert.equal((await get('/api/dashboard', await login(u))).status, 403, u);
      const pg = await fetch(`${base}/dashboard`, { headers: { Cookie: off, Accept: 'text/html' }, redirect: 'manual' });
      assert.equal(pg.status, 403);
      assert.match(await pg.text(), /data-testid="forbidden-msg"/);
      const pg2 = await fetch(`${base}/dashboard`, { redirect: 'manual' });
      assert.equal(pg2.status, 302);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'EXPORT'").get().n, 4, 'คำขอที่ถูกปฏิเสธไม่บันทึก');
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
  /* eslint-enable global-require */
}
