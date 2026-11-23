# REPORT-TEST · e-Service กลาง (เทศบาลนครตัวอย่าง · หน่วยงานสมมติ)

บล็อก B14 (รวมระบบ + Playwright เต็ม + BUG_MODE) · รันเมื่อ 2026-11-19 · อ้างอิง `egov-brief/BUGS.md` §3–§5, `TEST-PLAN.md`, `DECISIONS.md` §15–§18

## สรุป

| เกณฑ์ | ผล |
|---|---|
| `TEST_MODE=1` ไม่ตั้ง `BUG_MODE` (docker compose) | **51/51 passed** สองรอบติดกันโดยไม่ restart (BUGS §3 ข้อ 1–2) |
| `BUG_MODE=B01..B12` ทีละตัว | **12/12 ✅** TC ที่ต้องล้มล้มครบทุกตัว ที่เหลือผ่าน · TC ที่ล้มเพิ่มจากคอลัมน์ "ต้องล้ม" มีแค่ผลข้างเคียงที่ยอมรับได้ (B03, B10 ดูหมายเหตุ) |
| `BUG_MODE=B03,B07` | 6 failed = B03 (5) ∪ B07 (1) ✅ |
| `BUG_MODE=B01,B05,B09` | 3 failed = B01 ∪ B05 ∪ B09 ✅ |
| ปิดบั๊กทั้งหมดอีกครั้ง (docker compose) | **51/51 passed** ✅ (BUGS §3 ข้อ 6) |
| ข้อความที่ล้ม | ทุกตัวบอกค่าคาดหวังกับค่าจริง (เช่น `Expected "฿1,010" Received "฿1,000"`) ไม่มีตัวไหนล้มเพราะ timeout หรือหา element ไม่เจอ (BUGS §3 ข้อ 4) |

ผล matrix ได้ตรงกันสองที่ คือ (ก) image `egov-eservice:local` ที่ build จาก `docker compose build` (Node 20) และ (ข) `node server/index.js` บนเครื่อง (Node 22) ทุกรอบได้ชุด TC ที่ล้มเหมือนกันทุกตัว

## 1. วิธีรัน

```bash
# เว็บ (คำสั่งเดียว)
TEST_MODE=1 docker compose up --build -d                       # ปกติ
TEST_MODE=1 BUG_MODE=B03,B07 docker compose up -d --force-recreate

# ชุด Playwright (51 TC · workers=1)
cd e2e
BASE_URL=http://127.0.0.1:3000 DB_PATH=../data/app.db \
NO_TEST_MODE_URL=http://127.0.0.1:3990 \
npx playwright test
```

- `NO_TEST_MODE_URL` ชี้ไปที่ container อีกตัวที่ไม่ตั้ง `TEST_MODE` (`docker run -p 3990:3000 egov-eservice:local`) เพื่อให้ TC-NFR-03 ข้อ "ปิด hook" ทำงาน ไม่ถูกข้าม (`/api/test/reset` → 404)
- **เครื่องนี้:** `@playwright/test` 1.65.1 ต้องใช้ `chromium_headless_shell-1255` แต่ `/ms-playwright` มีแค่ build 1247 จึงรันผ่าน config ครอบ `e2e/bugmode-results/pw.config.ts` ที่ตั้ง `launchOptions.executablePath` ไปที่ 1247 (`-c <config>`) · เครื่องที่ติดตั้งครบให้รัน `npx playwright install chromium` แล้วใช้ `playwright.config.ts` เดิมได้เลย
- matrix BUG_MODE รันขนานกันได้ เพราะแต่ละตัวใช้ container แยก มีพอร์ตและโฟลเดอร์ DB ของตัวเอง (`e2e/bugmode-results/drun.sh`) · ส่วนชุด Playwright ภายในแต่ละตัวยังรันทีละ TC (workers=1)
- หลักฐานรายรอบ (สรุปผ่าน/ล้ม + ข้อความ assert) อยู่ที่ `e2e/bugmode-results/*.txt`

## 2. ตารางบันทึกผล (BUGS.md §4)

| บั๊ก | TC ที่คาดว่าล้ม (จากตาราง 2) | TC ที่ล้มจริง | TC ล้มเกินที่คาด | TC ที่ควรล้มแต่ผ่าน | ผล |
|---|---|---|---|---|---|
| (ปกติ) | – | – | – | – | **51/51 passed** (×2 ติดกัน + ×1 หลังปิดบั๊ก) ✅ |
| B01 | TC-FEE-01 | TC-FEE-01: `fee-total` expected `฿1,010` received `฿1,000` (พื้นที่ 101) | – | – | 50 passed · 1 failed ✅ |
| B02 | TC-UPLOAD-01 | TC-UPLOAD-01: `size-5242880.pdf ต้องรับ` → `file-item` expected 1 received 0 | – | – | 50 passed · 1 failed ✅ |
| B03 | TC-SLA-01 · TC-SLA-02 (อาจล้มด้วย TC-SLA-03 · TC-RBAC-04) | TC-SLA-01: แถว c `dueAt` expected `2026-12-08T16:30` received `2026-12-07T16:30` · TC-SLA-02: expected `2026-12-08T16:30` received `2026-12-07T16:30` · TC-SLA-03 (อาจล้ม): `…000016` @ ศ.4 ธ.ค. 09:00 `sla-level` expected `ใกล้ครบกำหนด` received `ปกติ` · TC-RBAC-04 (อาจล้ม): `…000033` `dueAt` expected `2026-12-08T16:30` received `2026-12-04T16:30` | TC-NOTI-02: `off.reg2` ขาด `EG-2569-000016\|near` (ผลข้างเคียงที่ยอมรับ ดู §3.1) | – | 46 passed · 5 failed ✅ |
| B04 | TC-SLA-02 | TC-SLA-02: หยุดนับ 1 วันทำการ `dueAt` expected `2026-12-08T16:30` received `2026-12-04T16:30` | – | – | 50 passed · 1 failed ✅ |
| B05 | TC-PAY-01 | TC-PAY-01: pay `PP-0001` ที่อายุ 15:00 พอดี expected HTTP 410 received 200 `{"status":"PAID","caseNo":"EG-2569-000031"…}` | – | – | 50 passed · 1 failed ✅ |
| B06 | TC-RBAC-01 | TC-RBAC-01: สมหญิงเปิด `/citizen/cases/EG-2569-000005` expected HTTP 404 received 200 | – | – | 50 passed · 1 failed ✅ |
| B07 | TC-RBAC-02 | TC-RBAC-02: `off.reg2` `POST /api/cases/EG-2569-000014/approve` expected 403 received 200 `APPROVED` | – | – | 50 passed · 1 failed ✅ |
| B08 | TC-QUEUE-02 (ส่วน 3 ต่อกัน ล้มแน่นอน) | TC-QUEUE-02: claim พร้อมกัน 2 หน้า expected `[200,409]` received `[200,200]` | – | – | 50 passed · 1 failed ✅ (ดู §3.2) |
| B09 | TC-PDPA-02 | TC-PDPA-02: `GET /api/officer/queue?filter=all` พบเลข 13 หลัก `1101700123456` (expected ไม่พบ) | – | – | 50 passed · 1 failed ✅ |
| B10 | TC-DASH-02 (อาจล้มด้วย TC-DASH-01 · TC-DASH-03) | TC-DASH-02: พ.ย. `kpi-ontime-pct` expected `85.7%` received `23.1%` · TC-DASH-01 (อาจล้ม): ธ.ค. expected `–` received `0.0%` · TC-DASH-03 (อาจล้ม): พ.ย. expected `85.7%` received `23.1%` | – | – | 48 passed · 3 failed ✅ |
| B11 | TC-PDPA-03 · TC-AUDIT-01 | TC-PDPA-03: `/audit` กรอง `UNMASK` `audit-count` expected `1` received `0` · TC-AUDIT-01: `audit-count` expected `16` received `15` | – | – | 49 passed · 2 failed ✅ |
| B12 | TC-WORKFLOW-04 | TC-WORKFLOW-04: `…000023` ตีกลับครบ 2 ครั้ง `return-btn` expected 0 received 1 | – | – | 50 passed · 1 failed ✅ |

### ลองรวม (BUGS §3 ข้อ 5)

| BUG_MODE | ล้มจริง | union ที่คาด | ผล |
|---|---|---|---|
| `B03,B07` | TC-NOTI-02 · TC-RBAC-02 · TC-RBAC-04 · TC-SLA-01 · TC-SLA-02 · TC-SLA-03 (45 passed · 6 failed) | B03 {NOTI-02, RBAC-04, SLA-01, SLA-02, SLA-03} ∪ B07 {RBAC-02} = 6 | ✅ เท่า union (รันทั้งผ่าน `docker compose` และ `docker run` ได้ผลเหมือนกัน) |
| `B01,B05,B09` | TC-FEE-01 · TC-PAY-01 · TC-PDPA-02 (48 passed · 3 failed) | {FEE-01} ∪ {PAY-01} ∪ {PDPA-02} = 3 | ✅ เท่า union |

## 3. Triage (BUGS.md §5)

### 3.1 B03 ทำให้ TC-NOTI-02 ล้มด้วย ยอมรับเป็นผลข้างเคียง ไม่ต้องแก้

- **อาการ:** TC-NOTI-02 ส่วน B (ส. 5 ธ.ค. 10:00) `off.reg2` ไม่มี `EG-2569-000016|near` (expected 10 รายการ received 9)
- **สาเหตุ:** `…000016` มีกำหนด อ. 8 ธ.ค. 16:30 และ จ. 7 ธ.ค. เป็นวันหยุดในตาราง ถ้านับถูก วันคงเหลือ = 1 จะได้ระดับ `near` แต่เมื่อเปิด B03 วันที่ 7 ถูกนับเป็นวันทำการ วันคงเหลือจึงเป็น 2 ได้ระดับ `normal` และไม่เกิดแจ้งเตือน นี่คือกลไกเดียวกับที่ BUGS.md ระบุไว้สำหรับ TC-SLA-03 ส่วน B (`…000016` ได้ `ปกติ` แทน `ใกล้ครบกำหนด`)
- **ทำไมยอมรับ:** DECISIONS §18 แถว "B03 กระทบอะไร" (ใช้แทนเมื่อขัดกับเอกสารอื่น) ระบุว่า *"ฟังก์ชันวันทำการตัวเดียวใช้ทั้งกำหนดเสร็จและวันคงเหลือ → TC ที่ใช้วันคงเหลือข้ามวันหยุดล้มด้วยได้"* และ TC-NOTI-02 ส่วน B ก็ใช้วันคงเหลือข้ามวันหยุด 7 ธ.ค. ตรงตามนั้น บั๊กยังไม่รั่วไปจุดอื่น เพราะระดับของคำขออื่นในชุดเดียวกัน (overdue ทั้ง 9 รายการ) ยังตรงทุกตัว
- **ข้อเสนอถึงผู้ดูแลโจทย์:** เพิ่ม TC-NOTI-02 ในคอลัมน์ "TC ที่อาจล้มด้วย" ของ B03 ใน BUGS.md §2 และ §4

### 3.2 B08 แก้ test ที่ล้มแบบ "หา element ไม่เจอ" แล้ว

- **อาการเดิม:** TC-QUEUE-02 ล้มจริงเมื่อเปิด B08 แต่ข้อความคือ `getByTestId('action-error')` → `element(s) not found` ซึ่งเป็นอาการ "test เปราะ" ตาม BUGS §5 (สาเหตุคือทั้งสองหน้าได้ 200 จึงไม่มีหน้าไหนแสดง `action-error`)
- **แก้ที่ test** (`e2e/tests/queue.spec.ts` ส่วน 1): ตอนกด `claim-btn` สองหน้าพร้อมกัน ให้รอ response `POST /api/officer/cases/EG-2569-000028/claim` ของทั้งสองหน้าก่อน แล้วตรวจว่า HTTP เรียงแล้ว = `[200, 409]` จากนั้นจึงตรวจ `action-error` และ owner ตามเดิม ตอนนี้จึงล้มด้วย `expected [200,409] received [200,200]` ส่วนที่เหลือของ TC ไม่ได้แก้ และตัวเว็บก็ไม่ได้แก้
- **ตรวจซ้ำหลังแก้:** ปกติ 51/51 (local ×1, docker compose ×3) · B08 ล้มเฉพาะ TC-QUEUE-02 ทั้ง local และ docker
- **ส่วน 3 แบบต่อกัน (ล้มแน่นอน):** ยิง API ตรงกับเว็บ `BUG_MODE=B08` แล้ว `off.reg1` claim `…000029` → 200 owner `off.reg1` จากนั้น `off.reg2` claim → **200** owner กลายเป็น `off.reg2` (ที่ถูกคือ 409 `ALREADY_CLAIMED`) ตรงกับ BUGS.md ทุกอย่าง · ใน Playwright TC จะหยุดที่ส่วน 1 ก่อน เพราะ B08 ข้ามการตรวจผู้ถือทั้งหมด ส่วน 1 จึงล้มทุกครั้งโดยไม่พึ่ง race (หลังแก้ test รัน 2 รอบ คือ local กับ docker ได้ `[200,200]` ทั้งสองรอบ)

### 3.3 ข้ออื่น

| ตรวจ | ผล |
|---|---|
| TC ที่ควรล้มแต่ผ่าน (ผ่านหลอก) | ไม่มี ทั้ง 12 บั๊ก |
| บั๊กอยู่ฝั่งเซิร์ฟเวอร์ (BUGS §1 ข้อ 4) | ใช่ทุกตัว ตรวจด้วย `bug('Bxx')` ใน `server/domain/fees.js` (B01), `routes/files.js` (B02), `domain/sla.js` + `routes/payments.js` (B03), `domain/sla.js` (B04), `routes/payments.js` (B05), `routes/auth.js` (B06), `routes/workflow.js` (B07 B08 B09 B12), `routes/dashboard.js` (B10), `routes/audit-admin.js` (B11) · B07 B08 B09 ล้มจากการยิง API ตรง |
| parse `BUG_MODE` | log ตอนเริ่มเว็บแสดงค่าที่ parse ได้ทุกรอบ เช่น `BUG_MODE=B03,B07` และ `BUG_MODE=(none)` |
| flaky | ไม่พบ · TC ชุดเดียวกันล้มเหมือนกันทุกรอบ (local / docker run / docker compose) |
| reset ทำให้ผลซ้ำได้ | รันติดกัน 2 รอบโดยไม่ restart ได้ 51/51 ทั้งสองรอบ ทั้ง local และ docker compose |

## 4. ไฟล์ที่ B14 แก้หรือเพิ่ม

| ไฟล์ | อะไร |
|---|---|
| `REPORT-TEST.md` | รายงานนี้ |
| `e2e/tests/queue.spec.ts` | TC-QUEUE-02 ส่วน 1: ตรวจ HTTP ของ claim ที่ยิงพร้อมกันก่อนดู `action-error` (§3.2) |
| `e2e/bugmode-results/` | หลักฐานรายรอบ (`*.txt`) + สคริปต์ที่ใช้รัน (`pw.config.ts` ตั้ง executablePath, `run.sh` เว็บ local, `drun.sh` container จาก image ของ compose, `summarize.js` / `detail.js` อ่าน JSON report) · สคริปต์ยังเขียนผลลง `/tmp/b14` ถ้าจะรันซ้ำบนเครื่องอื่นให้แก้ path ก่อน |

ไม่ได้แก้โค้ดเว็บ (server/, web/) เพราะเว็บผ่านครบ และบั๊กทั้ง 12 ตัวทำงานถูกจุดอยู่แล้ว
