'use strict';
// B12 · หน้าเว็บเจ้าหน้าที่ หัวหน้า ผู้ตรวจ ผู้ดูแล (HTML ฝั่งเซิร์ฟเวอร์ + สคริปต์ฝั่งเบราว์เซอร์)
// ต้อง require sla บรรทัดบนสุด: ลงทะเบียน hook ก่อนทุก request (ยกเลิกอัตโนมัติ 168 ชม. + แจ้งเตือน) ตั้งแต่ request แรก
const sla = require('../server/domain/sla');
//
//   /officer/queue            คิวงาน (officer · head อ่านอย่างเดียว)                         CONTRACT §2.7
//   /officer/cases/:caseNo    รายละเอียด + ปุ่มดำเนินการตาม allowedActions ของ B08             CONTRACT §2.6
//   /head/approvals           รายการรออนุมัติ (head)                                           CONTRACT §2.8
//   /notifications            กระดิ่งแจ้งเตือน (officer · head)                                CONTRACT §2.12
//   /audit                    Audit Trail (auditor) · กรองด้วย GET query · ส่งออก CSV          CONTRACT §2.10
//   /admin/services|holidays|users  ผู้ดูแลระบบ                                               CONTRACT §2.11
//   /static/staff-ui.js       สคริปต์ฝั่งเบราว์เซอร์ของทุกหน้าข้างบน (ฟังก์ชัน clientMain ด้านล่าง)
//   (/dashboard ทำใน server/routes/dashboard.js ของ B09 แล้ว · โหลดก่อนไฟล์นี้ → ไม่ทำซ้ำ)
//
// สิทธิ์หน้า (ไม่ล็อกอิน → /login · บทบาทไม่ตรง → 403 forbidden-msg) ตรวจที่ตัวกันกลางใน server/routes/auth.js แล้ว
// เลขบัตรบนจอใช้ idMasked เท่านั้น (X-XXXX-XXXXX-45-6) · เลขเต็มได้จาก API unmask หลังกรอกเหตุผลเท่านั้น (BR-24)
// ปุ่มดำเนินการ render ตาม workflow.allowedActions (บั๊ก B12 อยู่ในนั้น: ตีกลับครั้งที่ 3 ปุ่มยังแสดง)
// ไม่มีบั๊ก BUG_MODE ในไฟล์นี้: บั๊กทั้งหมดอยู่ฝั่งเซิร์ฟเวอร์ (BUGS.md ข้อ 4)
const express = require('express');
const { db } = require('../server/db');
const labels = require('../server/lib/labels');
const L = require('./layout');

const { esc } = L;

// โหลดแบบขี้เกียจ (ไฟล์ของบล็อกอื่น · กันลำดับ require วน)
const lazy = (p) => { let m; return () => (m || (m = require(p))); }; // eslint-disable-line global-require, import/no-dynamic-require
const wf = lazy('../server/routes/workflow');
const aa = lazy('../server/routes/audit-admin');
const filesMod = lazy('../server/routes/files');

const SCRIPTS = ['/static/staff-ui.js'];
const svcLabel = (id) => `${id} ${labels.SERVICE_NAME[id] || ''}`.trim();
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const STYLE = `<style>
[hidden]{display:none!important}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.st-hint{color:#444;font-size:.95rem}
.st-bar{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:flex-end;margin-bottom:1rem}
.st-bar .st-field{flex:1 1 12rem;min-width:0}
.st-bar label{margin-top:0}
.st-kpi{font-size:1.4rem;font-weight:700}
.st-dl{display:grid;grid-template-columns:minmax(8rem,max-content) 1fr;gap:.35rem 1rem;margin:0}
.st-dl dt{font-weight:600;color:#333}
.st-dl dd{margin:0}
.st-timeline{list-style:none;padding:0;margin:0}
.st-timeline li{border-left:3px solid #0b4f9c;padding:.2rem .75rem;margin-bottom:.5rem}
.st-files{list-style:none;padding:0;margin:.5rem 0}
.st-files li{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:space-between;border:1px solid #d6d9de;border-radius:6px;padding:.4rem .6rem;margin-bottom:.4rem;background:#fff}
.st-panel{border:1px solid #767676;border-radius:8px;padding:.75rem 1rem;margin:.5rem 0;background:#fff}
.st-docqr{width:160px;max-width:100%;border:1px solid #d6d9de;background:#fff}
.st-fullid{font-weight:700;font-size:1.1rem}
.st-svc{display:grid;gap:.5rem 1rem;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));align-items:end}
.st-svc label{margin-top:0}
.table-wrap:focus-visible{outline:3px solid #b35c00;outline-offset:2px}
td .btn,td button{min-height:40px;padding:.35rem .75rem}
@media (max-width:600px){.st-dl{grid-template-columns:1fr}.st-dl dt{margin-top:.35rem}}
</style>`;

function sendPage(req, res, opts) {
  L.sendPage(req, res, { head: STYLE, scripts: SCRIPTS, ...opts });
}

const tableWrap = (label, inner) => `<div class="table-wrap" role="region" aria-label="${esc(label)}" tabindex="0">${inner}</div>`;

function baseUrl(req) {
  try { return wf().baseUrlOf(req); } catch (e) { return ''; }
}

// ---------------------------------------------------------------------------------------------
// /officer/queue (CONTRACT §2.7 · BR-16 · A-34)
const FILTERS = [['all', 'ทั้งหมด'], ['unclaimed', 'ยังไม่มีผู้รับ'], ['mine', 'ของฉัน']];

function queueBody(req) {
  const user = req.user;
  const filter = FILTERS.some(([v]) => v === req.query.filter) ? String(req.query.filter) : 'all';
  const items = wf().queueItems(user, filter);
  const isOfficer = user.role === 'officer';
  const workload = isOfficer
    ? `<p>งานในมือของฉัน: <span data-testid="workload-count" class="st-kpi">${wf().workloadOf(user.id)}</span> / ${wf().MAX_WORKLOAD} เรื่อง</p>`
    : '<p class="st-hint">หัวหน้าฝ่ายดูคิวได้อย่างเดียว (ไม่รับเรื่อง)</p>';
  const opts = FILTERS.map(([v, t]) => `<option value="${v}"${v === filter ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const rows = items.map((i) => {
    const claim = isOfficer && i.canClaim
      ? `<button type="button" class="btn" data-testid="claim-btn" data-case-no="${esc(i.caseNo)}">รับเรื่อง</button>`
      : '';
    return `<tr data-testid="queue-row" data-case-no="${esc(i.caseNo)}" data-owner="${esc(i.owner || '')}" data-status="${esc(i.status)}" data-sla-level="${esc(i.slaLevel || '')}">
  <td data-testid="row-case-no"><a href="/officer/cases/${esc(encodeURIComponent(i.caseNo))}">${esc(i.caseNo)}</a></td>
  <td data-testid="row-service">${esc(svcLabel(i.serviceId))}${i.stepLabel ? `<br><span class="st-hint">${esc(i.stepLabel)}</span>` : ''}</td>
  <td data-testid="row-applicant">${esc(i.applicantName || '')}</td>
  <td data-testid="row-id-masked">${esc(i.idMasked)}</td>
  <td>${L.statusEl(i.status, 'row-status')}</td>
  <td>${L.timeEl(i.dueAt, 'row-due')}</td>
  <td>${i.slaLevel ? L.levelEl(i.slaLevel, 'row-sla-level') : '<span data-testid="row-sla-level">–</span>'}</td>
  <td data-testid="row-owner">${esc(i.owner || '')}</td>
  <td>${claim}</td>
</tr>`;
  }).join('\n');
  const table = items.length
    ? tableWrap('ตารางคิวงาน', `<table data-testid="queue-table">
<caption class="sr-only">คิวงาน เรียงตามกำหนดเสร็จ</caption>
<thead><tr><th scope="col">เลขคำขอ</th><th scope="col">บริการ</th><th scope="col">ผู้ยื่น</th><th scope="col">เลขบัตร</th><th scope="col">สถานะ</th><th scope="col">กำหนดเสร็จ</th><th scope="col">ระดับ SLA</th><th scope="col">ผู้ถือเรื่อง</th><th scope="col">ดำเนินการ</th></tr></thead>
<tbody>
${rows}
</tbody></table>`)
    : `<table data-testid="queue-table" hidden><tbody></tbody></table><p data-testid="queue-empty" class="card">ไม่มีงานในคิว</p>`;
  return `<div id="st-root" data-page="queue">
<h1>คิวงาน${user.dept ? ` · ${esc(labels.DEPT_TH[user.dept] || user.dept)}` : ''}</h1>
${workload}
<form method="get" action="/officer/queue" class="st-bar" id="queue-filter-form">
  <div class="st-field"><label for="queue-filter">แสดง</label>
  <select id="queue-filter" name="filter" data-testid="queue-filter">${opts}</select></div>
  <button type="submit" class="btn btn-secondary">แสดงผล</button>
</form>
${table}
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /officer/cases/:caseNo (CONTRACT §2.6)
async function docQrDataUrl(url) {
  try {
    // eslint-disable-next-line global-require
    const QRCode = require('qrcode');
    return await QRCode.toDataURL(url, { margin: 1, width: 160 });
  } catch (e) {
    return null;
  }
}

function filesSection(user, c) {
  let access;
  try { access = filesMod().canAccessCase(user, c); } catch (e) { access = { ok: false }; }
  if (!access.ok) return '<p class="st-hint">ไม่มีสิทธิ์เปิดไฟล์แนบของคำขอนี้ (นอกขอบเขตแผนก)</p>';
  const files = filesMod().listFiles(c.id);
  if (!files.length) return '<p class="st-hint">ไม่มีไฟล์แนบ</p>';
  const docName = (key) => {
    const d = (labels.SERVICE_DOCS[c.service_id] || []).find((x) => x.docKey === key);
    return d ? d.name : (key === 'extra' ? 'เอกสารเพิ่มเติม' : key);
  };
  return `<ul class="st-files">${files.map((f) => `<li data-testid="doc-item" data-name="${esc(f.name)}" data-file-id="${esc(f.fileId)}">
  <span><strong>${esc(f.name)}</strong> <span class="st-hint">(${esc(docName(f.docKey))})</span></span>
  <a data-testid="doc-download-link" href="/api/files/${esc(encodeURIComponent(f.fileId))}" target="_blank" rel="noopener">เปิดไฟล์ <span class="sr-only">${esc(f.name)}</span></a>
</li>`).join('')}</ul>`;
}

function reasonPanel(kind, title, submitText) {
  // kind = return | reject · กล่องซ่อนจนกดปุ่ม · ไม่ใช้ required (ให้เซิร์ฟเวอร์ตอบ REASON_TOO_SHORT)
  return `<form class="st-panel" id="${kind}-panel" data-kind="${kind}" novalidate hidden>
  <label for="${kind}-reason">${esc(title)} (อย่างน้อย 10 ตัวอักษร)</label>
  <textarea id="${kind}-reason" data-testid="${kind}-reason" rows="3" aria-describedby="${kind}-reason-error"></textarea>
  <p id="${kind}-reason-error" data-testid="${kind}-reason-error" class="field-error" role="alert" hidden></p>
  <div class="actions"><button type="submit" class="btn${kind === 'reject' ? ' btn-danger' : ''}" data-testid="${kind}-submit">${esc(submitText)}</button>
  <button type="button" class="btn btn-secondary" data-close="${kind}-panel">ปิด</button></div>
</form>`;
}

async function caseBody(req, c) {
  const user = req.user;
  const d = wf().caseDetail(user, c, { baseUrl: baseUrl(req) });
  const a = d.actions || {};
  const closed = ['COMPLETED', 'REJECTED'].includes(d.status) && d.closedAt;

  const dl = `<dl class="st-dl">
  <dt>เลขคำขอ</dt><dd data-testid="case-no">${esc(d.caseNo)}</dd>
  <dt>สถานะ</dt><dd>${L.statusEl(d.status, 'case-status')}</dd>
  <dt>บริการ</dt><dd data-testid="case-service">${esc(svcLabel(d.serviceId))}</dd>
  ${d.serviceId === 'SV-03' && d.stepLabel ? `<dt>ขั้นตอน</dt><dd data-testid="case-step">${esc(d.stepLabel)}</dd>` : ''}
  <dt>ค่าธรรมเนียม</dt><dd data-testid="case-fee">${esc(L.money(d.fee))}</dd>
  <dt>ผู้ยื่น</dt><dd data-testid="applicant-name">${esc(d.applicantName || '')}</dd>
  <dt>เลขบัตรประชาชน</dt><dd><span data-testid="applicant-id">${esc(d.idMasked || '')}</span>
    <span id="full-id-slot"></span>
    ${a.unmask ? `<div><button type="button" class="btn btn-secondary" data-testid="show-full-id-btn" aria-controls="unmask-panel" aria-expanded="false">แสดงเลขเต็ม</button></div>
    <form class="st-panel" id="unmask-panel" novalidate hidden>
      <label for="unmask-reason">เหตุผลที่ต้องดูเลขเต็ม (บันทึกใน Audit)</label>
      <input type="text" id="unmask-reason" data-testid="unmask-reason" autocomplete="off" aria-describedby="unmask-error">
      <p id="unmask-error" data-testid="unmask-error" class="field-error" role="alert" hidden></p>
      <div class="actions"><button type="submit" class="btn" data-testid="unmask-submit">ยืนยัน</button>
      <button type="button" class="btn btn-secondary" data-close="unmask-panel">ปิด</button></div>
    </form>` : ''}</dd>
  <dt>ชำระเมื่อ</dt><dd>${L.timeEl(d.paidAt)}</dd>
  <dt>กำหนดเสร็จ</dt><dd>${L.timeEl(d.dueAt, 'sla-due')}</dd>
  <dt>ระดับ SLA</dt><dd>${d.slaLevel ? L.levelEl(d.slaLevel, 'sla-level') : '–'}</dd>
  <dt>ผู้ถือเรื่อง</dt><dd data-testid="case-owner">${esc(d.owner || 'ยังไม่มีผู้รับ')}</dd>
  <dt>ตีกลับแล้ว</dt><dd><span data-testid="return-count">${Number(d.returnCount || 0)}</span> / ${wf().MAX_RETURNS} ครั้ง</dd>
  ${closed ? `<dt>ปิดงานเมื่อ</dt><dd>${L.timeEl(d.closedAt, 'closed-at')}</dd>` : ''}
  ${d.status === 'NEED_FIX' && d.fixDeadline ? `<dt>เส้นตายแก้ไข</dt><dd>${L.timeEl(d.fixDeadline)}</dd>` : ''}
  ${d.status === 'NEED_FIX' && d.returnReason ? `<dt>เหตุผลที่ตีกลับ</dt><dd>${esc(d.returnReason)}</dd>` : ''}
  ${d.status === 'REJECTED' && d.rejectReason ? `<dt>เหตุผลที่ไม่อนุมัติ</dt><dd>${esc(d.rejectReason)}</dd>` : ''}
</dl>`;

  // ปุ่มดำเนินการ (render เฉพาะที่ทำได้ · CONTRACT §0.5)
  const btns = [];
  if (a.claim) btns.push('<button type="button" class="btn" data-testid="claim-btn" data-act="claim">รับเรื่อง</button>');
  if (a.approve) btns.push('<button type="button" class="btn" data-testid="approve-btn" data-act="approve">อนุมัติ</button>');
  if (a.reject) btns.push('<button type="button" class="btn btn-danger" data-testid="reject-btn" data-open="reject-panel" aria-controls="reject-panel" aria-expanded="false">ไม่อนุมัติ</button>');
  if (a.return) btns.push('<button type="button" class="btn btn-secondary" data-testid="return-btn" data-open="return-panel" aria-controls="return-panel" aria-expanded="false">ตีกลับ</button>');
  if (a.issue) btns.push('<button type="button" class="btn" data-testid="issue-btn" data-act="issue">ออกเอกสาร</button>');
  const forward = a.forward ? `<div class="st-panel">
  <label for="forward-note">หมายเหตุส่งต่อ (ไม่บังคับ)</label>
  <textarea id="forward-note" data-testid="forward-note" rows="2"></textarea>
  <div class="actions"><button type="button" class="btn" data-testid="forward-btn" data-act="forward">ผ่าน/ส่งต่อ</button></div>
</div>` : '';
  const anyAction = btns.length || forward;
  const actions = `<section class="card" aria-labelledby="h-actions"><h2 id="h-actions">ดำเนินการ</h2>
${anyAction ? '' : '<p class="st-hint">ไม่มีรายการที่คุณดำเนินการได้ในสถานะนี้</p>'}
${btns.length ? `<div class="actions">${btns.join('\n')}</div>` : ''}
${a.return ? reasonPanel('return', 'เหตุผลที่ตีกลับ', 'ยืนยันตีกลับ') : ''}
${a.reject ? reasonPanel('reject', 'เหตุผลที่ไม่อนุมัติ', 'ยืนยันไม่อนุมัติ') : ''}
${forward}
</section>`;

  let docHtml = '';
  if (d.docNo) {
    const qr = await docQrDataUrl(d.verifyUrl);
    docHtml = `<section class="card" aria-labelledby="h-doc"><h2 id="h-doc">เอกสารดิจิทัล</h2>
<dl class="st-dl">
  <dt>เลขเอกสาร</dt><dd data-testid="doc-no">${esc(d.docNo)}</dd>
  <dt>รหัสตรวจสอบ</dt><dd data-testid="verify-code">${esc(d.verifyCode)}</dd>
  ${d.validUntil ? `<dt>ใช้ได้ถึง</dt><dd>${esc(L.thaiDate(d.validUntil))}</dd>` : ''}
</dl>
<div data-testid="doc-qr" data-url="${esc(d.verifyUrl)}" style="margin:.75rem 0">${qr
    ? `<img class="st-docqr" src="${esc(qr)}" alt="QR สำหรับตรวจสอบเอกสาร ${esc(d.docNo)}">`
    : `<a href="${esc(d.verifyUrl)}">${esc(d.verifyUrl)}</a>`}</div>
<div class="actions"><a class="btn btn-secondary" href="${esc(d.pdfUrl)}" target="_blank" rel="noopener">เปิด PDF ${esc(d.docNo)}</a>
<a class="btn btn-secondary" href="/verify/${esc(encodeURIComponent(d.verifyCode))}">หน้าตรวจสอบเอกสาร</a></div>
</section>`;
  }

  const timeline = `<ol class="st-timeline" data-testid="case-timeline">${(d.timeline || []).map((e) => {
    const trans = e.toStatus && labels.STATUS_TH[e.toStatus] ? ` → ${labels.STATUS_TH[e.toStatus]}` : '';
    const who = e.actor ? ` · ${e.actor}` : '';
    const note = e.note ? ` · ${e.note}` : '';
    return `<li data-testid="timeline-item" data-iso="${esc(e.at)}" data-event="${esc(e.event)}"><time datetime="${esc(e.at)}">${esc(L.thaiDateTime(e.at))}</time> · ${esc(e.eventText || e.event)}${esc(trans)}${esc(who)}${esc(note)}</li>`;
  }).join('')}</ol>`;

  const back = user.role === 'head'
    ? '<a href="/head/approvals">← รายการรออนุมัติ</a> · <a href="/officer/queue">คิวงาน</a>'
    : '<a href="/officer/queue">← คิวงาน</a>';
  return `<div id="st-root" data-page="case" data-case-no="${esc(d.caseNo)}">
<p>${back}</p>
<h1>คำขอ ${esc(d.caseNo)}</h1>
<section class="card" aria-labelledby="h-summary"><h2 id="h-summary">ข้อมูลคำขอ</h2>${dl}</section>
${actions}
${docHtml}
<section class="card" aria-labelledby="h-files"><h2 id="h-files">เอกสารแนบ</h2>${filesSection(user, c)}</section>
<section class="card" aria-labelledby="h-tl"><h2 id="h-tl">ไทม์ไลน์</h2>${timeline}</section>
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /head/approvals (CONTRACT §2.8)
function approvalsBody() {
  const items = wf().approvalItems();
  const rows = items.map((i) => `<tr data-testid="approval-row" data-case-no="${esc(i.caseNo)}" data-status="${esc(i.status)}">
  <td data-testid="row-case-no">${esc(i.caseNo)}</td>
  <td data-testid="row-service">${esc(svcLabel(i.serviceId))}${i.stepLabel ? `<br><span class="st-hint">${esc(i.stepLabel)}</span>` : ''}</td>
  <td data-testid="row-applicant">${esc(i.applicantName || '')}</td>
  <td>${L.timeEl(i.dueAt, 'row-due')}</td>
  <td>${i.slaLevel ? L.levelEl(i.slaLevel, 'row-sla-level') : '–'}</td>
  <td><a class="btn" data-testid="approval-open" href="/officer/cases/${esc(encodeURIComponent(i.caseNo))}">เปิดคำขอ<span class="sr-only"> ${esc(i.caseNo)}</span></a></td>
</tr>`).join('\n');
  const table = items.length
    ? tableWrap('ตารางรออนุมัติ', `<table data-testid="approval-table">
<caption class="sr-only">คำขอที่รออนุมัติ เรียงตามกำหนดเสร็จ</caption>
<thead><tr><th scope="col">เลขคำขอ</th><th scope="col">บริการ</th><th scope="col">ผู้ยื่น</th><th scope="col">กำหนดเสร็จ</th><th scope="col">ระดับ SLA</th><th scope="col">ดำเนินการ</th></tr></thead>
<tbody>
${rows}
</tbody></table>`)
    : '<p data-testid="approval-empty" class="card">ไม่มีคำขอรออนุมัติ</p>';
  return `<div id="st-root" data-page="approvals">
<h1>รายการรออนุมัติ</h1>
<p class="st-hint">ทั้งหมด <span data-testid="approval-count">${items.length}</span> รายการ · อนุมัติ/ไม่อนุมัติได้ที่หน้าคำขอ</p>
${table}
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /notifications (CONTRACT §2.12 · A-30)
function notificationsBody(req) {
  const items = sla.listNotifications(req.user.id);
  const list = items.length
    ? `<ul class="st-files">${items.map((n) => `<li data-testid="noti-item" data-case-no="${esc(n.caseNo)}" data-level="${esc(n.level)}">
  <span><a href="/officer/cases/${esc(encodeURIComponent(n.caseNo))}">${esc(n.text)}</a></span>
  <span>${L.levelEl(n.level, 'noti-level')} ${L.timeEl(n.createdAt)}</span>
</li>`).join('')}</ul>`
    : '<p data-testid="noti-empty" class="card">ไม่มีแจ้งเตือน</p>';
  return `<div id="st-root" data-page="notifications">
<h1>แจ้งเตือน</h1>
${list}
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /audit (CONTRACT §2.10 · BR-27)
function auditBody(req) {
  const q = req.query || {};
  const raw = {
    actor: String(q.actor || '').trim(),
    event: String(q.event || '').trim(),
    from: String(q.from || '').trim(),
    to: String(q.to || '').trim(),
  };
  let result = { count: 0, items: [] };
  let error = '';
  try {
    result = aa().queryAudit(raw);
  } catch (e) {
    error = (e && (e.message || (e.toJSON && e.toJSON().message))) || 'ตัวกรองไม่ถูกต้อง';
  }
  const events = aa().AUDIT_EVENTS;
  const evOpts = [`<option value=""${raw.event ? '' : ' selected'}>ทั้งหมด</option>`]
    .concat(events.map((e) => `<option value="${e}"${raw.event.toUpperCase() === e ? ' selected' : ''}>${e}</option>`)).join('');
  const qs = new URLSearchParams(raw).toString();
  const rows = result.items.map((i) => {
    const tr = i.fromStatus || i.toStatus ? `${i.fromStatus || '–'} → ${i.toStatus || '–'}` : '–';
    return `<tr data-testid="audit-row" data-id="${esc(i.id)}" data-event="${esc(i.event)}" data-actor="${esc(i.username || '')}" data-case-no="${esc(i.caseNo || '')}">
  <td>${L.timeEl(i.time, 'audit-time')}</td>
  <td data-testid="audit-actor">${esc(i.username || '')}</td>
  <td data-testid="audit-role">${esc(i.role || '')}</td>
  <td data-testid="audit-event">${esc(i.event)}</td>
  <td data-testid="audit-case-no">${esc(i.caseNo || '')}</td>
  <td data-testid="audit-transition">${esc(tr)}</td>
  <td data-testid="audit-detail">${esc(i.detail || '')}</td>
</tr>`;
  }).join('\n');
  const table = tableWrap('ตาราง Audit Trail', `<table data-testid="audit-table">
<caption class="sr-only">ประวัติการทำรายการ เรียงจากใหม่ไปเก่า</caption>
<thead><tr><th scope="col">เวลา</th><th scope="col">ผู้ทำ</th><th scope="col">บทบาท</th><th scope="col">เหตุการณ์</th><th scope="col">เลขคำขอ</th><th scope="col">สถานะก่อน → หลัง</th><th scope="col">รายละเอียด</th></tr></thead>
<tbody>
${rows}
</tbody></table>`);
  const body = `<div id="st-root" data-page="audit">
<h1>Audit Trail</h1>
<form method="get" action="/audit" class="card" novalidate>
  <div class="st-bar">
    <div class="st-field"><label for="audit-filter-actor">ผู้ทำ (username)</label>
      <input type="text" id="audit-filter-actor" name="actor" data-testid="audit-filter-actor" value="${esc(raw.actor)}" autocomplete="off"></div>
    <div class="st-field"><label for="audit-filter-event">เหตุการณ์</label>
      <select id="audit-filter-event" name="event" data-testid="audit-filter-event">${evOpts}</select></div>
    <div class="st-field"><label for="audit-filter-from">ตั้งแต่วันที่</label>
      <input type="date" id="audit-filter-from" name="from" data-testid="audit-filter-from" value="${esc(raw.from)}"></div>
    <div class="st-field"><label for="audit-filter-to">ถึงวันที่</label>
      <input type="date" id="audit-filter-to" name="to" data-testid="audit-filter-to" value="${esc(raw.to)}"></div>
  </div>
  <div class="actions">
    <button type="submit" class="btn" data-testid="audit-apply-btn">ค้นหา</button>
    <a class="btn btn-secondary" data-testid="audit-export-csv-btn" href="/api/audit/export.csv${qs ? `?${esc(qs)}` : ''}" download>ส่งออก CSV</a>
  </div>
</form>
<p>จำนวนรายการ: <span data-testid="audit-count" class="st-kpi">${result.count}</span></p>
${table}
</div>`;
  return { body, error };
}

// ---------------------------------------------------------------------------------------------
// /admin/* (CONTRACT §2.11 · BR-28)
function numInput(id, label, value) {
  return `<div><label for="${id}">${esc(label)}</label>
  <input type="number" id="${id}" name="${id}" data-testid="${id}" value="${esc(value == null ? '' : value)}" step="1" inputmode="numeric"></div>`;
}

function servicesBody() {
  const items = aa().listServices();
  const cards = items.map((s) => {
    const area = s.feePerSqm != null;
    const fields = area
      ? numInput(`svc-fee-${s.id}`, 'ค่าธรรมเนียมฐาน (บาท · พื้นที่ 1–100 ตร.ม.)', s.feeBase != null ? s.feeBase : s.fee)
        + numInput(`svc-fee-per-sqm-${s.id}`, 'บาทต่อ ตร.ม. ส่วนเกิน 100', s.feePerSqm)
      : numInput(`svc-fee-${s.id}`, s.id === 'SV-01' ? 'ค่าธรรมเนียม (บาทต่อฉบับ)' : 'ค่าธรรมเนียม (บาท คงที่)', s.fee);
    return `<form class="card" data-testid="service-row" data-service-id="${esc(s.id)}" data-area="${area ? '1' : '0'}" novalidate>
  <h2>${esc(svcLabel(s.id))}</h2>
  <div class="st-svc">
    ${fields}
    ${numInput(`svc-sla-${s.id}`, 'SLA (วันทำการ)', s.sla)}
    <div><button type="submit" class="btn" data-testid="svc-save-${esc(s.id)}">บันทึก<span class="sr-only"> ${esc(s.id)}</span></button></div>
  </div>
</form>`;
  }).join('\n');
  return `<div id="st-root" data-page="admin-services">
<h1>บริการและค่าธรรมเนียม</h1>
<p class="st-hint">ค่าธรรมเนียมจำนวนเต็ม 0–100,000 บาท · SLA จำนวนเต็ม 1–60 วันทำการ · ทุกการแก้บันทึกใน Audit</p>
${cards}
</div>`;
}

function holidaysBody() {
  const items = aa().listHolidays();
  const rows = items.map((h) => `<tr data-testid="holiday-row" data-date="${esc(h.date)}">
  <td><time datetime="${esc(h.date)}" data-iso="${esc(h.date)}">${esc(L.thaiDate(h.date))}</time> <span class="st-hint">(${esc(h.date)})</span></td>
  <td>${esc(h.name)}</td>
  <td><button type="button" class="btn btn-danger" data-testid="holiday-delete-btn" data-date="${esc(h.date)}">ลบ<span class="sr-only"> ${esc(h.date)}</span></button></td>
</tr>`).join('\n');
  return `<div id="st-root" data-page="admin-holidays">
<h1>วันหยุด</h1>
<form class="card" id="holiday-form" novalidate>
  <h2>เพิ่มวันหยุด</h2>
  <div class="st-bar">
    <div class="st-field"><label for="holiday-date-input">วันที่ (ค.ศ.)</label>
      <input type="date" id="holiday-date-input" data-testid="holiday-date-input"></div>
    <div class="st-field"><label for="holiday-name-input">ชื่อวันหยุด</label>
      <input type="text" id="holiday-name-input" data-testid="holiday-name-input" autocomplete="off"></div>
    <div><button type="submit" class="btn" data-testid="holiday-add-btn">เพิ่มวันหยุด</button></div>
  </div>
</form>
${items.length ? tableWrap('ตารางวันหยุด', `<table>
<caption class="sr-only">วันหยุดราชการที่ไม่นับเป็นวันทำการ</caption>
<thead><tr><th scope="col">วันที่</th><th scope="col">ชื่อ</th><th scope="col">ลบ</th></tr></thead>
<tbody>
${rows}
</tbody></table>`) : '<p class="card">ยังไม่มีวันหยุด</p>'}
</div>`;
}

function usersBody(req) {
  const items = aa().listUsers();
  const roleOpts = (cur) => labels.ROLES.map((r) => `<option value="${r}"${r === cur ? ' selected' : ''}>${esc(labels.ROLE_TH[r])} (${r})</option>`).join('');
  const deptOpts = (cur) => [['', 'ไม่มี'], ['registry', 'ฝ่ายทะเบียน (registry)'], ['works', 'ฝ่ายโยธา (works)']]
    .map(([v, t]) => `<option value="${v}"${v === (cur || '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const rows = items.map((u, i) => {
    const self = req.user && u.username === req.user.username;
    return `<tr data-testid="user-row" data-username="${esc(u.username)}" data-role="${esc(u.role)}">
  <td>${esc(u.username)}${self ? ' <span class="st-hint">(คุณ)</span>' : ''}</td>
  <td>${esc(u.name || '')}</td>
  <td><label class="sr-only" for="user-role-${i}">บทบาทของ ${esc(u.username)}</label>
    <select id="user-role-${i}" data-testid="user-role-select">${roleOpts(u.role)}</select></td>
  <td><label class="sr-only" for="user-dept-${i}">แผนกของ ${esc(u.username)}</label>
    <select id="user-dept-${i}" data-testid="user-dept-select">${deptOpts(u.dept)}</select></td>
  <td><button type="button" class="btn" data-testid="user-save-btn" data-username="${esc(u.username)}">บันทึก<span class="sr-only"> ${esc(u.username)}</span></button></td>
</tr>`;
  }).join('\n');
  return `<div id="st-root" data-page="admin-users">
<h1>ผู้ใช้และบทบาท</h1>
<p class="st-hint">การเปลี่ยนบทบาทมีผลกับการล็อกอินครั้งถัดไป · เปลี่ยนบทบาทของตัวเองไม่ได้ · แผนกใช้กับเจ้าหน้าที่ (officer) เท่านั้น</p>
${tableWrap('ตารางผู้ใช้', `<table>
<caption class="sr-only">บัญชีเจ้าหน้าที่</caption>
<thead><tr><th scope="col">ชื่อผู้ใช้</th><th scope="col">ชื่อ</th><th scope="col">บทบาท</th><th scope="col">แผนก</th><th scope="col">บันทึก</th></tr></thead>
<tbody>
${rows}
</tbody></table>`)}
</div>`;
}

// ---------------------------------------------------------------------------------------------
const router = express.Router();

router.get('/officer/queue', (req, res) => {
  sendPage(req, res, { title: 'คิวงาน', body: queueBody(req) });
});

router.get('/officer/cases/:caseNo', asyncH(async (req, res) => {
  const c = db.prepare('SELECT * FROM cases WHERE case_no = ?').get(String(req.params.caseNo || '').trim());
  if (!c || !c.case_no) return L.sendNotFound(req, res);
  return sendPage(req, res, { title: `คำขอ ${c.case_no}`, body: await caseBody(req, c) });
}));

router.get('/head/approvals', (req, res) => {
  sendPage(req, res, { title: 'รายการรออนุมัติ', body: approvalsBody() });
});

router.get('/notifications', (req, res) => {
  sendPage(req, res, { title: 'แจ้งเตือน', body: notificationsBody(req) });
});

router.get('/audit', (req, res) => {
  const { body, error } = auditBody(req);
  sendPage(req, res, { title: 'Audit Trail', body, actionError: error });
});

router.get('/admin', (req, res) => res.redirect('/admin/services'));
router.get('/admin/services', (req, res) => {
  sendPage(req, res, { title: 'บริการและค่าธรรมเนียม', body: servicesBody() });
});
router.get('/admin/holidays', (req, res) => {
  sendPage(req, res, { title: 'วันหยุด', body: holidaysBody() });
});
router.get('/admin/users', (req, res) => {
  sendPage(req, res, { title: 'ผู้ใช้และบทบาท', body: usersBody(req) });
});

router.get('/static/staff-ui.js', (req, res) => {
  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(CLIENT_JS); // eslint-disable-line no-use-before-define
});

// =============================================================================================
// สคริปต์ฝั่งเบราว์เซอร์ (ไม่ถูกเรียกฝั่งเซิร์ฟเวอร์ · ส่งเป็นข้อความด้วย Function#toString)
/* eslint-disable no-var, prefer-arrow-callback, func-names, no-restricted-globals, vars-on-top */
function clientMain() {
  var App = window.App;
  var root = document.getElementById('st-root');

  // กระดิ่ง: ชื่อที่เข้าถึงได้ต้องตรงกับข้อความที่เห็น (axe label-content-name-mismatch)
  var bell = document.querySelector('[data-testid="nav-bell"]');
  if (bell && bell.getAttribute('aria-label') && bell.textContent.replace(/\s+/g, ' ').trim() !== bell.getAttribute('aria-label')) {
    bell.removeAttribute('aria-label');
  }

  if (!root || !App) return;
  var page = root.getAttribute('data-page');
  var $ = function (id, scope) { return (scope || document).querySelector('[data-testid="' + id + '"]'); };
  var msgOf = function (r, fallback) {
    return (r && r.data && typeof r.data === 'object' && r.data.message) || fallback || 'เกิดข้อผิดพลาด กรุณาลองใหม่';
  };
  var codeOf = function (r) { return (r && r.data && typeof r.data === 'object' && r.data.code) || ''; };

  // action-error: สร้างใหม่ถ้าถูกถอดออกไปแล้ว · สำเร็จ → ถอด action-error ออกจากหน้า
  function showError(msg) {
    var el = $('action-error');
    if (!el) {
      el = document.createElement('div');
      el.setAttribute('data-testid', 'action-error');
      el.className = 'msg msg-error';
      el.setAttribute('role', 'alert');
      var main = document.getElementById('main');
      var ok = $('action-success');
      if (ok && ok.parentNode) ok.parentNode.insertBefore(el, ok);
      else if (main) main.insertBefore(el, main.firstChild);
    }
    var s = $('action-success');
    if (s) { s.hidden = true; s.textContent = ''; }
    el.textContent = msg || '';
    el.hidden = !msg;
    if (msg && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }
  function showSuccess(msg) {
    var e = $('action-error');
    if (e && e.parentNode) e.parentNode.removeChild(e);
    var s = $('action-success');
    if (s) { s.textContent = msg || ''; s.hidden = !msg; }
  }
  function fieldError(el, msg) {
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  var busy = false;
  function run(btn, fn) {
    if (busy) return;
    busy = true;
    if (btn) btn.disabled = true;
    Promise.resolve().then(fn).catch(function () {
      showError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    }).then(function () {
      busy = false;
      if (btn && document.body.contains(btn)) btn.disabled = false;
    });
  }
  var enc = encodeURIComponent;

  // ---------------- คิวงาน ----------------
  if (page === 'queue') {
    // อัปเดตตารางในที่เดิม (ไม่ navigate · ไม่ reload) เพื่อไม่ให้ชนกับการเปลี่ยนหน้าถัดไปของผู้ใช้/test
    // ใช้ HTML จากเซิร์ฟเวอร์ชุดเดียวกับตอนเปิดหน้า (ลำดับ BR-16 · ตัวกรอง A-34) · ทิ้งผลที่มาช้ากว่าคำขอล่าสุด
    var seq = 0;
    var currentFilter = function () {
      var s = $('queue-filter');
      return s ? s.value : 'all';
    };
    var refreshQueue = function (filter) {
      var my = ++seq;
      var url = '/officer/queue?filter=' + enc(filter || 'all');
      return fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' } })
        .then(function (res) { return res.text().then(function (t) { return { ok: res.ok, text: t }; }); })
        .then(function (r) {
          if (my !== seq) return;
          if (!r.ok) { window.location.href = url; return; }
          var doc = new DOMParser().parseFromString(r.text, 'text/html');
          var fresh = doc.getElementById('st-root');
          if (!fresh) { window.location.href = url; return; }
          root.innerHTML = fresh.innerHTML;
          var bc = $('bell-count');
          var nbc = doc.querySelector('[data-testid="bell-count"]');
          if (bc && nbc) bc.textContent = nbc.textContent;
          if (window.history && window.history.replaceState) {
            window.history.replaceState(null, '', filter && filter !== 'all' ? url : '/officer/queue');
          }
        });
    };
    root.addEventListener('change', function (ev) {
      if (!ev.target || ev.target.getAttribute('data-testid') !== 'queue-filter') return;
      refreshQueue(ev.target.value).catch(function () {
        showError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
      });
    });
    root.addEventListener('submit', function (ev) {
      if (!ev.target || ev.target.id !== 'queue-filter-form') return;
      ev.preventDefault();
      refreshQueue(currentFilter()).catch(function () {
        showError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
      });
    });
    root.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-testid="claim-btn"]');
      if (!btn) return;
      ev.preventDefault();
      var no = btn.getAttribute('data-case-no');
      run(btn, function () {
        return App.api('POST', '/api/officer/cases/' + enc(no) + '/claim').then(function (r) {
          if (!r.ok) { showError(msgOf(r)); return undefined; }
          showSuccess('รับเรื่อง ' + no + ' แล้ว');
          return refreshQueue(currentFilter());
        });
      });
    });
  }

  // ---------------- รายละเอียดคำขอ ----------------
  if (page === 'case') {
    var caseNo = root.getAttribute('data-case-no');
    var after = function (r, errEl) {
      if (r.ok) { window.location.reload(); return; }
      var code = codeOf(r);
      if (errEl && (code === 'REASON_TOO_SHORT' || code === 'REASON_REQUIRED')) { fieldError(errEl, msgOf(r)); return; }
      showError(msgOf(r));
    };
    var ACT = {
      claim: function () { return App.api('POST', '/api/officer/cases/' + enc(caseNo) + '/claim'); },
      approve: function () { return App.api('POST', '/api/cases/' + enc(caseNo) + '/approve'); },
      issue: function () { return App.api('POST', '/api/officer/cases/' + enc(caseNo) + '/issue'); },
      forward: function () {
        var n = $('forward-note');
        var note = n ? n.value.trim() : '';
        return App.api('POST', '/api/officer/cases/' + enc(caseNo) + '/forward', note ? { note: note } : {});
      },
    };
    root.addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target : null;
      if (!t) return;
      var actBtn = t.closest('[data-act]');
      if (actBtn && ACT[actBtn.getAttribute('data-act')]) {
        ev.preventDefault();
        run(actBtn, function () { return ACT[actBtn.getAttribute('data-act')]().then(function (r) { after(r); }); });
        return;
      }
      var openBtn = t.closest('[data-open]');
      if (openBtn) {
        var panel = document.getElementById(openBtn.getAttribute('data-open'));
        if (panel) {
          panel.hidden = false;
          openBtn.setAttribute('aria-expanded', 'true');
          var inp = panel.querySelector('textarea, input');
          if (inp) inp.focus();
        }
        return;
      }
      var closeBtn = t.closest('[data-close]');
      if (closeBtn) {
        var p = document.getElementById(closeBtn.getAttribute('data-close'));
        if (p) p.hidden = true;
        var opener = document.querySelector('[aria-controls="' + closeBtn.getAttribute('data-close') + '"]');
        if (opener) { opener.setAttribute('aria-expanded', 'false'); opener.focus(); }
        return;
      }
      var showId = t.closest('[data-testid="show-full-id-btn"]');
      if (showId) {
        var up = document.getElementById('unmask-panel');
        if (up) {
          up.hidden = false;
          showId.setAttribute('aria-expanded', 'true');
          var ui = $('unmask-reason');
          if (ui) ui.focus();
        }
      }
    });

    // ตีกลับ / ไม่อนุมัติ (เหตุผล ≥ 10 ตัวอักษร ตรวจที่เซิร์ฟเวอร์)
    ['return', 'reject'].forEach(function (kind) {
      var form = document.getElementById(kind + '-panel');
      if (!form) return;
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var reason = $(kind + '-reason').value;
        var errEl = $(kind + '-reason-error');
        fieldError(errEl, '');
        var url = kind === 'return'
          ? '/api/officer/cases/' + enc(caseNo) + '/return'
          : '/api/cases/' + enc(caseNo) + '/reject';
        run($(kind + '-submit'), function () {
          return App.api('POST', url, { reason: reason }).then(function (r) { after(r, errEl); });
        });
      });
    });

    // แสดงเลขเต็ม (ต้องมีเหตุผล · บันทึก Audit UNMASK) · แสดงเฉพาะในหน้านี้ ไม่เก็บ (รีโหลดแล้วกลับเป็นปิดบัง)
    var um = document.getElementById('unmask-panel');
    if (um) {
      um.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var errEl = $('unmask-error');
        fieldError(errEl, '');
        var reason = $('unmask-reason').value;
        run($('unmask-submit'), function () {
          return App.api('POST', '/api/officer/cases/' + enc(caseNo) + '/unmask', { reason: reason }).then(function (r) {
            if (!r.ok) {
              if (codeOf(r) === 'REASON_REQUIRED') fieldError(errEl, msgOf(r));
              else showError(msgOf(r));
              return;
            }
            var slot = document.getElementById('full-id-slot');
            var full = $('full-id');
            if (!full) {
              full = document.createElement('span');
              full.setAttribute('data-testid', 'full-id');
              full.className = 'st-fullid';
              if (slot) slot.appendChild(full);
            }
            full.textContent = (r.data && (r.data.idFormatted || r.data.idNo)) || '';
            um.hidden = true;
            $('unmask-reason').value = '';
            showSuccess('แสดงเลขเต็มแล้ว (บันทึกใน Audit)');
          });
        });
      });
    }
  }

  // ---------------- ผู้ดูแล: บริการ ----------------
  if (page === 'admin-services') {
    root.addEventListener('submit', function (ev) {
      var form = ev.target.closest && ev.target.closest('[data-testid="service-row"]');
      if (!form) return;
      ev.preventDefault();
      var id = form.getAttribute('data-service-id');
      var val = function (tid) { var el = $(tid, form); return el ? String(el.value).trim() : undefined; };
      var body = { sla: val('svc-sla-' + id) };
      if (form.getAttribute('data-area') === '1') {
        body.feeBase = val('svc-fee-' + id);
        body.feePerSqm = val('svc-fee-per-sqm-' + id);
      } else {
        body.fee = val('svc-fee-' + id);
      }
      run($('svc-save-' + id, form), function () {
        return App.api('PUT', '/api/admin/services/' + enc(id), body).then(function (r) {
          if (!r.ok) { showError(msgOf(r)); return; }
          showSuccess('บันทึก ' + id + ' แล้ว');
        });
      });
    });
  }

  // ---------------- ผู้ดูแล: วันหยุด ----------------
  if (page === 'admin-holidays') {
    var hf = document.getElementById('holiday-form');
    if (hf) {
      hf.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var body = { date: $('holiday-date-input').value.trim(), name: $('holiday-name-input').value.trim() };
        run($('holiday-add-btn'), function () {
          return App.api('POST', '/api/admin/holidays', body).then(function (r) {
            if (r.ok) { window.location.reload(); return; }
            showError(msgOf(r));
          });
        });
      });
    }
    root.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-testid="holiday-delete-btn"]');
      if (!btn) return;
      ev.preventDefault();
      var date = btn.getAttribute('data-date');
      run(btn, function () {
        return App.api('DELETE', '/api/admin/holidays/' + enc(date)).then(function (r) {
          if (r.ok) { window.location.reload(); return; }
          showError(msgOf(r));
        });
      });
    });
  }

  // ---------------- ผู้ดูแล: ผู้ใช้ ----------------
  if (page === 'admin-users') {
    root.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-testid="user-save-btn"]');
      if (!btn) return;
      ev.preventDefault();
      var row = btn.closest('[data-testid="user-row"]');
      var username = btn.getAttribute('data-username');
      var body = { role: $('user-role-select', row).value, dept: $('user-dept-select', row).value };
      run(btn, function () {
        return App.api('PUT', '/api/admin/users/' + enc(username), body).then(function (r) {
          if (!r.ok) { showError(msgOf(r)); return; }
          if (r.data && r.data.role) {
            row.setAttribute('data-role', r.data.role);
            $('user-dept-select', row).value = r.data.dept || '';
          }
          showSuccess('บันทึก ' + username + ' แล้ว (มีผลเมื่อล็อกอินครั้งถัดไป)');
        });
      });
    });
  }
}
/* eslint-enable no-var, prefer-arrow-callback, func-names, no-restricted-globals, vars-on-top */

const CLIENT_JS = `(${clientMain.toString()}());\n`;

module.exports = { router };
