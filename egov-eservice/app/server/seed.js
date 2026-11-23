'use strict';
// B02 · ข้อมูล seed หลัง reset (TEST-DATA ทุกข้อ · DECISIONS §3 §17)
// export function seed(ctx) แบบ sync · เรียกโดย db.resetDatabase() ภายใน transaction
// - เลขบัตร/เบอร์โทรเข้ารหัส (pii) · กำหนดเสร็จเก็บเป็นค่าตายตัวตามตาราง (A-35) ไม่คำนวณใหม่
// - Audit และแจ้งเตือนว่างตอนเริ่ม (TEST-DATA ข้อ 10)
const crypto = require('crypto');
const config = require('./config');
const { hashPassword } = require('./lib/password');

// 'YYYY-MM-DD HH:mm' → ISO +07:00
const T = (s) => (s ? `${s.replace(' ', 'T')}:00+07:00` : null);

const NOW = '2026-12-01T09:00:00+07:00';
const CONSENT_AT = '2026-10-01T09:00:00+07:00';

const CITIZENS = [
  { key: 'somchai', name: 'สมชาย ใจดี', idNo: '1101700123456', mobile: '0812345678', registered: 1 },
  { key: 'somying', name: 'สมหญิง รักไทย', idNo: '3100600987659', mobile: '0823456789', registered: 1 },
  { key: 'mana', name: 'มานะ ตั้งใจ', idNo: '5500400111221', mobile: null, registered: 0 },
  { key: 'piti', name: 'ปิติ มีสุข', idNo: '1909900555015', mobile: '0834567890', registered: 1 },
];

const STAFF = [
  { username: 'off.reg1', name: 'เจ้าหน้าที่ทะเบียน 1', role: 'officer', dept: 'registry' },
  { username: 'off.reg2', name: 'เจ้าหน้าที่ทะเบียน 2', role: 'officer', dept: 'registry' },
  { username: 'off.works1', name: 'เจ้าหน้าที่โยธา 1', role: 'officer', dept: 'works' },
  { username: 'head1', name: 'หัวหน้าฝ่าย', role: 'head', dept: '' },
  { username: 'exec1', name: 'ผู้บริหาร', role: 'executive', dept: '' },
  { username: 'audit1', name: 'ผู้ตรวจสอบภายใน', role: 'auditor', dept: '' },
  { username: 'admin1', name: 'ผู้ดูแลระบบ', role: 'admin', dept: '' },
];

const SERVICES = [
  { id: 'SV-01', name: 'ขอหนังสือรับรอง', fee: 20, perSqm: null, sla: 3, route: ['registry'], sort: 1 },
  { id: 'SV-02', name: 'ขออนุญาตประกอบกิจการ', fee: 500, perSqm: null, sla: 10, route: ['registry', 'head'], sort: 2 },
  { id: 'SV-03', name: 'ขออนุญาตก่อสร้าง/ต่อเติมอาคาร', fee: 1000, perSqm: 10, sla: 15, route: ['registry', 'works', 'head'], sort: 3 },
];

const SERVICE_DOCS = [
  ['SV-01', 'id-card', 'บัตรประชาชน', 1, 0, 1],
  ['SV-02', 'id-card', 'บัตรประชาชน', 1, 0, 1],
  ['SV-02', 'map', 'แผนที่ตั้ง', 1, 0, 2],
  ['SV-02', 'site-photo', 'ภาพสถานที่', 0, 0, 3],
  ['SV-03', 'id-card', 'บัตรประชาชน', 1, 0, 1],
  ['SV-03', 'plan', 'แบบแปลน', 1, 1, 2],
  ['SV-03', 'deed', 'โฉนด', 1, 0, 3],
];

const HOLIDAYS = [
  ['2026-12-07', 'ชดเชยวันหยุดทดสอบ (สมมติ)'],
  ['2026-12-10', 'วันรัฐธรรมนูญทดสอบ (สมมติ)'],
  ['2026-12-31', 'วันสิ้นปีทดสอบ (สมมติ)'],
  ['2027-01-01', 'วันขึ้นปีใหม่ทดสอบ (สมมติ)'],
];

const FILES_BY_SERVICE = {
  'SV-01': [['id-card', 'id-card.pdf']],
  'SV-02': [['id-card', 'id-card.pdf'], ['map', 'map.pdf']],
  'SV-03': [['id-card', 'id-card.pdf'], ['plan', 'plan.pdf'], ['deed', 'deed.pdf']],
};

// PDF จริงขนาดเล็ก (1,024 ไบต์ · หัว %PDF ปิดด้วย %%EOF)
function makePdf(n = 1024) {
  const head = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n', 'latin1');
  const tail = Buffer.from('\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'latin1');
  const pad = Buffer.alloc(Math.max(0, n - head.length - tail.length), 0x20);
  return Buffer.concat([head, pad, tail]);
}

// รายการคำขอ (TEST-DATA 4.1) · who: ผู้ยื่น · owner/issuer: username · step/dept ตามสถานะ
// [no, svc, qty, area, fee, who, status, owner, paid, due, extra]
const C = (no, svc, qty, area, fee, who, status, paid, due, extra = {}) => ({
  no, svc, qty, area, fee, who, status, paid: T(paid), due: T(due), ...extra,
});

const CASES = [
  C(1, 'SV-01', 1, null, 20, 'somying', 'COMPLETED', '2026-10-14 10:00', '2026-10-19 16:30', { closed: '2026-10-16 14:00', issuer: 'off.reg1', approver: 'off.reg1' }),
  C(2, 'SV-03', null, 120, 1200, 'piti', 'COMPLETED', '2026-11-02 09:00', '2026-11-23 16:30', { closed: '2026-11-20 11:00', issuer: 'off.reg1', approver: 'head1', works: 'off.works1' }),
  C(3, 'SV-01', 2, null, 40, 'piti', 'COMPLETED', '2026-11-02 09:30', '2026-11-05 16:30', { closed: '2026-11-04 15:00', issuer: 'off.reg1', approver: 'off.reg1' }),
  C(4, 'SV-02', null, null, 500, 'somchai', 'COMPLETED', '2026-11-02 14:00', '2026-11-16 16:30', { closed: '2026-11-13 15:00', issuer: 'off.reg1', approver: 'head1' }),
  C(5, 'SV-01', 1, null, 20, 'somchai', 'COMPLETED', '2026-11-03 11:00', '2026-11-06 16:30', { closed: '2026-11-05 10:00', issuer: 'off.reg1', approver: 'off.reg1' }),
  C(6, 'SV-02', null, null, 500, 'piti', 'COMPLETED', '2026-11-03 15:00', '2026-11-17 16:30', { closed: '2026-11-19 10:00', issuer: 'off.reg1', approver: 'head1' }),
  C(7, 'SV-02', null, null, 500, 'somying', 'COMPLETED', '2026-11-04 10:00', '2026-11-18 16:30', { closed: '2026-11-18 16:00', issuer: 'off.reg1', approver: 'head1' }),
  C(8, 'SV-01', 1, null, 20, 'somying', 'REJECTED', '2026-11-09 10:00', '2026-11-12 16:30', { closed: '2026-11-11 09:00', issuer: 'off.reg1', rejectBy: 'off.reg1', reason: 'ข้อมูลไม่ตรงตามเงื่อนไขการออกหนังสือรับรอง' }),
  C(9, 'SV-01', 1, null, 20, 'somchai', 'CANCELLED', '2026-11-09 14:30', '2026-11-12 16:30', { cancelled: '2026-11-09 15:00' }),
  C(10, 'SV-03', null, 80, 1000, 'somying', 'IN_REVIEW', '2026-11-12 10:00', '2026-12-03 16:30', { step: 2, dept: 'works', owner: null, issuer: 'off.reg1' }),
  C(11, 'SV-03', null, 150, 1500, 'somchai', 'PENDING_APPROVAL', '2026-11-16 10:00', '2026-12-08 16:30', { step: 3, dept: null, owner: null, issuer: 'off.reg1', works: 'off.works1' }),
  C(12, 'SV-03', null, 101, 1010, 'piti', 'IN_REVIEW', '2026-11-18 10:00', '2026-12-11 16:30', { step: 1, dept: 'registry', owner: 'off.reg2', issuer: 'off.reg2' }),
  C(13, 'SV-02', null, null, 500, 'somchai', 'IN_REVIEW', '2026-11-20 10:00', '2026-12-04 16:30', { owner: 'off.reg2' }),
  C(14, 'SV-02', null, null, 500, 'piti', 'PENDING_APPROVAL', '2026-11-20 11:00', '2026-12-04 16:30', { dept: null, issuer: 'off.reg1' }),
  C(15, 'SV-02', null, null, 500, 'somying', 'IN_REVIEW', '2026-11-20 15:00', '2026-12-04 16:30', { owner: 'off.reg2' }),
  C(16, 'SV-02', null, null, 500, 'piti', 'IN_REVIEW', '2026-11-23 09:00', '2026-12-08 16:30', { owner: 'off.reg2' }),
  C(17, 'SV-01', 1, null, 20, 'somchai', 'NEED_FIX', '2026-11-23 10:00', '2026-11-27 16:30', {
    owner: 'off.reg1', returns: [
      { at: '2026-11-24 11:00', re: '2026-11-25 10:00', paused: 1, reason: 'ภาพบัตรประชาชนไม่ชัด กรุณาถ่ายใหม่' },
      { at: '2026-11-27 14:00', re: null, paused: null, reason: 'ชื่อในเอกสารไม่ตรงกับบัตร กรุณาแก้ไข' },
    ],
  }),
  C(18, 'SV-02', null, null, 500, 'somchai', 'IN_REVIEW', '2026-11-24 10:00', '2026-12-09 16:30', { owner: 'off.reg2' }),
  C(19, 'SV-02', null, null, 500, 'somying', 'APPROVED', '2026-11-24 14:00', '2026-12-09 16:30', { issuer: 'off.reg1', approver: 'head1', approved: '2026-11-30 15:00' }),
  C(20, 'SV-01', 1, null, 20, 'somchai', 'IN_REVIEW', '2026-11-25 10:00', '2026-11-30 16:30', { owner: 'off.reg1' }),
  C(21, 'SV-02', null, null, 500, 'somying', 'IN_REVIEW', '2026-11-25 12:00', '2026-12-11 16:30', { owner: 'off.reg2' }),
  C(22, 'SV-01', 2, null, 40, 'somying', 'IN_REVIEW', '2026-11-26 10:00', '2026-12-01 16:30', { owner: 'off.reg1' }),
  C(23, 'SV-01', 1, null, 20, 'somying', 'IN_REVIEW', '2026-11-26 10:30', '2026-12-03 16:30', {
    owner: 'off.reg1', returns: [
      { at: '2026-11-27 10:00', re: '2026-11-30 10:00', paused: 1, reason: 'ภาพเอกสารเบลอ อ่านเลขไม่ได้' },
      { at: '2026-11-30 14:00', re: '2026-12-01 08:30', paused: 1, reason: 'ข้อมูลในแบบฟอร์มไม่ครบถ้วน' },
    ],
  }),
  C(24, 'SV-01', 1, null, 20, 'piti', 'SUBMITTED', '2026-11-27 11:00', '2026-12-02 16:30'),
  C(25, 'SV-01', 3, null, 60, 'somying', 'IN_REVIEW', '2026-11-30 10:00', '2026-12-03 16:30', { owner: 'off.reg2' }),
  C(26, 'SV-01', 5, null, 100, 'somchai', 'IN_REVIEW', '2026-11-30 16:29', '2026-12-03 16:30', { owner: 'off.reg2' }),
  C(27, 'SV-01', 1, null, 20, 'piti', 'IN_REVIEW', '2026-11-30 16:30', '2026-12-04 16:30', { owner: 'off.reg2' }),
  C(28, 'SV-01', 1, null, 20, 'somying', 'SUBMITTED', '2026-12-01 08:10', '2026-12-04 16:30'),
  C(29, 'SV-01', 1, null, 20, 'piti', 'SUBMITTED', '2026-12-01 08:20', '2026-12-04 16:30'),
  C(30, 'SV-01', 1, null, 20, 'somchai', 'SUBMITTED', '2026-12-01 08:30', '2026-12-04 16:30'),
];

const pad6 = (n) => String(n).padStart(6, '0');
const addMinutes = (iso, m, time) => time.toIso(time.parseIso(iso).getTime() + m * 60000);

function seed(ctx) {
  const { db, nextSeq, setSeq, time, pii } = ctx;
  const at = NOW;

  // ---- ผู้ใช้ ----
  const insUser = db.prepare(`INSERT INTO users
    (username, password_hash, role, dept, name, id_no_enc, id_no_hash, id_masked, mobile_enc, email, registered, consent_at, active, created_at, updated_at)
    VALUES (@username, @password_hash, @role, @dept, @name, @id_no_enc, @id_no_hash, @id_masked, @mobile_enc, '', @registered, @consent_at, 1, @created_at, @created_at)`);
  const uid = {}; // key → id
  const uname = {}; // id → ชื่อแสดง
  for (const c of CITIZENS) {
    const r = insUser.run({
      username: null, password_hash: null, role: 'citizen', dept: '', name: c.name,
      id_no_enc: pii.encrypt(c.idNo), id_no_hash: pii.blindIndex(c.idNo), id_masked: pii.maskId(c.idNo),
      mobile_enc: c.mobile ? pii.encrypt(c.mobile) : null, registered: c.registered,
      consent_at: c.registered ? CONSENT_AT : null, created_at: CONSENT_AT,
    });
    uid[c.key] = Number(r.lastInsertRowid);
    uname[uid[c.key]] = c.name;
  }
  for (const s of STAFF) {
    const r = insUser.run({
      username: s.username, password_hash: hashPassword('Test@1234'), role: s.role, dept: s.dept, name: s.name,
      id_no_enc: null, id_no_hash: null, id_masked: null, mobile_enc: null, registered: 1,
      consent_at: null, created_at: CONSENT_AT,
    });
    uid[s.username] = Number(r.lastInsertRowid);
    uname[uid[s.username]] = s.name;
  }

  // ---- บริการ เอกสาร วันหยุด ----
  const insSv = db.prepare('INSERT INTO services (id, name, fee, fee_per_sqm, sla_days, route, sort, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  for (const s of SERVICES) insSv.run(s.id, s.name, s.fee, s.perSqm, s.sla, JSON.stringify(s.route), s.sort, CONSENT_AT);
  const insSd = db.prepare('INSERT INTO service_docs (service_id, doc_key, name, required, pdf_only, sort) VALUES (?,?,?,?,?,?)');
  for (const d of SERVICE_DOCS) insSd.run(...d);
  const insHol = db.prepare('INSERT INTO holidays (date, name, created_at) VALUES (?,?,?)');
  for (const h of HOLIDAYS) insHol.run(h[0], h[1], CONSENT_AT);

  // ---- คำขอ ----
  const insCase = db.prepare(`INSERT INTO cases
    (draft_id, case_no, service_id, applicant_id, status, qty, area_sqm, fee, fee_locked_at, step, dept, owner_id, issuer_id,
     return_count, paid_at, receipt_no, due_at, returned_at, fix_deadline, approved_at, approved_by, closed_at,
     cancelled_at, cancel_reason, reject_reason, version, created_at, updated_at)
    VALUES (@draft_id, @case_no, @service_id, @applicant_id, @status, @qty, @area_sqm, @fee, @fee_locked_at, @step, @dept, @owner_id, @issuer_id,
     @return_count, @paid_at, @receipt_no, @due_at, @returned_at, @fix_deadline, @approved_at, @approved_by, @closed_at,
     @cancelled_at, @cancel_reason, @reject_reason, @version, @created_at, @updated_at)`);
  const insEv = db.prepare(`INSERT INTO case_events (case_id, at, event, from_status, to_status, actor_id, actor_name, step, dept, note)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const insRet = db.prepare(`INSERT INTO case_returns (case_id, seq, returned_at, returned_by, reason, resubmitted_at, paused_days)
    VALUES (?,?,?,?,?,?,?)`);
  const insFile = db.prepare(`INSERT INTO files (id, case_id, doc_key, name, mime, size, content, uploaded_by, uploaded_at)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  const pdf = makePdf(1024);
  const addFiles = (caseId, svc, userId, when) => {
    for (const [docKey, name] of FILES_BY_SERVICE[svc]) {
      insFile.run(`FL-${pad6(nextSeq('file'))}`, caseId, docKey, name, 'application/pdf', pdf.length, pdf, userId, when);
    }
  };

  const idByNo = {};
  for (const c of CASES) {
    const caseNo = `EG-2569-${pad6(c.no)}`;
    const closedIso = T(c.closed);
    const owner = c.owner === undefined ? null : c.owner;
    const registryDept = ['SUBMITTED', 'IN_REVIEW', 'NEED_FIX', 'APPROVED'].includes(c.status) ? 'registry' : null;
    const dept = c.dept !== undefined ? c.dept : registryDept;
    const issuer = c.issuer || owner || null;
    const lastRet = c.returns ? c.returns[c.returns.length - 1] : null;
    const approvedAt = c.approved ? T(c.approved) : (c.approver && c.status === 'COMPLETED' ? addMinutes(closedIso, -30, time) : null);
    const needFix = c.status === 'NEED_FIX';
    const row = {
      draft_id: null, case_no: caseNo, service_id: c.svc, applicant_id: uid[c.who], status: c.status,
      qty: c.qty, area_sqm: c.area, fee: c.fee, fee_locked_at: c.paid,
      step: c.step !== undefined ? c.step : null, dept,
      owner_id: owner ? uid[owner] : null, issuer_id: issuer ? uid[issuer] : null,
      return_count: c.returns ? c.returns.length : 0,
      paid_at: c.paid, receipt_no: `RC-2569-${pad6(c.no)}`, due_at: c.due,
      returned_at: lastRet ? T(lastRet.at) : null,
      fix_deadline: needFix ? time.toIso(time.parseIso(T(lastRet.at)).getTime() + 168 * 3600 * 1000) : null,
      approved_at: approvedAt, approved_by: c.approver ? uid[c.approver] : null,
      closed_at: closedIso, cancelled_at: T(c.cancelled),
      cancel_reason: c.cancelled ? 'CITIZEN' : null, reject_reason: c.reason || null,
      version: 0, created_at: c.paid, updated_at: closedIso || T(c.cancelled) || c.paid,
    };
    const caseId = Number(insCase.run(row).lastInsertRowid);
    idByNo[c.no] = caseId;
    const applicantId = uid[c.who];
    addFiles(caseId, c.svc, applicantId, c.paid);

    // ไทม์ไลน์
    const ev = (when, event, from, to, actorKey, step, deptName, note) => {
      const aid = actorKey ? uid[actorKey] : null;
      insEv.run(caseId, when, event, from, to, aid, aid ? uname[aid] : null, step ?? null, deptName ?? null, note ?? null);
    };
    ev(c.paid, 'PAID', 'PENDING_PAYMENT', 'SUBMITTED', c.who, null, null, `ชำระเงิน ฿${c.fee}`);
    const claimAt = addMinutes(c.paid, 30, time);
    const claimer = owner || c.issuer || null;
    if (c.status !== 'SUBMITTED' && c.status !== 'CANCELLED' && claimer) {
      ev(claimAt, 'CLAIM', 'SUBMITTED', 'IN_REVIEW', claimer, c.svc === 'SV-03' ? 1 : null, 'registry', null);
    }
    if (c.returns) {
      c.returns.forEach((r, i) => {
        ev(T(r.at), 'RETURN', 'IN_REVIEW', 'NEED_FIX', owner, null, 'registry', r.reason);
        if (r.re) ev(T(r.re), 'RESUBMIT', 'NEED_FIX', 'IN_REVIEW', c.who, null, 'registry', null);
        insRet.run(caseId, i + 1, T(r.at), uid[owner], r.reason, r.re ? T(r.re) : null, r.paused);
      });
    }
    if (c.svc === 'SV-03' && (c.works || c.step === 2)) {
      ev(addMinutes(claimAt, 60, time), 'FORWARD', 'IN_REVIEW', 'IN_REVIEW', c.issuer || owner, 2, 'works', 'ส่งต่อฝ่ายโยธา');
      if (c.works) ev(addMinutes(claimAt, 120, time), 'FORWARD', 'IN_REVIEW', 'PENDING_APPROVAL', c.works, 3, null, 'ส่งต่อหัวหน้าฝ่ายอนุมัติ');
    }
    if (c.svc === 'SV-02' && ['PENDING_APPROVAL', 'APPROVED', 'COMPLETED'].includes(c.status) && !c.works) {
      ev(addMinutes(claimAt, 60, time), 'FORWARD', 'IN_REVIEW', 'PENDING_APPROVAL', c.issuer || 'off.reg1', 2, null, 'ส่งต่อหัวหน้าฝ่ายอนุมัติ');
    }
    if (approvedAt) ev(approvedAt, 'APPROVE', c.svc === 'SV-01' ? 'IN_REVIEW' : 'PENDING_APPROVAL', 'APPROVED', c.approver, null, null, null);
    if (c.status === 'COMPLETED') ev(closedIso, 'ISSUE', 'APPROVED', 'COMPLETED', c.issuer, null, 'registry', 'ออกเอกสาร');
    if (c.status === 'REJECTED') ev(closedIso, 'REJECT', 'IN_REVIEW', 'REJECTED', c.rejectBy, null, 'registry', c.reason);
    if (c.status === 'CANCELLED') ev(T(c.cancelled), 'CANCEL', 'SUBMITTED', 'CANCELLED', c.who, null, null, 'ยกเลิกโดยผู้ยื่น');
  }

  // ---- ร่าง และรอชำระของสมชาย (ไม่มีเลขคำขอ) ----
  const draftBase = {
    case_no: null, applicant_id: uid.somchai, area_sqm: null, step: null, dept: null, owner_id: null, issuer_id: null,
    return_count: 0, paid_at: null, receipt_no: null, due_at: null, returned_at: null, fix_deadline: null,
    approved_at: null, approved_by: null, closed_at: null, cancelled_at: null, cancel_reason: null, reject_reason: null, version: 0,
  };
  const d1 = `DR-${String(nextSeq('draft')).padStart(4, '0')}`;
  insCase.run({ ...draftBase, draft_id: d1, service_id: 'SV-01', status: 'DRAFT', qty: 2, fee: 40, fee_locked_at: null, created_at: '2026-12-01T08:50:00+07:00', updated_at: '2026-12-01T08:50:00+07:00' });
  const d2 = `DR-${String(nextSeq('draft')).padStart(4, '0')}`;
  const d2Id = Number(insCase.run({ ...draftBase, draft_id: d2, service_id: 'SV-02', status: 'PENDING_PAYMENT', qty: null, fee: 500, fee_locked_at: '2026-12-01T08:55:00+07:00', created_at: '2026-12-01T08:54:00+07:00', updated_at: '2026-12-01T08:55:00+07:00' }).lastInsertRowid);
  addFiles(d2Id, 'SV-02', uid.somchai, '2026-12-01T08:54:30+07:00');
  const ref = `PP-${String(nextSeq('payment')).padStart(4, '0')}`;
  db.prepare(`INSERT INTO payments (ref, case_id, amount, status, qr_created_at, qr_expires_at, created_at)
    VALUES (?,?,?,?,?,?,?)`).run(ref, d2Id, 500, 'PENDING', '2026-12-01T08:55:00+07:00', '2026-12-01T09:10:00+07:00', '2026-12-01T08:55:00+07:00');

  // ---- เอกสารที่ออกแล้ว (H03 · …000005) ----
  const doc = {
    docNo: 'DOC-2569-000001', caseNo: 'EG-2569-000005', applicant: 'สมชาย ใจดี', serviceId: 'SV-01',
    issuedAt: '2026-11-05T10:00:00+07:00', validUntil: '2027-02-02', signer: 'เจ้าหน้าที่ทะเบียน 1',
  };
  const signature = crypto.createHmac('sha256', config.docSignKey)
    .update([doc.docNo, doc.caseNo, doc.applicant, doc.serviceId, doc.issuedAt, doc.validUntil, doc.signer].join('|'))
    .digest('hex');
  db.prepare(`INSERT INTO documents (doc_no, case_id, case_no, verify_code, applicant_name, service_id, issued_at, valid_until, signer, signer_id, signature)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(doc.docNo, idByNo[5], doc.caseNo, 'K7M2Q9XA', doc.applicant, doc.serviceId,
    doc.issuedAt, doc.validUntil, doc.signer, uid['off.reg1'], signature);

  // ---- ตัวนับ: ถัดไปคือ EG/RC-2569-000031 · DOC-2569-000002 · DR-0003 · PP-0002 ----
  setSeq('case:2569', 30);
  setSeq('receipt:2569', 30);
  setSeq('doc:2569', 1);
  setSeq('draft', 2);
  setSeq('payment', 1);

  return { users: CITIZENS.length + STAFF.length, cases: CASES.length, at };
}

module.exports = { seed };
