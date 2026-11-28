# Work Management System

ระบบบริหารจัดการงาน (Task), บันทึกการประชุม, บันทึกโน้ต/รหัสผ่าน และปฏิทิน พร้อมแจ้งเตือนงานที่เลยกำหนด  
ออกแบบตามแนวคิด **"การบริหารงานอย่างมีประสิทธิภาพ (Effective Task Management)"** — รันบน Docker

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
- **แจ้งเตือน** — กระดิ่งพร้อมตัวเลข: 🔴 งานเลยกำหนด, 🟠 ใกล้ครบกำหนด, 🔵 ประชุม/กิจกรรมใกล้ถึง; Toast และ **Browser Notification** เมื่อถึงเวลาเตือน, ตรวจซ้ำทุก 30 วินาที
- **ปฏิทิน** — มุมมองรายเดือน (พ.ศ.), รวม กิจกรรม + การประชุม + กำหนดส่งงาน, คลิกวันเพื่อดูรายการ / เพิ่มกิจกรรม, ประชุม หรืองานที่ต้องเสร็จในวันนั้น, รองรับกิจกรรมหลายวันและทั้งวัน
- **บันทึกการประชุม** — วันที่ เวลา สถานที่ ประธาน ผู้เข้าร่วม วาระ รายละเอียด มติ Action Items → ปุ่ม "แปลงเป็น Task" (ไม่สร้างซ้ำ), **พิมพ์ / บันทึกเป็น PDF** พร้อมช่องลงชื่อ
- **บันทึก / รหัสผ่าน** — หมวด ทั่วไป / รหัสผ่าน / องค์ความรู้ / ไอเดีย, ปักหมุด, แท็ก, รหัสผ่าน**เข้ารหัส AES-256-GCM** ในฐานข้อมูล, ไม่ส่งออกใน API รายการ — ต้อง**ใส่ PIN** ก่อนกด "แสดง" (ซ่อนอัตโนมัติใน 15 วิ.) หรือ "คัดลอก"
- รองรับมือถือ (Responsive)

### ใหม่ใน v1.2

- 🔎 **ทุกตัวเลขบนแดชบอร์ดกดแล้วเห็นงานที่ตรงกัน** — งานทั้งหมด / เสร็จแล้ว / เลยกำหนด / ใกล้ครบกำหนด และแถบสถานะในผลการดำเนินงาน; หน้างานแสดง**แถบตัวกรองที่ใช้อยู่** พร้อมจำนวนที่พบ ปุ่ม ✕ ทีละตัว และ "ล้างตัวกรองทั้งหมด"
- ☀️ **มุม "วันนี้"** — งานเลยกำหนด · ครบกำหนดวันนี้ · ประชุมถัดไป · งานยังไม่มีกำหนด พร้อมปุ่ม "ดูทั้งหมด" แต่ละกลุ่ม
- 📊 **ส่งงานตรงเวลา** แสดงเป็น "ตรงเวลา X จาก Y งาน" และนับเฉพาะงานที่มีทั้งวันกำหนดและเวลาที่ทำเสร็จ (ไม่มีข้อมูล = "–" แทน 100%)
- 📅 **ปฏิทิน** — เปลี่ยนเดือนแล้ววันที่เลือกย้ายตาม (วันนี้ถ้าเป็นเดือนปัจจุบัน ไม่งั้นวันที่ 1) และปุ่มเพิ่มรายการใช้วันนั้น; วันที่เลือกมีกรอบสีส้มชัดเจน; คลิกวันของเดือนก่อน/ถัดไปจะสลับเดือนให้
- 📱 **มือถือ** — แดชบอร์ดเรียงงานเร่งด่วนขึ้นจอแรก (ตัวเลข → วันนี้ → งานที่ต้องติดตาม) แล้วจึงแบนเนอร์และแนวคิด 5 ข้อ
- 🔄 **เปลี่ยนสถานะจากการ์ดได้ทันที** — เลือก รอดำเนินการ / กำลังทำ / รอตรวจสอบ / เสร็จแล้ว บนการ์ดบอร์ดหรือแถวในตาราง ไม่ต้องเปิดฟอร์มหรือลาก

### ใหม่ใน v1.1

- 🔐 **ระบบ Login** — ครั้งแรกที่เปิดระบบจะให้สร้างบัญชีผู้ดูแล (ชื่อผู้ใช้ + รหัสผ่าน + PIN); รหัสผ่านและ PIN เก็บแบบ scrypt hash; Session cookie แบบ HttpOnly + SameSite=Strict หมดอายุเมื่อไม่ได้ใช้งาน 8 ชม.; ล็อก 1 นาทีเมื่อใส่รหัสผิด 5 ครั้ง; เปลี่ยนรหัสผ่านแล้วอุปกรณ์อื่นถูกออกจากระบบ
- 🔒 **PIN ปลดล็อกรหัสผ่าน** — การดู/คัดลอกรหัสผ่านที่เก็บไว้ต้องใส่ PIN ปลดล็อกครั้งละ 5 นาที (ไอคอน 🔓 บนแถบด้านบน คลิกเพื่อล็อกทันที)
- 🔁 **เกิดซ้ำ** — ทุกวัน / ทุกวันทำงาน (จ–ศ) / ทุกสัปดาห์ / ทุกเดือน / ทุกปี พร้อมวันสิ้นสุด
  - **งาน**: เมื่อทำเสร็จ ระบบสร้างงานรอบถัดไปให้อัตโนมัติ (ทุกเดือนวันที่ 31 → ก.พ. 28 → มี.ค. 31)
  - **ประชุม / กิจกรรม**: สร้างทั้งชุดล่วงหน้า (ถึงวันสิ้นสุด หรือ 6 เดือน สูงสุด 100 ครั้ง) แต่ละครั้งจดบันทึกแยกกันได้ — ลบเฉพาะครั้งนี้ หรือ "ครั้งนี้และครั้งถัดไปทั้งหมด"
- ⏰ **ตั้งเวลาเตือนล่วงหน้าเองได้** ทุกรายการ: ไม่เตือน / ตรงเวลา / 10 นาที / 30 นาที / 1 ชม. / 3 ชม. / 1 วัน / 2 วัน / 1 สัปดาห์ (ค่าเริ่มต้น: งาน 2 วัน, ประชุม/กิจกรรม 1 วัน)
- 💾 **สำรองและส่งออกข้อมูล** (หน้า "ตั้งค่า & สำรองข้อมูล")
  - สำรองข้อมูลทั้งหมดเป็น **JSON** และ**กู้คืน**ได้ (ต้องยืนยันรหัสผ่าน; รหัสผ่านในโน้ตยังเข้ารหัสอยู่ในไฟล์)
  - ส่งออกงานเป็น **CSV** เปิดใน Excel ได้ (รองรับภาษาไทย)
  - ส่งออกปฏิทินเป็น **.ics** นำเข้า Google Calendar / Outlook ได้

## วิธีรัน (Docker)

```powershell
cd work-management-system
docker compose up -d --build
```

เปิด <http://localhost:8080> → ครั้งแรกจะเห็นหน้า **"ตั้งค่าบัญชีผู้ดูแลระบบ"** ให้สร้างชื่อผู้ใช้ รหัสผ่าน (≥ 8 ตัว) และ PIN (ตัวเลข 4–8 หลัก)

> ⚠️ ใครเปิดหน้าเว็บก่อนจะได้สร้างบัญชีผู้ดูแล — ให้ตั้งค่าทันทีหลังติดตั้ง ก่อนเปิดให้เครื่องอื่นเข้าถึง

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `WMS_SECRET_KEY` | `please-change-this-secret-key` | กุญแจเข้ารหัสรหัสผ่านใน Notes — **เปลี่ยนก่อนใช้งานจริง** และห้ามเปลี่ยนภายหลัง (รหัสเดิมจะถอดไม่ได้) |
| `WMS_SEED_DEMO` | `true` | ใส่ข้อมูลตัวอย่างเมื่อฐานข้อมูลว่าง (ตั้ง `false` ถ้าไม่ต้องการ) |
| `SESSION_IDLE_HOURS` | `8` | ออกจากระบบอัตโนมัติเมื่อไม่ได้ใช้งานกี่ชั่วโมง |
| `VAULT_UNLOCK_MINUTES` | `5` | ใส่ PIN แล้วดูรหัสผ่านได้กี่นาที |
| `COOKIE_SECURE` | `false` | ตั้ง `true` เมื่อให้บริการผ่าน HTTPS |

ลืมรหัสผ่าน: ไม่มีระบบรีเซ็ตผ่านหน้าเว็บ — กู้คืนได้โดยลบบัญชีในฐานข้อมูลแล้วตั้งค่าใหม่ (ข้อมูลงานยังอยู่):

```powershell
docker exec work-management-system node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/data/wms.db');d.exec('DELETE FROM sessions; DELETE FROM users')"
```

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
- `server/db.js` — schema (tasks, meetings, notes, events, users, sessions) + migration อัตโนมัติจาก v1.0
- `server/auth.js` — scrypt hash, session cookie, PIN vault, กันการเดารหัส
- `server/recurrence.js` — กฎการเกิดซ้ำ (รวมการปัดวันที่สิ้นเดือน)
- `server/export.js` — สำรอง/กู้คืน JSON, CSV, iCalendar
- `server/crypto.js` — AES-256-GCM สำหรับรหัสผ่าน
- `public/` — หน้าเว็บ (index.html, styles.css, app.js) — ไม่มี inline script จึงใช้ Content-Security-Policy แบบเข้มงวดได้
- เวลาทั้งหมดอิงโซน `APP_TZ` (ค่าเริ่มต้น Asia/Bangkok)

### REST API

ทุก endpoint (ยกเว้น `/api/health` และ `/api/auth/*`) ต้อง login ก่อน; การเขียนข้อมูลต้องส่ง `Content-Type: application/json`

| Method | Path | คำอธิบาย |
|---|---|---|
| GET | `/api/health` | สถานะระบบ |
| GET | `/api/auth/status` | สถานะ login / ต้องตั้งค่าครั้งแรกหรือไม่ |
| POST | `/api/auth/setup` · `/login` · `/logout` | สร้างบัญชีครั้งแรก / เข้า / ออกจากระบบ |
| POST | `/api/auth/password` · `/pin` | เปลี่ยนรหัสผ่าน / PIN (ต้องยืนยันรหัสผ่านปัจจุบัน) |
| POST | `/api/auth/unlock` · `/lock` | ปลดล็อก (ด้วย PIN) / ล็อกการดูรหัสผ่าน |
| GET | `/api/export/backup` | ดาวน์โหลดไฟล์สำรอง JSON |
| POST | `/api/import/backup` | กู้คืนจาก JSON (`{current_password, backup}`) |
| GET | `/api/export/tasks.csv` | งานทั้งหมดเป็น CSV |
| GET | `/api/export/calendar.ics` | ปฏิทินเป็น iCalendar (`?from=&to=` ไม่บังคับ) |
| GET | `/api/dashboard` | สถิติภาพรวม |
| GET | `/api/notifications` | งานเลยกำหนด / ใกล้ครบกำหนด / ประชุม-กิจกรรมใกล้ถึง |
| GET | `/api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` | รวมกิจกรรม ประชุม และกำหนดส่งงาน |
| GET/POST | `/api/tasks` | รายการ (`?status=&priority=&search=&overdue=1`) / สร้าง |
| GET/PUT/PATCH/DELETE | `/api/tasks/:id` | อ่าน / แก้ไข / ลบ |
| GET/POST | `/api/meetings`, GET/PUT/DELETE `/api/meetings/:id` | บันทึกการประชุม (`DELETE ?scope=future` = ลบครั้งนี้และครั้งถัดไปในชุด) |
| POST | `/api/meetings/:id/tasks` | แปลง Action Items เป็น Task |
| GET/POST | `/api/notes`, GET/PUT/DELETE `/api/notes/:id` | บันทึก (`?category=&search=`) |
| GET | `/api/notes/:id/secret` | ถอดรหัสผ่าน — ต้องปลดล็อกด้วย PIN ก่อน (ไม่งั้นได้ 423) |
| GET/POST | `/api/events`, GET/PUT/DELETE `/api/events/:id` | กิจกรรมในปฏิทิน (`DELETE ?scope=future` เหมือนการประชุม) |

ฟิลด์ใหม่ใน tasks / meetings / events: `recurrence` (`daily` `weekdays` `weekly` `monthly` `yearly`), `recurrence_until` (YYYY-MM-DD), `remind_minutes` (ว่าง = ค่าเริ่มต้น, `-1` = ไม่เตือน)

## ทดสอบ

API test 23 ชุด (login/session/CSRF, PIN vault, CRUD, overdue, เวลาเตือนล่วงหน้า, งาน/ประชุม/กิจกรรมเกิดซ้ำ, สำรอง-กู้คืน, CSV, ICS, ตัวกรองแดชบอร์ด, สถิติส่งตรงเวลา, มุมวันนี้, validation, security headers) — test จะสร้างบัญชีผู้ดูแลเอง จึง**ต้องรันกับ container ใหม่ที่ฐานข้อมูลว่าง** (อย่ารันกับเครื่องที่ใช้งานจริง):

```powershell
docker build -t wms:test .
```

```powershell
docker run -d --name wms-test -p 8081:8080 -e SECRET_KEY=test -e SEED_DEMO=false wms:test
```

```powershell
docker run --rm -v "${PWD}/tests:/tests" -e BASE_URL=http://host.docker.internal:8081 node:24-alpine node --test /tests/api.test.js
```

```powershell
docker rm -f wms-test
```

## ภาพตัวอย่างการพัฒนา

### ตั้งค่าบัญชีครั้งแรก / เข้าสู่ระบบ
<img src="screenshots/00-setup.png" alt="Setup" width="49%"> <img src="screenshots/00-login.png" alt="Login" width="49%">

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

### ใส่ PIN ก่อนดูรหัสผ่าน
![PIN unlock](screenshots/11-pin-unlock.png)

### การประชุมที่เกิดซ้ำ + เวลาเตือนล่วงหน้า + พิมพ์ / PDF
![Recurring meeting](screenshots/12-recurring-meeting.png)

### งานที่เกิดซ้ำ
![Recurring task](screenshots/13-recurring-task-form.png)

### ตั้งค่า & สำรองข้อมูล (JSON / CSV / .ics / กู้คืน / เปลี่ยนรหัสผ่าน / PIN)
![Settings](screenshots/14-settings-backup.png)

### บันทึกการประชุมฉบับพิมพ์
![Print](screenshots/15-meeting-print.png)

### กดตัวเลขบนแดชบอร์ด → งานที่ตรงกัน + แถบตัวกรอง + เปลี่ยนสถานะบนการ์ด
![KPI filter](screenshots/16-kpi-filter.png)

### มือถือ — งานเร่งด่วนขึ้นจอแรก / เปลี่ยนสถานะบนการ์ด
<img src="screenshots/10-mobile.png" alt="Mobile dashboard" width="300"> <img src="screenshots/17-mobile-status.png" alt="Mobile status change" width="300">

## ข้อควรทราบด้านความปลอดภัย

- มีระบบ Login + PIN แล้ว แต่เป็น**บัญชีผู้ใช้เดียว** (ยังไม่รองรับหลายผู้ใช้)
- หากจะเปิดให้เข้าถึงผ่านเครือข่าย ควรวางหลัง reverse proxy ที่มี **HTTPS** แล้วตั้ง `COOKIE_SECURE=true`
- ตั้ง `WMS_SECRET_KEY` เป็นค่าสุ่มที่ยาวพอ และเก็บไฟล์สำรองข้อมูลไว้ในที่ปลอดภัย
