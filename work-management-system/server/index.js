// Work Management System — HTTP server (zero npm dependencies)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { db } = require('./db');
const { encrypt, decrypt } = require('./crypto');
const auth = require('./auth');
const rec = require('./recurrence');
const exp = require('./export');

const PORT = Number(process.env.PORT || 8080);
const TZ = process.env.APP_TZ || 'Asia/Bangkok';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// ---------- time helpers (all dates stored as local "YYYY-MM-DDTHH:mm") ----------
function nowLocal() {
  return new Date().toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T').slice(0, 16);
}
function addMinutes(localStr, minutes) {
  const d = new Date(localStr.slice(0, 16) + ':00Z');
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 16);
}
const addDays = (localStr, days) => addMinutes(localStr, days * 1440);
// a date-only due date means "end of that day"
function dueKey(due) {
  if (!due) return '';
  return due.length === 10 ? due + 'T23:59' : due.slice(0, 16);
}
// start of an event/meeting (date-only = start of the day)
const startKey = (s) => (s.length === 10 ? s + 'T00:00' : s.slice(0, 16));

// default reminder lead time in minutes (overridable per item; -1 = no reminder)
const DEFAULT_REMIND = { task: 2880, event: 1440, meeting: 1440 };
const remindOf = (row, kind) => (row.remind_minutes == null ? DEFAULT_REMIND[kind] : row.remind_minutes);

// ---------- validation ----------
const ENUMS = {
  priority: ['low', 'medium', 'high', 'urgent'],
  status: ['todo', 'in_progress', 'review', 'done'],
  noteCategory: ['general', 'password', 'knowledge', 'idea'],
  eventType: ['event', 'meeting', 'deadline', 'reminder'],
  recurrence: ['', ...rec.RULES],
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
function remindField(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < -1 || n > 43200) throw new HttpError(400, 'ค่าการแจ้งเตือนล่วงหน้าไม่ถูกต้อง');
  return n;
}
function recurrenceFields(m) {
  const recurrence = pick(m.recurrence ?? '', ENUMS.recurrence, '');
  const recurrence_until = recurrence ? dateField(m.recurrence_until, DATE_RE, 'recurrence_until') : '';
  return { recurrence, recurrence_until, remind_minutes: remindField(m.remind_minutes), series_id: m.series_id ?? null, snooze_until: str(m.snooze_until, 16) };
}

// ---------- row mappers ----------
function parseChecklist(s) {
  try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}
function taskOut(t, now = nowLocal()) {
  const due = dueKey(t.due_date);
  const remind = remindOf(t, 'task');
  const overdue = !!due && t.status !== 'done' && due < now;
  const dueSoon = !!due && t.status !== 'done' && !overdue && remind >= 0 && addMinutes(due, -remind) <= now;
  const checklist = parseChecklist(t.checklist);
  return {
    ...t, overdue, due_soon: dueSoon, blocked: !!t.blocked, checklist,
    checklist_done: checklist.filter((c) => c.done).length, checklist_total: checklist.length,
    snoozed: !!t.snooze_until && t.snooze_until > now,
  };
}
function noteOut(n) {
  const { secret_enc, ...rest } = n;
  return { ...rest, pinned: !!n.pinned, has_secret: !!secret_enc };
}
function eventOut(e) { return { ...e, all_day: !!e.all_day }; }

// ---------- generic CRUD helpers ----------
function insert(table, cols, data) {
  const ts = nowLocal();
  const sql = `INSERT INTO ${table} (${cols.join(',')}, created_at, updated_at) VALUES (${cols.map(() => '?').join(',')}, ?, ?)`;
  const r = db.prepare(sql).run(...cols.map((c) => data[c] ?? null), ts, ts);
  return Number(r.lastInsertRowid);
}
function update(table, cols, id, data) {
  const sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
  db.prepare(sql).run(...cols.map((c) => data[c] ?? null), nowLocal(), id);
}
function getRow(table, id) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) throw new HttpError(404, 'ไม่พบข้อมูล');
  return row;
}
const SERIES_COLS = ['recurrence', 'recurrence_until', 'series_id', 'remind_minutes', 'snooze_until'];

// ---------- tasks ----------
const TASK_COLS = ['title', 'description', 'goal', 'category', 'priority', 'status', 'assignee', 'start_date', 'due_date', 'progress', 'meeting_id', 'completed_at',
  'project', 'checklist', 'blocked', 'blocked_reason', ...SERIES_COLS];
function checklistField(v) {
  const list = Array.isArray(v) ? v : parseChecklist(v);
  if (list.length > 50) throw new HttpError(400, 'เช็กลิสต์มีได้สูงสุด 50 ขั้น');
  return list.map((c) => ({ text: str(c?.text, 200), done: !!c?.done })).filter((c) => c.text);
}
function taskFromBody(b, existing = {}) {
  const merged = { ...existing, ...b };
  const status = pick(merged.status, ENUMS.status, 'todo');
  const checklist = checklistField(merged.checklist);
  let progress = Math.max(0, Math.min(100, parseInt(merged.progress ?? 0, 10) || 0));
  // with a checklist, progress follows the ticked steps
  if (checklist.length) progress = Math.round((checklist.filter((c) => c.done).length / checklist.length) * 100);
  if (status === 'done') progress = 100;
  const blocked = status !== 'done' && !!merged.blocked;
  const blocked_reason = blocked ? str(merged.blocked_reason, 300) : '';
  if (blocked && !blocked_reason) throw new HttpError(400, 'กรุณาระบุเหตุผลที่ติดขัด');
  const out = {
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
    project: str(merged.project, 80),
    checklist: JSON.stringify(checklist),
    blocked: blocked ? 1 : 0,
    blocked_reason,
    ...recurrenceFields(merged),
    snooze_until: str(merged.snooze_until, 16),
  };
  if (out.recurrence && !out.due_date) throw new HttpError(400, 'งานที่เกิดซ้ำต้องมีวันกำหนดเสร็จ');
  return out;
}
/** When a recurring task is completed, create the next one (once). */
function spawnNextTask(t) {
  if (!t.recurrence || !t.due_date) return null;
  const series = t.series_id || t.id;
  const anchor = Number((db.prepare('SELECT due_date FROM tasks WHERE id = ?').get(series)?.due_date || t.due_date).slice(8, 10));
  const nextYmd = rec.nextDate(t.due_date.slice(0, 10), t.recurrence, anchor);
  if (!nextYmd || (t.recurrence_until && nextYmd > t.recurrence_until)) return null;
  const nextDue = nextYmd + t.due_date.slice(10);
  if (db.prepare('SELECT id FROM tasks WHERE series_id = ? AND due_date = ?').get(series, nextDue)) return null;
  if (t.series_id == null) db.prepare('UPDATE tasks SET series_id = ? WHERE id = ?').run(t.id, t.id);
  const shift = rec.dayDiff(t.due_date.slice(0, 10), nextYmd);
  const id = insert('tasks', TASK_COLS, {
    ...t, status: 'todo', progress: 0, completed_at: null, series_id: series, blocked: 0, blocked_reason: '', snooze_until: '',
    checklist: JSON.stringify(parseChecklist(t.checklist).map((c) => ({ ...c, done: false }))),
    due_date: nextDue, start_date: t.start_date ? rec.shiftDays(t.start_date, shift) : '',
  });
  return taskOut(getRow('tasks', id));
}
function listTasks(q) {
  const where = [];
  const params = [];
  if (q.status) { where.push('status = ?'); params.push(q.status); }
  if (q.priority) { where.push('priority = ?'); params.push(q.priority); }
  if (q.search) { where.push('(title LIKE ? OR description LIKE ? OR assignee LIKE ? OR project LIKE ?)'); params.push(...Array(4).fill(`%${q.search}%`)); }
  if (q.assignee) { where.push('assignee = ?'); params.push(q.assignee); }
  if (q.project) { where.push('project = ?'); params.push(q.project); }
  if (q.blocked === '1') where.push("blocked = 1 AND status <> 'done'");
  if (q.meeting_id) { where.push('meeting_id = ?'); params.push(Number(q.meeting_id)); }
  const sql = `SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY (status = 'done'), CASE WHEN due_date = '' THEN 1 ELSE 0 END, due_date,
    CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;
  const now = nowLocal();
  let rows = db.prepare(sql).all(...params).map((t) => taskOut(t, now));
  if (q.overdue === '1') rows = rows.filter((t) => t.overdue);
  if (q.due_soon === '1') rows = rows.filter((t) => t.due_soon);
  if (q.due_today === '1') rows = rows.filter((t) => t.status !== 'done' && t.due_date.slice(0, 10) === now.slice(0, 10));
  if (q.no_due === '1') rows = rows.filter((t) => t.status !== 'done' && !t.due_date);
  // unified due-date filter used by the task toolbar and saved views
  if (q.due) {
    const open = (t) => t.status !== 'done';
    const day = (t) => t.due_date.slice(0, 10);
    const tw = weekRange(now, 0); const nw = weekRange(now, 1);
    const f = {
      overdue: (t) => t.overdue, soon: (t) => t.due_soon, today: (t) => open(t) && day(t) === now.slice(0, 10),
      this_week: (t) => open(t) && t.due_date && day(t) >= tw.from && day(t) <= tw.to,
      next_week: (t) => open(t) && t.due_date && day(t) >= nw.from && day(t) <= nw.to,
      none: (t) => open(t) && !t.due_date,
    }[q.due];
    if (!f) throw new HttpError(400, `ตัวกรองวันส่งไม่ถูกต้อง: ${q.due}`);
    rows = rows.filter(f);
  }
  return rows;
}
/** Monday–Sunday week containing `nowStr` (+offset weeks), as YYYY-MM-DD. */
function weekRange(nowStr, offset = 0) {
  const d = new Date(nowStr.slice(0, 10) + 'T00:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
  d.setUTCDate(d.getUTCDate() - dow + offset * 7);
  const from = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 6);
  return { from, to: d.toISOString().slice(0, 10) };
}

// ---------- meetings ----------
const MEETING_COLS = ['title', 'meeting_date', 'start_time', 'end_time', 'location', 'chairperson', 'attendees', 'agenda', 'minutes', 'decisions', 'action_items', 'project', ...SERIES_COLS];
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
    project: str(m.project, 80),
    ...recurrenceFields(m),
  };
}
function meetingOut(m, now = nowLocal()) {
  const tasks = db.prepare('SELECT * FROM tasks WHERE meeting_id = ? ORDER BY id').all(m.id).map((t) => {
    const o = taskOut(t, now);
    return { id: o.id, title: o.title, status: o.status, assignee: o.assignee, due_date: o.due_date, priority: o.priority, progress: o.progress, overdue: o.overdue, blocked: o.blocked, blocked_reason: o.blocked_reason };
  });
  const series_count = m.series_id ? db.prepare('SELECT COUNT(*) c FROM meetings WHERE series_id = ?').get(m.series_id).c : 0;
  const action_stats = { total: tasks.length, done: tasks.filter((t) => t.status === 'done').length, overdue: tasks.filter((t) => t.overdue).length };
  return { ...m, linked_tasks: tasks, series_count, action_stats };
}
/** "- งาน @ชื่อ" lines → [{title, assignee}] (same rule as the UI) */
function parseActionItems(text) {
  return (text || '').split('\n').map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean).map((line) => {
    const [, title, who] = line.match(/^(.*?)(?:\s+@(\S+))?$/);
    return { title: title.slice(0, 200), assignee: who || '' };
  });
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
const EVENT_COLS = ['title', 'type', 'start', 'end', 'all_day', 'location', 'description', ...SERIES_COLS];
function eventFromBody(b, existing = {}) {
  const e = { ...existing, ...b };
  const start = dateField(e.start, DATETIME_RE, 'start');
  if (!start) throw new HttpError(400, 'กรุณาระบุวันเวลาเริ่ม');
  const end = dateField(e.end, DATETIME_RE, 'end');
  if (end && dueKey(end) < start) throw new HttpError(400, 'เวลาสิ้นสุดต้องไม่ก่อนเวลาเริ่ม');
  return {
    title: requireTitle(e), type: pick(e.type, ENUMS.eventType, 'event'), start, end,
    all_day: e.all_day ? 1 : 0, location: str(e.location, 200), description: str(e.description, 5000),
    ...recurrenceFields(e),
  };
}

// ---------- recurring series for meetings / events ----------
const SERIES = {
  meetings: { cols: MEETING_COLS, dateOf: (r) => r.meeting_date, shift: (r, n) => ({ meeting_date: rec.shiftDays(r.meeting_date, n) }),
    blank: { minutes: '', decisions: '', action_items: '', snooze_until: '' } },
  events: { cols: EVENT_COLS, dateOf: (r) => r.start.slice(0, 10), shift: (r, n) => ({ start: rec.shiftDays(r.start, n), end: rec.shiftDays(r.end, n) }), blank: { snooze_until: '' } },
};
/** Generate the following occurrences of a recurring item (the item itself is occurrence #1). */
function expandSeries(table, id) {
  const cfg = SERIES[table];
  const first = getRow(table, id);
  if (!first.recurrence) return 0;
  db.prepare(`UPDATE ${table} SET series_id = ? WHERE id = ?`).run(id, id);
  const firstYmd = cfg.dateOf(first);
  const dates = rec.occurrencesAfter(firstYmd, first.recurrence, first.recurrence_until, nowLocal().slice(0, 10));
  db.exec('BEGIN');
  try {
    for (const ymd of dates) insert(table, cfg.cols, { ...first, ...cfg.blank, ...cfg.shift(first, rec.dayDiff(firstYmd, ymd)), series_id: id });
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return dates.length;
}
function createItem(table, cols, data) {
  const id = insert(table, cols, data);
  const generated = data.recurrence ? expandSeries(table, id) : 0;
  return { id, generated };
}
function updateItem(table, cols, existing, data) {
  // keep series metadata of an existing series; turning recurrence on for a single item creates a new series
  const startsSeries = data.recurrence && !existing.series_id;
  if (existing.series_id) Object.assign(data, { recurrence: existing.recurrence, recurrence_until: existing.recurrence_until, series_id: existing.series_id });
  update(table, cols, existing.id, data);
  return startsSeries ? expandSeries(table, existing.id) : 0;
}
/** DELETE ?scope=future removes this and all later items of the series. */
function deleteItem(table, id, scope) {
  const row = getRow(table, id);
  if (scope === 'future' && row.series_id && SERIES[table]) {
    const col = table === 'meetings' ? 'meeting_date' : 'substr(start,1,10)';
    const r = db.prepare(`DELETE FROM ${table} WHERE series_id = ? AND ${col} >= ?`).run(row.series_id, SERIES[table].dateOf(row));
    return Number(r.changes);
  }
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  return 1;
}

// ---------- calendar (events + task deadlines + meetings) ----------
function calendar(from, to) {
  if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '')) throw new HttpError(400, 'ต้องระบุ from และ to (YYYY-MM-DD)');
  const toEnd = to + 'T23:59';
  const now = nowLocal();
  const items = [];
  for (const e of db.prepare("SELECT * FROM events WHERE start <= ? AND COALESCE(NULLIF(end, ''), start) >= ?").all(toEnd, from)) {
    items.push({ kind: 'event', id: e.id, type: e.type, title: e.title, start: e.start, end: e.end, all_day: !!e.all_day, location: e.location, description: e.description, recurring: !!e.series_id });
  }
  for (const m of db.prepare('SELECT * FROM meetings WHERE meeting_date BETWEEN ? AND ?').all(from, to)) {
    items.push({ kind: 'meeting', id: m.id, type: 'meeting', title: m.title, start: m.meeting_date + (m.start_time ? 'T' + m.start_time : ''), end: m.end_time ? m.meeting_date + 'T' + m.end_time : '', location: m.location, description: m.agenda, recurring: !!m.series_id });
  }
  for (const t of db.prepare("SELECT * FROM tasks WHERE due_date <> '' AND substr(due_date,1,10) BETWEEN ? AND ?").all(from, to)) {
    const o = taskOut(t, now);
    items.push({ kind: 'task', id: t.id, type: 'deadline', title: t.title, start: t.due_date, status: t.status, priority: t.priority, overdue: o.overdue, description: t.description, recurring: !!t.recurrence });
  }
  return items.sort((a, b) => a.start.localeCompare(b.start));
}

// ---------- notifications (respect each item's reminder lead time) ----------
const leadText = (min) => (min >= 1440 && min % 1440 === 0 ? `${min / 1440} วัน` : min >= 60 && min % 60 === 0 ? `${min / 60} ชม.` : `${min} นาที`);
function notifications() {
  const now = nowLocal();
  const today = now.slice(0, 10);
  const horizon = addDays(now, 31); // max reminder lead time is 30 days
  const list = [];
  let snoozed = 0;
  for (const t of listTasks({})) {
    if (t.status === 'done' || !t.due_date) continue;
    if (t.snoozed && (t.overdue || t.due_soon)) { snoozed++; continue; }
    if (t.overdue) list.push({ level: 'danger', kind: 'task', id: t.id, title: t.title, message: `งานเลยกำหนด (${t.due_date.replace('T', ' ')})`, at: t.due_date });
    else if (t.due_soon) list.push({ level: 'warning', kind: 'task', id: t.id, title: t.title, message: `ใกล้ครบกำหนด (${t.due_date.replace('T', ' ')})`, at: t.due_date });
  }
  const upcoming = (kind, row, at, label) => {
    const remind = remindOf(row, kind);
    if (remind < 0) return;
    const allDay = at.length === 10;
    const key = startKey(at);
    if (allDay ? at < today : key < now) return;            // already started
    if (addMinutes(key, -remind) > now) return;              // reminder time not reached yet
    if (row.snooze_until && row.snooze_until > now) { snoozed++; return; }
    list.push({ level: 'info', kind, id: row.id, title: row.title, message: `${label} ${at.replace('T', ' ')}${remind > 0 ? ` · เตือนล่วงหน้า ${leadText(remind)}` : ''}`, at: key });
  };
  for (const e of db.prepare('SELECT * FROM events WHERE start >= ? AND start <= ?').all(today, horizon)) upcoming('event', e, e.all_day ? e.start.slice(0, 10) : e.start, 'กิจกรรม');
  for (const m of db.prepare('SELECT * FROM meetings WHERE meeting_date BETWEEN ? AND ?').all(today, horizon.slice(0, 10))) {
    upcoming('meeting', m, m.start_time ? `${m.meeting_date}T${m.start_time}` : m.meeting_date, 'ประชุม');
  }
  const order = { danger: 0, warning: 1, info: 2 };
  list.sort((a, b) => order[a.level] - order[b.level] || a.at.localeCompare(b.at));
  return { now, count: list.length, overdue: list.filter((n) => n.level === 'danger').length, snoozed, items: list };
}

// ---------- dashboard ----------
function dashboard() {
  const now = nowLocal();
  const tasks = listTasks({});
  const by = (k) => tasks.reduce((acc, t) => ((acc[t[k]] = (acc[t[k]] || 0) + 1), acc), {});
  const done = tasks.filter((t) => t.status === 'done');
  // on-time rate only counts finished tasks that have both a due date and a completion time
  const graded = done.filter((t) => t.due_date && t.completed_at);
  const onTime = graded.filter((t) => t.completed_at <= dueKey(t.due_date)).length;
  const today = now.slice(0, 10);
  const open = tasks.filter((t) => t.status !== 'done');
  const brief = (t) => ({ id: t.id, title: t.title, due_date: t.due_date, priority: t.priority, status: t.status, assignee: t.assignee, overdue: t.overdue, due_soon: t.due_soon, recurrence: t.recurrence });
  const nextMeeting = db.prepare(`SELECT * FROM meetings WHERE meeting_date > ? OR (meeting_date = ? AND (start_time = '' OR start_time >= ?))
    ORDER BY meeting_date, start_time LIMIT 1`).get(today, today, now.slice(11, 16));
  const overdueList = open.filter((t) => t.overdue);
  const dueTodayList = open.filter((t) => !t.overdue && t.due_date.slice(0, 10) === today);
  const noDueList = open.filter((t) => !t.due_date);
  return {
    now,
    totals: {
      tasks: tasks.length, done: done.length, overdue: tasks.filter((t) => t.overdue).length,
      due_soon: tasks.filter((t) => t.due_soon).length,
      blocked: tasks.filter((t) => t.status !== 'done' && t.blocked).length,
      meetings: db.prepare('SELECT COUNT(*) c FROM meetings WHERE meeting_date <= ?').get(now.slice(0, 10)).c,
      notes: db.prepare('SELECT COUNT(*) c FROM notes').get().c,
      events_upcoming: db.prepare('SELECT COUNT(*) c FROM events WHERE start >= ? AND start <= ?').get(now.slice(0, 10), addDays(now, 30)).c,
    },
    completion_rate: tasks.length ? Math.round((done.length / tasks.length) * 100) : 0,
    on_time: { on_time: onTime, total: graded.length, rate: graded.length ? Math.round((onTime / graded.length) * 100) : null },
    today: {
      overdue: overdueList.slice(0, 5).map(brief), overdue_count: overdueList.length,
      due_today: dueTodayList.slice(0, 5).map(brief), due_today_count: dueTodayList.length,
      no_due: noDueList.slice(0, 5).map(brief), no_due_count: noDueList.length,
      next_meeting: nextMeeting ? { id: nextMeeting.id, title: nextMeeting.title, meeting_date: nextMeeting.meeting_date, start_time: nextMeeting.start_time, location: nextMeeting.location, recurring: !!nextMeeting.series_id } : null,
    },
    avg_progress: tasks.length ? Math.round(tasks.reduce((s, t) => s + t.progress, 0) / tasks.length) : 0,
    by_status: by('status'), by_priority: by('priority'),
    upcoming: open.filter((t) => t.due_date).slice(0, 6),
    upcoming_count: open.filter((t) => t.due_date).length,
    agenda: calendar(now.slice(0, 10), addDays(now, 7).slice(0, 10)).slice(0, 8),
  };
}

// ---------- router ----------
const routes = [];
/** opts.public: no login needed · opts.bodyLimit: max request bytes */
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
  routes.push({ method, re, keys, handler, ...opts });
};
/** A raw response (custom headers / non-JSON body). */
const raw = (status, body, headers = {}) => ({ __raw: true, status, body, headers });

route('GET', '/api/health', () => ({ ok: true, app: 'Work Management System', now: nowLocal(), tz: TZ }), { public: true });

// ----- auth -----
const ipOf = (req) => req.socket.remoteAddress || 'unknown';
function withCookie(cookie, status, data) { return raw(status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookie }); }

route('GET', '/api/auth/status', (req) => {
  const s = req.auth;
  return {
    setup_required: auth.userCount() === 0,
    authenticated: !!s,
    username: s?.user.username || null,
    vault_unlocked_until: s && s.session.vault_until > Date.now() ? s.session.vault_until : 0,
  };
}, { public: true });

route('POST', '/api/auth/setup', (req) => {
  if (auth.userCount() > 0) throw new HttpError(409, 'ตั้งค่าบัญชีผู้ดูแลไปแล้ว');
  const { username, password, pin } = req.body;
  const err = auth.validateUsername(username) || auth.validatePassword(password) || auth.validatePin(pin);
  if (err) throw new HttpError(400, err);
  const id = auth.createUser(username, password, pin, nowLocal());
  return withCookie(auth.createSession(id), 201, { ok: true, username: username.trim() });
}, { public: true });

route('POST', '/api/auth/login', (req) => {
  const key = 'login:' + ipOf(req);
  const wait = auth.checkLock(key);
  if (wait) throw new HttpError(429, `พยายามเข้าสู่ระบบผิดหลายครั้ง กรุณารอ ${wait} วินาที`);
  const user = auth.findUser(req.body.username);
  // always run a hash comparison to avoid leaking which usernames exist
  const ok = auth.verifySecret(req.body.password, user?.pass_hash || 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
  if (!user || !ok) { auth.recordFail(key); throw new HttpError(401, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง'); }
  auth.clearFails(key);
  return withCookie(auth.createSession(user.id), 200, { ok: true, username: user.username });
}, { public: true });

route('POST', '/api/auth/logout', (req) => {
  if (req.auth) auth.destroySession(req.auth.session.token_hash);
  return withCookie(auth.clearCookie(), 200, { ok: true });
}, { public: true });

route('POST', '/api/auth/password', (req) => {
  const { current_password, new_password } = req.body;
  if (!auth.verifySecret(current_password, req.auth.user.pass_hash)) throw new HttpError(403, 'รหัสผ่านปัจจุบันไม่ถูกต้อง');
  const err = auth.validatePassword(new_password);
  if (err) throw new HttpError(400, err);
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(auth.hashSecret(new_password), req.auth.user.id);
  // sign out other sessions
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(req.auth.user.id, req.auth.session.token_hash);
  return { ok: true };
});

route('POST', '/api/auth/pin', (req) => {
  const { current_password, new_pin } = req.body;
  if (!auth.verifySecret(current_password, req.auth.user.pass_hash)) throw new HttpError(403, 'รหัสผ่านปัจจุบันไม่ถูกต้อง');
  const err = auth.validatePin(new_pin);
  if (err) throw new HttpError(400, err);
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(auth.hashSecret(new_pin), req.auth.user.id);
  auth.lockVault(req.auth.session.token_hash);
  return { ok: true };
});

route('POST', '/api/auth/unlock', (req) => {
  const key = 'pin:' + req.auth.session.token_hash;
  const wait = auth.checkLock(key);
  if (wait) throw new HttpError(429, `ใส่ PIN ผิดหลายครั้ง กรุณารอ ${wait} วินาที`);
  if (!auth.verifySecret(req.body.pin, req.auth.user.pin_hash)) { auth.recordFail(key); throw new HttpError(403, 'PIN ไม่ถูกต้อง'); }
  auth.clearFails(key);
  return { ok: true, vault_unlocked_until: auth.unlockVault(req.auth.session.token_hash) };
});
route('POST', '/api/auth/lock', (req) => { auth.lockVault(req.auth.session.token_hash); return { ok: true }; });

// ----- data -----
route('GET', '/api/dashboard', () => dashboard());
route('GET', '/api/notifications', () => notifications());
route('GET', '/api/calendar', (req) => calendar(req.query.from, req.query.to));

// tasks
route('GET', '/api/tasks', (req) => listTasks(req.query));
route('GET', '/api/tasks/:id', (req) => taskOut(getRow('tasks', req.params.id)));
route('POST', '/api/tasks', (req) => [201, taskOut(getRow('tasks', insert('tasks', TASK_COLS, taskFromBody(req.body))))]);
const saveTask = (req) => {
  const ex = getRow('tasks', req.params.id);
  const data = taskFromBody(req.body, ex);
  update('tasks', TASK_COLS, ex.id, data);
  const next = ex.status !== 'done' && data.status === 'done' ? spawnNextTask({ ...ex, ...data, id: ex.id }) : null;
  return { ...taskOut(getRow('tasks', ex.id)), next_task: next };
};
route('PUT', '/api/tasks/:id', saveTask);
route('PATCH', '/api/tasks/:id', saveTask);
route('DELETE', '/api/tasks/:id', (req) => { getRow('tasks', req.params.id); db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id); return [204, null]; });

// meetings & events (support recurring series)
function seriesCrud(base, table, cols, fromBody, out, list) {
  route('GET', base, (req) => list(req.query));
  route('GET', `${base}/:id`, (req) => out(getRow(table, req.params.id)));
  route('POST', base, (req) => { const { id, generated } = createItem(table, cols, fromBody(req.body)); return [201, { ...out(getRow(table, id)), generated }]; });
  const save = (req) => { const ex = getRow(table, req.params.id); const generated = updateItem(table, cols, ex, fromBody(req.body, ex)); return { ...out(getRow(table, ex.id)), generated }; };
  route('PUT', `${base}/:id`, save);
  route('PATCH', `${base}/:id`, save);
  route('DELETE', `${base}/:id`, (req) => { const n = deleteItem(table, req.params.id, req.query.scope); return { deleted: n }; });
}
seriesCrud('/api/meetings', 'meetings', MEETING_COLS, meetingFromBody, meetingOut,
  (q) => db.prepare(`SELECT * FROM meetings ${q.search ? 'WHERE title LIKE ? OR minutes LIKE ? OR agenda LIKE ?' : ''} ORDER BY meeting_date DESC, start_time DESC`)
    .all(...(q.search ? Array(3).fill(`%${q.search}%`) : [])).filter((m) => !q.project || m.project === q.project).map((m) => meetingOut(m)));
seriesCrud('/api/events', 'events', EVENT_COLS, eventFromBody, eventOut,
  () => db.prepare('SELECT * FROM events ORDER BY start').all().map(eventOut));

// notes
route('GET', '/api/notes', (req) => {
  const q = req.query; const where = []; const p = [];
  if (q.category) { where.push('category = ?'); p.push(q.category); }
  if (q.search) { where.push('(title LIKE ? OR content LIKE ? OR tags LIKE ?)'); p.push(...Array(3).fill(`%${q.search}%`)); }
  return db.prepare(`SELECT * FROM notes ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pinned DESC, updated_at DESC`).all(...p).map(noteOut);
});
route('GET', '/api/notes/:id', (req) => noteOut(getRow('notes', req.params.id)));
route('POST', '/api/notes', (req) => [201, noteOut(getRow('notes', insert('notes', NOTE_COLS, noteFromBody(req.body))))]);
const saveNote = (req) => { const ex = getRow('notes', req.params.id); update('notes', NOTE_COLS, ex.id, noteFromBody(req.body, ex)); return noteOut(getRow('notes', ex.id)); };
route('PUT', '/api/notes/:id', saveNote);
route('PATCH', '/api/notes/:id', saveNote);
route('DELETE', '/api/notes/:id', (req) => { getRow('notes', req.params.id); db.prepare('DELETE FROM notes WHERE id = ?').run(req.params.id); return [204, null]; });
// reveal an encrypted secret — only while the vault is unlocked with the PIN
route('GET', '/api/notes/:id/secret', (req) => {
  if (!(req.auth.session.vault_until > Date.now())) throw new HttpError(423, 'กรุณาใส่ PIN เพื่อปลดล็อกการดูรหัสผ่าน');
  const n = getRow('notes', req.params.id);
  return { secret: n.secret_enc ? decrypt(n.secret_enc) : '' };
});

// meeting action items → tasks.
// body.items = [{title, assignee, due_date, priority}] creates exactly those (chosen in the minutes form);
// without items, every action-item line that is not a task yet is created (v1.0 behaviour).
route('POST', '/api/meetings/:id/tasks', (req) => {
  const m = getRow('meetings', req.params.id);
  const existing = new Set(db.prepare('SELECT title FROM tasks WHERE meeting_id = ?').all(m.id).map((t) => t.title));
  const items = Array.isArray(req.body?.items) ? req.body.items : parseActionItems(m.action_items).map((a) => ({ ...a, due_date: req.body?.due_date || '' }));
  if (items.length > 50) throw new HttpError(400, 'สร้างได้ครั้งละไม่เกิน 50 งาน');
  // validate everything first so a bad row creates nothing
  const rows = items.map((it) => taskFromBody({
    title: it.title, assignee: it.assignee || '', due_date: it.due_date || '', priority: it.priority || 'medium',
    category: 'จากการประชุม', meeting_id: m.id, project: m.project || '',
    description: `มาจากการประชุม: ${m.title} (${m.meeting_date})`,
  })).filter((t) => !existing.has(t.title));
  const created = [];
  db.exec('BEGIN');
  try {
    for (const t of rows) { if (existing.has(t.title)) continue; existing.add(t.title); created.push(taskOut(getRow('tasks', insert('tasks', TASK_COLS, t)))); }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return [201, { created }];
});

// ----- snooze a reminder from the bell (due date stays the same) -----
route('POST', '/api/notifications/snooze', (req) => {
  const { kind, id, preset, until } = req.body;
  const table = { task: 'tasks', event: 'events', meeting: 'meetings' }[kind];
  if (!table) throw new HttpError(400, 'ประเภทรายการไม่ถูกต้อง');
  getRow(table, Number(id));
  const now = nowLocal();
  let snoozeUntil;
  if (preset === '1h') snoozeUntil = addMinutes(now, 60);
  else if (preset === 'tomorrow') snoozeUntil = addDays(now, 1).slice(0, 10) + 'T09:00';
  else if (preset === 'clear') snoozeUntil = '';
  else if (DATETIME_RE.test(until || '') && until.length === 16 && until > now) snoozeUntil = until;
  else throw new HttpError(400, 'กรุณาเลือกเวลาเลื่อนเตือน');
  db.prepare(`UPDATE ${table} SET snooze_until = ? WHERE id = ?`).run(snoozeUntil, Number(id));
  return { ok: true, snooze_until: snoozeUntil };
});

// ----- saved task views (one-click shortcuts) -----
const VIEW_KEYS = ['status', 'priority', 'assignee', 'project', 'due', 'blocked', 'search'];
function viewOut(v) { let filter = {}; try { filter = JSON.parse(v.filter); } catch {} return { ...v, filter, count: listTasks(filter).length }; }
route('GET', '/api/views', () => db.prepare('SELECT * FROM saved_views ORDER BY id').all().map(viewOut));
route('POST', '/api/views', (req) => {
  const name = str(req.body.name, 60);
  if (!name) throw new HttpError(400, 'กรุณาตั้งชื่อมุมมอง');
  const filter = Object.fromEntries(Object.entries(req.body.filter || {}).filter(([k, v]) => VIEW_KEYS.includes(k) && v !== '' && v != null).map(([k, v]) => [k, String(v).slice(0, 100)]));
  if (!Object.keys(filter).length) throw new HttpError(400, 'เลือกตัวกรองอย่างน้อย 1 อย่างก่อนบันทึกมุมมอง');
  listTasks(filter); // validates values
  if (db.prepare('SELECT COUNT(*) c FROM saved_views').get().c >= 30) throw new HttpError(400, 'บันทึกมุมมองได้สูงสุด 30 รายการ');
  const r = db.prepare('INSERT INTO saved_views (name, filter, created_at) VALUES (?, ?, ?)').run(name, JSON.stringify(filter), nowLocal());
  return [201, viewOut(getRow('saved_views', Number(r.lastInsertRowid)))];
});
route('DELETE', '/api/views/:id', (req) => { getRow('saved_views', req.params.id); db.prepare('DELETE FROM saved_views WHERE id = ?').run(req.params.id); return [204, null]; });

// ----- people & projects -----
route('GET', '/api/assignees', () => db.prepare("SELECT assignee AS name, COUNT(*) AS total, SUM(status <> 'done') AS open FROM tasks WHERE assignee <> '' GROUP BY assignee ORDER BY assignee").all());
function projectSummary(name, now) {
  const tasks = listTasks({ project: name });
  const open = tasks.filter((t) => t.status !== 'done');
  const meetings = db.prepare('SELECT * FROM meetings WHERE project = ? ORDER BY meeting_date DESC, start_time DESC').all(name);
  const today = now.slice(0, 10);
  return {
    name, total: tasks.length, done: tasks.length - open.length, open: open.length,
    overdue: open.filter((t) => t.overdue).length, blocked: open.filter((t) => t.blocked).length,
    progress: tasks.length ? Math.round(tasks.reduce((s, t) => s + t.progress, 0) / tasks.length) : 0,
    next_due: open.filter((t) => t.due_date).map((t) => t.due_date).sort()[0] || null,
    meetings: meetings.length,
    next_meeting: meetings.filter((m) => m.meeting_date >= today).sort((a, b) => (a.meeting_date + a.start_time).localeCompare(b.meeting_date + b.start_time))[0]?.meeting_date || null,
  };
}
route('GET', '/api/projects', () => {
  const now = nowLocal();
  const names = db.prepare("SELECT project FROM tasks WHERE project <> '' UNION SELECT project FROM meetings WHERE project <> '' ORDER BY 1").all().map((r) => r.project);
  return names.map((n) => projectSummary(n, now));
});
route('GET', '/api/project', (req) => {
  const name = str(req.query.name, 80);
  if (!name) throw new HttpError(400, 'กรุณาระบุชื่อโครงการ');
  const now = nowLocal();
  const s = projectSummary(name, now);
  if (!s.total && !s.meetings) throw new HttpError(404, 'ไม่พบโครงการนี้');
  const tasks = listTasks({ project: name });
  const today = now.slice(0, 10);
  const meetings = db.prepare('SELECT * FROM meetings WHERE project = ? ORDER BY meeting_date DESC, start_time DESC').all(name).map((m) => meetingOut(m, now));
  const keyDates = [
    ...tasks.filter((t) => t.status !== 'done' && t.due_date).map((t) => ({ kind: 'task', id: t.id, title: t.title, at: t.due_date, overdue: t.overdue })),
    ...meetings.filter((m) => m.meeting_date >= today).map((m) => ({ kind: 'meeting', id: m.id, title: m.title, at: m.meeting_date + (m.start_time ? 'T' + m.start_time : '') })),
  ].sort((a, b) => a.at.localeCompare(b.at)).slice(0, 12);
  return {
    ...s,
    open_tasks: tasks.filter((t) => t.status !== 'done'),
    done_tasks: tasks.filter((t) => t.status === 'done').sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || '')).slice(0, 10),
    key_dates: keyDates,
    meeting_list: meetings.slice(0, 20),
  };
});

// ----- weekly summary (copy into the team chat) -----
route('GET', '/api/summary/weekly', (req) => {
  const now = nowLocal();
  const offset = req.query.week === 'last' ? -1 : 0;
  const wk = weekRange(now, offset);
  const nextWk = weekRange(now, offset + 1);
  const tasks = listTasks({});
  const done = tasks.filter((t) => t.status === 'done' && t.completed_at && t.completed_at.slice(0, 10) >= wk.from && t.completed_at.slice(0, 10) <= wk.to);
  const overdue = tasks.filter((t) => t.overdue);
  const blocked = tasks.filter((t) => t.status !== 'done' && t.blocked);
  const upcoming = tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date.slice(0, 10) >= nextWk.from && t.due_date.slice(0, 10) <= nextWk.to);
  const TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const th = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return `${d} ${TH[m - 1]}${s.length > 10 ? ' ' + s.slice(11, 16) : ''}`; };
  const who = (t) => (t.assignee ? ` (@${t.assignee})` : '');
  const section = (title, list, fmt) => `${title} (${list.length})\n${list.length ? list.map((t) => '• ' + fmt(t)).join('\n') : '• -'}`;
  const text = [
    `📋 สรุปงานประจำสัปดาห์ ${th(wk.from)} – ${th(wk.to)} ${Number(wk.to.slice(0, 4)) + 543}`,
    '',
    section('✅ เสร็จแล้ว', done, (t) => `${t.title}${who(t)}`),
    '',
    section('⚠️ เลยกำหนด', overdue, (t) => `${t.title}${who(t)} — กำหนด ${th(t.due_date)}`),
    '',
    section('🚧 ติดขัด', blocked, (t) => `${t.title}${who(t)} — ${t.blocked_reason}`),
    '',
    section(`📅 ถึงกำหนดสัปดาห์หน้า (${th(nextWk.from)} – ${th(nextWk.to)})`, upcoming, (t) => `${t.title}${who(t)} — ${th(t.due_date)}`),
  ].join('\n');
  const brief = (t) => ({ id: t.id, title: t.title, assignee: t.assignee, due_date: t.due_date, completed_at: t.completed_at, blocked_reason: t.blocked_reason, project: t.project });
  return { week: wk, next_week: nextWk, done: done.map(brief), overdue: overdue.map(brief), blocked: blocked.map(brief), upcoming: upcoming.map(brief), text };
});

// ----- backup / export -----
const stampName = () => nowLocal().replace(/[-:]/g, '').replace('T', '-');
route('GET', '/api/export/backup', () => raw(200, JSON.stringify(exp.buildBackup(nowLocal()), null, 2), {
  'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="wms-backup-${stampName()}.json"`,
}));
route('POST', '/api/import/backup', (req) => {
  const { current_password, backup } = req.body;
  if (!auth.verifySecret(current_password, req.auth.user.pass_hash)) throw new HttpError(403, 'รหัสผ่านไม่ถูกต้อง');
  try { return { ok: true, restored: exp.restoreBackup(backup) }; } catch (err) { throw new HttpError(400, err.message); }
}, { bodyLimit: 25_000_000 });
route('GET', '/api/export/tasks.csv', () => raw(200, exp.tasksCsv(listTasks({})), {
  'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="wms-tasks-${stampName()}.csv"`,
}));
route('GET', '/api/export/calendar.ics', (req) => {
  const now = nowLocal();
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : addDays(now, -90).slice(0, 10);
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : addDays(now, 365).slice(0, 10);
  return raw(200, exp.makeIcs(calendar(from, to), { tz: TZ, nowLocal: now }), {
    'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="wms-calendar-${stampName()}.ics"`,
  });
});

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};
function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  fs.createReadStream(file).pipe(res);
}

function send(res, status, data, extra = {}) {
  if (status === 204) { res.writeHead(204, extra).end(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) {
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
    return serveStatic(req, res, pathname);
  }
  let cookie;
  try {
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'ไม่พบ endpoint');
    req.auth = auth.getSession(req);
    cookie = req.auth?.setCookie;
    if (!r.public && !req.auth) throw new HttpError(401, 'กรุณาเข้าสู่ระบบ');
    let body = {};
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      // JSON-only writes: blocks cross-site HTML form posts (CSRF) in addition to SameSite=Strict
      if (!(req.headers['content-type'] || '').includes('application/json')) throw new HttpError(415, 'ต้องส่งข้อมูลเป็น JSON');
      const limit = r.bodyLimit || 1_000_000;
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, 'ข้อมูลใหญ่เกินไป'); chunks.push(c); }
      const text = Buffer.concat(chunks).toString('utf8');
      if (text) { try { body = JSON.parse(text); } catch { throw new HttpError(400, 'JSON ไม่ถูกต้อง'); } }
    }
    const m = url.pathname.match(r.re);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
    Object.assign(req, { params, query: Object.fromEntries(url.searchParams), body });
    const out = await r.handler(req);
    const extra = cookie ? { 'Set-Cookie': cookie } : {};
    if (out && out.__raw) {
      res.writeHead(out.status, { 'Cache-Control': 'no-store', ...extra, ...out.headers });
      return res.end(out.body);
    }
    return Array.isArray(out) && typeof out[0] === 'number' ? send(res, out[0], out[1], extra) : send(res, 200, out, extra);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    send(res, status, { error: status === 500 ? 'เกิดข้อผิดพลาดภายในระบบ' : err.message }, cookie ? { 'Set-Cookie': cookie } : {});
  }
});

if (process.env.SEED_DEMO === 'true' && db.prepare('SELECT COUNT(*) c FROM tasks').get().c === 0) {
  require('./seed').seed({ addView: (name, filter) => db.prepare('INSERT INTO saved_views (name, filter, created_at) VALUES (?, ?, ?)').run(name, JSON.stringify(filter), nowLocal()), insert, createItem, TASK_COLS, MEETING_COLS, NOTE_COLS, EVENT_COLS, taskFromBody, meetingFromBody, noteFromBody, eventFromBody, nowLocal, addDays });
  console.log('[wms] demo data seeded');
}

server.listen(PORT, () => console.log(`[wms] Work Management System running on http://localhost:${PORT} (TZ ${TZ})`));
module.exports = { server };
