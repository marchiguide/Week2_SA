// Work Management System — SQLite layer (built-in node:sqlite, no native deps)
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'wms.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  goal TEXT DEFAULT '',                 -- SMART goal / expected result
  category TEXT DEFAULT 'งานทั่วไป',
  priority TEXT DEFAULT 'medium',       -- low | medium | high | urgent
  status TEXT DEFAULT 'todo',           -- todo | in_progress | review | done
  assignee TEXT DEFAULT '',
  start_date TEXT DEFAULT '',           -- YYYY-MM-DD
  due_date TEXT DEFAULT '',             -- YYYY-MM-DDTHH:mm (local time)
  progress INTEGER DEFAULT 0,
  meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  meeting_date TEXT NOT NULL,           -- YYYY-MM-DD
  start_time TEXT DEFAULT '',           -- HH:mm
  end_time TEXT DEFAULT '',
  location TEXT DEFAULT '',
  chairperson TEXT DEFAULT '',
  attendees TEXT DEFAULT '',
  agenda TEXT DEFAULT '',
  minutes TEXT DEFAULT '',
  decisions TEXT DEFAULT '',
  action_items TEXT DEFAULT '',         -- one per line
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT DEFAULT 'general',      -- general | password | knowledge | idea
  content TEXT DEFAULT '',
  username TEXT DEFAULT '',
  secret_enc TEXT DEFAULT '',           -- AES-256-GCM encrypted secret
  url TEXT DEFAULT '',
  tags TEXT DEFAULT '',
  pinned INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  type TEXT DEFAULT 'event',            -- event | meeting | deadline | reminder
  start TEXT NOT NULL,                  -- YYYY-MM-DDTHH:mm
  end TEXT DEFAULT '',
  all_day INTEGER DEFAULT 0,
  location TEXT DEFAULT '',
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_events_start ON events(start);
CREATE INDEX IF NOT EXISTS idx_meetings_date ON meetings(meeting_date);
`);

module.exports = { db, DB_PATH };
