# BUG-HUNT · egov-eservice · BUG_MODE B01–B12

> รันวันที่ 19 พ.ย. 2569 · เว็บจาก `./week2/egov-eservice/app` เปิดด้วย `TEST_MODE=1 BUG_MODE=Bxx docker compose up -d --force-recreate` ทีละตัว · ชุด Playwright เต็ม 51 TC (`app/e2e`) รอบละครั้ง · log ตอนเริ่มเว็บยืนยัน `BUG_MODE` ถูกต้องทุกรอบ
> รูปแบบตาราง: `egov-brief/BUGS.md` ข้อ 4 · ข้อที่ BUGS.md ระบุว่า "อาจล้มด้วย" ไม่นับเป็นผิด

## 1. ตารางบันทึกผล

| บั๊ก | TC ที่คาดว่าล้ม (จากตาราง 2) | TC ที่ล้มจริง | TC ล้มเกินที่คาด | TC ที่ควรล้มแต่ผ่าน | ผล |
|---|---|---|---|---|---|
| (ปกติ) | – | – | – | – | 51/51 passed (ก่อนและหลังรันบั๊กครบ 12 ตัว) |
| B01 | TC-FEE-01 | TC-FEE-01 | – | – | 50 passed · 1 failed ✅ |
| B02 | TC-UPLOAD-01 | TC-UPLOAD-01 | – | – | 50 passed · 1 failed ✅ |
| B03 | TC-SLA-01 · TC-SLA-02 (อาจล้มด้วย TC-SLA-03 · TC-RBAC-04) | TC-SLA-01 · TC-SLA-02 · TC-SLA-03 · TC-RBAC-04 · TC-NOTI-02 | TC-NOTI-02 (ดูข้อ 3 · Q-BUG-01) | – | 46 passed · 5 failed ✅ |
| B04 | TC-SLA-02 | TC-SLA-02 | – | – | 50 passed · 1 failed ✅ |
| B05 | TC-PAY-01 | TC-PAY-01 | – | – | 50 passed · 1 failed ✅ |
| B06 | TC-RBAC-01 | TC-RBAC-01 | – | – | 50 passed · 1 failed ✅ |
| B07 | TC-RBAC-02 | TC-RBAC-02 | – | – | 50 passed · 1 failed ✅ |
| B08 | TC-QUEUE-02 (ส่วน 3 ต่อกัน ล้มแน่นอน) | TC-QUEUE-02 | – | – | 50 passed · 1 failed ✅ |
| B09 | TC-PDPA-02 | TC-PDPA-02 | – | – | 50 passed · 1 failed ✅ |
| B10 | TC-DASH-02 (อาจล้มด้วย TC-DASH-01 · TC-DASH-03) | TC-DASH-01 · TC-DASH-02 · TC-DASH-03 | – | – | 48 passed · 3 failed ✅ |
| B11 | TC-PDPA-03 · TC-AUDIT-01 | TC-PDPA-03 · TC-AUDIT-01 | – | – | 49 passed · 2 failed ✅ |
| B12 | TC-WORKFLOW-04 | TC-WORKFLOW-04 | – | – | 50 passed · 1 failed ✅ |

**สรุป: จับได้ 12/12** · ไม่มี TC ที่ควรล้มแต่ผ่าน · ไม่ต้องแก้เว็บหรือ test ในรอบนี้

## 2. ข้อความที่ล้ม (BUGS.md ข้อ 3 ขั้น 4: ต้องบอกค่าจริงต่างจากค่าคาดหวัง ไม่ใช่ timeout)

| บั๊ก | TC | ข้อความ assert |
|---|---|---|
| B01 | TC-FEE-01 | พื้นที่ 101 `fee-total` expected `฿1,010` |
| B02 | TC-UPLOAD-01 | `size-5242880.pdf ต้องรับ` → `file-item` expected 1 |
| B03 | TC-SLA-01 | แถว c `dueAt` expected `2026-12-08T16:30:00+07:00` received `2026-12-07T16:30:00+07:00` |
| B03 | TC-SLA-02 | หยุดนับ 1 วันทำการ expected `2026-12-08T16:30:00+07:00` received `2026-12-07T16:30:00+07:00` |
| B03 | TC-SLA-03 | `EG-2569-000016` @ 4 ธ.ค. 09:00 `sla-level` expected `ใกล้ครบกำหนด` |
| B03 | TC-RBAC-04 | `EG-2569-000033` `dueAt` expected `2026-12-08T16:30:00+07:00` received `2026-12-04T16:30:00+07:00` |
| B03 | TC-NOTI-02 | `off.reg2` `GET /api/notifications` ขาดรายการ `EG-2569-000016` `near` 1 รายการ |
| B04 | TC-SLA-02 | expected `2026-12-08T16:30:00+07:00` received `2026-12-04T16:30:00+07:00` |
| B05 | TC-PAY-01 | pay `PP-0001` อายุ 15:00 พอดี expected HTTP 410 received 200 `PAID` `EG-2569-000031` |
| B06 | TC-RBAC-01 | หน้าคำขอคนอื่น expected HTTP 404 received 200 |
| B07 | TC-RBAC-02 | `off.reg2` `POST /api/cases/EG-2569-000014/approve` expected 403 received 200 `APPROVED` (ยิง API ตรง ไม่ได้ดูแค่ปุ่ม) |
| B08 | TC-QUEUE-02 | claim พร้อมกัน expected 200 + 409 received 200, 200 |
| B09 | TC-PDPA-02 | `/api/officer/queue?filter=all` ห้ามพบเลข 13 หลัก received `1101700123456` |
| B10 | TC-DASH-01 / 02 / 03 | `kpi-ontime-pct` expected `–` (ธ.ค.) และ `85.7%` (พ.ย.) |
| B11 | TC-PDPA-03 | `/audit` กรอง `UNMASK` `audit-count` expected `1` received `0` |
| B11 | TC-AUDIT-01 | `audit-count` expected `16` received `15` |
| B12 | TC-WORKFLOW-04 | ตีกลับครบ 2 ครั้ง `return-btn` expected 0 |

ทุกข้อล้มด้วยค่าที่ต่างจากกฎ ไม่มีข้อไหนล้มเพราะ timeout หรือหา element ไม่เจอ

## 3. Triage ข้อที่ไม่ตรงตาราง

| บั๊ก | อาการ | วิเคราะห์ | ประเภท | ทำอะไร |
|---|---|---|---|---|
| B03 | TC-NOTI-02 ล้มเกินจากตาราง 2 ของ BUGS.md | สาเหตุเดียวกับ TC-SLA-03 ที่ BUGS.md ยอมรับไว้: ฟังก์ชันวันทำการตัวเดียวใช้นับ "วันคงเหลือ" ด้วย (DECISIONS §18 "B03 กระทบอะไร") เมื่อนับ 7 ธ.ค. เป็นวันทำการ `…000016` จึงเป็น `ปกติ` แทน `ใกล้ครบกำหนด` และไม่เกิดแจ้งเตือน `near` · ไม่ใช่บั๊กรั่วเกินจุดและ TC ไม่พึ่งข้อมูลของ TC ก่อนหน้า (RESET ต้นทุก TC) | **แผนผิด** (เอกสารไม่ตรงกัน) | ไม่แก้เว็บ/test · ส่งคำถาม Q-BUG-01 |

## 4. คำถามถึง TA

| รหัส | คำถาม |
|---|---|
| Q-BUG-01 | DECISIONS §18 ระบุว่า B03 ทำให้ "TC ที่ใช้วันคงเหลือข้ามวันหยุดล้มด้วยได้ (ระบุใน BUGS ว่า 'อาจล้มด้วย')" แต่ BUGS.md ตาราง 2 แถว B03 ระบุเฉพาะ TC-SLA-03 และ TC-RBAC-04 · TC-NOTI-02 ใช้วันคงเหลือของ `…000016` ข้าม 7 ธ.ค. เช่นกันและล้มเมื่อเปิด B03 · ขอให้เพิ่ม TC-NOTI-02 ในคอลัมน์ "TC ที่อาจล้มด้วย" ของ B03 หรือยืนยันว่าควรเป็นอย่างไร |

## 5. ไฟล์ผล

ผลดิบ (results.json + log ต่อรอบ) เก็บไว้ชั่วคราวในเครื่องที่รัน ไม่ได้รวมในโฟลเดอร์นี้ · รันซ้ำได้ด้วยคำสั่งตาม BUGS.md ข้อ 3
