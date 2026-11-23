'use strict';
// จุดเริ่มเซิร์ฟเวอร์: node server/index.js
// env: PORT (3000) · DB_PATH (./data/app.db) · TEST_MODE=1 · BUG_MODE=B03,B07 · BASE_URL
const config = require('./config');
const { ensureReady } = require('./db');
const clock = require('./lib/clock');
const bugs = require('./lib/bugs');
const { createApp } = require('./app');

const ready = ensureReady();
const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`[egov] listening on :${config.port}`);
  console.log(`[egov] DB_PATH=${config.dbPath} ${ready.reset ? '(สร้าง/seed ใหม่)' : '(ใช้ข้อมูลเดิม)'}`);
  console.log(`[egov] TEST_MODE=${config.testMode ? '1' : 'off'} · BUG_MODE=${bugs.list().join(',') || '(none)'} · clock=${clock.nowIso()}${clock.isFrozen() ? ' (frozen)' : ''}`);
  console.log(`[egov] routes: ${app.locals.loadedRoutes.join(', ')}`);
});
server.requestTimeout = 120000;

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = { app, server };
