'use strict';
// B11 · หน้าเว็บประชาชน (HTML ฝั่งเซิร์ฟเวอร์ + สคริปต์ฝั่งเบราว์เซอร์)
//   /login                    ล็อกอินประชาชน (ThaiD จำลอง + OTP) / เจ้าหน้าที่ (SSO จำลอง)       CONTRACT §2.2
//   /register                 ลงทะเบียนครั้งแรก (เฉพาะ cookie scope 'register' · ตัวกันใน auth.js)   CONTRACT §2.3
//   /citizen                  คำขอ/ร่างของฉัน + ปุ่มเริ่มบริการ                                     CONTRACT §2.4
//   /citizen/new/:service     ยื่นคำขอ 3 ขั้น (กรอก → แนบ → ชำระ QR) · ?draft=DR-0003 เปิดร่างเดิม    CONTRACT §2.5
//   /citizen/cases/:caseNo    รายละเอียดคำขอ ยกเลิก ส่งแก้ไข ดาวน์โหลดเอกสาร                       CONTRACT §2.6
//   /static/citizen-ui.js     สคริปต์ฝั่งเบราว์เซอร์ของทุกหน้าข้างบน (ฟังก์ชัน clientMain ด้านล่าง)
//
// สิทธิ์ทั้งหมดตรวจที่ตัวกันกลางใน server/routes/auth.js แล้ว (ไม่ล็อกอิน → /login · scope register → /register ·
// บทบาทไม่ตรง → 403 · คำขอของคนอื่น/ไม่มี → 404) · หน้า /citizen/cases/:caseNo ใช้ req.caseRow ที่ตัวกันโหลดให้
// (บั๊ก B06 อยู่ใน canViewCase ของ auth.js → ไฟล์นี้ห้ามตรวจเจ้าของซ้ำ)
//
// ไม่มีบั๊ก BUG_MODE ในไฟล์นี้: บั๊กทั้งหมดอยู่ฝั่งเซิร์ฟเวอร์ (BUGS.md ข้อ 4) · หน้าเว็บแสดงผลตามที่เซิร์ฟเวอร์คำนวณ
//   เช่น fee-total ใช้ตารางค่าธรรมเนียมที่คำนวณด้วย server/domain/fees.js (B01 จึงเห็นบนจอ) · QR หมดอายุอ่านจาก API (B05)
//
// การกระทำทั้งหมดเรียก API ของบล็อกอื่น (B03 auth · B05 files · B06 payments · B08 cancel/resubmit/documents)
const express = require('express');
const { db } = require('../server/db');
const clock = require('../server/lib/clock');
const time = require('../server/lib/time');
const pii = require('../server/lib/pii');
const labels = require('../server/lib/labels');
const { MESSAGES } = require('../server/lib/errors');
const fees = require('../server/domain/fees');
const config = require('../server/config');
const L = require('./layout');

const { esc } = L;
const SERVICES = ['SV-01', 'SV-02', 'SV-03'];
const svcLabel = (id) => `${id} ${labels.SERVICE_NAME[id] || ''}`.trim();

// โหลดแบบขี้เกียจ (ไฟล์ของบล็อกอื่น · กันลำดับ require วน)
const lazy = (p) => { let m; return () => (m || (m = require(p))); }; // eslint-disable-line global-require, import/no-dynamic-require
const slaMod = lazy('../server/domain/sla');
const filesMod = lazy('../server/routes/files');
const paymentsMod = lazy('../server/routes/payments');
const authMod = lazy('../server/routes/auth');

// JSON ฝังใน <script type="application/json"> อย่างปลอดภัย
const jsonData = (id, obj) => `<script type="application/json" id="${id}">${JSON.stringify(obj)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>`;

const SCRIPTS = ['/static/citizen-ui.js'];

// สไตล์เพิ่มเติมของหน้าประชาชน (สีผ่าน WCAG AA · ไม่ล้นแนวนอนที่ 375px)
const STYLE = `<style>
.cz-tabs{display:flex;flex-wrap:wrap;gap:.5rem;margin-bottom:1rem}
.cz-tabs button[aria-pressed=false]{background:#fff;color:#0b4f9c}
.cz-hint{color:#444;font-size:.95rem}
.cz-steps{display:flex;flex-wrap:wrap;gap:.25rem .75rem;list-style:none;padding:0;margin:0 0 .5rem}
.cz-steps li{padding:.1rem .6rem;border:1px solid #767676;border-radius:999px;color:#333;background:#fff}
.cz-steps li[aria-current=step]{background:#0b3d6e;border-color:#0b3d6e;color:#fff;font-weight:700}
.cz-wizard-step{font-weight:700;font-size:1.1rem;margin:.25rem 0 1rem}
.cz-fee{font-size:1.4rem;font-weight:700}
.cz-files{list-style:none;padding:0;margin:.5rem 0}
.cz-files li{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;justify-content:space-between;border:1px solid #d6d9de;border-radius:6px;padding:.4rem .6rem;margin-bottom:.4rem;background:#fff}
.cz-files .cz-fname{font-weight:600}
.cz-upload{margin-bottom:.75rem}
.cz-qr{display:flex;flex-wrap:wrap;gap:1rem;align-items:flex-start}
.cz-qr img{width:200px;max-width:100%;border:1px solid #d6d9de;background:#fff}
.cz-dl{display:grid;grid-template-columns:minmax(7rem,max-content) 1fr;gap:.35rem 1rem;margin:0}
.cz-dl dt{font-weight:600;color:#333}
.cz-dl dd{margin:0}
.cz-timeline{list-style:none;padding:0;margin:0}
.cz-timeline li{border-left:3px solid #0b4f9c;padding:.2rem .75rem;margin-bottom:.5rem}
.cz-note{background:#fff8e1;border:1px solid #c9a227;border-radius:6px;padding:.75rem 1rem;color:#1a1a1a}
.cz-confirm{border:2px solid #b3261e;border-radius:8px;padding:1rem;background:#fff;margin-top:.75rem}
.cz-docqr{width:160px;max-width:100%;border:1px solid #d6d9de;background:#fff}
@media (max-width:600px){.cz-dl{grid-template-columns:1fr}.cz-dl dt{margin-top:.35rem}}
</style>`;

function sendPage(req, res, opts) {
  L.sendPage(req, res, { head: STYLE, scripts: SCRIPTS, ...opts });
}

// ---------------------------------------------------------------------------------------------
// /login
function loginBody() {
  return `<div id="cz-root" data-page="login">
<h1>เข้าสู่ระบบ</h1>
<div class="cz-tabs" role="group" aria-label="เลือกประเภทผู้ใช้">
  <button type="button" data-testid="login-tab-citizen" aria-pressed="true" aria-controls="panel-citizen">ประชาชน (ThaiD)</button>
  <button type="button" data-testid="login-tab-staff" aria-pressed="false" aria-controls="panel-staff">เจ้าหน้าที่</button>
</div>

<section id="panel-citizen" class="card" aria-labelledby="h-citizen">
  <h2 id="h-citizen">ประชาชน · ThaiD (จำลอง)</h2>
  <form id="thaid-form" novalidate>
    <label for="thaid-id-input">เลขประจำตัวประชาชน 13 หลัก</label>
    <input type="text" id="thaid-id-input" name="idNo" data-testid="thaid-id-input" inputmode="numeric" autocomplete="off" aria-describedby="thaid-error">
    <p id="thaid-error" data-testid="thaid-error" class="field-error" role="alert" hidden></p>
    <div class="actions"><button type="submit" data-testid="thaid-submit">เข้าสู่ระบบด้วย ThaiD (จำลอง)</button></div>
  </form>
  <div id="lock-slot"></div>
  <div id="otp-step" data-testid="otp-step" hidden>
    <form id="otp-form" novalidate>
      <p class="cz-hint">ระบบส่งรหัส OTP แล้ว (โหมดทดสอบใช้ 123456)</p>
      <label for="otp-input">รหัส OTP 6 หลัก</label>
      <input type="text" id="otp-input" name="otp" data-testid="otp-input" inputmode="numeric" autocomplete="one-time-code" aria-describedby="otp-error otp-attempts-left">
      <p id="otp-error" data-testid="otp-error" class="field-error" role="alert" hidden></p>
      <p id="otp-attempts-left" data-testid="otp-attempts-left" class="field-error" hidden></p>
      <div class="actions"><button type="submit" data-testid="otp-submit">ยืนยัน OTP</button></div>
    </form>
  </div>
</section>

<section id="panel-staff" class="card" aria-labelledby="h-staff" hidden>
  <h2 id="h-staff">เจ้าหน้าที่ · SSO ภาครัฐ (จำลอง)</h2>
  <form id="staff-form" novalidate>
    <label for="staff-username">ชื่อผู้ใช้</label>
    <input type="text" id="staff-username" name="username" data-testid="staff-username" autocomplete="username">
    <label for="staff-password">รหัสผ่าน</label>
    <input type="password" id="staff-password" name="password" data-testid="staff-password" autocomplete="current-password">
    <p data-testid="staff-error" class="field-error" role="alert" hidden></p>
    <div class="actions"><button type="submit" data-testid="staff-submit">เข้าสู่ระบบเจ้าหน้าที่ (SSO ภาครัฐ จำลอง)</button></div>
  </form>
</section>
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /register
function registerBody(user) {
  return `<div id="cz-root" data-page="register">
<h1>ลงทะเบียนใช้งานครั้งแรก</h1>
<form id="reg-form" class="card" novalidate>
  <label for="reg-name">ชื่อ-สกุล (จาก ThaiD แก้ไขไม่ได้)</label>
  <input type="text" id="reg-name" data-testid="reg-name" value="${esc(user.name)}" readonly aria-readonly="true">
  <label for="reg-mobile">เบอร์มือถือ (บังคับ)</label>
  <input type="tel" id="reg-mobile" data-testid="reg-mobile" inputmode="numeric" autocomplete="tel" aria-describedby="reg-error-mobile">
  <p id="reg-error-mobile" data-testid="reg-error-mobile" class="field-error" role="alert" hidden></p>
  <label for="reg-email">อีเมล (ไม่บังคับ)</label>
  <input type="email" id="reg-email" data-testid="reg-email" autocomplete="email">
  <p style="margin-top:1rem">
    <input type="checkbox" id="reg-consent" data-testid="reg-consent" aria-describedby="reg-error-consent">
    <label for="reg-consent" style="display:inline;font-weight:400">ข้าพเจ้ายินยอมให้ประมวลผลข้อมูลส่วนบุคคลเพื่อการให้บริการตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล (PDPA)</label>
  </p>
  <p id="reg-error-consent" data-testid="reg-error-consent" class="field-error" role="alert" hidden></p>
  <div class="actions"><button type="submit" data-testid="reg-submit">ลงทะเบียน</button></div>
</form>
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /citizen
function citizenBody(user) {
  const cases = db.prepare(`SELECT * FROM cases WHERE applicant_id = ? AND case_no IS NOT NULL
    ORDER BY case_no DESC`).all(user.id);
  const drafts = db.prepare(`SELECT * FROM cases WHERE applicant_id = ? AND case_no IS NULL
    AND status IN ('DRAFT','PENDING_PAYMENT') ORDER BY draft_id`).all(user.id);

  const startBtns = SERVICES.map((id) => `<div class="card">
    <h3 style="margin-top:0">${esc(labels.SERVICE_NAME[id])}</h3>
    <p class="cz-hint">${esc(id)}</p>
    <a class="btn" data-testid="start-service-${id}" href="/citizen/new/${id}">เริ่มยื่น ${esc(labels.SERVICE_NAME[id])}</a>
  </div>`).join('');

  const draftRows = drafts.map((d) => `<tr data-testid="my-draft-row" data-draft-id="${esc(d.draft_id)}" data-status="${esc(d.status)}">
    <td data-testid="row-draft-id">${esc(d.draft_id)}</td>
    <td data-testid="row-service">${esc(svcLabel(d.service_id))}</td>
    <td>${L.statusEl(d.status, 'row-status')}</td>
    <td>${esc(L.money(d.fee))}</td>
    <td><div class="actions" style="margin:0">
      <a class="btn btn-secondary" data-testid="open-draft-btn" href="/citizen/new/${esc(d.service_id)}?draft=${esc(d.draft_id)}">เปิดร่าง</a>
      <button type="button" class="btn-danger" data-delete-draft="${esc(d.draft_id)}" aria-label="ลบร่าง ${esc(d.draft_id)}">ลบร่าง</button>
    </div></td>
  </tr>`).join('');

  const caseRows = cases.map((c) => `<tr data-testid="my-case-row" data-case-no="${esc(c.case_no)}" data-status="${esc(c.status)}">
    <td data-testid="row-case-no"><a href="/citizen/cases/${esc(c.case_no)}">${esc(c.case_no)}</a></td>
    <td data-testid="row-service">${esc(svcLabel(c.service_id))}</td>
    <td>${L.statusEl(c.status, 'row-status')}</td>
    <td>${L.timeEl(c.due_at, 'row-due')}</td>
  </tr>`).join('');

  return `<div id="cz-root" data-page="citizen">
<h1>คำขอของฉัน</h1>
<p data-testid="citizen-welcome">สวัสดี ${esc(user.name)}</p>

<section aria-labelledby="h-start">
  <h2 id="h-start">เริ่มยื่นบริการ</h2>
  <div class="grid">${startBtns}</div>
</section>

<section aria-labelledby="h-drafts">
  <h2 id="h-drafts">ร่างและรอชำระเงิน</h2>
  ${drafts.length ? `<div class="table-wrap"><table>
    <thead><tr><th scope="col">รหัสร่าง</th><th scope="col">บริการ</th><th scope="col">สถานะ</th><th scope="col">ค่าธรรมเนียม</th><th scope="col">ดำเนินการ</th></tr></thead>
    <tbody>${draftRows}</tbody></table></div>` : '<p class="cz-hint">ไม่มีร่าง</p>'}
</section>

<section aria-labelledby="h-cases">
  <h2 id="h-cases">คำขอที่ยื่นแล้ว</h2>
  ${cases.length ? `<div class="table-wrap"><table>
    <thead><tr><th scope="col">เลขคำขอ</th><th scope="col">บริการ</th><th scope="col">สถานะ</th><th scope="col">กำหนดเสร็จ</th></tr></thead>
    <tbody>${caseRows}</tbody></table></div>` : '<p class="cz-hint">ยังไม่มีคำขอ</p>'}
</section>
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /citizen/new/:service
// ตารางค่าธรรมเนียมที่คำนวณด้วย fees.js (ค่าที่ผู้ดูแลแก้ล่าสุด + BUG_MODE) → หน้าเว็บแสดงตรงกับ API ทุกค่า
function feeConfig(serviceId) {
  const row = fees.getService(db, serviceId);
  const table = {};
  if (serviceId === 'SV-01') {
    for (let q = 1; q <= 5; q += 1) {
      const r = fees.computeFee(row, { qty: q });
      table[q] = r.ok ? r.fee : { code: r.code };
    }
    return { kind: 'qty', table };
  }
  if (serviceId === 'SV-03') {
    for (let a = 1; a <= 500; a += 1) {
      const r = fees.computeFee(row, { areaSqm: a });
      table[a] = r.ok ? r.fee : { code: r.code };
    }
    return { kind: 'area', table };
  }
  const r = fees.computeFee(row, {});
  return { kind: 'fixed', fee: r.ok ? r.fee : null };
}

function wizardBody(serviceId, draft) {
  const svcName = labels.SERVICE_NAME[serviceId];
  const docs = labels.SERVICE_DOCS[serviceId] || [];
  const fc = feeConfig(serviceId);

  let state = {
    serviceId, draftId: null, status: null, qty: serviceId === 'SV-01' ? 1 : null, areaSqm: null,
    fee: fc.kind === 'fixed' ? fc.fee : null, files: [], missing: [], missingMessage: null, payment: null, caseNo: null,
  };
  if (draft) {
    const d = paymentsMod().draftToApi(draft, { detail: true });
    state = {
      ...state,
      draftId: d.draftId, status: d.status, qty: d.qty, areaSqm: d.areaSqm, fee: d.fee,
      files: d.files || [], missing: d.missing || [], missingMessage: d.missingMessage || null,
      payment: d.payment || null, caseNo: d.caseNo || null,
    };
  }
  const startStep = state.payment || state.caseNo || state.status === 'PENDING_PAYMENT' ? 3 : 1;
  const locked = !!state.draftId && state.status !== 'DRAFT';

  // ค่าเริ่มต้นของช่อง (render ฝั่งเซิร์ฟเวอร์ · สคริปต์คำนวณซ้ำตอนโหลด)
  let feeText = '–';
  if (fc.kind === 'fixed') feeText = L.money(fc.fee);
  else if (fc.kind === 'qty' && typeof fc.table[state.qty] === 'number') feeText = L.money(fc.table[state.qty]);
  else if (fc.kind === 'area' && typeof fc.table[state.areaSqm] === 'number') feeText = L.money(fc.table[state.areaSqm]);
  if (locked) feeText = L.money(state.fee);
  const feeOk = feeText !== '–';

  let inputs = '';
  if (serviceId === 'SV-01') {
    inputs = `<label for="qty-input">จำนวนฉบับ (1–5)</label>
    <input type="number" id="qty-input" data-testid="qty-input" inputmode="numeric" step="1" value="${esc(state.qty ?? 1)}" aria-describedby="fee-error"${locked ? ' readonly' : ''}>`;
  } else if (serviceId === 'SV-03') {
    inputs = `<label for="area-input">พื้นที่ก่อสร้าง/ต่อเติม (ตร.ม. 1–500)</label>
    <input type="number" id="area-input" data-testid="area-input" inputmode="numeric" step="1" value="${esc(state.areaSqm ?? '')}" aria-describedby="fee-error"${locked ? ' readonly' : ''}>`;
  } else {
    inputs = '<p class="cz-hint">บริการนี้คิดค่าธรรมเนียมคงที่</p>';
  }

  const uploadInputs = [...docs, { docKey: 'extra', name: 'เอกสารเพิ่มเติม', required: false, pdfOnly: false }]
    .map((d) => {
      const req = d.required ? ' ✱' : (d.docKey === 'extra' ? ' (ไม่บังคับ · เลือกได้หลายไฟล์)' : ' (ไม่บังคับ)');
      const accept = d.pdfOnly ? '.pdf,application/pdf' : '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
      const hint = d.pdfOnly ? ' · PDF เท่านั้น' : '';
      return `<div class="cz-upload">
      <label for="upload-${d.docKey}">${esc(d.name)}${esc(req)}${esc(hint)}</label>
      <input type="file" id="upload-${d.docKey}" data-testid="upload-input-${d.docKey}" data-doc-key="${d.docKey}" accept="${accept}"${d.docKey === 'extra' ? ' multiple' : ''}>
    </div>`;
    }).join('');

  const data = {
    state,
    startStep,
    fee: fc,
    docNames: Object.fromEntries([...docs.map((d) => [d.docKey, d.name]), ['extra', 'เอกสารเพิ่มเติม']]),
    messages: { INVALID_QTY: MESSAGES.INVALID_QTY, INVALID_AREA: MESSAGES.INVALID_AREA, AREA_TOO_LARGE: MESSAGES.AREA_TOO_LARGE },
  };
  const stepText = { 1: '1/3 กรอกข้อมูล', 2: '2/3 แนบเอกสาร', 3: '3/3 ชำระเงิน' };

  return `<div id="cz-root" data-page="wizard">
${jsonData('wizard-data', data)}
<h1>ยื่นคำขอ · <span data-testid="service-name">${esc(svcName)}</span></h1>
<ol class="cz-steps" aria-label="ขั้นตอน">
  <li data-step-dot="1"${startStep === 1 ? ' aria-current="step"' : ''}>1 กรอกข้อมูล</li>
  <li data-step-dot="2"${startStep === 2 ? ' aria-current="step"' : ''}>2 แนบเอกสาร</li>
  <li data-step-dot="3"${startStep === 3 ? ' aria-current="step"' : ''}>3 ชำระเงิน</li>
</ol>
<p class="cz-wizard-step" data-testid="wizard-step" aria-live="polite">${esc(stepText[startStep])}</p>
<p id="draft-id-line"${state.draftId ? '' : ' hidden'}>รหัสร่าง: <strong data-testid="draft-id">${esc(state.draftId || '')}</strong></p>

<section id="step-1" class="card" aria-labelledby="h-step-1"${startStep === 1 ? '' : ' hidden'}>
  <h2 id="h-step-1">กรอกข้อมูล</h2>
  ${inputs}
  <p id="fee-error" data-testid="fee-error" class="field-error" role="alert" hidden></p>
  <p>ค่าธรรมเนียม: <span class="cz-fee" data-testid="fee-total" aria-live="polite">${esc(feeText)}</span></p>
  <div class="actions">
    <button type="button" class="btn-secondary" data-testid="save-draft-btn"${locked ? ' disabled' : ''}>บันทึกร่าง</button>
    <button type="button" data-testid="to-upload-btn"${feeOk ? '' : ' disabled'}>ถัดไป: แนบเอกสาร</button>
  </div>
</section>

<section id="step-2" class="card" aria-labelledby="h-step-2"${startStep === 2 ? '' : ' hidden'}>
  <h2 id="h-step-2">แนบเอกสาร</h2>
  <p class="cz-hint">รองรับ PDF, JPG, PNG ไม่เกิน 5 MB ต่อไฟล์ · รวมไม่เกิน 5 ไฟล์ต่อคำขอ · ✱ = บังคับ</p>
  ${uploadInputs}
  <p id="upload-error" data-testid="upload-error" class="field-error" role="alert" hidden></p>
  <h3>ไฟล์ที่แนบแล้ว</h3>
  <ul id="file-list" class="cz-files" aria-live="polite"></ul>
  <div id="missing-slot"></div>
  <div class="actions">
    <button type="button" class="btn-secondary" id="back-to-1">ย้อนกลับ</button>
    <button type="button" data-testid="to-payment-btn" disabled>ไปชำระเงิน</button>
  </div>
</section>

<section id="step-3" class="card" aria-labelledby="h-step-3"${startStep === 3 ? '' : ' hidden'}>
  <h2 id="h-step-3">ชำระเงินด้วย PromptPay QR (จำลอง)</h2>
  <p>ยอดที่ต้องชำระ: <span class="cz-fee" data-testid="payment-amount">${esc(L.money(state.payment ? state.payment.amount : state.fee))}</span></p>
  <div id="pay-slot" aria-live="polite"></div>
  <div class="actions" id="back-to-2-wrap">
    <button type="button" class="btn-secondary" id="back-to-2">ย้อนกลับไปแนบเอกสาร</button>
  </div>
</section>
</div>`;
}

// ---------------------------------------------------------------------------------------------
// /citizen/cases/:caseNo
const EVENT_TH = {
  CREATED: 'สร้างร่างคำขอ',
  QR_CREATED: 'สร้าง QR ชำระเงิน',
  PAID: 'ชำระเงินสำเร็จ · ได้เลขคำขอ',
  SUBMITTED: 'ส่งคำขอแล้ว',
  CLAIM: 'เจ้าหน้าที่รับเรื่อง',
  RETURN: 'ตีกลับให้แก้ไขเอกสาร',
  RESUBMIT: 'ส่งแก้ไขแล้ว',
  FORWARD: 'ผ่าน/ส่งต่อ',
  APPROVE: 'อนุมัติ',
  REJECT: 'ไม่อนุมัติ',
  ISSUE: 'ออกเอกสาร',
  CANCEL: 'ยกเลิกคำขอ',
  CANCELLED: 'ยกเลิกคำขอ',
  AUTO_CANCEL: 'ยกเลิกอัตโนมัติ (พ้นเวลาแก้ไข)',
};
const NOTE_EVENTS = new Set(['PAID', 'RETURN', 'REJECT', 'ISSUE']);
const STEP_TEXT = { 1: 'ขั้นตอน 1/3 · ฝ่ายทะเบียน', 2: 'ขั้นตอน 2/3 · ฝ่ายโยธา', 3: 'ขั้นตอน 3/3 · หัวหน้าฝ่าย' };

function caseStep(c) {
  if (c.service_id !== 'SV-03') return null;
  if (labels.CLOSED_STATUSES.includes(c.status)) return null;
  if (c.status === 'PENDING_APPROVAL' || c.status === 'APPROVED') return 3;
  const s = Number(c.step);
  if (s >= 1 && s <= 3) return s;
  if (c.dept === 'works') return 2;
  if (c.dept === 'registry') return 1;
  return null;
}

function slaLevelOf(c) {
  try {
    return slaMod().level(c);
  } catch (e) {
    // สำรองเมื่อโมดูล SLA ใช้ไม่ได้ (ไม่ควรเกิด)
    if (labels.CLOSED_STATUSES.includes(c.status)) return 'closed';
    if (c.status === 'NEED_FIX') return 'paused';
    if (!c.due_at) return null;
    return clock.nowMs() > time.parseIso(c.due_at).getTime() ? 'overdue' : 'normal';
  }
}

function fixExpired(c) {
  try {
    return slaMod().isFixExpired(c);
  } catch (e) {
    return c.fix_deadline ? clock.nowMs() >= time.parseIso(c.fix_deadline).getTime() : false;
  }
}

function caseFiles(caseId) {
  try {
    return filesMod().listFiles(caseId);
  } catch (e) {
    return db.prepare('SELECT id AS fileId, name, doc_key AS docKey, size FROM files WHERE case_id = ? ORDER BY uploaded_at, id')
      .all(caseId);
  }
}

function fullIdOf(c, user) {
  const u = db.prepare('SELECT id, id_no_enc, id_masked FROM users WHERE id = ?').get(c.applicant_id);
  if (!u) return '';
  if (u.id !== user.id) return u.id_masked || ''; // แสดงเลขเต็มเฉพาะของตัวเอง
  try {
    return pii.formatId(pii.decrypt(u.id_no_enc));
  } catch (e) {
    return u.id_masked || '';
  }
}

async function docQrDataUrl(url) {
  try {
    // eslint-disable-next-line global-require
    const QRCode = require('qrcode');
    return await QRCode.toDataURL(url, { margin: 1, width: 160 });
  } catch (e) {
    return null;
  }
}

async function caseBody(req, c) {
  const user = req.user;
  const status = c.status;
  const level = slaLevelOf(c);
  const step = caseStep(c);
  const events = db.prepare('SELECT * FROM case_events WHERE case_id = ? ORDER BY at, id').all(c.id);
  const files = caseFiles(c.id);
  const doc = db.prepare('SELECT * FROM documents WHERE case_id = ? ORDER BY issued_at DESC LIMIT 1').get(c.id);
  const fullId = fullIdOf(c, user);
  const isClosed = status === 'COMPLETED' || status === 'REJECTED';

  const rows = [];
  rows.push(['เลขคำขอ', `<span data-testid="case-no">${esc(c.case_no)}</span>`]);
  rows.push(['สถานะ', L.statusEl(status, 'case-status')]);
  rows.push(['บริการ', `<span data-testid="case-service">${esc(svcLabel(c.service_id))}</span>`]);
  if (step) rows.push(['ขั้นตอน', `<span data-testid="case-step">${esc(STEP_TEXT[step])}</span>`]);
  rows.push(['ค่าธรรมเนียม', `<span data-testid="case-fee">${esc(L.money(c.fee))}</span>`]);
  if (c.receipt_no) rows.push(['ใบเสร็จ', esc(c.receipt_no)]);
  if (c.paid_at) rows.push(['ชำระเมื่อ', L.timeEl(c.paid_at)]);
  rows.push(['กำหนดเสร็จ', L.timeEl(c.due_at, 'sla-due')]);
  if (level) rows.push(['ระดับเตือน', L.levelEl(level, 'sla-level')]);
  if (isClosed && c.closed_at) rows.push(['ปิดงานเมื่อ', L.timeEl(c.closed_at, 'closed-at')]);
  if (status === 'CANCELLED' && c.cancelled_at) rows.push(['ยกเลิกเมื่อ', L.timeEl(c.cancelled_at)]);
  rows.push(['เลขประจำตัวประชาชน', `<span data-testid="case-id-full">${esc(fullId)}</span>`]);
  const dl = `<dl class="cz-dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;

  // ---- ถูกตีกลับ: เหตุผล + เส้นตาย + ส่งแก้ไข (ไม่ render ปุ่มเมื่อพ้นเส้นตาย) ----
  let fixHtml = '';
  if (status === 'NEED_FIX') {
    const ret = db.prepare(`SELECT * FROM case_returns WHERE case_id = ? ORDER BY (resubmitted_at IS NULL) DESC, seq DESC LIMIT 1`)
      .get(c.id);
    let deadline = c.fix_deadline;
    if (!deadline) {
      try { deadline = slaMod().fixDeadlineOf(c); } catch (e) { deadline = null; }
    }
    const canFix = !fixExpired(c);
    fixHtml = `<section class="card" aria-labelledby="h-fix">
    <h2 id="h-fix">คำขอถูกตีกลับให้แก้ไขเอกสาร</h2>
    <p>เหตุผล: <span data-testid="return-reason-display">${esc(ret ? ret.reason : '')}</span></p>
    <p>ส่งแก้ไขได้ภายใน: ${L.timeEl(deadline, 'fix-deadline')}</p>
    ${canFix ? `<label for="fix-upload-input">แนบไฟล์ใหม่ (ไม่บังคับ · PDF, JPG, PNG ไม่เกิน 5 MB)</label>
    <input type="file" id="fix-upload-input" data-testid="fix-upload-input" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">
    <div class="actions"><button type="button" data-testid="submit-fix-btn">ส่งแก้ไข</button></div>`
    : '<p class="cz-note">พ้นเวลาแก้ไขแล้ว</p>'}
  </section>`;
  }

  // ---- ยกเลิก (เฉพาะ SUBMITTED ที่ยังไม่มีผู้รับ) ----
  let cancelHtml = '';
  if (status === 'SUBMITTED' && !c.owner_id) {
    cancelHtml = `<section class="card" aria-labelledby="h-cancel">
    <h2 id="h-cancel">ยกเลิกคำขอ</h2>
    <p class="cz-hint">ยกเลิกได้ก่อนเจ้าหน้าที่รับเรื่องเท่านั้น</p>
    <div class="actions"><button type="button" class="btn-danger" data-testid="cancel-case-btn" aria-controls="cancel-confirm">ยกเลิกคำขอ</button></div>
    <div id="cancel-confirm" class="cz-confirm" role="group" aria-labelledby="cancel-confirm-title" hidden>
      <p id="cancel-confirm-title" style="margin-top:0;font-weight:700">ยืนยันการยกเลิกคำขอ ${esc(c.case_no)}</p>
      <p data-testid="cancel-confirm-text">ค่าธรรมเนียมที่ชำระแล้วไม่คืน</p>
      <div class="actions">
        <button type="button" class="btn-danger" data-testid="confirm-cancel-btn">ยืนยันยกเลิก</button>
        <button type="button" class="btn-secondary" id="cancel-abort-btn">ไม่ยกเลิก</button>
      </div>
    </div>
  </section>`;
  }

  // ---- ไม่คืนค่าธรรมเนียม ----
  let refundHtml = '';
  if (status === 'REJECTED' || status === 'CANCELLED') {
    const why = status === 'REJECTED' && c.reject_reason ? `<p>เหตุผลที่ไม่อนุมัติ: ${esc(c.reject_reason)}</p>` : '';
    refundHtml = `<section class="card">${why}<p class="cz-note" data-testid="no-refund-note">ค่าธรรมเนียมที่ชำระแล้วไม่คืน</p></section>`;
  }

  // ---- เอกสารดิจิทัล ----
  let docHtml = '';
  if (doc) {
    const base = config.baseUrl || `${req.protocol}://${req.get('host')}`;
    const verifyUrl = `${base}/verify/${doc.verify_code}`;
    const qr = await docQrDataUrl(verifyUrl);
    const qrInner = qr
      ? `<img class="cz-docqr" src="${esc(qr)}" alt="QR สำหรับตรวจสอบเอกสาร ${esc(doc.doc_no)}">`
      : `<a href="${esc(verifyUrl)}">${esc(verifyUrl)}</a>`;
    docHtml = `<section class="card" aria-labelledby="h-doc">
    <h2 id="h-doc">เอกสารดิจิทัล</h2>
    <dl class="cz-dl">
      <dt>เลขเอกสาร</dt><dd data-testid="doc-no">${esc(doc.doc_no)}</dd>
      <dt>รหัสตรวจสอบ</dt><dd data-testid="verify-code">${esc(doc.verify_code)}</dd>
      <dt>ออกเมื่อ</dt><dd>${L.timeEl(doc.issued_at)}</dd>
      <dt>ใช้ได้ถึง</dt><dd>${esc(L.thaiDate(doc.valid_until))}</dd>
    </dl>
    <div data-testid="doc-qr" data-url="${esc(verifyUrl)}" style="margin:.75rem 0">${qrInner}</div>
    <p class="cz-hint">ตรวจสอบเอกสารได้ที่ <a href="/verify/${esc(doc.verify_code)}">/verify/${esc(doc.verify_code)}</a></p>
    <div class="actions"><a class="btn" data-testid="download-doc-btn" href="/api/documents/${esc(encodeURIComponent(doc.doc_no))}/pdf" download="${esc(doc.doc_no)}.pdf">ดาวน์โหลดเอกสาร</a></div>
  </section>`;
  }

  const fileItems = files.length
    ? `<ul class="cz-files">${files.map((f) => `<li data-testid="doc-item" data-name="${esc(f.name)}" data-file-id="${esc(f.fileId)}">
      <span><span class="cz-fname">${esc(f.name)}</span> <span class="cz-hint">(${esc(docName(c.service_id, f.docKey))})</span></span>
      <a data-testid="doc-download-link" href="/api/files/${esc(encodeURIComponent(f.fileId))}" download="${esc(f.name)}">ดาวน์โหลด <span class="cz-hint">${esc(f.name)}</span></a>
    </li>`).join('')}</ul>`
    : '<p class="cz-hint">ไม่มีไฟล์แนบ</p>';

  const timeline = `<ol class="cz-timeline" data-testid="case-timeline">${events.map((e) => {
    const label = EVENT_TH[e.event] || e.event;
    const trans = e.to_status && labels.STATUS_TH[e.to_status] ? ` → ${labels.STATUS_TH[e.to_status]}` : '';
    const note = NOTE_EVENTS.has(e.event) && e.note ? ` · ${e.note}` : '';
    return `<li data-testid="timeline-item" data-iso="${esc(e.at)}" data-event="${esc(e.event)}">
      <time datetime="${esc(e.at)}">${esc(L.thaiDateTime(e.at))}</time> · ${esc(label)}${esc(trans)}${esc(note)}</li>`;
  }).join('')}</ol>`;

  return `<div id="cz-root" data-page="case" data-case-no="${esc(c.case_no)}">
<p><a href="/citizen">← คำขอของฉัน</a></p>
<h1>คำขอ ${esc(c.case_no)}</h1>
<section class="card" aria-labelledby="h-summary"><h2 id="h-summary">ข้อมูลคำขอ</h2>${dl}</section>
${fixHtml}
${cancelHtml}
${refundHtml}
${docHtml}
<section class="card" aria-labelledby="h-files"><h2 id="h-files">เอกสารแนบ</h2>${fileItems}</section>
<section class="card" aria-labelledby="h-timeline"><h2 id="h-timeline">ไทม์ไลน์</h2>${timeline}</section>
</div>`;
}

function docName(serviceId, docKey) {
  if (docKey === 'extra') return 'เอกสารเพิ่มเติม';
  const d = (labels.SERVICE_DOCS[serviceId] || []).find((x) => x.docKey === docKey);
  return d ? d.name : docKey;
}

// ---------------------------------------------------------------------------------------------
const router = express.Router();
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.get('/login', (req, res) => {
  sendPage(req, res, { title: 'เข้าสู่ระบบ', body: loginBody() });
});

// ตัวกันใน auth.js: ไม่มี session → /login · ลงทะเบียนแล้ว → หน้าตั้งต้น · เหลือเฉพาะ scope 'register'
router.get('/register', (req, res) => {
  if (!req.user || !req.session || req.session.scope !== 'register') return res.redirect('/login');
  return sendPage(req, res, { title: 'ลงทะเบียน', body: registerBody(req.user) });
});

// ตัวกันใน auth.js ตรวจบทบาท citizen แล้วสำหรับทุก /citizen/*
router.get('/citizen', (req, res) => {
  sendPage(req, res, { title: 'คำขอของฉัน', body: citizenBody(req.user) });
});

router.get('/citizen/new/:service', (req, res) => {
  const serviceId = String(req.params.service || '').toUpperCase();
  if (!SERVICES.includes(serviceId) || !fees.getService(db, serviceId)) {
    return L.sendNotFound(req, res, 'ไม่พบบริการ');
  }
  if (serviceId !== req.params.service) return res.redirect(`/citizen/new/${serviceId}${req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''}`);
  let draft = null;
  const draftId = req.query.draft ? String(req.query.draft) : '';
  if (draftId) {
    draft = db.prepare('SELECT * FROM cases WHERE draft_id = ?').get(draftId);
    // ร่างของคนอื่น/ไม่มี → 404 ข้อความเดียวกัน (BR-22)
    if (!draft || draft.applicant_id !== req.user.id) return L.sendNotFound(req, res);
    if (draft.service_id !== serviceId) {
      return res.redirect(`/citizen/new/${draft.service_id}?draft=${encodeURIComponent(draft.draft_id)}`);
    }
  }
  return sendPage(req, res, { title: `ยื่นคำขอ ${labels.SERVICE_NAME[serviceId]}`, body: wizardBody(serviceId, draft) });
});

router.get('/citizen/cases/:caseNo', asyncH(async (req, res) => {
  let c = req.caseRow;
  if (!c) {
    // ตัวกันกลางควรโหลดไว้แล้ว · สำรองด้วยฟังก์ชันเดียวกัน (canViewCase มีบั๊ก B06)
    c = db.prepare('SELECT * FROM cases WHERE case_no = ?').get(String(req.params.caseNo));
    const r = authMod().canViewCase(req.user, c);
    if (!r.ok) return L.sendNotFound(req, res);
  }
  // อ่านแถวล่าสุดหลัง hook ก่อน request (ยกเลิกอัตโนมัติ ฯลฯ)
  c = db.prepare('SELECT * FROM cases WHERE id = ?').get(c.id) || c;
  return sendPage(req, res, { title: `คำขอ ${c.case_no}`, body: await caseBody(req, c) });
}));

router.get('/static/citizen-ui.js', (req, res) => {
  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(CLIENT_JS);
});

// =============================================================================================
// สคริปต์ฝั่งเบราว์เซอร์ (ไม่ถูกเรียกฝั่งเซิร์ฟเวอร์ · ส่งเป็นข้อความด้วย Function#toString)
/* eslint-disable no-var, prefer-arrow-callback, func-names, no-restricted-globals */
function clientMain() {
  var App = window.App;
  var root = document.getElementById('cz-root');
  if (!root || !App) return;
  var page = root.getAttribute('data-page');
  var $ = function (id) { return document.querySelector('[data-testid="' + id + '"]'); };
  var escH = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  var show = function (el, text) { if (!el) return; if (text !== undefined) el.textContent = text; el.hidden = false; };
  var hide = function (el) { if (!el) return; el.hidden = true; el.textContent = ''; };
  var msgOf = function (r, fallback) {
    return (r && r.data && typeof r.data === 'object' && r.data.message) || fallback || 'เกิดข้อผิดพลาด กรุณาลองใหม่';
  };
  var busy = false;
  // งานไฟล์ (แนบ/ลบ) เข้าคิวทีละงาน ไม่ทิ้งงานที่กดซ้อน
  var chain = Promise.resolve();
  function enqueue(fn) {
    chain = chain.then(fn).catch(function () { App.showError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่'); });
    return chain;
  }
  function guard(fn) {
    return function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (busy) return undefined;
      busy = true;
      return Promise.resolve().then(fn).catch(function () { App.showError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่'); })
        .then(function () { busy = false; });
    };
  }

  // ------------------------------------------------------------------ /login
  if (page === 'login') {
    var tabC = $('login-tab-citizen');
    var tabS = $('login-tab-staff');
    var panelC = document.getElementById('panel-citizen');
    var panelS = document.getElementById('panel-staff');
    var setTab = function (staff) {
      tabC.setAttribute('aria-pressed', staff ? 'false' : 'true');
      tabS.setAttribute('aria-pressed', staff ? 'true' : 'false');
      panelC.hidden = staff;
      panelS.hidden = !staff;
    };
    tabC.addEventListener('click', function () { setTab(false); });
    tabS.addEventListener('click', function () { setTab(true); });

    var idInput = $('thaid-id-input');
    var otpStep = $('otp-step');
    var lockSlot = document.getElementById('lock-slot');
    var pendingId = '';
    // กล่องล็อก render เฉพาะตอนถูกล็อก (ไม่มีใน DOM เมื่อไม่ล็อก)
    var showLock = function (until) {
      lockSlot.innerHTML = '<div class="msg msg-error">'
        + '<p data-testid="lock-message" role="alert" style="margin:0">ผิดเกินกำหนด เลขบัตรนี้ถูกล็อก 15 นาที</p>'
        + (until ? '<p style="margin:.25rem 0 0">ปลดล็อกเวลา <time data-testid="lock-until" data-iso="' + escH(until) + '" datetime="'
          + escH(until) + '">' + escH(App.thaiDateTime(until)) + '</time></p>' : '')
        + '</div>';
      otpStep.hidden = true;
      hide($('otp-error'));
      hide($('otp-attempts-left'));
    };
    var clearLock = function () { lockSlot.innerHTML = ''; };

    document.getElementById('thaid-form').addEventListener('submit', guard(function () {
      var idNo = idInput.value.trim();
      App.clearMessages();
      return App.api('POST', '/api/auth/thaid/start', { idNo: idNo }).then(function (r) {
        if (r.ok) {
          pendingId = idNo;
          hide($('thaid-error'));
          clearLock();
          hide($('otp-error'));
          hide($('otp-attempts-left'));
          $('otp-input').value = '';
          otpStep.hidden = false;
          return;
        }
        otpStep.hidden = true;
        if (r.status === 423) { hide($('thaid-error')); showLock(r.data && r.data.lockedUntil); return; }
        clearLock();
        show($('thaid-error'), msgOf(r, 'เลขบัตรประชาชนไม่ถูกต้อง'));
      });
    }));

    document.getElementById('otp-form').addEventListener('submit', guard(function () {
      var otp = $('otp-input').value.trim();
      return App.api('POST', '/api/auth/thaid/verify', { idNo: pendingId || idInput.value.trim(), otp: otp }).then(function (r) {
        if (r.ok) {
          window.location.href = (r.data && r.data.landing) || (r.data && r.data.registered === false ? '/register' : '/citizen');
          return;
        }
        if (r.status === 423) { showLock(r.data && r.data.lockedUntil); return; }
        if (r.status === 401 && r.data && r.data.code === 'OTP_INVALID') {
          show($('otp-error'), msgOf(r, 'รหัส OTP ไม่ถูกต้อง'));
          if (typeof r.data.attemptsLeft === 'number') show($('otp-attempts-left'), 'เหลือ ' + r.data.attemptsLeft + ' ครั้ง');
          else hide($('otp-attempts-left'));
          $('otp-input').value = '';
          return;
        }
        if (r.status === 400) { otpStep.hidden = true; show($('thaid-error'), msgOf(r)); return; }
        show($('otp-error'), msgOf(r));
      });
    }));

    document.getElementById('staff-form').addEventListener('submit', guard(function () {
      var body = { username: $('staff-username').value.trim(), password: $('staff-password').value };
      return App.api('POST', '/api/auth/staff/login', body).then(function (r) {
        if (r.ok) { window.location.href = (r.data && r.data.landing) || '/'; return; }
        show($('staff-error'), msgOf(r, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง'));
      });
    }));
    return;
  }

  // ------------------------------------------------------------------ /register
  if (page === 'register') {
    var nameEl = $('reg-name');
    var nameVal = nameEl.value;
    nameEl.addEventListener('input', function () { nameEl.value = nameVal; });
    document.getElementById('reg-form').addEventListener('submit', guard(function () {
      var mobile = $('reg-mobile').value.trim();
      var consent = $('reg-consent').checked;
      var errM = $('reg-error-mobile');
      var errC = $('reg-error-consent');
      hide(errM); hide(errC);
      var bad = false;
      if (!/^0\d{9}$/.test(mobile)) { show(errM, 'เบอร์มือถือต้องเป็นตัวเลข 10 หลักขึ้นต้นด้วย 0'); bad = true; }
      if (!consent) { show(errC, 'กรุณายินยอมการประมวลผลข้อมูลส่วนบุคคล (PDPA)'); bad = true; }
      if (bad) return undefined;
      return App.api('POST', '/api/auth/register', { mobile: mobile, email: $('reg-email').value.trim(), consent: consent })
        .then(function (r) {
          if (r.ok) { window.location.href = (r.data && r.data.landing) || '/citizen'; return; }
          var code = r.data && r.data.code;
          if (code === 'INVALID_MOBILE') show(errM, msgOf(r));
          else if (code === 'CONSENT_REQUIRED') show(errC, msgOf(r));
          else if (r.status === 401) window.location.href = '/login';
          else App.showError(msgOf(r));
        });
    }));
    return;
  }

  // ------------------------------------------------------------------ /citizen
  if (page === 'citizen') {
    root.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-delete-draft]');
      if (!btn) return;
      var id = btn.getAttribute('data-delete-draft');
      if (!window.confirm('ลบร่าง ' + id + ' ?')) return;
      guard(function () {
        return App.api('DELETE', '/api/drafts/' + encodeURIComponent(id)).then(function (r) {
          if (r.ok) { window.location.reload(); return; }
          App.showError(msgOf(r));
        });
      })();
    });
    return;
  }

  // ------------------------------------------------------------------ /citizen/cases/:caseNo
  if (page === 'case') {
    var caseNo = root.getAttribute('data-case-no');
    var cancelBtn = $('cancel-case-btn');
    var confirmBox = document.getElementById('cancel-confirm');
    if (cancelBtn && confirmBox) {
      cancelBtn.addEventListener('click', function () { confirmBox.hidden = false; });
      document.getElementById('cancel-abort-btn').addEventListener('click', function () { confirmBox.hidden = true; });
      $('confirm-cancel-btn').addEventListener('click', guard(function () {
        return App.api('POST', '/api/cases/' + encodeURIComponent(caseNo) + '/cancel').then(function (r) {
          if (r.ok) { window.location.reload(); return; }
          confirmBox.hidden = true;
          App.showError(msgOf(r));
        });
      }));
    }
    var fixBtn = $('submit-fix-btn');
    if (fixBtn) {
      fixBtn.addEventListener('click', guard(function () {
        var input = $('fix-upload-input');
        var body;
        if (input && input.files && input.files.length) {
          body = new FormData();
          body.append('docKey', 'extra');
          for (var i = 0; i < input.files.length; i += 1) body.append('file', input.files[i]);
        }
        return App.api('POST', '/api/cases/' + encodeURIComponent(caseNo) + '/resubmit', body).then(function (r) {
          if (r.ok) { window.location.reload(); return; }
          App.showError(msgOf(r));
        });
      }));
    }
    return;
  }

  // ------------------------------------------------------------------ /citizen/new/:service
  if (page !== 'wizard') return;
  var D = JSON.parse(document.getElementById('wizard-data').textContent);
  var S = D.state;
  var FEE = D.fee;
  var STEP_TEXT = { 1: '1/3 กรอกข้อมูล', 2: '2/3 แนบเอกสาร', 3: '3/3 ชำระเงิน' };
  var PAY_TEXT = { PENDING: 'รอชำระ', PAID: 'ชำระแล้ว', EXPIRED: 'QR หมดอายุ' };
  var current = D.startStep;
  var qtyIn = $('qty-input');
  var areaIn = $('area-input');
  var feeTotal = $('fee-total');
  var feeErr = $('fee-error');
  var toUpload = $('to-upload-btn');
  var saveBtn = $('save-draft-btn');
  var toPay = $('to-payment-btn');
  var uploadErr = $('upload-error');
  var touched = false;
  var isLocked = function () { return !!S.draftId && S.status !== 'DRAFT'; };

  function toInt(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^[+-]?\d+$/.test(s)) return null;
    var n = Number(s);
    return isFinite(n) && Math.abs(n) <= 9007199254740991 ? n : null;
  }
  function errOf(code) { return { ok: false, code: code, message: D.messages[code] || '' }; }
  // ผลเหมือน server/domain/fees.js (ตารางค่าคำนวณจากเซิร์ฟเวอร์)
  function quote() {
    if (FEE.kind === 'fixed') return FEE.fee == null ? errOf('INVALID_QTY') : { ok: true, fee: FEE.fee, body: {} };
    if (FEE.kind === 'qty') {
      var q = toInt(qtyIn.value);
      var t = q == null ? undefined : FEE.table[q];
      if (typeof t === 'number') return { ok: true, fee: t, body: { qty: q } };
      return errOf(t && t.code ? t.code : 'INVALID_QTY');
    }
    var a = toInt(areaIn.value);
    if (a == null || a < 1) return errOf('INVALID_AREA');
    if (a > 500) return errOf('AREA_TOO_LARGE');
    var ta = FEE.table[a];
    if (typeof ta === 'number') return { ok: true, fee: ta, body: { areaSqm: a } };
    return errOf(ta && ta.code ? ta.code : 'INVALID_AREA');
  }
  function updateFee() {
    if (isLocked()) {
      feeTotal.textContent = App.money(S.fee);
      hide(feeErr);
      toUpload.disabled = false;
      return;
    }
    var r = quote();
    if (r.ok) {
      feeTotal.textContent = App.money(r.fee);
      hide(feeErr);
      toUpload.disabled = false;
    } else {
      feeTotal.textContent = '–';
      toUpload.disabled = true;
      var input = qtyIn || areaIn;
      if (touched || (input && String(input.value).trim() !== '')) show(feeErr, r.message);
      else hide(feeErr);
    }
  }
  [qtyIn, areaIn].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', function () { touched = true; updateFee(); });
    el.addEventListener('change', function () { touched = true; updateFee(); });
  });

  function setStep(n) {
    current = n;
    [1, 2, 3].forEach(function (i) {
      document.getElementById('step-' + i).hidden = i !== n;
      var dot = document.querySelector('[data-step-dot="' + i + '"]');
      if (dot) { if (i === n) dot.setAttribute('aria-current', 'step'); else dot.removeAttribute('aria-current'); }
    });
    $('wizard-step').textContent = STEP_TEXT[n];
    document.getElementById('back-to-1').hidden = isLocked();
    if (n === 2) renderFiles();
    if (n === 3) renderPayment();
  }
  function setDraft(id) {
    S.draftId = id;
    $('draft-id').textContent = id;
    document.getElementById('draft-id-line').hidden = false;
    try { history.replaceState(null, '', '/citizen/new/' + S.serviceId + '?draft=' + encodeURIComponent(id)); } catch (e) { /* ไม่เป็นไร */ }
  }

  // บันทึกร่าง: ยังไม่มี → POST · มีแล้ว (DRAFT) → PUT · ยอดล็อกแล้ว → ไม่ต้องบันทึก
  function saveDraft() {
    if (isLocked()) return Promise.resolve(true);
    var q = quote();
    if (!q.ok) { touched = true; updateFee(); return Promise.resolve(false); }
    var p = S.draftId
      ? App.api('PUT', '/api/drafts/' + encodeURIComponent(S.draftId), q.body)
      : App.api('POST', '/api/drafts', Object.assign({ serviceId: S.serviceId }, q.body));
    return p.then(function (r) {
      if (r.ok) {
        var d = r.data || {};
        if (d.draftId && d.draftId !== S.draftId) setDraft(d.draftId);
        S.status = d.status || S.status || 'DRAFT';
        if (typeof d.fee === 'number') S.fee = d.fee;
        return true;
      }
      var code = r.data && r.data.code;
      if (code === 'INVALID_QTY' || code === 'INVALID_AREA' || code === 'AREA_TOO_LARGE') {
        feeTotal.textContent = '–';
        show(feeErr, msgOf(r));
      } else {
        App.showError(msgOf(r));
      }
      return false;
    });
  }
  saveBtn.addEventListener('click', guard(function () {
    App.clearMessages();
    return saveDraft().then(function (ok) { if (ok) App.showSuccess('บันทึกร่าง ' + S.draftId + ' แล้ว'); });
  }));
  toUpload.addEventListener('click', guard(function () {
    App.clearMessages();
    return saveDraft().then(function (ok) {
      if (!ok) return undefined;
      setStep(2);
      return loadFiles();
    });
  }));
  document.getElementById('back-to-1').addEventListener('click', function () { App.clearMessages(); setStep(1); });

  // ---------------- ขั้น 2 แนบเอกสาร
  // BR-08 / CONTRACT to-payment-btn: disabled จนกว่ารู้ผลเอกสารบังคับจากเซิร์ฟเวอร์ และไม่มีไฟล์ที่กำลังอัปโหลด
  var filesKnown = false;
  var pendingUploads = 0;
  function loadFiles() {
    if (!S.draftId) return Promise.resolve();
    return App.api('GET', '/api/drafts/' + encodeURIComponent(S.draftId) + '/files').then(function (r) {
      if (r.ok && r.data) {
        S.files = r.data.items || [];
        S.missing = r.data.missing || [];
        S.missingMessage = r.data.missingMessage || null;
        filesKnown = true;
      }
      renderFiles();
    });
  }
  function fmtSize(n) {
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' ไบต์';
  }
  function renderFiles() {
    var list = document.getElementById('file-list');
    list.innerHTML = (S.files || []).map(function (f) {
      return '<li data-testid="file-item" data-name="' + escH(f.name) + '" data-doc-key="' + escH(f.docKey) + '" data-file-id="' + escH(f.fileId) + '">'
        + '<span><span class="cz-fname">' + escH(f.name) + '</span> <span class="cz-hint">(' + escH(D.docNames[f.docKey] || f.docKey) + ' · ' + escH(fmtSize(f.size)) + ')</span></span>'
        + '<button type="button" class="btn-secondary" data-testid="file-remove-btn" data-file-id="' + escH(f.fileId) + '" aria-label="ลบไฟล์ ' + escH(f.name) + '">ลบ</button></li>';
    }).join('');
    var slot = document.getElementById('missing-slot');
    var missing = S.missing || [];
    if (missing.length) {
      var txt = S.missingMessage || ('ยังขาดเอกสาร: ' + missing.join(', '));
      var el = $('missing-docs');
      if (!el) {
        el = document.createElement('p');
        el.setAttribute('data-testid', 'missing-docs');
        el.className = 'field-error';
        slot.appendChild(el);
      }
      el.textContent = txt;
    } else {
      slot.innerHTML = '';
    }
    toPay.disabled = !S.draftId || !filesKnown || pendingUploads > 0 || missing.length > 0;
  }
  Array.prototype.forEach.call(document.querySelectorAll('input[type=file][data-doc-key]'), function (input) {
    input.addEventListener('change', function () {
      if (!input.files || !input.files.length) return;
      var docKey = input.getAttribute('data-doc-key');
      var fd = new FormData();
      fd.append('docKey', docKey);
      for (var i = 0; i < input.files.length; i += 1) fd.append('file', input.files[i]);
      pendingUploads += 1;
      renderFiles();
      var done = function () { pendingUploads -= 1; renderFiles(); };
      enqueue(function () {
        var go = S.draftId ? Promise.resolve(true) : saveDraft();
        return go.then(function (ok) {
          if (!ok) return undefined;
          return App.api('POST', '/api/drafts/' + encodeURIComponent(S.draftId) + '/files', fd).then(function (r) {
            input.value = '';
            if (r.ok) hide(uploadErr);
            else show(uploadErr, msgOf(r));
            return loadFiles();
          });
        }).then(done, function (e) { done(); throw e; });
      });
    });
  });
  document.getElementById('file-list').addEventListener('click', function (ev) {
    var btn = ev.target.closest && ev.target.closest('[data-testid="file-remove-btn"]');
    if (!btn) return;
    var fileId = btn.getAttribute('data-file-id');
    enqueue(function () {
      return App.api('DELETE', '/api/drafts/' + encodeURIComponent(S.draftId) + '/files/' + encodeURIComponent(fileId)).then(function (r) {
        if (!r.ok) App.showError(msgOf(r));
        return loadFiles();
      });
    });
  });
  toPay.addEventListener('click', function () {
    if (toPay.disabled) return;
    App.clearMessages();
    setStep(3);
  });
  document.getElementById('back-to-2').addEventListener('click', function () {
    App.clearMessages();
    setStep(2);
    loadFiles();
  });

  // ---------------- ขั้น 3 ชำระเงิน
  function renderPayment() {
    var slot = document.getElementById('pay-slot');
    var p = S.payment;
    $('payment-amount').textContent = App.money(p ? p.amount : S.fee);
    var paid = !!(p && p.status === 'PAID');
    document.getElementById('back-to-2-wrap').hidden = paid || !!S.caseNo;
    if (!p) {
      slot.innerHTML = '<p class="cz-hint">กด "สร้าง QR" เพื่อรับ QR พร้อมเพย์ (ใช้ได้ 15 นาที) · ยอดเงินจะถูกล็อกเมื่อสร้าง QR</p>'
        + '<div class="actions"><button type="button" data-testid="create-qr-btn">สร้าง QR</button></div>';
      return;
    }
    var html = '<div class="cz-qr">'
      + '<img data-testid="qr-image" src="/api/payments/' + encodeURIComponent(p.ref) + '/qr.png" alt="QR พร้อมเพย์จำลอง เลขอ้างอิง ' + escH(p.ref) + '" width="200" height="200">'
      + '<dl class="cz-dl">'
      + '<dt>เลขอ้างอิง</dt><dd data-testid="qr-ref">' + escH(p.ref) + '</dd>'
      + '<dt>ยอดเงิน</dt><dd>' + escH(App.money(p.amount)) + '</dd>'
      + '<dt>อายุ QR</dt><dd><time data-testid="qr-expires" data-iso="' + escH(p.qrExpiresAt) + '" datetime="' + escH(p.qrExpiresAt) + '">หมดอายุ ' + escH(App.thaiDateTime(p.qrExpiresAt)) + '</time></dd>'
      + '<dt>สถานะ</dt><dd><span data-testid="payment-status" data-status="' + escH(p.status) + '" class="status">' + escH(PAY_TEXT[p.status] || p.status) + '</span></dd>'
      + '</dl></div>';
    if (p.status === 'EXPIRED') {
      html += '<p data-testid="qr-expired-msg" class="msg msg-error">QR หมดอายุ กรุณาสร้าง QR ใหม่</p>'
        + '<div class="actions"><button type="button" data-testid="regenerate-qr-btn">สร้าง QR ใหม่</button></div>';
    }
    if (p.status === 'PENDING') {
      html += '<p class="cz-hint">สแกน QR ด้วยแอปธนาคาร แล้วกด "ตรวจสอบการชำระเงิน"</p>';
    }
    if (!paid) {
      html += '<div class="actions"><button type="button" class="btn-secondary" data-testid="refresh-payment-btn">ตรวจสอบการชำระเงิน</button></div>';
    } else {
      var caseNo = p.caseNo || S.caseNo;
      html += '<div class="msg msg-success"><h3 style="margin-top:0">ชำระเงินสำเร็จ · ส่งคำขอแล้ว</h3><dl class="cz-dl">'
        + '<dt>เลขคำขอ</dt><dd data-testid="submitted-case-no">' + escH(caseNo) + '</dd>'
        + '<dt>เลขใบเสร็จ</dt><dd data-testid="receipt-no">' + escH(p.receiptNo) + '</dd>'
        + '<dt>ยอดในใบเสร็จ</dt><dd data-testid="receipt-amount">' + escH(App.money(p.amount)) + '</dd>'
        + '<dt>เวลาชำระ</dt><dd>' + (p.paidAt ? '<time data-testid="receipt-paid-at" data-iso="' + escH(p.paidAt) + '" datetime="' + escH(p.paidAt) + '">' + escH(App.thaiDateTime(p.paidAt)) + '</time>' : '<span data-testid="receipt-paid-at">–</span>') + '</dd>'
        + '</dl>'
        + '<div class="actions"><a class="btn" data-testid="go-case-btn" href="/citizen/cases/' + encodeURIComponent(caseNo) + '">ดูคำขอ</a></div></div>';
    }
    slot.innerHTML = html;
  }
  function createQr() {
    App.clearMessages();
    return App.api('POST', '/api/drafts/' + encodeURIComponent(S.draftId) + '/payment').then(function (r) {
      if (r.ok) {
        S.payment = r.data;
        S.status = 'PENDING_PAYMENT';
        S.fee = r.data.amount;
        renderPayment();
        return;
      }
      if (r.data && r.data.code === 'MISSING_DOCS') {
        S.missing = r.data.missing || S.missing;
        S.missingMessage = r.data.message || S.missingMessage;
      }
      App.showError(msgOf(r));
    });
  }
  function refreshPayment() {
    if (!S.payment) return Promise.resolve();
    return App.api('GET', '/api/payments/' + encodeURIComponent(S.payment.ref)).then(function (r) {
      if (r.ok) {
        S.payment = r.data;
        if (r.data.caseNo) S.caseNo = r.data.caseNo;
        renderPayment();
        return;
      }
      App.showError(msgOf(r));
    });
  }
  document.getElementById('pay-slot').addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('button[data-testid]');
    if (!t) return;
    var id = t.getAttribute('data-testid');
    if (id === 'create-qr-btn' || id === 'regenerate-qr-btn') guard(createQr)();
    else if (id === 'refresh-payment-btn') guard(refreshPayment)();
  });

  // เริ่มต้น
  updateFee();
  setStep(current);
  if (current === 2) loadFiles();
}
/* eslint-enable no-var, prefer-arrow-callback, func-names, no-restricted-globals */

const CLIENT_JS = `/* B11 หน้าเว็บประชาชน */\n(${clientMain.toString()})();\n`;

module.exports = { router };
