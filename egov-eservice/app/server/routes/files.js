'use strict';
// B05 · ไฟล์แนบ + เอกสารบังคับ (BR-06 BR-07 BR-08 BR-29 · DECISIONS §4 §18 · CONTRACT §2.3 §5 §6.2)
//
// route:
//   POST   /api/drafts/:id/files            citizen เจ้าของร่าง · multipart `file` (+ `docKey`) → 201 {fileId,name,docKey,size}
//                                            400 FILE_TOO_LARGE · FILE_TYPE · FILE_COUNT · PLAN_NOT_PDF
//   GET    /api/drafts/:id/files            citizen เจ้าของ → 200 {items, missing:[ชื่อ], missingMessage|null}
//   DELETE /api/drafts/:id/files/:fileId    citizen เจ้าของ (ร่างยังไม่ชำระ) → 204
//   DELETE /api/files/:fileId               เหมือนข้างบน (ระบุแค่ fileId)
//   GET    /api/cases/:caseNo/files         BR-29 → 200 {items:[{fileId,name,docKey,size}]}
//   GET    /api/files/:fileId               BR-29 → 200 เนื้อไฟล์ (Content-Type ตามชนิดจริง) · ?download=1 → attachment
//
// สิทธิ์ BR-29: ไม่ล็อกอิน 401 · executive/auditor/admin 403 · citizen ไม่ใช่เจ้าของ 404 ·
//   officer = แผนกตนเองที่คำขออยู่ขั้นนั้นหรือเคยผ่านขั้นนั้นแล้ว (นอกขอบเขต 403) · head ทุกแผนก
//
// helper ให้บล็อกอื่น require('./files') (ไฟล์นี้ export { router, ... } → app.js ติดตั้ง router ให้เอง):
//   listFiles(caseId)              → [{fileId,name,docKey,size}]       (B04: ใส่ใน GET /api/drafts/:id เป็น `files`)
//   missingDocs(caseRowOrId)       → ['แบบแปลน','โฉนด']                (เรียงตาม CONTRACT §4.3)
//   assertDocsComplete(caseRow)    → throw HttpError 409 MISSING_DOCS {message:'ยังขาดเอกสาร: …', missing:[…]}  (B06)
//   parseUpload                    → middleware multer (memory) ที่แปลง error เป็นรหัสตาม CONTRACT (B08 resubmit)
//   storeFiles(caseRow, files, user, docKey='extra') → [{fileId,...}] · throw HttpError 400 ตามกฎเดียวกัน
//   canAccessCase(user, caseRow)   → {ok:true} | {status:401|403|404, code}
const path = require('path');
const express = require('express');
const multer = require('multer');
const { db, nextSeq } = require('../db');
const clock = require('../lib/clock');
const { bug } = require('../lib/bugs');
const labels = require('../lib/labels');
const { sendError, HttpError, missingDocsMessage, wrap } = require('../lib/errors');
const { requireApi } = require('../lib/session');

// BR-07 · DECISIONS §4: ไม่เกิน 5 MB = 5,242,880 ไบต์ (รวมค่านี้) · ไม่เกิน 5 ไฟล์ต่อคำขอ
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5,242,880
const MAX_FILES = 5;
// เพดานของตัวอ่าน multipart (สูงกว่า 5 MB มาก → ไฟล์ 5,242,881 ไบต์ถูกอ่านครบแล้วตอบ 400 FILE_TOO_LARGE เอง ไม่ใช่ 413 · CONTRACT §0.10)
const PARSER_FILE_LIMIT = 12 * 1024 * 1024;
const EXTRA_KEY = 'extra';

// สถานะของร่างที่ยังแก้ไฟล์ได้ (ยังไม่ชำระ)
const EDITABLE_STATUSES = ['DRAFT', 'PENDING_PAYMENT'];
// สถานะที่พ้นขั้นแผนกแล้ว (ผ่านทุกแผนกในเส้นทางของบริการ)
const PAST_DEPT_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'COMPLETED', 'REJECTED'];
const DEPTS = ['registry', 'works'];
// BR-21 เส้นทางของบริการ (ใช้เมื่อ services.route ไม่มี/อ่านไม่ได้)
const DEFAULT_ROUTE = {
  'SV-01': ['registry'],
  'SV-02': ['registry', 'head'],
  'SV-03': ['registry', 'works', 'head'],
};

// ---------------------------------------------------------------------------------------------
// BR-06 ชนิดไฟล์จากเนื้อไฟล์ (magic bytes) เท่านั้น · ไม่ดูนามสกุลหรือ Content-Type (A-49)
//   PDF `%PDF` · JPEG `FF D8 FF` · PNG `89 50 4E 47` (CONTRACT §6.2)
const SIGNATURES = [
  { type: 'pdf', mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
  { type: 'jpg', mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'png', mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
];

function detectType(buf) {
  if (!buf || !buf.length) return null;
  for (const s of SIGNATURES) {
    if (buf.length >= s.bytes.length && s.bytes.every((b, i) => buf[i] === b)) return { type: s.type, mime: s.mime };
  }
  return null;
}

// BR-07 · บั๊ก B02: ใช้ `<` แทน `≤` → ไฟล์ 5,242,880 ไบต์พอดีถูกปฏิเสธ (5,242,879 ยังรับ)
function isTooLarge(size) {
  return bug('B02') ? !(size < MAX_FILE_BYTES) : !(size <= MAX_FILE_BYTES);
}

// ---------------------------------------------------------------------------------------------
// เอกสารของบริการ (CONTRACT §4.3) · ใช้ตาราง service_docs ถ้า seed ใส่ไว้ ไม่เช่นนั้นใช้ labels.SERVICE_DOCS
function serviceDocs(serviceId) {
  let rows = [];
  try {
    rows = db.prepare(
      'SELECT doc_key AS docKey, name, required, pdf_only AS pdfOnly FROM service_docs WHERE service_id = ? ORDER BY sort, rowid',
    ).all(serviceId);
  } catch { rows = []; }
  if (rows.length) return rows.map((r) => ({ docKey: r.docKey, name: r.name, required: !!r.required, pdfOnly: !!r.pdfOnly }));
  return (labels.SERVICE_DOCS[serviceId] || []).map((d) => ({ ...d }));
}

function caseById(id) {
  return db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
}

const toItem = (r) => ({ fileId: r.id, name: r.name, docKey: r.doc_key, size: r.size });

function listFiles(caseId) {
  return db.prepare('SELECT id, name, doc_key, size FROM files WHERE case_id = ? ORDER BY uploaded_at, rowid')
    .all(caseId).map(toItem);
}

function countFiles(caseId) {
  return db.prepare('SELECT COUNT(*) AS n FROM files WHERE case_id = ?').get(caseId).n;
}

// BR-08: ชื่อเอกสารบังคับที่ยังขาด เรียงตามลำดับใน CONTRACT §4.3
function missingDocs(caseRowOrId) {
  const c = typeof caseRowOrId === 'object' && caseRowOrId ? caseRowOrId : caseById(caseRowOrId);
  if (!c) return [];
  const have = new Set(db.prepare('SELECT DISTINCT doc_key FROM files WHERE case_id = ?').all(c.id).map((r) => r.doc_key));
  return serviceDocs(c.service_id).filter((d) => d.required && !have.has(d.docKey)).map((d) => d.name);
}

// ใช้ก่อนสร้าง QR (B06 · POST /api/drafts/:id/payment) → 409 MISSING_DOCS
function assertDocsComplete(caseRow) {
  const missing = missingDocs(caseRow);
  if (missing.length) throw new HttpError(409, 'MISSING_DOCS', { message: missingDocsMessage(missing), missing });
}

// ---------------------------------------------------------------------------------------------
// อัปโหลด
const multerUpload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // ชื่อไฟล์ภาษาไทย
  limits: { fileSize: PARSER_FILE_LIMIT, files: 10, fields: 20, fieldSize: 64 * 1024, parts: 40 },
}).any();

// multer → error ตาม CONTRACT §5 (ไม่ปล่อยให้เป็น 413/500 ของเฟรมเวิร์ก)
function parseUpload(req, res, next) {
  if (!req.is('multipart/form-data')) { req.files = []; return next(); }
  return multerUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return sendError(res, 400, 'FILE_TOO_LARGE');
    if (err.code === 'LIMIT_FILE_COUNT') return sendError(res, 400, 'FILE_COUNT');
    return sendError(res, 400, 'BAD_REQUEST');
  });
}

function cleanName(raw) {
  let n = String(raw || '').replace(/\\/g, '/');
  n = path.posix.basename(n).replace(/[\u0000-\u001f\u007f"<>]/g, '').trim();
  if (n.length > 200) n = n.slice(n.length - 200);
  return n || 'file';
}

function newFileId() {
  for (;;) {
    const id = `FL-${String(nextSeq('file')).padStart(6, '0')}`;
    if (!db.prepare('SELECT 1 FROM files WHERE id = ?').get(id)) return id;
  }
}

const SINGLE_SLOT_KEYS = new Set(['id-card', 'map', 'site-photo', 'plan', 'deed']);

// ตรวจและบันทึก (atomic) · ลำดับตรวจต่อไฟล์: ขนาด → ชนิด → แบบแปลน PDF → จำนวนรวม
// ช่องเอกสารบังคับ/ภาพสถานที่ (ไม่ใช่ extra) มีได้ช่องละ 1 ไฟล์: แนบใหม่ = แทนที่ไฟล์เดิมของช่องนั้น
function storeFiles(caseRow, files, user, docKeyRaw) {
  const docKey = String(docKeyRaw || EXTRA_KEY).trim() || EXTRA_KEY;
  const allowed = new Set([...serviceDocs(caseRow.service_id).map((d) => d.docKey), EXTRA_KEY]);
  if (!allowed.has(docKey)) throw new HttpError(400, 'BAD_REQUEST', { message: `docKey ไม่ถูกต้อง: ${docKey}` });
  const spec = serviceDocs(caseRow.service_id).find((d) => d.docKey === docKey);
  const list = (files || []).filter(Boolean);
  if (!list.length) throw new HttpError(400, 'BAD_REQUEST', { message: 'กรุณาเลือกไฟล์' });
  if (SINGLE_SLOT_KEYS.has(docKey) && list.length > 1) throw new HttpError(400, 'FILE_COUNT');

  const prepared = list.map((f) => {
    const buf = f.buffer || Buffer.alloc(0);
    const size = buf.length;
    if (isTooLarge(size)) throw new HttpError(400, 'FILE_TOO_LARGE');
    const t = detectType(buf);
    if (!t) throw new HttpError(400, 'FILE_TYPE');
    if (spec && spec.pdfOnly && t.type !== 'pdf') throw new HttpError(400, 'PLAN_NOT_PDF');
    return { name: cleanName(f.originalname), mime: t.mime, size, buf };
  });

  return db.transaction(() => {
    let replaced = 0;
    if (SINGLE_SLOT_KEYS.has(docKey)) {
      replaced = db.prepare('SELECT COUNT(*) AS n FROM files WHERE case_id = ? AND doc_key = ?').get(caseRow.id, docKey).n;
    }
    if (countFiles(caseRow.id) - replaced + prepared.length > MAX_FILES) throw new HttpError(400, 'FILE_COUNT');
    if (replaced) db.prepare('DELETE FROM files WHERE case_id = ? AND doc_key = ?').run(caseRow.id, docKey);
    const now = clock.nowIso();
    const ins = db.prepare(`INSERT INTO files (id, case_id, doc_key, name, mime, size, content, uploaded_by, uploaded_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    return prepared.map((p) => {
      const id = newFileId();
      ins.run(id, caseRow.id, docKey, p.name, p.mime, p.size, p.buf, user ? user.id : null, now);
      return { fileId: id, name: p.name, docKey, size: p.size };
    });
  })();
}

// ---------------------------------------------------------------------------------------------
// BR-29 สิทธิ์เปิด/ดาวน์โหลดไฟล์แนบ
function serviceRoute(serviceId) {
  try {
    const r = db.prepare('SELECT route FROM services WHERE id = ?').get(serviceId);
    const arr = r && r.route ? JSON.parse(r.route) : null;
    if (Array.isArray(arr) && arr.length) return arr.map(String);
  } catch { /* ใช้ค่าเริ่มต้น */ }
  return DEFAULT_ROUTE[serviceId] || ['registry'];
}

// แผนกที่คำขออยู่ตอนนี้ หรือเคยผ่านมาแล้ว
function visitedDepts(c) {
  const out = new Set();
  if (!c || !c.case_no) return out; // ร่าง/รอชำระ ยังไม่เข้าแผนกใด
  const route = serviceRoute(c.service_id);
  if (route[0] && DEPTS.includes(route[0])) out.add(route[0]); // ทุกคำขอที่มีเลขแล้วเริ่มที่ขั้นแรก
  if (c.dept) out.add(c.dept);
  let upto = 0;
  if (c.step != null && Number(c.step) >= 1) upto = Number(c.step) - 1;
  else if (c.dept && route.indexOf(c.dept) >= 0) upto = route.indexOf(c.dept);
  else if (PAST_DEPT_STATUSES.includes(c.status)) upto = route.length - 1;
  for (let i = 0; i <= upto && i < route.length; i += 1) if (DEPTS.includes(route[i])) out.add(route[i]);
  try {
    for (const r of db.prepare('SELECT DISTINCT dept FROM case_events WHERE case_id = ? AND dept IS NOT NULL').all(c.id)) {
      if (DEPTS.includes(r.dept)) out.add(r.dept);
    }
  } catch { /* ไม่มีไทม์ไลน์ */ }
  return out;
}

function canAccessCase(user, c) {
  if (!user) return { status: 401, code: 'UNAUTHENTICATED' };
  switch (user.role) {
    case 'citizen':
      return c && c.applicant_id === user.id ? { ok: true } : { status: 404, code: 'NOT_FOUND' };
    case 'head':
      if (!c) return { status: 404, code: 'NOT_FOUND' };
      return c.case_no ? { ok: true } : { status: 403, code: 'FORBIDDEN' };
    case 'officer':
      if (!c) return { status: 404, code: 'NOT_FOUND' };
      return user.dept && visitedDepts(c).has(user.dept) ? { ok: true } : { status: 403, code: 'FORBIDDEN' };
    default: // executive auditor admin
      return { status: 403, code: 'FORBIDDEN' };
  }
}

const deny = (res, r) => sendError(res, r.status, r.code);

// ร่างของ citizen คนนี้ (ของคนอื่น/ไม่มี → null → 404)
function ownDraft(req) {
  const c = db.prepare('SELECT * FROM cases WHERE draft_id = ?').get(String(req.params.id));
  return c && c.applicant_id === req.user.id ? c : null;
}

function contentDisposition(kind, name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------------------------------------
const router = express.Router();
const ALL_ROLES = ['citizen', 'officer', 'head', 'executive', 'auditor', 'admin'];

router.post('/api/drafts/:id/files', requireApi('citizen'), parseUpload, wrap((req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  if (!EDITABLE_STATUSES.includes(c.status)) return sendError(res, 409, 'INVALID_STATE');
  const docKey = req.body && (req.body.docKey || req.body.doc_key);
  const saved = storeFiles(c, req.files, req.user, docKey);
  if (saved.length === 1) return res.status(201).json(saved[0]);
  return res.status(201).json({ ...saved[0], items: saved });
}));

router.get('/api/drafts/:id/files', requireApi('citizen'), (req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  const missing = missingDocs(c);
  return res.json({ items: listFiles(c.id), missing, missingMessage: missing.length ? missingDocsMessage(missing) : null });
});

function deleteFile(res, c, fileId) {
  if (!EDITABLE_STATUSES.includes(c.status)) return sendError(res, 409, 'INVALID_STATE');
  const r = db.prepare('DELETE FROM files WHERE id = ? AND case_id = ?').run(String(fileId), c.id);
  if (!r.changes) return sendError(res, 404, 'NOT_FOUND');
  return res.status(204).end();
}

router.delete('/api/drafts/:id/files/:fileId', requireApi('citizen'), (req, res) => {
  const c = ownDraft(req);
  if (!c) return sendError(res, 404, 'NOT_FOUND');
  return deleteFile(res, c, req.params.fileId);
});

router.delete('/api/files/:fileId', requireApi('citizen'), (req, res) => {
  const f = db.prepare('SELECT case_id FROM files WHERE id = ?').get(String(req.params.fileId));
  const c = f && caseById(f.case_id);
  if (!c || c.applicant_id !== req.user.id) return sendError(res, 404, 'NOT_FOUND');
  return deleteFile(res, c, req.params.fileId);
});

router.get('/api/cases/:caseNo/files', requireApi(...ALL_ROLES), (req, res) => {
  if (!['citizen', 'officer', 'head'].includes(req.user.role)) return sendError(res, 403, 'FORBIDDEN');
  const c = db.prepare('SELECT * FROM cases WHERE case_no = ?').get(String(req.params.caseNo));
  const r = canAccessCase(req.user, c);
  if (!r.ok) return deny(res, r);
  return res.json({ items: listFiles(c.id) });
});

router.get('/api/files/:fileId', requireApi(...ALL_ROLES), (req, res) => {
  if (!['citizen', 'officer', 'head'].includes(req.user.role)) return sendError(res, 403, 'FORBIDDEN');
  const f = db.prepare('SELECT * FROM files WHERE id = ?').get(String(req.params.fileId));
  if (!f) return sendError(res, 404, 'NOT_FOUND');
  const r = canAccessCase(req.user, caseById(f.case_id));
  if (!r.ok) return deny(res, r);
  const download = req.query.download === '1' || req.query.download === 'true';
  res.set('Content-Type', f.mime);
  res.set('Content-Length', String(f.content.length));
  res.set('Content-Disposition', contentDisposition(download ? 'attachment' : 'inline', f.name));
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'private, no-store');
  return res.status(200).end(f.content);
});

module.exports = {
  router,
  MAX_FILE_BYTES,
  MAX_FILES,
  detectType,
  isTooLarge,
  serviceDocs,
  listFiles,
  missingDocs,
  assertDocsComplete,
  parseUpload,
  storeFiles,
  canAccessCase,
  visitedDepts,
};
