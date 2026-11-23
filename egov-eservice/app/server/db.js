'use strict';
// ฐานข้อมูล SQLite (better-sqlite3 · sync) ที่ไฟล์ DB_PATH
//
//   const { db, tx, nextSeq } = require('../db');
//   const row = db.prepare('SELECT * FROM cases WHERE case_no = ?').get(caseNo);
//   const result = tx(() => { ... หลายคำสั่งแบบ atomic ... })();   // หรือ db.transaction(fn)
//   const n = nextSeq('case:2569');   // 31 → 'EG-2569-000031' (เรียกใน transaction เดียวกับการ UPDATE)
//
// reset: resetDatabase() ลบทุกตาราง → สร้างจาก schema.sql + schema-ext/*.sql → เรียก server/seed.js (B02)
// prepared statement ที่บล็อกอื่นเก็บไว้ยังใช้ได้หลัง reset (SQLite re-prepare อัตโนมัติเมื่อ schema เปลี่ยน)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('secure_delete = ON'); // ข้อมูลที่ลบถูกเขียนทับด้วย 0 (PDPA inspection)
db.pragma('busy_timeout = 5000');

const SCHEMA_FILE = path.join(__dirname, 'schema.sql');
const SCHEMA_EXT_DIR = path.join(__dirname, 'schema-ext');

function schemaSql() {
  const parts = [fs.readFileSync(SCHEMA_FILE, 'utf8')];
  if (fs.existsSync(SCHEMA_EXT_DIR)) {
    for (const f of fs.readdirSync(SCHEMA_EXT_DIR).filter((n) => n.endsWith('.sql')).sort()) {
      parts.push(`-- ${f}\n${fs.readFileSync(path.join(SCHEMA_EXT_DIR, f), 'utf8')}`);
    }
  }
  return parts.join('\n');
}

const schemaHash = () => crypto.createHash('sha256').update(schemaSql()).digest('hex');

function applySchema() {
  db.exec(schemaSql());
}

function dropAll() {
  db.pragma('foreign_keys = OFF');
  try {
    const objs = db.prepare(
      "SELECT type, name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'",
    ).all();
    db.transaction(() => {
      for (const o of objs.filter((x) => x.type === 'view')) db.exec(`DROP VIEW IF EXISTS "${o.name}"`);
      for (const o of objs.filter((x) => x.type === 'table')) db.exec(`DROP TABLE IF EXISTS "${o.name}"`);
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()) {
        db.exec('DELETE FROM sqlite_sequence');
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

// เลขลำดับถัดไป (atomic) · ใช้ใน transaction เดียวกับการบันทึกที่ใช้เลขนั้น
const stmtNextSeq = () => db.prepare(
  'INSERT INTO counters(name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value',
);
function nextSeq(name) {
  return stmtNextSeq().get(name).value;
}
// ตั้งค่าล่าสุดที่ใช้ไปแล้ว (seed) เช่น setSeq('case:2569', 30) → nextSeq ได้ 31
function setSeq(name, value) {
  db.prepare('INSERT INTO counters(name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value')
    .run(name, value);
}
function peekSeq(name) {
  const r = db.prepare('SELECT value FROM counters WHERE name = ?').get(name);
  return r ? r.value : 0;
}

function loadSeed() {
  const seedPath = path.join(__dirname, 'seed');
  if (!fs.existsSync(`${seedPath}.js`) && !fs.existsSync(path.join(seedPath, 'index.js'))) return null;
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const mod = require(seedPath);
  const fn = typeof mod === 'function' ? mod : (mod && (mod.seed || mod.run || mod.default));
  return typeof fn === 'function' ? fn : null;
}

// ลบทุกอย่าง → schema ใหม่ → seed (B02: server/seed.js export function seed(ctx) แบบ sync)
function resetDatabase({ seed = true } = {}) {
  dropAll();
  applySchema();
  db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_hash', ?)").run(schemaHash());
  let seeded = false;
  if (seed) {
    const fn = loadSeed();
    if (fn) {
      // eslint-disable-next-line global-require
      const ctx = {
        db, tx, nextSeq, setSeq, peekSeq, config,
        clock: require('./lib/clock'),
        time: require('./lib/time'),
        pii: require('./lib/pii'),
        labels: require('./lib/labels'),
      };
      const r = db.transaction(() => fn(ctx))();
      if (r && typeof r.then === 'function') throw new Error('server/seed.js ต้องเป็นฟังก์ชัน sync (better-sqlite3)');
      seeded = true;
    }
  }
  db.pragma('wal_checkpoint(TRUNCATE)');
  return { seeded };
}

// เรียกตอนเริ่มเซิร์ฟเวอร์: DB ว่าง หรือ schema เปลี่ยน → reset + seed · มีข้อมูลแล้ว → ใช้ต่อ
function ensureReady() {
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  const stored = hasMeta ? db.prepare("SELECT value FROM meta WHERE key = 'schema_hash'").get() : null;
  if (!stored || stored.value !== schemaHash()) return { reset: true, ...resetDatabase() };
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (users === 0) return { reset: true, ...resetDatabase() };
  return { reset: false };
}

const tx = (fn) => db.transaction(fn);

module.exports = { db, tx, nextSeq, setSeq, peekSeq, resetDatabase, ensureReady, applySchema, schemaHash };
