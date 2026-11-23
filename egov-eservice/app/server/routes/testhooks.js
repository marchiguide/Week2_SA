'use strict';
// Test hook (CONTRACT §8 · DECISIONS §15) · ทำงานเฉพาะ TEST_MODE=1
// app.js ติดตั้งตัวกันไว้ก่อนทุก route: ไม่ตั้ง TEST_MODE → ทุก path ใต้ /api/test/* ตอบ 404
// บล็อกอื่นเพิ่ม hook ของตัวเองใต้ /api/test/ ได้ในไฟล์ของตัวเอง (เช่น B06 /api/test/payments/:ref/pay ·
// B08 /api/test/documents/:docNo/tamper) โดยไม่ต้องตรวจ TEST_MODE ซ้ำ
const express = require('express');
const clock = require('../lib/clock');
const hooks = require('../lib/hooks');
const bugs = require('../lib/bugs');
const { resetDatabase } = require('../db');
const { sendError } = require('../lib/errors');
const { clearCookie } = require('../lib/session');

const router = express.Router();

// ล้างทุกอย่าง (session ทุกคน · ตัวนับ OTP · การล็อก · แจ้งเตือน · audit · ไฟล์อัปโหลด) → seed ใหม่ → นาฬิกา 2026-12-01T09:00:00+07:00
router.post('/api/test/reset', (req, res) => {
  clock.reset();
  const { seeded } = resetDatabase();
  hooks.runResetHooks();
  clearCookie(res);
  res.set('X-Seeded', seeded ? '1' : '0');
  res.json({ ok: true, now: clock.nowIso() });
});

router.get('/api/test/clock', (req, res) => {
  res.json({ now: clock.nowIso() });
});

// {"now":"2026-12-01T16:30:00+07:00"} → แช่แข็งที่ค่านั้น (A-37) · ISO ผิด/ไม่มี offset → 400 INVALID_TIME
router.put('/api/test/clock', (req, res) => {
  const v = req.body && req.body.now;
  if (typeof v !== 'string') return sendError(res, 400, 'INVALID_TIME');
  try {
    return res.json({ now: clock.set(v) });
  } catch {
    return sendError(res, 400, 'INVALID_TIME');
  }
});

// ตัวช่วยดีบัก: ดูบั๊กที่เปิดอยู่และ hook ที่ลงทะเบียน (ไม่อยู่ใน CONTRACT · ไม่มีผลต่อข้อมูล)
router.get('/api/test/info', (req, res) => {
  res.json({ bugMode: bugs.list(), hooks: hooks.list(), now: clock.nowIso() });
});

module.exports = router;
