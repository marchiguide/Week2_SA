# Work Management System

ระบบบริหารจัดการงาน (Task), บันทึกการประชุม, บันทึกโน้ต/รหัสผ่าน และปฏิทิน พร้อมแจ้งเตือนงานที่เลยกำหนด  
ออกแบบตามแนวคิด **"การบริหารงานอย่างมีประสิทธิภาพ (Effective Task Management)"** — รันบน Docker

<img src="docs/concept-poster.webp" alt="Concept poster" width="320" align="right">

## แนวคิด (Concept) → ฟีเจอร์ในระบบ

| เสาหลักจากโปสเตอร์ | ฟีเจอร์ในระบบ |
|---|---|
| 🎯 **ตั้งเป้าชัด วางแผนเป็น** (SMART Goal) | ทุก Task มีช่อง "เป้าหมาย / ผลลัพธ์ที่คาดหวัง (SMART)", วันเริ่ม, กำหนดเสร็จ (วัน+เวลา), ความสำคัญ |
| 👥 **บริหารทีมได้ มีส่วนร่วม** | ระบุผู้รับผิดชอบ, บอร์ด Kanban ลาก-วางเปลี่ยนสถานะ, แปลง Action Items จากที่ประชุมเป็น Task (`@ชื่อ` = ผู้รับผิดชอบ) |
| 📈 **ติดตามผลได้ เห็นความสำเร็จ** | แดชบอร์ด: อัตราความสำเร็จ, ส่งงานตรงเวลา (On-time), ความคืบหน้าเฉลี่ย, งานเลยกำหนด |
| 💬 **สื่อสารดี ประสานงานเยี่ยม** | บันทึกการประชุม (วาระ / รายละเอียด / มติ / Action Items), ปฏิทินรวมประชุม-กิจกรรม-กำหนดส่ง |
| 💡 **พัฒนาต่อเนื่อง องค์กรแห่งการเรียนรู้** | บันทึกองค์ความรู้ / ไอเดีย พร้อมแท็กและการค้นหา, หมวด "ปรับปรุงงาน" และ "จัดการความรู้" |

ธีมสี กรมท่า–เขียว–ส้ม, หัวข้อแบบแถบ "HIGHLIGHT" และรายการแบบวงกลมตัวเลข ใช้ตามโปสเตอร์

## ฟีเจอร์หลัก

- **Task** — เพิ่ม/แก้ไข/ลบ, ใส่วันที่และเวลากำหนดเสร็จ, ความสำคัญ 4 ระดับ, สถานะ 4 ขั้น, % ความคืบหน้า, มุมมองบอร์ด (Kanban) และรายการ (ตาราง), ค้นหาและกรอง
- **แจ้งเตือน** — กระดิ่งพร้อมตัวเลข: 🔴 งานเลยกำหนด, 🟠 ใกล้ครบกำหนด (ภายใน 2 วัน), 🔵 ประชุม/กิจกรรมใน 24 ชม.; Toast เมื่อเปิดระบบ, ตรวจซ้ำทุก 60 วินาที, เปิด **Browser Notification** ได้
- **ปฏิทิน** — มุมมองรายเดือน (พ.ศ.), รวม กิจกรรม + การประชุม + กำหนดส่งงาน, คลิกวันเพื่อดูรายการ / เพิ่มกิจกรรม, ประชุม หรืองานที่ต้องเสร็จในวันนั้น, รองรับกิจกรรมหลายวันและทั้งวัน
- **บันทึกการประชุม** — วันที่ เวลา สถานที่ ประธาน ผู้เข้าร่วม วาระ รายละเอียด มติ Action Items → ปุ่ม "แปลงเป็น Task" (ไม่สร้างซ้ำ)
- **บันทึก / รหัสผ่าน** — หมวด ทั่วไป / รหัสผ่าน / องค์ความรู้ / ไอเดีย, ปักหมุด, แท็ก, รหัสผ่าน**เข้ารหัส AES-256-GCM** ในฐานข้อมูล, ไม่ส่งออกใน API รายการ — กด "แสดง" (ซ่อนอัตโนมัติใน 15 วิ.) หรือ "คัดลอก"
- รองรับมือถือ (Responsive)

## วิธีรัน (Docker)

```powershell
cd work-management-system
docker compose up -d --build
```

เปิด <http://localhost:8080>

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `WMS_SECRET_KEY` | `please-change-this-secret-key` | กุญแจเข้ารหัสรหัสผ่านใน Notes — **เปลี่ยนก่อนใช้งานจริง** และห้ามเปลี่ยนภายหลัง (รหัสเดิมจะถอดไม่ได้) |
| `WMS_SEED_DEMO` | `true` | ใส่ข้อมูลตัวอย่างเมื่อฐานข้อมูลว่าง (ตั้ง `false` ถ้าไม่ต้องการ) |

ตัวอย่างตั้งค่าด้วยไฟล์ `.env` ข้างๆ `docker-compose.yml`:

```env
WMS_SECRET_KEY=my-very-long-random-secret
WMS_SEED_DEMO=false
```

ข้อมูลเก็บใน Docker volume `wms-data` (SQLite `/data/wms.db`) — ล้างข้อมูลทั้งหมด: `docker compose down -v`

## สถาปัตยกรรม

```
Browser (HTML/CSS/Vanilla JS SPA)
        │  REST JSON
        ▼
Node.js 24 http server (ไม่มี npm dependency)
        │  node:sqlite (built-in)
        ▼
SQLite  /data/wms.db  (Docker volume)
```

- `server/index.js` — router, validation, REST API, คำนวณ overdue / แจ้งเตือน / ปฏิทิน / แดชบอร์ด
- `server/db.js` — schema (tasks, meetings, notes, events)
- `server/crypto.js` — AES-256-GCM สำหรับรหัสผ่าน
- `public/` — หน้าเว็บ (index.html, styles.css, app.js)
- เวลาทั้งหมดอิงโซน `APP_TZ` (ค่าเริ่มต้น Asia/Bangkok)

### REST API

| Method | Path | คำอธิบาย |
|---|---|---|
| GET | `/api/health` | สถานะระบบ |
| GET | `/api/dashboard` | สถิติภาพรวม |
| GET | `/api/notifications` | งานเลยกำหนด / ใกล้ครบกำหนด / ประชุม-กิจกรรมใกล้ถึง |
| GET | `/api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` | รวมกิจกรรม ประชุม และกำหนดส่งงาน |
| GET/POST | `/api/tasks` | รายการ (`?status=&priority=&search=&overdue=1`) / สร้าง |
| GET/PUT/PATCH/DELETE | `/api/tasks/:id` | อ่าน / แก้ไข / ลบ |
| GET/POST | `/api/meetings`, GET/PUT/DELETE `/api/meetings/:id` | บันทึกการประชุม |
| POST | `/api/meetings/:id/tasks` | แปลง Action Items เป็น Task |
| GET/POST | `/api/notes`, GET/PUT/DELETE `/api/notes/:id` | บันทึก (`?category=&search=`) |
| GET | `/api/notes/:id/secret` | ถอดรหัสผ่านเมื่อต้องการดู |
| GET/POST | `/api/events`, GET/PUT/DELETE `/api/events/:id` | กิจกรรมในปฏิทิน |

## ทดสอบ

API test 9 ชุด (CRUD, overdue, แจ้งเตือน, การเข้ารหัส, แปลง Action Items, ปฏิทิน, validation, path traversal) — รันกับ container ที่เปิดอยู่:

```powershell
docker run --rm -v "${PWD}/tests:/tests" -e BASE_URL=http://host.docker.internal:8080 node:24-alpine node --test /tests/api.test.js
```

## ภาพตัวอย่างการพัฒนา

### แดชบอร์ด — 5 เสาหลักตามแนวคิด + KPI + งานที่ต้องติดตาม
![Dashboard](screenshots/01-dashboard.png)

### การแจ้งเตือนงานเลยกำหนด / ใกล้ครบกำหนด
![Notifications](screenshots/02-notifications.png)

### บอร์ดงาน (Kanban) — ลากวางเปลี่ยนสถานะ
![Tasks board](screenshots/03-tasks-board.png)

### รายการงาน (ตาราง)
![Tasks list](screenshots/04-tasks-list.png)

### ฟอร์มงาน — เป้าหมาย SMART, วันเวลาเริ่ม/กำหนดเสร็จ, ความคืบหน้า
![Task form](screenshots/05-task-form.png)

### ปฏิทิน — กิจกรรม ประชุม กำหนดส่ง และงานเลยกำหนด
![Calendar](screenshots/06-calendar.png)

### บันทึกการประชุม
![Meetings](screenshots/07-meetings.png)
![Meeting minutes](screenshots/08-meeting-minutes.png)

### บันทึก / รหัสผ่าน (เข้ารหัส, กดแสดง/คัดลอก)
![Notes](screenshots/09-notes-passwords.png)

### มือถือ
<img src="screenshots/10-mobile.png" alt="Mobile" width="300">

## ข้อควรทราบด้านความปลอดภัย

ระบบนี้ออกแบบสำหรับใช้งานส่วนตัว/ภายในเครื่อง (localhost) **ยังไม่มีระบบ Login** — หากจะเปิดให้เข้าถึงผ่านเครือข่าย ควรเพิ่มการยืนยันตัวตนและ HTTPS ก่อน และตั้ง `WMS_SECRET_KEY` เป็นค่าสุ่มที่ยาวพอ
