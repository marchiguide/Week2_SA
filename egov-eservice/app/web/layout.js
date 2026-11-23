'use strict';
// โครงหน้าเว็บกลาง (CONTRACT §2.1) สำหรับทุกหน้า HTML ฝั่งเซิร์ฟเวอร์ (B11 ประชาชน · B12 เจ้าหน้าที่/อื่น ๆ)
// ไฟล์นี้เป็น helper (ไม่ใช่ router) · app.js ข้ามไม่ mount
//
//   const L = require('./layout');   // จาก web/*.js  (จาก server/routes/*.js ใช้ require('../../web/layout'))
//   L.sendPage(req, res, { title: 'คำขอของฉัน', body: '<h1>…</h1>', scripts: ['/static/citizen-page.js'] });
//   L.sendForbidden(req, res);                 // 403 + forbidden-msg 'ไม่มีสิทธิ์เข้าถึงหน้านี้'
//   L.sendNotFound(req, res);                  // 404 + not-found-msg 'ไม่พบคำขอ'
//   L.esc(text) · L.timeEl(iso, 'sla-due') · L.statusEl(status) · L.levelEl(level) · L.money(1010)
//
// หัวหน้า (app-header · user-name · user-role[data-role][data-dept] · เมนูตามบทบาท · nav-bell/bell-count · logout-btn)
// และกล่องข้อความ action-error (role=alert) / action-success (role=status) ถูก render ที่นี่ "ครั้งเดียว"
// → หน้าอื่นห้าม render testid สองตัวนี้ซ้ำ ให้ใช้ App.showError(msg) / App.showSuccess(msg) จาก /static/app.js
// หรือส่ง { actionError: 'ข้อความ' } ให้ sendPage เพื่อแสดงตั้งแต่ฝั่งเซิร์ฟเวอร์
const { db } = require('../server/db');
const time = require('../server/lib/time');
const { ROLE_TH, STATUS_TH, LEVEL_TH } = require('../server/lib/labels');

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// เมนูตามบทบาท (แสดงเฉพาะที่เข้าได้)
const NAV = {
  citizen: [['nav-my-cases', '/citizen', 'คำขอของฉัน']],
  officer: [['nav-queue', '/officer/queue', 'คิวงาน']],
  head: [['nav-queue', '/officer/queue', 'คิวงาน'], ['nav-approvals', '/head/approvals', 'รออนุมัติ']],
  executive: [['nav-dashboard', '/dashboard', 'Dashboard']],
  auditor: [['nav-audit', '/audit', 'Audit Trail']],
  admin: [
    ['nav-admin-services', '/admin/services', 'บริการและค่าธรรมเนียม'],
    ['nav-admin-holidays', '/admin/holidays', 'วันหยุด'],
    ['nav-admin-users', '/admin/users', 'ผู้ใช้และบทบาท'],
  ],
};

function bellCount(userId) {
  return db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(userId).n;
}

function header(req) {
  const u = req.user && req.session && req.session.scope === 'full' ? req.user : null;
  const brand = '<a class="brand" href="/">e-Service กลาง · เทศบาลนครตัวอย่าง</a>';
  if (!u) return `<header class="app-header" data-testid="app-header">${brand}</header>`;
  const links = (NAV[u.role] || [])
    .map(([tid, href, label]) => `<a data-testid="${tid}" href="${href}">${esc(label)}</a>`).join('');
  const bell = (u.role === 'officer' || u.role === 'head')
    ? `<a data-testid="nav-bell" href="/notifications" class="bell" aria-label="แจ้งเตือน">แจ้งเตือน <span data-testid="bell-count" class="badge">${bellCount(u.id)}</span></a>`
    : '';
  const dept = u.dept ? ` data-dept="${esc(u.dept)}"` : '';
  return `<header class="app-header" data-testid="app-header">
  ${brand}
  <nav class="nav" aria-label="เมนูหลัก">${links}${bell}</nav>
  <div class="who">
    <span data-testid="user-name">${esc(u.name)}</span>
    <span data-testid="user-role" data-role="${esc(u.role)}"${dept} class="role">${esc(ROLE_TH[u.role] || u.role)}</span>
    <button type="button" data-testid="logout-btn" class="btn btn-link">ออกจากระบบ</button>
  </div>
</header>`;
}

function renderPage(req, {
  title = 'e-Service กลาง', body = '', scripts = [], head = '', actionError = '', actionSuccess = '', mainClass = '',
} = {}) {
  const scriptTags = ['/static/app.js', ...scripts].map((s) => `<script src="${esc(s)}" defer></script>`).join('\n');
  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · e-Service กลาง</title>
<link rel="stylesheet" href="/static/app.css">
${head}
</head>
<body>
<a class="skip-link" href="#main">ข้ามไปเนื้อหาหลัก</a>
${header(req)}
<main id="main" class="container ${esc(mainClass)}" tabindex="-1">
<div data-testid="action-error" class="msg msg-error" role="alert"${actionError ? '' : ' hidden'}>${esc(actionError)}</div>
<div data-testid="action-success" class="msg msg-success" role="status"${actionSuccess ? '' : ' hidden'}>${esc(actionSuccess)}</div>
${body}
</main>
<footer class="app-footer">ระบบสาธิต · หน่วยงานสมมติ · ThaiD / PromptPay / ลายเซ็นดิจิทัล เป็นตัวจำลองทั้งหมด</footer>
${scriptTags}
</body>
</html>`;
}

function sendPage(req, res, opts = {}) {
  res.status(opts.status || 200).type('html').send(renderPage(req, opts));
}

function sendForbidden(req, res) {
  sendPage(req, res, {
    status: 403,
    title: 'ไม่มีสิทธิ์',
    body: '<h1>403</h1><p data-testid="forbidden-msg">ไม่มีสิทธิ์เข้าถึงหน้านี้</p>',
  });
}

function sendNotFound(req, res, message = 'ไม่พบคำขอ') {
  sendPage(req, res, {
    status: 404,
    title: 'ไม่พบ',
    body: `<h1>404</h1><p data-testid="not-found-msg">${esc(message)}</p>`,
  });
}

function sendMessage(req, res, status, message) {
  sendPage(req, res, { status, title: String(status), body: `<h1>${status}</h1><p>${esc(message)}</p>` });
}

// <time data-testid=".." data-iso="2026-12-04T16:30:00+07:00">4 ธ.ค. 2569 16:30</time>
function timeEl(iso, testid, { dateOnly = false, attrs = '' } = {}) {
  if (!iso) return `<span${testid ? ` data-testid="${esc(testid)}"` : ''}>–</span>`;
  const text = dateOnly ? time.thaiDate(iso) : time.thaiDateTime(iso);
  const t = testid ? ` data-testid="${esc(testid)}"` : '';
  return `<time${t} data-iso="${esc(iso)}" datetime="${esc(iso)}"${attrs ? ` ${attrs}` : ''}>${esc(text)}</time>`;
}

// <span data-testid="case-status" data-status="IN_REVIEW">กำลังตรวจสอบ</span>
function statusEl(status, testid = 'case-status') {
  return `<span data-testid="${esc(testid)}" data-status="${esc(status)}" class="status status-${esc(String(status).toLowerCase())}">${esc(STATUS_TH[status] || status)}</span>`;
}

// <span data-testid="sla-level" data-level="near">ใกล้ครบกำหนด</span>
function levelEl(level, testid = 'sla-level') {
  return `<span data-testid="${esc(testid)}" data-level="${esc(level)}" class="level level-${esc(level)}">${esc(LEVEL_TH[level] || level)}</span>`;
}

module.exports = {
  esc, renderPage, sendPage, sendForbidden, sendNotFound, sendMessage,
  timeEl, statusEl, levelEl, money: time.money, thaiDateTime: time.thaiDateTime, thaiDate: time.thaiDate, bellCount, NAV,
};
