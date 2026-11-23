'use strict';
// สร้าง Express app + โหลด route ของทุกบล็อกอัตโนมัติ
//
// ลำดับ middleware:
//   1. log สั้น ๆ (method path status ms · ไม่ log body/query → ไม่มีข้อมูลส่วนบุคคลใน log)
//   2. /static → web/public
//   3. body parser JSON/urlencoded (limit 12 MB ≥ 6 MB ตาม CONTRACT §0.10) · multipart ให้ route ใช้ multer เอง
//   4. GET /api/health → {"status":"ok"}
//   5. ตัวกัน /api/test/* (ไม่ตั้ง TEST_MODE → 404)
//   6. hooks.onRequest (ทุก request ยกเว้น /api/test/* · /static/*)
//   7. loadSession → req.user
//   8. route: server/routes/testhooks.js → server/routes/*.js (เรียงชื่อไฟล์) → web/*.js (เรียงชื่อไฟล์)
//   9. 404 · error handler
//
// รูปแบบไฟล์ route ที่โหลดอัตโนมัติ (ไฟล์ .js ใน server/routes/ และ web/ ที่ไม่ลงท้าย .test.js):
//   module.exports = express.Router()            → app.use(router)   (เขียน path เต็ม เช่น '/api/drafts')
//   module.exports = { router }                   → app.use(router)
//   module.exports = { register(app, ctx) {...} } → เรียก register
//   ไฟล์ helper ที่ export อย่างอื่น → ข้าม (ใช้ require ตามปกติ)
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('./config');
const clock = require('./lib/clock');
const hooks = require('./lib/hooks');
const { loadSession } = require('./lib/session');
const { sendError, HttpError, errorBody } = require('./lib/errors');

const ROUTES_DIR = path.join(__dirname, 'routes');
const WEB_DIR = path.join(config.appRoot, 'web');
const PUBLIC_DIR = path.join(WEB_DIR, 'public');

function isRouter(x) {
  return typeof x === 'function' && typeof x.use === 'function' && Array.isArray(x.stack);
}

function listJs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((n) => n.endsWith('.js') && !n.endsWith('.test.js'))
    .sort()
    .map((n) => path.join(dir, n));
}

function mountModule(app, file, ctx, loaded) {
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const mod = require(file);
  const rel = path.relative(config.appRoot, file);
  if (isRouter(mod)) { app.use(mod); loaded.push(rel); return; }
  if (mod && isRouter(mod.router)) { app.use(mod.router); loaded.push(rel); return; }
  if (mod && typeof mod.register === 'function') { mod.register(app, ctx); loaded.push(rel); }
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  if (config.logRequests) {
    app.use((req, res, next) => {
      const t0 = process.hrtime.bigint();
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        console.log(`${req.method} ${req.path} ${res.statusCode} ${ms.toFixed(1)}ms`);
      });
      next();
    });
  }

  app.use('/static', express.static(PUBLIC_DIR, { fallthrough: true, maxAge: 0 }));

  app.use(express.json({ limit: config.bodyLimitBytes }));
  app.use(express.urlencoded({ extended: false, limit: config.bodyLimitBytes }));

  // CONTRACT §6.6 · ไม่ต้องล็อกอิน · ตรงตัว
  // ตั้งใจวางก่อน hooks.onRequest: healthcheck ของ Docker (ทุก 5 วิ) ต้องไม่สร้างแจ้งเตือนเองระหว่าง reset → PUT clock
  // (TEST-DATA §8.1 นับแจ้งเตือนจาก "request แรกหลัง reset" ที่ test เป็นผู้ยิง)
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  // CONTRACT §0.8 · ไม่ตั้ง TEST_MODE → /api/test/* ตอบ 404
  app.use('/api/test', (req, res, next) => {
    if (!config.testMode) return sendError(res, 404, 'NOT_FOUND', { message: 'Not Found' });
    return next();
  });

  // CONTRACT §0.7 · ประเมิน SLA/ยกเลิกอัตโนมัติ ก่อนทุก request ยกเว้น /api/test/*
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/test/') && req.path !== '/api/test' && !req.path.startsWith('/static/')) {
      hooks.runRequestHooks({ now: clock.now(), nowIso: clock.nowIso(), req });
    }
    next();
  });

  app.use(loadSession);

  const ctx = { config };
  const loaded = [];
  mountModule(app, path.join(ROUTES_DIR, 'testhooks.js'), ctx, loaded);
  for (const f of listJs(ROUTES_DIR)) if (path.basename(f) !== 'testhooks.js') mountModule(app, f, ctx, loaded);
  for (const f of listJs(WEB_DIR)) mountModule(app, f, ctx, loaded);
  app.locals.loadedRoutes = loaded;

  // 404
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return sendError(res, 404, 'NOT_FOUND', { message: 'Not Found' });
    // eslint-disable-next-line global-require
    return require('../web/layout').sendNotFound(req, res, 'ไม่พบหน้าที่ต้องการ');
  });

  // error handler
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = 500;
    let body;
    if (err instanceof HttpError) {
      status = err.status;
      body = err.toJSON();
    } else if (err && err.name === 'MulterError' && err.code === 'LIMIT_FILE_SIZE') {
      status = 400; body = errorBody('FILE_TOO_LARGE');
    } else if (err && err.name === 'MulterError' && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')) {
      status = 400; body = errorBody('FILE_COUNT');
    } else if (err && err.type === 'entity.parse.failed') {
      status = 400; body = errorBody('BAD_REQUEST');
    } else if (err && err.type === 'entity.too.large') {
      status = 400; body = errorBody('FILE_TOO_LARGE');
    } else {
      console.error(err && err.stack ? err.stack : err);
      body = errorBody('INTERNAL');
    }
    if (res.headersSent) return undefined;
    if (req.path.startsWith('/api/') || req.accepts(['json', 'html']) === 'json') return res.status(status).json(body);
    // eslint-disable-next-line global-require
    return require('../web/layout').sendMessage(req, res, status, body.message);
  });

  return app;
}

module.exports = { createApp };
