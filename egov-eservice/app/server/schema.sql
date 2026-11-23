-- schema ของ e-Service กลาง (B01) · SQLite · ไฟล์ที่ DB_PATH
-- กติกา:
--   * เวลาทุกคอลัมน์ *_at / time เป็น TEXT ISO 'YYYY-MM-DDTHH:mm:ss+07:00' (จาก clock + time.toIso) → เรียง/เทียบด้วยสตริงได้
--   * วันที่ล้วนเป็น 'YYYY-MM-DD' (เวลาไทย)
--   * เงินเป็น INTEGER บาท
--   * เลขบัตร/เบอร์โทร เก็บเข้ารหัสเท่านั้น (lib/pii.js) · ห้ามมีคอลัมน์ plaintext
--   * POST /api/test/reset ลบทุกตาราง สร้างใหม่จากไฟล์นี้ (+ server/schema-ext/*.sql) แล้ว seed
--   * บล็อกอื่นห้ามแก้ไฟล์นี้ · ถ้าต้องการตาราง/ดัชนีเพิ่ม ให้สร้างไฟล์ใหม่ใน server/schema-ext/<ชื่อบล็อก>.sql (CREATE ... IF NOT EXISTS)

-- ค่าระบบ (เช่น schema_hash)
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- ผู้ใช้ทุกบทบาท (ประชาชน + เจ้าหน้าที่) ------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT UNIQUE,                 -- เจ้าหน้าที่: 'off.reg1' · ประชาชน: NULL
  password_hash TEXT,                        -- เจ้าหน้าที่ (scrypt) · ประชาชน: NULL
  role          TEXT NOT NULL CHECK (role IN ('citizen','officer','head','executive','auditor','admin')),
  dept          TEXT NOT NULL DEFAULT '' CHECK (dept IN ('','registry','works')),
  name          TEXT NOT NULL,               -- ชื่อแสดง: ประชาชน 'สมชาย ใจดี' · เจ้าหน้าที่ 'เจ้าหน้าที่ทะเบียน 1'
  id_no_enc     TEXT,                        -- เลขบัตรเข้ารหัส (pii.encrypt)
  id_no_hash    TEXT UNIQUE,                 -- blind index (pii.blindIndex) ใช้ค้นตอนล็อกอิน ThaiD
  id_masked     TEXT,                        -- 'X-XXXX-XXXXX-45-6' (pii.maskId)
  mobile_enc    TEXT,                        -- เบอร์โทรเข้ารหัส
  email         TEXT NOT NULL DEFAULT '',
  registered    INTEGER NOT NULL DEFAULT 0,  -- ประชาชนลงทะเบียนแล้ว (1) / ยัง (0) · เจ้าหน้าที่ = 1
  consent_at    TEXT,                        -- เวลายินยอม PDPA
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_role_dept ON users(role, dept);

-- session (cookie 'sid' HttpOnly) · บทบาท/แผนกถูก snapshot ตอนล็อกอิน (เปลี่ยนบทบาทมีผลครั้งถัดไป)
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,               -- token สุ่ม
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  dept       TEXT NOT NULL DEFAULT '',
  scope      TEXT NOT NULL DEFAULT 'full' CHECK (scope IN ('full','register')), -- 'register' = ใช้ได้เฉพาะ /register
  data       TEXT NOT NULL DEFAULT '{}',     -- JSON อื่น ๆ
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- ตัวนับ OTP ผิด / การล็อก ต่อเลขบัตร (BR-02) · คีย์เป็น blind index ไม่ใช่เลขบัตร
CREATE TABLE IF NOT EXISTS otp_state (
  id_no_hash   TEXT PRIMARY KEY,
  fail_count   INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,                         -- ISO · ล็อกถึงเวลานี้ (ไม่รวม)
  pending      INTEGER NOT NULL DEFAULT 0,   -- เริ่ม OTP แล้ว (thaid/start)
  updated_at   TEXT
);

-- แคตตาล็อกบริการ (admin แก้ fee/sla ได้ · BR-28) ------------------------------------
CREATE TABLE IF NOT EXISTS services (
  id          TEXT PRIMARY KEY,              -- 'SV-01'
  name        TEXT NOT NULL,                 -- 'ขอหนังสือรับรอง'
  fee         INTEGER NOT NULL,              -- SV-01: ต่อฉบับ (20) · SV-02: คงที่ (500) · SV-03: feeBase (1000)
  fee_per_sqm INTEGER,                       -- SV-03: 10 · อื่น NULL
  sla_days    INTEGER NOT NULL,              -- 3 / 10 / 15
  route       TEXT NOT NULL,                 -- JSON ขั้นตอน เช่น '["registry","works","head"]'
  sort        INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT
);

-- เอกสารที่บริการต้องการ (CONTRACT §4.3)
CREATE TABLE IF NOT EXISTS service_docs (
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  doc_key    TEXT NOT NULL,                  -- 'id-card' 'map' 'site-photo' 'plan' 'deed'
  name       TEXT NOT NULL,                  -- 'บัตรประชาชน' ...
  required   INTEGER NOT NULL DEFAULT 1,
  pdf_only   INTEGER NOT NULL DEFAULT 0,
  sort       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (service_id, doc_key)
);

-- วันหยุด (DECISIONS §0) · วันซ้ำห้าม (PK)
CREATE TABLE IF NOT EXISTS holidays (
  date       TEXT PRIMARY KEY,               -- '2026-12-07'
  name       TEXT NOT NULL,
  created_at TEXT
);

-- ร่าง/คำขอ (ตารางเดียว: ร่างมี draft_id ยังไม่มี case_no · ชำระสำเร็จได้ case_no) ---------
CREATE TABLE IF NOT EXISTS cases (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id       TEXT UNIQUE,                -- 'DR-0001' (ร่าง/รอชำระ · คำขอ seed ที่มีเลขแล้วเป็น NULL ได้)
  case_no        TEXT UNIQUE,                -- 'EG-2569-000025' · ร่างเป็น NULL (BR-09)
  service_id     TEXT NOT NULL REFERENCES services(id),
  applicant_id   INTEGER NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL CHECK (status IN ('DRAFT','PENDING_PAYMENT','SUBMITTED','IN_REVIEW','NEED_FIX',
                                                 'PENDING_APPROVAL','APPROVED','COMPLETED','REJECTED','CANCELLED')),
  qty            INTEGER,                    -- SV-01 จำนวนฉบับ
  area_sqm       INTEGER,                    -- SV-03 พื้นที่ ตร.ม.
  fee            INTEGER NOT NULL,           -- ค่าธรรมเนียม (บาท) · ล็อกเมื่อเข้า PENDING_PAYMENT (BR-11)
  fee_locked_at  TEXT,                       -- เวลาเข้า PENDING_PAYMENT
  step           INTEGER,                    -- SV-03: 1 ทะเบียน · 2 โยธา · 3 หัวหน้า · อื่น NULL
  dept           TEXT,                       -- แผนกที่ถือเรื่องตอนนี้ 'registry'/'works' · ขั้นหัวหน้า/ปิด → NULL
  owner_id       INTEGER REFERENCES users(id), -- ผู้ถือเรื่อง (เจ้าหน้าที่) · ไม่มีผู้รับ → NULL
  issuer_id      INTEGER REFERENCES users(id), -- ผู้ออกเอกสาร (A-27: เจ้าหน้าที่ทะเบียนที่รับเรื่องขั้นแรก)
  return_count   INTEGER NOT NULL DEFAULT 0,
  paid_at        TEXT,                       -- เวลาชำระสำเร็จ
  receipt_no     TEXT UNIQUE,                -- 'RC-2569-000025'
  due_at         TEXT,                       -- กำหนดเสร็จ (คำนวณครั้งเดียวตอนชำระ · ขยายเมื่อส่งแก้ BR-13)
  returned_at    TEXT,                       -- เวลาตีกลับครั้งล่าสุด (NEED_FIX)
  fix_deadline   TEXT,                       -- returned_at + 168 ชม. (BR-20)
  approved_at    TEXT,
  approved_by    INTEGER REFERENCES users(id),
  closed_at      TEXT,                       -- COMPLETED/REJECTED (ใช้คิด "ทันกำหนด" BR-25)
  cancelled_at   TEXT,
  cancel_reason  TEXT,                       -- 'CITIZEN' | 'AUTO_FIX_EXPIRED' (A-46)
  reject_reason  TEXT,
  version        INTEGER NOT NULL DEFAULT 0, -- เพิ่มทุกครั้งที่เปลี่ยนสถานะ (กันชนพร้อมกัน: UPDATE ... WHERE version = ?)
  created_at     TEXT NOT NULL,
  updated_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_cases_applicant ON cases(applicant_id);
CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status);
CREATE INDEX IF NOT EXISTS idx_cases_owner ON cases(owner_id);
CREATE INDEX IF NOT EXISTS idx_cases_due ON cases(due_at, case_no);

-- ประวัติการตีกลับ/ส่งแก้ (BR-13 BR-19 BR-20 · TEST-DATA 4.4)
CREATE TABLE IF NOT EXISTS case_returns (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id        INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,           -- ครั้งที่ 1, 2 (B12 อาจมี 3)
  returned_at    TEXT NOT NULL,
  returned_by    INTEGER REFERENCES users(id),
  reason         TEXT NOT NULL,
  resubmitted_at TEXT,                       -- NULL = ยังไม่ส่งแก้
  paused_days    INTEGER,                    -- วันทำการใน (ตีกลับ, ส่งแก้]
  UNIQUE (case_id, seq)
);

-- ไทม์ไลน์ของคำขอ (CONTRACT §2.6 case-timeline · timeline-item data-iso)
CREATE TABLE IF NOT EXISTS case_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id     INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  at          TEXT NOT NULL,
  event       TEXT NOT NULL,                 -- CREATED PAID CLAIM RETURN RESUBMIT FORWARD APPROVE REJECT ISSUE CANCEL AUTO_CANCEL ...
  from_status TEXT,
  to_status   TEXT,
  actor_id    INTEGER REFERENCES users(id),
  actor_name  TEXT,                          -- ชื่อแสดง ณ เวลานั้น
  step        INTEGER,
  dept        TEXT,
  note        TEXT
);
CREATE INDEX IF NOT EXISTS idx_case_events_case ON case_events(case_id, at, id);

-- ไฟล์แนบ (เก็บเนื้อไฟล์ใน DB · reset ล้างพร้อมกัน) · BR-06..08 BR-29
CREATE TABLE IF NOT EXISTS files (
  id          TEXT PRIMARY KEY,              -- เช่น 'FL-000001'
  case_id     INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  doc_key     TEXT NOT NULL,
  name        TEXT NOT NULL,                 -- ชื่อไฟล์เดิม
  mime        TEXT NOT NULL,                 -- ตามชนิดจริงจาก magic bytes
  size        INTEGER NOT NULL,
  content     BLOB NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_case ON files(case_id, doc_key);

-- รายการชำระ / QR (BR-09..11) ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  ref           TEXT PRIMARY KEY,            -- 'PP-0001'
  case_id       INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  amount        INTEGER NOT NULL,            -- ยอดที่ล็อกไว้
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID','EXPIRED','VOID')),
  qr_created_at TEXT NOT NULL,
  qr_expires_at TEXT NOT NULL,               -- created + 15:00 นาที
  paid_at       TEXT,
  paid_amount   INTEGER,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_case ON payments(case_id);

-- เลขลำดับ (เลขคำขอ/ใบเสร็จ/เอกสาร ต่อปี พ.ศ. · ร่าง · ref ชำระ · ไฟล์) ใช้ผ่าน db.nextSeq()
--   'case:2569' 'receipt:2569' 'doc:2569' 'draft' 'payment' 'file'
CREATE TABLE IF NOT EXISTS counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

-- เอกสารดิจิทัล (BR-23) · ลายเซ็น = HMAC-SHA256(docNo|caseNo|applicant|serviceId|issuedAt|validUntil|signer)
CREATE TABLE IF NOT EXISTS documents (
  doc_no         TEXT PRIMARY KEY,           -- 'DOC-2569-000001'
  case_id        INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  case_no        TEXT NOT NULL,
  verify_code    TEXT NOT NULL UNIQUE,       -- 8 ตัว [A-Z0-9]
  applicant_name TEXT NOT NULL,              -- ชื่อเต็ม (หน้า verify แสดงแบบปิดบัง)
  service_id     TEXT NOT NULL,
  issued_at      TEXT NOT NULL,              -- ISO
  valid_until    TEXT NOT NULL,              -- 'YYYY-MM-DD' วันสุดท้ายที่ใช้ได้
  signer         TEXT NOT NULL,              -- ชื่อผู้ลงนาม
  signer_id      INTEGER REFERENCES users(id),
  signature      TEXT NOT NULL               -- hex
);

-- แจ้งเตือนกระดิ่ง (BR-15) · 1 ครั้งต่อระดับต่อคำขอต่อคน (UNIQUE) → ใช้ INSERT OR IGNORE
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id    INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  case_no    TEXT NOT NULL,
  level      TEXT NOT NULL CHECK (level IN ('near','overdue')),
  text       TEXT NOT NULL,                  -- 'คำขอ EG-2569-000024 ใกล้ครบกำหนด'
  created_at TEXT NOT NULL,
  read_at    TEXT,
  UNIQUE (user_id, case_id, level)
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id);

-- Audit Trail (BR-27) · เพิ่มได้อย่างเดียว (trigger ห้าม UPDATE/DELETE) · เขียนผ่าน lib/audit.js
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  time        TEXT NOT NULL,                 -- ISO +07:00 จาก clock
  username    TEXT,
  role        TEXT,
  event       TEXT NOT NULL CHECK (event IN ('STAFF_LOGIN','CLAIM','RETURN','FORWARD','APPROVE','REJECT',
                                             'ISSUE','UNMASK','EXPORT','ADMIN_CHANGE')),
  case_no     TEXT,
  from_status TEXT,
  to_status   TEXT,
  detail      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(time);
CREATE INDEX IF NOT EXISTS idx_audit_event ON audit_log(event);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(username);
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
