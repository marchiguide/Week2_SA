'use strict';
// จุดเกี่ยวระหว่างบล็อก
//
// onRequest: ทำงานก่อนทุก HTTP request ยกเว้น /api/test/* และ /static/* (CONTRACT §0.7 · A-30 A-46)
//   เช่น B07 ลงทะเบียน: ยกเลิกอัตโนมัติที่เลย 168 ชม. (order 10) แล้วประเมินแจ้งเตือน SLA (order 20)
//     const hooks = require('../lib/hooks');
//     hooks.onRequest('auto-cancel', (ctx) => { ... ctx.now (Date) ... }, 10);
//     hooks.onRequest('sla-notify', (ctx) => { ... }, 20);
//   ฟังก์ชันต้องเป็น sync และ idempotent (เรียกซ้ำกี่ครั้งผลเหมือนเดิม) · throw แล้วระบบ log แต่ไม่ล้ม request
//
// onReset: ล้าง state ในหน่วยความจำของบล็อก (ถ้ามี) หลัง POST /api/test/reset
//     hooks.onReset('my-cache', () => cache.clear());
const requestHooks = [];
const resetHooks = [];

function upsert(list, name, fn, order) {
  if (typeof fn !== 'function') throw new TypeError(`hook ${name} ต้องเป็นฟังก์ชัน`);
  const i = list.findIndex((h) => h.name === name);
  const h = { name, fn, order };
  if (i >= 0) list[i] = h; else list.push(h);
  list.sort((a, b) => a.order - b.order);
}

module.exports = {
  onRequest(name, fn, order = 50) { upsert(requestHooks, name, fn, order); },
  onReset(name, fn, order = 50) { upsert(resetHooks, name, fn, order); },
  runRequestHooks(ctx) {
    for (const h of requestHooks) {
      try {
        h.fn(ctx);
      } catch (e) {
        console.error(`[hook:${h.name}]`, e && e.stack ? e.stack : e);
      }
    }
  },
  runResetHooks() {
    for (const h of resetHooks) h.fn();
  },
  list: () => ({ request: requestHooks.map((h) => h.name), reset: resetHooks.map((h) => h.name) }),
};
