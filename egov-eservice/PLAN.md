# PLAN · egov-eservice

**เป้าหมาย:** สร้างเว็บ e-Service กลางตามชุดโจทย์ใน /workspace/egov-brief (อ่าน README.md ก่อน) ต้องทำตาม REQUIREMENTS.md CONTRACT.md TEST-DATA.md DECISIONS.md ครบทุกข้อ (ขัดกันให้ DECISIONS ชนะ) รันด้วย Docker Compose คำสั่งเดียว รองรับ TEST_MODE=1 และ BUG_MODE ตาม BUGS.md และมีชุด Playwright ครบทุก TC ใน TEST-PLAN.md · stack: Node.js 20 + Express + SQLite (DB_PATH) + หน้า HTML ฝั่งเซิร์ฟเวอร์ + Playwright (TypeScript) · ทุกบล็อกโดเมนต้องฝังบั๊ก BUG_MODE ของตัวเองตาม BUGS.md (ปิดเมื่อไม่ตั้ง BUG_MODE) · ไฟล์โจทย์ที่ต้องอ่านของแต่ละบล็อกระบุไว้ท้ายเกณฑ์เสร็จ (อ่าน: …)

วางแผนเมื่อ 2026-11-18T14:50:17+07:00 · โควตา: โควตาจริงจาก team.py quota · ใช้เฉพาะบัญชีที่ team.py check บอกว่าพร้อม · max agents 4 · ใช้เวลาตามแผน **125 นาที** · agent พร้อมกันสูงสุด 4

สายวิกฤต: **B01 → B04 → B06 → B08 → B12 → B14**

## บัญชี

| บัญชี | ฝั่ง | ความพร้อม | ที่มาโควตา | เหลือ 5 ชม. % | เหลือสัปดาห์ % | slot | ใช้ slot สูงสุดในแผน |
|---|---|---|---|---|---|---|---|
| yolo1 | yolo | พร้อม | จริง (ข้อมูล 2026-11-18T14:49) | 96.0 | 94.0 | 4 | 1 |
| yolo2 | yolo | พร้อม | จริง (ข้อมูล 2026-11-18T14:50) | 96.0 | 94.0 | 4 | 1 |
| yolo3 | yolo | พร้อม | จริง (ข้อมูล 2026-11-18T14:50) | 96.0 | 94.0 | 4 | 1 |
| yolo4 | yolo | พร้อม | จริง (ข้อมูล 2026-11-18T14:50) | 96.0 | 94.0 | 4 | 1 |

## บล็อก

| บล็อก | ชื่อ | สกิล | ขนาด | d → รุ่น/effort | rank | บัญชี (บทบาท) | นาที เริ่ม–จบ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|
| B01 | โครงโปรเจกต์ + compose + DB + test hook | yolo | L | 4 → opus/xhigh | 15.0 | yolo1 (ผู้ทำ) | 0.0–25.0 | app/docker-compose.yml |
| B02 | ข้อมูล seed + วันหยุด | yolo | M | 2 → sonnet/medium | 4.5 | yolo2 (ผู้ทำ) | 37.5–50.0 | app/server/seed.js |
| B03 | ยืนยันตัวตน + ลงทะเบียน + RBAC | yolo | M | 3 → opus/high | 10.5 | yolo4 (ผู้ทำ) | 25.0–37.5 | app/server/routes/auth.js |
| B04 | แคตตาล็อก + ค่าธรรมเนียม + ร่าง | yolo | M | 3 → opus/high | 12.0 | yolo3 (ผู้ทำ) | 25.0–37.5 | app/server/domain/fees.js |
| B05 | ไฟล์แนบ + เอกสารบังคับ | yolo | M | 3 → opus/high | 7.5 | yolo2 (ผู้ทำ) | 25.0–37.5 | app/server/routes/files.js |
| B06 | ชำระเงิน QR + เลขคำขอ | yolo | M | 3 → opus/high | 10.5 | yolo3 (ผู้ทำ) | 37.5–50.0 | app/server/routes/payments.js |
| B07 | SLA วันทำการ + ระดับเตือน + แจ้งเตือน | yolo | M | 4 → opus/xhigh | 10.5 | yolo1 (ผู้ทำ) | 25.0–37.5 | app/server/domain/sla.js |
| B08 | งานเจ้าหน้าที่ + เอกสารดิจิทัล + PDPA | yolo | L | 4 → opus/xhigh | 9.0 | yolo3 (ผู้ทำ) | 50.0–75.0 | app/server/routes/workflow.js |
| B09 | Dashboard + รายงาน + ส่งออก | yolo | M | 4 → opus/xhigh | 7.5 | yolo4 (ผู้ทำ) | 37.5–50.0 | app/server/routes/dashboard.js |
| B10 | Audit Trail + ผู้ดูแลระบบ | yolo | M | 3 → opus/high | 7.5 | yolo1 (ผู้ทำ) | 37.5–50.0 | app/server/routes/audit-admin.js |
| B11 | หน้าเว็บประชาชน | yolo | L | 3 → opus/high | 6.0 | yolo4 (ผู้ทำ) | 50.0–75.0 | app/web/citizen.js |
| B12 | หน้าเว็บเจ้าหน้าที่ หัวหน้า ผู้บริหาร ผู้ตรวจ ผู้ดูแล | yolo | L | 3 → opus/high | 6.0 | yolo1 (ผู้ทำ) | 75.0–100.0 | app/web/staff.js |
| B13 | ชุด Playwright 51 TC จาก TEST-PLAN | yolo | L | 3 → opus/high | 6.0 | yolo2 (ผู้ทำ) | 0.0–25.0 | app/e2e/playwright.config.ts |
| B14 | รวมระบบ + Playwright เต็ม + BUG_MODE ทีละตัว | yolo | L | 4 → opus/xhigh | 3.0 | yolo2 (ผู้ทำ) | 100.0–125.0 | app/REPORT-TEST.md |

## เหตุผล KC-QUEST ทุกบล็อก

คะแนน = 0.40·U + 0.20·F + 0.15·R + 0.15·V − 0.10·L (×100) · กรองก่อนว่าโควตาพอปิดงาน (capacity) · เลือกสูงสุดแล้วจองทันที

- **B01** (yolo, L)
  - ผู้ทำ → **yolo1**: KC-QUEST 33.4 (urgency=0.125 fit=0.01 session=0.882 speed=1.0 load=0.0) · ประเมิน 3.00M tok ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo2 33.4 · ตัวเลือกอื่น yolo2 33.4, yolo3 33.4
- **B02** (yolo, M)
  - ผู้ทำ → **yolo2**: KC-QUEST 21.7 (urgency=0.125 fit=0.005 session=0.804 speed=0.3 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo3 19.7 · ตัวเลือกอื่น yolo3 19.7, yolo4 19.7
- **B03** (yolo, M)
  - ผู้ทำ → **yolo4**: KC-QUEST 29.4 (urgency=0.125 fit=0.005 session=0.921 speed=0.7 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo1 28.2 · ตัวเลือกอื่น yolo1 28.2, yolo2 28.2
- **B04** (yolo, M)
  - ผู้ทำ → **yolo3**: KC-QUEST 30.9 (urgency=0.125 fit=0.005 session=0.921 speed=0.8 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo4 30.9 · ตัวเลือกอื่น yolo4 30.9, yolo1 29.7
- **B05** (yolo, M)
  - ผู้ทำ → **yolo2**: KC-QUEST 25.2 (urgency=0.125 fit=0.005 session=0.843 speed=0.5 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo3 23.3 · ตัวเลือกอื่น yolo3 23.3, yolo4 23.3
- **B06** (yolo, M)
  - ผู้ทำ → **yolo3**: KC-QUEST 28.8 (urgency=0.125 fit=0.005 session=0.882 speed=0.7 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo4 28.8 · ตัวเลือกอื่น yolo4 28.8, yolo1 27.7
- **B07** (yolo, M)
  - ผู้ทำ → **yolo1**: KC-QUEST 28.2 (urgency=0.125 fit=0.005 session=0.843 speed=0.7 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 28.2 · ตัวเลือกอื่น yolo2 28.2, yolo3 26.3
- **B08** (yolo, L)
  - ผู้ทำ → **yolo3**: KC-QUEST 26.3 (urgency=0.125 fit=0.01 session=0.804 speed=0.6 load=0.0) · ประเมิน 3.00M tok ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo4 26.3 · ตัวเลือกอื่น yolo4 26.3, yolo1 25.1
- **B09** (yolo, M)
  - ผู้ทำ → **yolo4**: KC-QUEST 25.8 (urgency=0.125 fit=0.005 session=0.882 speed=0.5 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo1 24.7 · ตัวเลือกอื่น yolo1 24.7, yolo2 24.7
- **B10** (yolo, M)
  - ผู้ทำ → **yolo1**: KC-QUEST 24.7 (urgency=0.125 fit=0.005 session=0.804 speed=0.5 load=0.0) · ประเมิน 1.50M tok ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 24.7 · ตัวเลือกอื่น yolo2 24.7, yolo3 22.7
- **B11** (yolo, L)
  - ผู้ทำ → **yolo4**: KC-QUEST 23.3 (urgency=0.125 fit=0.01 session=0.804 speed=0.4 load=0.0) · ประเมิน 3.00M tok ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo1 22.1 · ตัวเลือกอื่น yolo1 22.1, yolo2 22.1
- **B12** (yolo, L)
  - ผู้ทำ → **yolo1**: KC-QUEST 22.1 (urgency=0.125 fit=0.011 session=0.726 speed=0.4 load=0.0) · ประเมิน 3.00M tok ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo2 22.1 · ตัวเลือกอื่น yolo2 22.1, yolo3 22.1
- **B13** (yolo, L)
  - ผู้ทำ → **yolo2**: KC-QUEST 24.4 (urgency=0.125 fit=0.01 session=0.882 speed=0.4 load=0.0) · ประเมิน 3.00M tok ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo3 24.4 · ตัวเลือกอื่น yolo3 24.4, yolo4 24.4
- **B14** (yolo, L)
  - ผู้ทำ → **yolo2**: KC-QUEST 19.1 (urgency=0.125 fit=0.011 session=0.726 speed=0.2 load=0.0) · ประเมิน 3.00M tok ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo3 19.1 · ตัวเลือกอื่น yolo3 19.1, yolo4 19.1

## ลำดับการเริ่ม

- นาที 0.0: B01, B13
- นาที 25.0: B04, B03, B07, B05
- นาที 37.5: B06, B09, B10, B02
- นาที 50.0: B08, B11
- นาที 75.0: B12
- นาที 100.0: B14

## ภาพ

![](gantt-plan.png)
![](dag.png)

ตัวปรับเวลา k ต่อสกิล (จาก calib.json): {}
