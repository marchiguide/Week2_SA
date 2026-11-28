// Work Management System — HTTP server (zero npm dependencies)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { db } = require('./db');
const { encrypt, decrypt } = require('./crypto');

const PORT = Number(process.env.PORT || 8080);
const TZ = process.env.APP_TZ || 'Asia/Bangkok';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// ---------- time helpers (all dates stored as local "YYYY-MM-DDTHH:mm") ----------
function nowLocal() {
  return new Date().toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T').slice(0, 16);
}
function addDays(localStr, days) {
  const d = new Date(localStr + ':00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 16);
}
function addHours(localStr, hours) {
  const d = new Date(localStr + ':00Z');
  d.setUTCHours(d.getUTCHours() + hours);
  return d.toISOString().slice(0, 16);
}
// a date-only due date means "end of that day"
function dueKey(due) {
  if (!due) return '';
  return due.length === 10 ? due + 'T23:59' : due.slice(0, 16);
}

// ---------- validation ----------
const ENUMS = {
  priority: ['low', 'medium', 'high', 'urgent'],
  status: ['todo', 'in_progress', 'review', 'done'],
  noteCategory: ['general', 'password', 'knowledge', 'idea'],
  eventType: ['event', 'meeting', 'deadline', 'reminder'],
};
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const str = (v, max = 5000) => (v == null ? '' : String(v).slice(0, max).trim());
function requireTitle(body) {
  const t = str(body.title, 200);
  if (!t) throw new HttpError(400, 'กรุณาระบุชื่อ (title)');
  return t;
}
function pick(value, list, fallback) {
  if (value == null || value === '') return fallback;
  if (!list.includes(value)) throw new HttpError(400, `ค่าไม่ถูกต้อง: ${value}`);
  return value;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;
function dateField(v, re, name) {
  const s = str(v, 16);
  if (s && !re.test(s)) throw new HttpError(400, `รูปแบบวันที่ไม่ถูกต้อง: ${name}`);
  return s;
}

// ---------- row mappers ----------
function taskOut(t, now = nowLocal()) {
  const due = dueKey(t.due_date);
  const overdue = !!due && t.status !== 'done' && due < now;
  const dueSoon = !!due && t.status !== 'done' && !overdue && due <= addDays(now, 2);
  return { ...t, overdue, due_soon: dueSoon };
}
function noteOut(n) {
  const { secret_enc, ...rest } = n;
  return { ...rest, pinned: !!n.pinned, has_secret: !!secret_enc };
}
function eventOut(e) { return { ...e, all_day: !!e.all_day }; }

// ---------- tasks ----------
function taskFromBody(b, existing = {}) {
  const merged = { ...existing, ...b };
  const status = pick(merged.status, ENUMS.status, 'todo');
  let progress = Math.max(0, Math.min(100, parseInt(merged.progress ?? 0, 10) || 0));
  if (status === 'done') progress = 100;
  return {
    title: requireTitle(merged),
    description: str(merged.description),
    goal: str(merged.goal, 1000),
    category: str(merged.category, 60) || 'งานทั่วไป',
    priority: pick(merged.priority, ENUMS.priority, 'medium'),
    status,
    assignee: str(merged.assignee, 100),
    start_date: dateField(merged.start_date, DATE_RE, 'start_date'),
    due_date: dateField(merged.due_date, DATETIME_RE, 'due_date'),
    progress,
    meeting_id: merged.meeting_id ? Number(merged.meeting_id) : null,
    completed_at: status === 'done' ? (existing.status === 'done' ? existing.completed_at : nowLocal()) : null,
  };
}
const TASK_COLS = ['title', 'description', 'goal', 'category', 'priority', 'status', 'assignee', 'start_date', 'due_date', 'progress', 'meeting_id', 'completed_at'];

function listTasks(q) {
  const where = [];
  const params = [];
  if (q.status) { where.push('status = ?'); params.push(q.status); }
  if (q.priority) { where.push('priority = ?'); params.push(q.priority); }
  if (q.search) { where.push('(title LIKE ? OR description LIKE ? OR assignee LIKE ?)'); params.push(...Array(3).fill(`%${q.search}%`)); }
  const sql = `SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY (status = 'done'), CASE WHEN due_date = '' THEN 1 ELSE 0 END, due_date,
    CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;
  const now = nowLocal();
  let rows = db.prepare(sql).all(...params).map((t) => taskOut(t, now));
  if (q.overdue === '1') rows = rows.filter((t) => t.overdue);
  return rows;
}

// generic CRUD helpers
function insert(table, cols, data) {
  const ts = nowLocal();
  const sql = `INSERT INTO ${table} (${cols.join(',')}, created_at, updated_at) VALUES (${cols.map(() => '?').join(',')}, ?, ?)`;
  const r = db.prepare(sql).run(...cols.map((c) => data[c]), ts, ts);
  return Number(r.lastInsertRowid);
}
function update(table, cols, id, data) {
  const sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
  db.prepare(sql).run(...cols.map((c) => data[c]), nowLocal(), id);
}
function getRow(table, id) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) throw new HttpError(404, 'ไม่พบข้อมูล');
  return row;
}
function remove(table, id) {
  const r = db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  if (!r.changes) throw new HttpError(404, 'ไม่พบข้อมูล');
}

// ---------- meetings ----------
const MEETING_COLS = ['title', 'meeting_date', 'start_time', 'end_time', 'location', 'chairperson', 'attendees', 'agenda', 'minutes', 'decisions', 'action_items'];
function meetingFromBody(b, existing = {}) {
  const m = { ...existing, ...b };
  const meeting_date = dateField(m.meeting_date, DATE_RE, 'meeting_date');
  if (!meeting_date) throw new HttpError(400, 'กรุณาระบุวันที่ประชุม');
  const time = (v, n) => { const s = str(v, 5); if (s && !/^\d{2}:\d{2}$/.test(s)) throw new HttpError(400, `รูปแบบเวลาไม่ถูกต้อง: ${n}`); return s; };
  return {
    title: requireTitle(m), meeting_date,
    start_time: time(m.start_time, 'start_time'), end_time: time(m.end_time, 'end_time'),
    location: str(m.location, 200), chairperson: str(m.chairperson, 100), attendees: str(m.attendees, 2000),
    agenda: str(m.agenda, 20000), minutes: str(m.minutes, 50000), decisions: str(m.decisions, 20000), action_items: str(m.action_items, 20000),
  };
}
function meetingOut(m) {
  const tasks = db.prepare('SELECT id, title, status FROM tasks WHERE meeting_id = ?').all(m.id);
  return { ...m, linked_tasks: tasks };
}

// ---------- notes ----------
const NOTE_COLS = ['title', 'category', 'content', 'username', 'secret_enc', 'url', 'tags', 'pinned'];
function noteFromBody(b, existing = {}) {
  const n = { ...existing, ...b };
  let secret_enc = existing.secret_enc || '';
  if (Object.prototype.hasOwnProperty.call(b, 'secret')) secret_enc = b.secret ? encrypt(str(b.secret, 2000)) : '';
  return {
    title: requireTitle(n), category: pick(n.category, ENUMS.noteCategory, 'general'),
    content: str(n.content, 50000), username: str(n.username, 200), secret_enc,
    url: str(n.url, 500), tags: str(n.tags, 300), pinned: n.pinned ? 1 : 0,
  };
}

// ---------- events ----------
const EVENT_COLS = ['title', 'type', 'start', 'end', 'all_day', 'location', 'description'];
function eventFromBody(b, existing = {}) {
  const e = { ...existing, ...b };
  const start = dateField(e.start, DATETIME_RE, 'start');
  if (!start) throw new HttpError(400, 'กรุณาระบุวันเวลาเริ่ม');
  const end = dateField(e.end, DATETIME_RE, 'end');
  if (end && dueKey(end) < start) throw new HttpError(400, 'เวลาสิ้นสุดต้องไม่ก่อนเวลาเริ่ม');
  return {
    title: requireTitle(e), type: pick(e.type, ENUMS.eventType, 'event'), start, end,
    all_day: e.all_day ? 1 : 0, location: str(e.location, 200), description: str(e.description, 5000),
  };
}

// ---------- calendar (events + task deadlines + meetings) ----------
function calendar(from, to) {
  if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '')) throw new HttpError(400, 'ต้องระบุ from และ to (YYYY-MM-DD)');
  const toEnd = to + 'T23:59';
  const now = nowLocal();
  const items = [];
  for (const e of db.prepare('SELECT * FROM events WHERE start <= ? AND COALESCE(NULLIF(end, \'\'), start) >= ?').all(toEnd, from)) {
    items.push({ kind: 'event', id: e.id, type: e.type, title: e.title, start: e.start, end: e.end, all_day: !!e.all_day, location: e.location });
  }
  for (const m of db.prepare('SELECT * FROM meetings WHERE meeting_date BETWEEN ? AND ?').all(from, to)) {
    items.push({ kind: 'meeting', id: m.id, type: 'meeting', title: m.title, start: m.meeting_date + (m.start_time ? 'T' + m.start_time : ''), end: m.end_time ? m.meeting_date + 'T' + m.end_time : '', location: m.location });
  }
  for (const t of db.prepare("SELECT * FROM tasks WHERE due_date <> '' AND substr(due_date,1,10) BETWEEN ? AND ?").all(from, to)) {
    const o = taskOut(t, now);
    items.push({ kind: 'task', id: t.id, type: 'deadline', title: t.title, start: t.due_date, status: t.status, priority: t.priority, overdue: o.overdue });
  }
  return items.sort((a, b) => a.start.localeCompare(b.start));
}

// ---------- notifications ----------
function notifications() {
  const now = nowLocal();
  const today = now.slice(0, 10);
  const list = [];
  for (const t of listTasks({})) {
    if (t.status === 'done' || !t.due_date) continue;
    if (t.overdue) list.push({ level: 'danger', kind: 'task', id: t.id, title: t.title, message: `งานเลยกำหนด (${t.due_date.replace('T', ' ')})`, at: t.due_date });
    else if (t.due_soon) list.push({ level: 'warning', kind: 'task', id: t.id, title: t.title, message: `ใกล้ครบกำหนด (${t.due_date.replace('T', ' ')})`, at: t.due_date });
  }
  for (const e of db.prepare("SELECT * FROM events WHERE start >= ? AND start <= ? ").all(today, addHours(now, 24))) {
    if (dueKey(e.start) < now && e.start.length > 10) continue;
    list.push({ level: 'info', kind: 'event', id: e.id, title: e.title, message: `กิจกรรม ${e.start.replace('T', ' ')}`, at: e.start });
  }
  for (const m of db.prepare('SELECT * FROM meetings WHERE meeting_date BETWEEN ? AND ?').all(today, addDays(now, 1).slice(0, 10))) {
    const at = m.meeting_date + 'T' + (m.start_time || '00:00');
    if (m.start_time && at < now) continue;
    list.push({ level: 'info', kind: 'meeting', id: m.id, title: m.title, message: `ประชุม ${m.meeting_date} ${m.start_time || ''}`.trim(), at });
  }
  const order = { danger: 0, warning: 1, info: 2 };
  list.sort((a, b) => order[a.level] - order[b.level] || a.at.localeCompare(b.at));
  return { now, count: list.length, overdue: list.filter((n) => n.level === 'danger').length, items: list };
}

// ---------- dashboard ----------
function dashboard() {
  const now = nowLocal();
  const tasks = listTasks({});
  const by = (k) => tasks.reduce((acc, t) => ((acc[t[k]] = (acc[t[k]] || 0) + 1), acc), {});
  const done = tasks.filter((t) => t.status === 'done');
  const onTime = done.filter((t) => !t.due_date || !t.completed_at || t.completed_at <= dueKey(t.due_date)).length;
  return {
    now,
    totals: {
      tasks: tasks.length, done: done.length, overdue: tasks.filter((t) => t.overdue).length,
      due_soon: tasks.filter((t) => t.due_soon).length,
      meetings: db.prepare('SELECT COUNT(*) c FROM meetings').get().c,
      notes: db.prepare('SELECT COUNT(*) c FROM notes').get().c,
      events_upcoming: db.prepare('SELECT COUNT(*) c FROM events WHERE start >= ?').get(now.slice(0, 10)).c,
    },
    completion_rate: tasks.length ? Math.round((done.length / tasks.length) * 100) : 0,
    on_time_rate: done.length ? Math.round((onTime / done.length) * 100) : 0,
    avg_progress: tasks.length ? Math.round(tasks.reduce((s, t) => s + t.progress, 0) / tasks.length) : 0,
    by_status: by('status'), by_priority: by('priority'),
    upcoming: tasks.filter((t) => t.status !== 'done' && t.due_date).slice(0, 6),
    agenda: calendar(now.slice(0, 10), addDays(now, 7).slice(0, 10)).slice(0, 8),
  };
}

// ---------- router ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
  routes.push({ method, re, keys, handler });
};
function crud(base, table, cols, fromBody, out, list) {
  route('GET', base, (req) => list ? list(req.query) : db.prepare(`SELECT * FROM ${table} ORDER BY id DESC`).all().map(out));
  route('GET', `${base}/:id`, (req) => out(getRow(table, req.params.id)));
  route('POST', base, (req) => { const id = insert(table, cols, fromBody(req.body)); return [201, out(getRow(table, id))]; });
  route('PUT', `${base}/:id`, (req) => { const ex = getRow(table, req.params.id); update(table, cols, ex.id, fromBody(req.body, ex)); return out(getRow(table, ex.id)); });
  route('PATCH', `${base}/:id`, (req) => { const ex = getRow(table, req.params.id); update(table, cols, ex.id, fromBody(req.body, ex)); return out(getRow(table, ex.id)); });
  route('DELETE', `${base}/:id`, (req) => { remove(table, req.params.id); return [204, null]; });
}

route('GET', '/api/health', () => ({ ok: true, app: 'Work Management System', now: nowLocal(), tz: TZ }));
route('GET', '/api/dashboard', () => dashboard());
route('GET', '/api/notifications', () => notifications());
route('GET', '/api/calendar', (req) => calendar(req.query.from, req.query.to));

crud('/api/tasks', 'tasks', TASK_COLS, taskFromBody, (t) => taskOut(t), listTasks);
crud('/api/meetings', 'meetings', MEETING_COLS, meetingFromBody, meetingOut,
  (q) => db.prepare(`SELECT * FROM meetings ${q.search ? 'WHERE title LIKE ? OR minutes LIKE ? OR agenda LIKE ?' : ''} ORDER BY meeting_date DESC, start_time DESC`)
    .all(...(q.search ? Array(3).fill(`%${q.search}%`) : [])).map(meetingOut));
crud('/api/notes', 'notes', NOTE_COLS, noteFromBody, noteOut,
  (q) => {
    const where = []; const p = [];
    if (q.category) { where.push('category = ?'); p.push(q.category); }
    if (q.search) { where.push('(title LIKE ? OR content LIKE ? OR tags LIKE ?)'); p.push(...Array(3).fill(`%${q.search}%`)); }
    return db.prepare(`SELECT * FROM notes ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pinned DESC, updated_at DESC`).all(...p).map(noteOut);
  });
crud('/api/events', 'events', EVENT_COLS, eventFromBody, eventOut);

// reveal an encrypted secret on demand (never included in list responses)
route('GET', '/api/notes/:id/secret', (req) => {
  const n = getRow('notes', req.params.id);
  return { secret: n.secret_enc ? decrypt(n.secret_enc) : '' };
});
// convert meeting action items (one per line) into tasks
route('POST', '/api/meetings/:id/tasks', (req) => {
  const m = getRow('meetings', req.params.id);
  const lines = (m.action_items || '').split('\n').map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean);
  const existing = new Set(db.prepare('SELECT title FROM tasks WHERE meeting_id = ?').all(m.id).map((t) => t.title));
  const due = req.body?.due_date || '';
  const created = [];
  for (const line of lines) {
    // "งาน @ผู้รับผิดชอบ" → assignee
    const [, title, who] = line.match(/^(.*?)(?:\s+@(\S+))?$/);
    if (existing.has(title)) continue;
    const id = insert('tasks', TASK_COLS, taskFromBody({ title, assignee: who || '', category: 'จากการประชุม', meeting_id: m.id, due_date: due, description: `มาจากการประชุม: ${m.title} (${m.meeting_date})` }));
    created.push(taskOut(getRow('tasks', id)));
  }
  return [201, { created }];
});

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function send(res, status, data) {
  if (status === 204) { res.writeHead(204).end(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, decodeURIComponent(url.pathname));
  try {
    let body = {};
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 1_000_000) throw new HttpError(413, 'ข้อมูลใหญ่เกินไป'); chunks.push(c); }
      const raw = Buffer.concat(chunks).toString('utf8');
      if (raw) { try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'JSON ไม่ถูกต้อง'); } }
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
      const out = await r.handler({ params, query: Object.fromEntries(url.searchParams), body });
      return Array.isArray(out) && typeof out[0] === 'number' ? send(res, out[0], out[1]) : send(res, 200, out);
    }
    throw new HttpError(404, 'ไม่พบ endpoint');
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    send(res, status, { error: status === 500 ? 'เกิดข้อผิดพลาดภายในระบบ' : err.message });
  }
});

if (process.env.SEED_DEMO === 'true' && db.prepare('SELECT COUNT(*) c FROM tasks').get().c === 0) {
  require('./seed').seed({ insert, TASK_COLS, MEETING_COLS, NOTE_COLS, EVENT_COLS, taskFromBody, meetingFromBody, noteFromBody, eventFromBody, nowLocal, addDays });
  console.log('[wms] demo data seeded');
}

server.listen(PORT, () => console.log(`[wms] Work Management System running on http://localhost:${PORT} (TZ ${TZ})`));
module.exports = { server };
