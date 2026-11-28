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
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,              -- scrypt$salt$hash
  pin_hash TEXT NOT NULL,               -- scrypt$salt$hash (unlocks stored passwords)
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- sha256 of the cookie token
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,          -- epoch ms (sliding idle timeout)
  vault_until INTEGER DEFAULT 0,        -- epoch ms until which secrets can be revealed
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_events_start ON events(start);
CREATE INDEX IF NOT EXISTS idx_meetings_date ON meetings(meeting_date);
`);

// ---------- migrations for databases created by v1.0 ----------
/** Adds a column when missing. Returns true when it was added (so callers can backfill). */
function addColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (cols.includes(column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  return true;
}
for (const t of ['tasks', 'meetings', 'events']) {
  addColumn(t, 'recurrence', "TEXT DEFAULT ''");        // '' | daily | weekdays | weekly | monthly | yearly
  addColumn(t, 'recurrence_until', "TEXT DEFAULT ''");  // YYYY-MM-DD
  addColumn(t, 'series_id', 'INTEGER');                 // id of the first item in a recurring series
  addColumn(t, 'remind_minutes', 'INTEGER');            // NULL = default, -1 = no reminder
  addColumn(t, 'snooze_until', "TEXT DEFAULT ''");      // hide from notifications until (local datetime)
}
// v1.3
addColumn('tasks', 'project', "TEXT DEFAULT ''");
addColumn('tasks', 'checklist', "TEXT DEFAULT '[]'");   // JSON [{text, done}]
addColumn('tasks', 'blocked', 'INTEGER DEFAULT 0');
addColumn('tasks', 'blocked_reason', "TEXT DEFAULT ''");
addColumn('meetings', 'project', "TEXT DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS saved_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  filter TEXT NOT NULL DEFAULT '{}',    -- JSON of task filters
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project);
CREATE INDEX IF NOT EXISTS idx_meetings_project ON meetings(project);
`);

// v1.4 — multi-user accounts
addColumn('users', 'display_name', "TEXT DEFAULT ''");
// every account created before v1.4 was the single administrator
if (addColumn('users', 'role', "TEXT DEFAULT 'member'")) db.exec("UPDATE users SET role = 'admin'"); // admin | member
addColumn('users', 'active', 'INTEGER DEFAULT 1');
addColumn('users', 'must_reset', 'INTEGER DEFAULT 0');   // 1 = must choose own password + PIN at next login
db.exec("UPDATE users SET display_name = username WHERE display_name = '' OR display_name IS NULL");
addColumn('tasks', 'assignee_user_id', 'INTEGER');       // NULL = free-text assignee (old data / people without an account)
addColumn('tasks', 'created_by', 'INTEGER');
addColumn('meetings', 'created_by', 'INTEGER');
addColumn('events', 'created_by', 'INTEGER');
addColumn('notes', 'owner_id', 'INTEGER');               // password notes are private to their owner
addColumn('saved_views', 'user_id', 'INTEGER');          // NULL = shared with everyone
addColumn('saved_views', 'builtin', 'INTEGER DEFAULT 0');
db.exec(`
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_user ON tasks(assignee_user_id);
CREATE INDEX IF NOT EXISTS idx_views_user ON saved_views(user_id);
`);

/** Notes created before any owner existed (demo seed, v1.3 data, old backups) belong to the first admin. */
function claimOrphans() {
  const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  if (admin) db.prepare('UPDATE notes SET owner_id = ? WHERE owner_id IS NULL').run(admin.id);
}
claimOrphans();

module.exports = { db, DB_PATH, claimOrphans };
