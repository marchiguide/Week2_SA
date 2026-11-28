// API tests — run against a FRESH instance (empty DB, SEED_DEMO=false):
//   BASE_URL=http://localhost:8081 node --test tests/api.test.js
// The first run creates the admin account via /api/auth/setup.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

const BASE = process.env.BASE_URL || 'http://localhost:8080';
const USER = process.env.TEST_USER || 'admin';
const PASS = process.env.TEST_PASS || 'test-password-123';
const PIN = process.env.TEST_PIN || '2468';
let cookie = '';

async function request(jar, method, path, body, { auth = true, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth && jar.cookie ? { Cookie: jar.cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set && auth) jar.cookie = set.split(';')[0];
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
// the admin session (global `cookie`, also used for raw fetches below)
const adminJar = { get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
const call = (...args) => request(adminJar, ...args);
/** a separate browser session (its own cookie) — used for the member account */
function makeClient() { const jar = { cookie: '' }; return { jar, call: (...args) => request(jar, ...args) }; }
// local Bangkok-ish date helpers (tests only need relative days)
const iso = (offsetDays, time = '10:00') => { const d = new Date(Date.now() + 7 * 3600e3 + offsetDays * 864e5); return d.toISOString().slice(0, 10) + 'T' + time; };

before(async () => {
  const st = await call('GET', '/api/auth/status', null, { auth: false });
  if (st.data.setup_required) {
    const r = await call('POST', '/api/auth/setup', { username: USER, password: PASS, pin: PIN });
    assert.equal(r.status, 201);
  } else {
    const r = await call('POST', '/api/auth/login', { username: USER, password: PASS });
    assert.equal(r.status, 200, 'login failed — run tests against a fresh instance or set TEST_USER/TEST_PASS/TEST_PIN');
  }
});

// ---------------- auth ----------------
test('health is public, data requires login', async () => {
  assert.equal((await call('GET', '/api/health', null, { auth: false })).status, 200);
  assert.equal((await call('GET', '/api/tasks', null, { auth: false })).status, 401);
  assert.equal((await call('GET', '/api/export/backup', null, { auth: false })).status, 401);
});

test('setup cannot run twice; wrong password rejected', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'x2', password: 'whatever123', pin: '1111' }, { auth: false })).status, 409);
  assert.equal((await call('POST', '/api/auth/login', { username: USER, password: 'wrong-password' }, { auth: false })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { username: 'nobody', password: 'wrong-password' }, { auth: false })).status, 401);
});

test('session cookie is HttpOnly + SameSite=Strict', async () => {
  const res = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: PASS }) });
  const c = res.headers.get('set-cookie');
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Strict/);
});

test('writes must be JSON (blocks cross-site form posts)', async () => {
  const r = await call('POST', '/api/tasks', null, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(r.status, 415);
});

test('notes: secret encrypted, hidden, and only revealed after PIN unlock', async () => {
  await call('POST', '/api/auth/lock');
  const c = await call('POST', '/api/notes', { title: 'TEST secret', category: 'password', username: 'u', secret: 'P@ss-123' });
  assert.equal(c.status, 201);
  assert.equal(c.data.has_secret, true);
  assert.ok(!JSON.stringify(c.data).includes('P@ss-123'), 'secret must not be echoed');
  const list = await call('GET', '/api/notes?category=password');
  assert.ok(!JSON.stringify(list.data).includes('P@ss-123'));
  assert.ok(!JSON.stringify(list.data).includes('secret_enc'));
  assert.equal((await call('GET', `/api/notes/${c.data.id}/secret`)).status, 423, 'locked vault');
  assert.equal((await call('POST', '/api/auth/unlock', { pin: '0000' })).status, 403, 'wrong PIN');
  const u = await call('POST', '/api/auth/unlock', { pin: PIN });
  assert.equal(u.status, 200);
  assert.ok(u.data.vault_unlocked_until > Date.now());
  assert.equal((await call('GET', `/api/notes/${c.data.id}/secret`)).data.secret, 'P@ss-123');
  await call('PUT', `/api/notes/${c.data.id}`, { title: 'TEST secret renamed' });
  assert.equal((await call('GET', `/api/notes/${c.data.id}/secret`)).data.secret, 'P@ss-123', 'update without secret keeps it');
  await call('POST', '/api/auth/lock');
  assert.equal((await call('GET', `/api/notes/${c.data.id}/secret`)).status, 423, 'locked again');
  await call('DELETE', `/api/notes/${c.data.id}`);
});

// ---------------- core ----------------
test('task CRUD + overdue flag + notification', async () => {
  const c = await call('POST', '/api/tasks', { title: 'TEST overdue task', priority: 'urgent', due_date: iso(-3) });
  assert.equal(c.status, 201);
  assert.equal(c.data.overdue, true);
  const n = await call('GET', '/api/notifications');
  assert.ok(n.data.items.some((i) => i.kind === 'task' && i.id === c.data.id && i.level === 'danger'));
  const done = await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'done' });
  assert.equal(done.data.overdue, false);
  assert.equal(done.data.progress, 100);
  assert.equal(done.data.next_task, null, 'non-recurring task spawns nothing');
  const n2 = await call('GET', '/api/notifications');
  assert.ok(!n2.data.items.some((i) => i.kind === 'task' && i.id === c.data.id));
  assert.equal((await call('DELETE', `/api/tasks/${c.data.id}`)).status, 204);
  assert.equal((await call('GET', `/api/tasks/${c.data.id}`)).status, 404);
});

test('validation errors', async () => {
  assert.equal((await call('POST', '/api/tasks', { title: '' })).status, 400);
  assert.equal((await call('POST', '/api/tasks', { title: 'x', priority: 'bogus' })).status, 400);
  assert.equal((await call('POST', '/api/tasks', { title: 'x', due_date: '28/11/2026' })).status, 400);
  assert.equal((await call('POST', '/api/tasks', { title: 'x', recurrence: 'weekly' })).status, 400, 'recurring task needs due date');
  assert.equal((await call('POST', '/api/tasks', { title: 'x', recurrence: 'hourly', due_date: iso(1) })).status, 400);
  assert.equal((await call('POST', '/api/tasks', { title: 'x', remind_minutes: 99999 })).status, 400);
  assert.equal((await call('POST', '/api/meetings', { title: 'no date' })).status, 400);
  assert.equal((await call('POST', '/api/events', { title: 'bad', start: iso(2), end: iso(1) })).status, 400);
  assert.equal((await call('GET', '/api/calendar')).status, 400);
});

// ---------------- reminders ----------------
test('custom reminder lead time controls "due soon"', async () => {
  const far = await call('POST', '/api/tasks', { title: 'TEST remind 1w', due_date: iso(5), remind_minutes: 10080 });
  assert.equal(far.data.due_soon, true, '5 days ahead with 1-week reminder');
  const def = await call('POST', '/api/tasks', { title: 'TEST remind default', due_date: iso(5) });
  assert.equal(def.data.due_soon, false, '5 days ahead with default 2-day reminder');
  const off = await call('POST', '/api/tasks', { title: 'TEST remind off', due_date: iso(0, '23:59'), remind_minutes: -1 });
  assert.equal(off.data.due_soon, false, 'reminder disabled');
  for (const t of [far, def, off]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('event reminder appears only inside its lead time', async () => {
  const soon = await call('POST', '/api/events', { title: 'TEST ev 3d remind 1w', start: iso(3, '09:00'), remind_minutes: 10080 });
  const later = await call('POST', '/api/events', { title: 'TEST ev 3d remind 30m', start: iso(3, '09:00'), remind_minutes: 30 });
  const n = await call('GET', '/api/notifications');
  assert.ok(n.data.items.some((i) => i.kind === 'event' && i.id === soon.data.id));
  assert.ok(!n.data.items.some((i) => i.kind === 'event' && i.id === later.data.id));
  await call('DELETE', `/api/events/${soon.data.id}`);
  await call('DELETE', `/api/events/${later.data.id}`);
});

// ---------------- recurrence ----------------
test('recurring task: completing it creates the next one exactly once', async () => {
  const c = await call('POST', '/api/tasks', { title: 'TEST monthly report', due_date: '2027-01-31T10:00', recurrence: 'monthly' });
  const d1 = await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'done' });
  assert.ok(d1.data.next_task);
  assert.equal(d1.data.next_task.due_date, '2027-02-28T10:00', 'Jan 31 → Feb 28 (clamped)');
  assert.equal(d1.data.next_task.status, 'todo');
  // toggle back and forth: no duplicate
  await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'todo' });
  const d2 = await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'done' });
  assert.equal(d2.data.next_task, null);
  // the next occurrence keeps the anchor day: Feb 28 → Mar 31
  const d3 = await call('PATCH', `/api/tasks/${d1.data.next_task.id}`, { status: 'done' });
  assert.equal(d3.data.next_task.due_date, '2027-03-31T10:00');
  for (const id of [c.data.id, d1.data.next_task.id, d3.data.next_task.id]) await call('DELETE', `/api/tasks/${id}`);
});

test('recurring task respects "until"', async () => {
  const c = await call('POST', '/api/tasks', { title: 'TEST until', due_date: '2027-05-10T09:00', recurrence: 'weekly', recurrence_until: '2027-05-15' });
  const d = await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'done' });
  assert.equal(d.data.next_task, null);
  await call('DELETE', `/api/tasks/${c.data.id}`);
});

test('recurring meeting series: generate, edit one, delete future', async () => {
  const c = await call('POST', '/api/meetings', { title: 'TEST weekly', meeting_date: '2027-03-01', start_time: '09:00', recurrence: 'weekly', recurrence_until: '2027-03-29' });
  assert.equal(c.status, 201);
  assert.equal(c.data.generated, 4, 'Mar 1 + 8,15,22,29');
  const all = (await call('GET', '/api/meetings?search=TEST%20weekly')).data.filter((m) => m.series_id === c.data.id);
  assert.deepEqual(all.map((m) => m.meeting_date).sort(), ['2027-03-01', '2027-03-08', '2027-03-15', '2027-03-22', '2027-03-29']);
  const third = all.find((m) => m.meeting_date === '2027-03-15');
  await call('PUT', `/api/meetings/${third.id}`, { minutes: 'only this one' });
  const others = (await call('GET', '/api/meetings?search=TEST%20weekly')).data.filter((m) => m.series_id === c.data.id && m.id !== third.id);
  assert.ok(others.every((m) => m.minutes === ''), 'editing one occurrence does not touch others');
  const del = await call('DELETE', `/api/meetings/${third.id}?scope=future`);
  assert.equal(del.data.deleted, 3, 'Mar 15, 22, 29');
  const left = (await call('GET', '/api/meetings?search=TEST%20weekly')).data.filter((m) => m.series_id === c.data.id);
  assert.equal(left.length, 2);
  for (const m of left) await call('DELETE', `/api/meetings/${m.id}`);
});

test('recurring events: weekdays skip weekends, cap applies', async () => {
  const c = await call('POST', '/api/events', { title: 'TEST weekdays', start: '2027-04-02T17:30', recurrence: 'weekdays', recurrence_until: '2027-04-09' });
  // Fri Apr 2 → Mon 5, Tue 6, Wed 7, Thu 8, Fri 9
  assert.equal(c.data.generated, 5);
  const cal = (await call('GET', '/api/calendar?from=2027-04-01&to=2027-04-11')).data.filter((i) => i.title === 'TEST weekdays').map((i) => i.start.slice(0, 10));
  assert.deepEqual(cal, ['2027-04-02', '2027-04-05', '2027-04-06', '2027-04-07', '2027-04-08', '2027-04-09']);
  const d = await call('POST', '/api/events', { title: 'TEST daily cap', start: '2027-06-01', all_day: true, recurrence: 'daily', recurrence_until: '2028-12-31' });
  assert.equal(d.data.generated, 99, 'capped at 100 occurrences');
  assert.equal((await call('DELETE', `/api/events/${c.data.id}?scope=future`)).data.deleted, 6);
  assert.equal((await call('DELETE', `/api/events/${d.data.id}?scope=future`)).data.deleted, 100);
});

test('meeting action items become tasks (no duplicates)', async () => {
  const m = await call('POST', '/api/meetings', { title: 'TEST meeting', meeting_date: iso(0).slice(0, 10), start_time: '09:00', action_items: '- ทำรายงาน @สมชาย\n2. ส่งอีเมลสรุป' });
  const r1 = await call('POST', `/api/meetings/${m.data.id}/tasks`, {});
  assert.equal(r1.data.created.length, 2);
  assert.equal(r1.data.created[0].assignee, 'สมชาย');
  assert.equal(r1.data.created[0].title, 'ทำรายงาน');
  assert.equal((await call('POST', `/api/meetings/${m.data.id}/tasks`, {})).data.created.length, 0);
  const got = await call('GET', `/api/meetings/${m.data.id}`);
  for (const t of got.data.linked_tasks) await call('DELETE', `/api/tasks/${t.id}`);
  await call('DELETE', `/api/meetings/${m.data.id}`);
});

// ---------------- export / backup ----------------
test('CSV export has BOM, header and Thai text', async () => {
  const t = await call('POST', '/api/tasks', { title: 'TEST, "csv" งาน', due_date: iso(3) });
  const r = await call('GET', '/api/export/tasks.csv');
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.headers.get('content-disposition'), /attachment/);
  // fetch's text() strips the BOM, so check the raw bytes
  const bytes = Buffer.from(await (await fetch(BASE + '/api/export/tasks.csv', { headers: { Cookie: cookie } })).arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM for Excel');
  assert.ok(r.data.replace(/^﻿/, '').startsWith('ID,ชื่องาน'));
  assert.ok(r.data.includes('"TEST, ""csv"" งาน"'), 'CSV quoting');
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('ICS export is valid iCalendar with UTC times', async () => {
  const e = await call('POST', '/api/events', { title: 'TEST ics; event', start: iso(2, '09:30'), location: 'ห้อง A' });
  const r = await call('GET', '/api/export/calendar.ics');
  assert.match(r.headers.get('content-type'), /text\/calendar/);
  assert.ok(r.data.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(r.data.trimEnd().endsWith('END:VCALENDAR'));
  assert.ok(r.data.includes(`UID:event-${e.data.id}@wms.local`));
  assert.ok(r.data.includes('SUMMARY:TEST ics\\; event'), 'escaped semicolon');
  for (const line of r.data.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, 'folded to 75 octets');
  await call('DELETE', `/api/events/${e.data.id}`);
});

test('backup → modify → restore round-trip (password required)', async () => {
  const t = await call('POST', '/api/tasks', { title: 'TEST backup keep', due_date: iso(4) });
  const n = await call('POST', '/api/notes', { title: 'TEST backup secret', secret: 'Keep-Me-1' });
  const b = await call('GET', '/api/export/backup');
  assert.equal(b.data.app, 'work-management-system');
  assert.ok(b.data.tables.tasks.some((x) => x.title === 'TEST backup keep'));
  assert.ok(!JSON.stringify(b.data).includes('Keep-Me-1'), 'secrets stay encrypted in backup');
  await call('DELETE', `/api/tasks/${t.data.id}`);
  assert.equal((await call('POST', '/api/import/backup', { current_password: 'nope', backup: b.data })).status, 403);
  assert.equal((await call('POST', '/api/import/backup', { current_password: PASS, backup: { foo: 1 } })).status, 400);
  const r = await call('POST', '/api/import/backup', { current_password: PASS, backup: b.data });
  assert.equal(r.status, 200);
  assert.equal(r.data.restored.tasks, b.data.tables.tasks.length);
  assert.equal((await call('GET', `/api/tasks/${t.data.id}`)).data.title, 'TEST backup keep', 'restored with same id');
  await call('POST', '/api/auth/unlock', { pin: PIN });
  assert.equal((await call('GET', `/api/notes/${n.data.id}/secret`)).data.secret, 'Keep-Me-1', 'secret decrypts after restore');
  await call('DELETE', `/api/tasks/${t.data.id}`);
  await call('DELETE', `/api/notes/${n.data.id}`);
});

// ---------------- v1.3 ----------------
test('meeting action tracking: chosen items become tasks with owner, due date and the meeting project', async () => {
  const m = await call('POST', '/api/meetings', { title: 'TEST tracker', meeting_date: iso(0).slice(0, 10), project: 'TEST proj A', action_items: '- ทำสไลด์ @ก้อง\n- จองห้อง\n- ส่งสรุป @ฝน' });
  const r = await call('POST', `/api/meetings/${m.data.id}/tasks`, { items: [
    { title: 'ทำสไลด์', assignee: 'ก้อง', due_date: iso(2, '15:00'), priority: 'high' },
    { title: 'ส่งสรุป', assignee: 'ฝน', due_date: iso(-1, '09:00') },
  ] });
  assert.equal(r.status, 201);
  assert.equal(r.data.created.length, 2, 'only the chosen items');
  const slide = r.data.created.find((t) => t.title === 'ทำสไลด์');
  assert.equal(slide.assignee, 'ก้อง'); assert.equal(slide.due_date, iso(2, '15:00')); assert.equal(slide.priority, 'high');
  assert.equal(slide.project, 'TEST proj A', 'inherits meeting project');
  // the same title again is not duplicated
  assert.equal((await call('POST', `/api/meetings/${m.data.id}/tasks`, { items: [{ title: 'ทำสไลด์' }] })).data.created.length, 0);
  // bad row → nothing created
  assert.equal((await call('POST', `/api/meetings/${m.data.id}/tasks`, { items: [{ title: 'จองห้อง' }, { title: 'x', due_date: 'bad' }] })).status, 400);
  await call('PATCH', `/api/tasks/${slide.id}`, { status: 'done' });
  const got = (await call('GET', `/api/meetings/${m.data.id}`)).data;
  assert.deepEqual(got.action_stats, { total: 2, done: 1, overdue: 1 });
  assert.ok(got.linked_tasks.every((t) => 'status' in t && 'due_date' in t && 'assignee' in t));
  for (const t of got.linked_tasks) await call('DELETE', `/api/tasks/${t.id}`);
  await call('DELETE', `/api/meetings/${m.data.id}`);
});

test('task filters: assignee, project, blocked, due=this_week/next_week/none', async () => {
  const a = await call('POST', '/api/tasks', { title: 'TEST fa', assignee: 'TESTER', project: 'TEST proj F', due_date: iso(0, '23:57') });
  const b = await call('POST', '/api/tasks', { title: 'TEST fb', assignee: 'TESTER', project: 'TEST proj F', blocked: true, blocked_reason: 'รอข้อมูล' });
  const ids = async (q) => (await call('GET', '/api/tasks?' + q)).data.map((t) => t.id);
  assert.deepEqual((await ids('assignee=TESTER')).sort(), [a.data.id, b.data.id].sort());
  assert.deepEqual((await ids('project=' + encodeURIComponent('TEST proj F'))).sort(), [a.data.id, b.data.id].sort());
  assert.ok((await ids('blocked=1')).includes(b.data.id) && !(await ids('blocked=1')).includes(a.data.id));
  assert.ok((await ids('due=this_week')).includes(a.data.id));
  assert.ok(!(await ids('due=next_week')).includes(a.data.id));
  assert.ok((await ids('due=none&assignee=TESTER')).includes(b.data.id));
  assert.equal((await call('GET', '/api/tasks?due=someday')).status, 400);
  for (const t of [a, b]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('saved views: create with live count, validate, delete', async () => {
  const t = await call('POST', '/api/tasks', { title: 'TEST view task', status: 'review', assignee: 'VIEWER' });
  const v = await call('POST', '/api/views', { name: 'TEST รอตรวจของ VIEWER', filter: { status: 'review', assignee: 'VIEWER', junk: 'x' } });
  assert.equal(v.status, 201);
  assert.deepEqual(v.data.filter, { status: 'review', assignee: 'VIEWER' }, 'unknown keys dropped');
  assert.equal(v.data.count, 1);
  assert.ok((await call('GET', '/api/views')).data.some((x) => x.id === v.data.id));
  assert.equal((await call('POST', '/api/views', { name: '', filter: { status: 'review' } })).status, 400);
  assert.equal((await call('POST', '/api/views', { name: 'empty', filter: {} })).status, 400);
  assert.equal((await call('POST', '/api/views', { name: 'bad', filter: { due: 'whenever' } })).status, 400);
  assert.equal((await call('DELETE', `/api/views/${v.data.id}`)).status, 204);
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('snooze hides a reminder until later and keeps the due date', async () => {
  const t = await call('POST', '/api/tasks', { title: 'TEST snooze', due_date: iso(-1) });
  const inBell = async () => (await call('GET', '/api/notifications')).data.items.some((i) => i.kind === 'task' && i.id === t.data.id);
  assert.ok(await inBell());
  const s = await call('POST', '/api/notifications/snooze', { kind: 'task', id: t.data.id, preset: 'tomorrow' });
  assert.equal(s.status, 200);
  assert.match(s.data.snooze_until, /T09:00$/);
  assert.ok(!(await inBell()), 'hidden while snoozed');
  assert.ok((await call('GET', '/api/notifications')).data.snoozed >= 1);
  const after = (await call('GET', `/api/tasks/${t.data.id}`)).data;
  assert.equal(after.due_date, iso(-1), 'due date unchanged');
  assert.equal(after.overdue, true, 'still counted as overdue on the dashboard');
  await call('PUT', `/api/tasks/${t.data.id}`, { title: 'TEST snooze edited' });
  assert.ok(!(await inBell()), 'editing the task keeps the snooze');
  await call('POST', '/api/notifications/snooze', { kind: 'task', id: t.data.id, preset: 'clear' });
  assert.ok(await inBell(), 'clear brings it back');
  assert.equal((await call('POST', '/api/notifications/snooze', { kind: 'task', id: t.data.id })).status, 400);
  assert.equal((await call('POST', '/api/notifications/snooze', { kind: 'nope', id: 1, preset: '1h' })).status, 400);
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('checklist drives progress and resets on the next recurring task', async () => {
  const c = await call('POST', '/api/tasks', { title: 'TEST steps', due_date: '2027-02-01T10:00', recurrence: 'weekly',
    checklist: [{ text: 'a', done: true }, { text: 'b', done: true }, { text: 'c', done: false }, { text: '', done: true }, { text: 'd' }, { text: 'e' }] });
  assert.equal(c.data.checklist_total, 5, 'empty steps dropped');
  assert.equal(c.data.checklist_done, 2);
  assert.equal(c.data.progress, 40);
  const d = await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'done' });
  assert.equal(d.data.progress, 100);
  assert.equal(d.data.next_task.checklist_total, 5);
  assert.equal(d.data.next_task.checklist_done, 0, 'next occurrence starts unticked');
  assert.equal((await call('POST', '/api/tasks', { title: 'x', checklist: Array.from({ length: 51 }, (_, i) => ({ text: 's' + i })) })).status, 400);
  for (const id of [c.data.id, d.data.next_task.id]) await call('DELETE', `/api/tasks/${id}`);
});

test('blocked flag needs a reason and clears when done', async () => {
  assert.equal((await call('POST', '/api/tasks', { title: 'TEST blocked', blocked: true })).status, 400);
  const t = await call('POST', '/api/tasks', { title: 'TEST blocked', status: 'in_progress', blocked: true, blocked_reason: 'รอข้อมูลจากฝ่ายขาย' });
  assert.equal(t.data.blocked, true);
  assert.equal(t.data.status, 'in_progress', 'blocked is independent of status');
  assert.ok((await call('GET', '/api/dashboard')).data.totals.blocked >= 1);
  const d = await call('PATCH', `/api/tasks/${t.data.id}`, { status: 'done' });
  assert.equal(d.data.blocked, false);
  assert.equal(d.data.blocked_reason, '');
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('project overview: open tasks, key dates, related meetings', async () => {
  const P = 'TEST proj OV';
  const m = await call('POST', '/api/meetings', { title: 'TEST proj meeting', meeting_date: iso(3).slice(0, 10), start_time: '10:00', project: P });
  const t1 = await call('POST', '/api/tasks', { title: 'TEST p open', project: P, due_date: iso(-1) });
  const t2 = await call('POST', '/api/tasks', { title: 'TEST p done', project: P, due_date: iso(1), status: 'done' });
  const list = (await call('GET', '/api/projects')).data;
  const s = list.find((p) => p.name === P);
  assert.ok(s, 'listed');
  assert.equal(s.total, 2); assert.equal(s.done, 1); assert.equal(s.overdue, 1); assert.equal(s.meetings, 1);
  const d = (await call('GET', '/api/project?name=' + encodeURIComponent(P))).data;
  assert.deepEqual(d.open_tasks.map((t) => t.id), [t1.data.id]);
  assert.deepEqual(d.done_tasks.map((t) => t.id), [t2.data.id]);
  assert.deepEqual(d.key_dates.map((k) => k.kind), ['task', 'meeting']);
  assert.equal(d.meeting_list[0].id, m.data.id);
  assert.equal((await call('GET', '/api/project?name=does-not-exist')).status, 404);
  for (const t of [t1, t2]) await call('DELETE', `/api/tasks/${t.data.id}`);
  await call('DELETE', `/api/meetings/${m.data.id}`);
});

test('weekly summary groups done / overdue / blocked / next week and builds chat text', async () => {
  const done = await call('POST', '/api/tasks', { title: 'TEST wk done', assignee: 'ปอ', due_date: iso(0, '23:00'), status: 'done' });
  const late = await call('POST', '/api/tasks', { title: 'TEST wk late', due_date: iso(-1) });
  const s = (await call('GET', '/api/summary/weekly')).data;
  assert.match(s.week.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Date(s.week.from + 'T00:00:00Z').getUTCDay(), 1, 'week starts on Monday');
  assert.ok(s.done.some((t) => t.id === done.data.id));
  assert.ok(s.overdue.some((t) => t.id === late.data.id));
  assert.ok(s.text.includes('✅ เสร็จแล้ว') && s.text.includes('TEST wk done (@ปอ)') && s.text.includes('⚠️ เลยกำหนด'));
  const last = (await call('GET', '/api/summary/weekly?week=last')).data;
  assert.ok(last.week.to < s.week.from);
  for (const t of [done, late]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('backup includes saved views', async () => {
  const v = await call('POST', '/api/views', { name: 'TEST backup view', filter: { due: 'overdue' } });
  const b = (await call('GET', '/api/export/backup')).data;
  assert.ok(b.tables.saved_views.some((x) => x.name === 'TEST backup view'));
  assert.equal((await call('POST', '/api/import/backup', { current_password: PASS, backup: b })).status, 200);
  assert.ok((await call('GET', '/api/views')).data.some((x) => x.name === 'TEST backup view'));
  await call('DELETE', `/api/views/${v.data.id}`);
});

// ---------------- v1.4 multi-user ----------------
const MEMBER = { username: 'test.member', display_name: 'สมาชิกทดสอบ', password: 'temp-pass-123' };
const MEMBER_PASS = 'member-pass-456';
const MEMBER_PIN = '1357';
const member = makeClient();
let memberId;

test('admin creates a member; the member must set their own password + PIN first', async () => {
  // an old free-text task that should link to the account once it exists
  const old = await call('POST', '/api/tasks', { title: 'TEST legacy assignee', assignee: MEMBER.display_name });
  assert.equal(old.data.assignee_user_id, null);
  const r = await call('POST', '/api/users', { ...MEMBER, role: 'member' });
  assert.equal(r.status, 201);
  assert.equal(r.data.role, 'member');
  assert.equal(r.data.must_reset, true);
  assert.ok(!('pass_hash' in r.data) && !('pin_hash' in r.data));
  assert.equal(r.data.linked_tasks, 1);
  memberId = r.data.id;
  assert.equal((await call('GET', `/api/tasks/${old.data.id}`)).data.assignee_user_id, memberId, 'free-text task linked');
  assert.equal((await call('POST', '/api/users', { ...MEMBER, display_name: 'อีกคน' })).status, 409, 'duplicate username');
  assert.equal((await call('POST', '/api/users', { username: 'x.other', display_name: MEMBER.display_name, password: 'temp-pass-123' })).status, 409, 'duplicate display name');
  assert.equal((await call('POST', '/api/users', { username: 'x.short', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/users', { username: 'x.role', password: 'temp-pass-123', role: 'owner' })).status, 400);
  // first login: everything is blocked until the member chooses a password and a PIN
  const l = await member.call('POST', '/api/auth/login', { username: MEMBER.username, password: MEMBER.password });
  assert.equal(l.data.must_reset, true);
  assert.equal((await member.call('GET', '/api/tasks')).status, 403);
  assert.equal((await member.call('POST', '/api/auth/first-login', { new_password: MEMBER.password, new_pin: MEMBER_PIN })).status, 400, 'must differ from the temporary password');
  assert.equal((await member.call('POST', '/api/auth/first-login', { new_password: MEMBER_PASS, new_pin: '12' })).status, 400);
  assert.equal((await member.call('POST', '/api/auth/first-login', { new_password: MEMBER_PASS, new_pin: MEMBER_PIN })).status, 200);
  const st = (await member.call('GET', '/api/auth/status')).data;
  assert.equal(st.user.role, 'member');
  assert.equal(st.user.display_name, MEMBER.display_name);
  assert.equal(st.must_reset, false);
  assert.equal((await member.call('GET', '/api/tasks')).status, 200);
  await call('DELETE', `/api/tasks/${old.data.id}`);
});

test('members cannot manage users, back up or restore', async () => {
  assert.equal((await member.call('POST', '/api/users', { username: 'x.y', password: 'temp-pass-123' })).status, 403);
  assert.equal((await member.call('PATCH', `/api/users/${memberId}`, { role: 'admin' })).status, 403);
  assert.equal((await member.call('GET', '/api/export/backup')).status, 403);
  assert.equal((await member.call('POST', '/api/import/backup', { current_password: MEMBER_PASS, backup: {} })).status, 403);
  const users = (await member.call('GET', '/api/users')).data;
  assert.ok(users.some((u) => u.id === memberId), 'everyone can list names for the assignee picker');
  assert.ok(users.every((u) => !('pass_hash' in u) && !('pin_hash' in u)));
});

test('assignee links to accounts; assignee=me, dashboard scope=me and the member bell', async () => {
  const linked = await call('POST', '/api/tasks', { title: 'TEST for member', assignee: MEMBER.username, due_date: iso(-1) });
  assert.equal(linked.data.assignee_user_id, memberId, 'matched by username');
  assert.equal(linked.data.assignee, MEMBER.display_name, 'normalised to the display name');
  const byId = await call('POST', '/api/tasks', { title: 'TEST by id', assignee_user_id: memberId });
  assert.equal(byId.data.assignee, MEMBER.display_name);
  const free = await call('POST', '/api/tasks', { title: 'TEST free text', assignee: 'คนนอกระบบ' });
  assert.equal(free.data.assignee_user_id, null);
  assert.equal(free.data.assignee, 'คนนอกระบบ', 'free text still works');
  const teamLate = await call('POST', '/api/tasks', { title: 'TEST team late', due_date: iso(-2) });
  assert.equal((await call('POST', '/api/tasks', { title: 'x', assignee_user_id: 99999 })).status, 400);
  const mine = (await member.call('GET', '/api/tasks?assignee=me')).data.map((t) => t.id);
  assert.deepEqual(mine.sort(), [linked.data.id, byId.data.id].sort());
  assert.ok(!(await call('GET', '/api/tasks?assignee=me')).data.some((t) => t.id === linked.data.id), '"me" is whoever is logged in');
  const dm = (await member.call('GET', '/api/dashboard?scope=me')).data;
  assert.equal(dm.scope, 'me');
  assert.equal(dm.totals.tasks, 2);
  assert.equal(dm.totals.overdue, 1);
  assert.ok(dm.team_tasks >= 4);
  assert.ok((await member.call('GET', '/api/dashboard')).data.totals.tasks >= 4, 'default scope = whole team');
  assert.equal((await member.call('GET', '/api/dashboard?scope=x')).status, 400);
  const bell = (await member.call('GET', '/api/notifications')).data.items;
  assert.ok(bell.some((i) => i.kind === 'task' && i.id === linked.data.id), 'own overdue task rings');
  assert.ok(!bell.some((i) => i.kind === 'task' && i.id === teamLate.data.id), 'other people\'s tasks do not');
  assert.ok((await call('GET', '/api/notifications')).data.items.some((i) => i.id === teamLate.data.id), 'admin still sees all');
  const un = await call('PATCH', `/api/tasks/${byId.data.id}`, { assignee: 'คนนอกระบบ' });
  assert.equal(un.data.assignee_user_id, null, 'changing to free text unlinks');
  for (const t of [linked, byId, free, teamLate]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('member permissions: progress on assigned tasks, full control of own tasks, read-only otherwise', async () => {
  const assigned = await call('POST', '/api/tasks', { title: 'TEST assigned', assignee: MEMBER.display_name, checklist: [{ text: 'a' }, { text: 'b' }] });
  const adminOnly = await call('POST', '/api/tasks', { title: 'TEST admin own' });
  const p = await member.call('PATCH', `/api/tasks/${assigned.data.id}`, { status: 'in_progress', checklist: [{ text: 'a', done: true }, { text: 'b' }] });
  assert.equal(p.status, 200);
  assert.equal(p.data.status, 'in_progress');
  assert.equal(p.data.progress, 50);
  assert.equal((await member.call('PATCH', `/api/tasks/${assigned.data.id}`, { blocked: true, blocked_reason: 'รออนุมัติ' })).status, 200);
  assert.equal((await member.call('POST', '/api/notifications/snooze', { kind: 'task', id: assigned.data.id, preset: '1h' })).status, 200);
  assert.equal((await member.call('PATCH', `/api/tasks/${assigned.data.id}`, { title: 'hijack' })).status, 403);
  assert.equal((await member.call('PATCH', `/api/tasks/${assigned.data.id}`, { status: 'done', due_date: iso(9) })).status, 403, 'mixing in a protected field is refused');
  assert.equal((await member.call('DELETE', `/api/tasks/${assigned.data.id}`)).status, 403);
  assert.equal((await call('GET', `/api/tasks/${assigned.data.id}`)).data.title, 'TEST assigned');
  assert.equal((await member.call('PATCH', `/api/tasks/${adminOnly.data.id}`, { status: 'done' })).status, 403, 'not assigned → read only');
  assert.equal((await member.call('POST', '/api/notifications/snooze', { kind: 'task', id: adminOnly.data.id, preset: '1h' })).status, 403);
  const own = await member.call('POST', '/api/tasks', { title: 'TEST member own', assignee: 'คนอื่น' });
  assert.equal(own.data.created_by, memberId);
  assert.equal((await member.call('PUT', `/api/tasks/${own.data.id}`, { title: 'TEST member own renamed', priority: 'high' })).data.title, 'TEST member own renamed');
  assert.equal((await member.call('DELETE', `/api/tasks/${own.data.id}`)).status, 204);
  assert.equal((await call('PATCH', `/api/tasks/${assigned.data.id}`, { title: 'TEST assigned renamed' })).status, 200, 'admin edits anything');
  for (const t of [assigned, adminOnly]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('meetings: members edit shared minutes, delete only their own; @username links action items', async () => {
  const m = await call('POST', '/api/meetings', { title: 'TEST admin meeting', meeting_date: iso(1).slice(0, 10) });
  assert.equal((await member.call('PATCH', `/api/meetings/${m.data.id}`, { minutes: 'จดโดยสมาชิก' })).data.minutes, 'จดโดยสมาชิก');
  assert.equal((await member.call('DELETE', `/api/meetings/${m.data.id}`)).status, 403);
  const own = await member.call('POST', '/api/meetings', { title: 'TEST member meeting', meeting_date: iso(1).slice(0, 10), action_items: `- งานจากสมาชิก @${MEMBER.username}` });
  const r = await member.call('POST', `/api/meetings/${own.data.id}/tasks`, {});
  assert.equal(r.data.created[0].assignee_user_id, memberId);
  assert.equal(r.data.created[0].created_by, memberId);
  assert.equal((await member.call('DELETE', `/api/tasks/${r.data.created[0].id}`)).status, 204);
  assert.equal((await member.call('DELETE', `/api/meetings/${own.data.id}`)).data.deleted, 1);
  await call('DELETE', `/api/meetings/${m.data.id}`);
});

test('password vault is per user: private password notes, each user unlocks with their own PIN', async () => {
  const secret = await member.call('POST', '/api/notes', { title: 'TEST member pw', category: 'password', secret: 'Member-Only-1' });
  const kb = await member.call('POST', '/api/notes', { title: 'TEST member knowledge', category: 'knowledge', content: 'แชร์ทั้งทีม' });
  assert.equal(secret.data.owner_id, memberId);
  const adminList = (await call('GET', '/api/notes')).data.map((n) => n.id);
  assert.ok(!adminList.includes(secret.data.id), 'admin does not see member passwords');
  assert.ok(adminList.includes(kb.data.id), 'knowledge notes are shared');
  assert.equal((await call('GET', `/api/notes/${secret.data.id}`)).status, 404);
  await call('POST', '/api/auth/unlock', { pin: PIN });
  assert.equal((await call('GET', `/api/notes/${secret.data.id}/secret`)).status, 404);
  assert.equal((await call('DELETE', `/api/notes/${secret.data.id}`)).status, 404);
  assert.equal((await member.call('GET', `/api/notes/${secret.data.id}/secret`)).status, 423);
  assert.equal((await member.call('POST', '/api/auth/unlock', { pin: PIN })).status, 403, 'the admin PIN does not open the member vault');
  assert.equal((await member.call('POST', '/api/auth/unlock', { pin: MEMBER_PIN })).status, 200);
  assert.equal((await member.call('GET', `/api/notes/${secret.data.id}/secret`)).data.secret, 'Member-Only-1');
  const adminPw = await call('POST', '/api/notes', { title: 'TEST admin pw', category: 'password', secret: 'Admin-Only-1' });
  assert.ok(!(await member.call('GET', '/api/notes')).data.some((n) => n.id === adminPw.data.id));
  assert.equal((await member.call('GET', `/api/notes/${adminPw.data.id}/secret`)).status, 404);
  const adminKb = await call('POST', '/api/notes', { title: 'TEST admin kb', category: 'knowledge' });
  assert.equal((await member.call('PUT', `/api/notes/${adminKb.data.id}`, { title: 'x' })).status, 403);
  assert.equal((await call('DELETE', `/api/notes/${kb.data.id}`)).status, 204, 'admin moderates shared notes');
  assert.equal((await member.call('DELETE', `/api/notes/${secret.data.id}`)).status, 204);
  for (const n of [adminPw, adminKb]) await call('DELETE', `/api/notes/${n.data.id}`);
  await call('POST', '/api/auth/lock');
});

test('saved views are per user; built-in "งานของฉันสัปดาห์นี้" uses assignee=me', async () => {
  const t = await call('POST', '/api/tasks', { title: 'TEST view me', assignee: MEMBER.display_name, due_date: iso(0, '23:56') });
  const builtin = (await member.call('GET', '/api/views')).data.find((v) => v.builtin);
  assert.ok(builtin, 'exists on a fresh server');
  assert.equal(builtin.name, 'งานของฉันสัปดาห์นี้');
  assert.deepEqual(builtin.filter, { assignee: 'me', due: 'this_week' });
  assert.equal(builtin.count, 1, 'counted for the member');
  assert.equal((await call('GET', '/api/views')).data.find((v) => v.id === builtin.id).count, 0, 'counted separately for the admin');
  assert.equal((await member.call('DELETE', `/api/views/${builtin.id}`)).status, 400);
  assert.equal((await call('DELETE', `/api/views/${builtin.id}`)).status, 400);
  const mv = await member.call('POST', '/api/views', { name: 'TEST member view', filter: { assignee: 'me' } });
  assert.equal(mv.status, 201);
  assert.equal(mv.data.mine, true);
  assert.equal(mv.data.count, 1);
  assert.ok(!(await call('GET', '/api/views')).data.some((v) => v.id === mv.data.id), 'personal views are private');
  assert.equal((await call('DELETE', `/api/views/${mv.data.id}`)).status, 404);
  assert.equal((await member.call('POST', '/api/views', { name: 'x', filter: { status: 'todo' }, shared: true })).status, 403);
  const sv = await call('POST', '/api/views', { name: 'TEST shared view', filter: { status: 'review' }, shared: true });
  assert.equal(sv.data.shared, true);
  assert.ok((await member.call('GET', '/api/views')).data.some((v) => v.id === sv.data.id), 'shared views reach everyone');
  assert.equal((await member.call('DELETE', `/api/views/${sv.data.id}`)).status, 403);
  assert.equal((await member.call('DELETE', `/api/views/${mv.data.id}`)).status, 204);
  assert.equal((await call('DELETE', `/api/views/${sv.data.id}`)).status, 204);
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('rename / deactivate / reset a user; the last admin is protected', async () => {
  const me = (await call('GET', '/api/auth/status')).data.user;
  assert.equal(me.role, 'admin');
  assert.equal((await call('PATCH', `/api/users/${me.id}`, { role: 'member' })).status, 400, 'last admin cannot step down');
  assert.equal((await call('PATCH', `/api/users/${me.id}`, { active: false })).status, 400);
  const t = await call('POST', '/api/tasks', { title: 'TEST rename', assignee_user_id: memberId });
  const ren = await call('PATCH', `/api/users/${memberId}`, { display_name: 'สมาชิกชื่อใหม่' });
  assert.equal(ren.data.display_name, 'สมาชิกชื่อใหม่');
  assert.equal((await call('GET', `/api/tasks/${t.data.id}`)).data.assignee, 'สมาชิกชื่อใหม่', 'linked tasks follow the new name');
  assert.equal((await call('PATCH', `/api/users/${memberId}`, { display_name: USER })).status, 409);
  const off = await call('PATCH', `/api/users/${memberId}`, { active: false });
  assert.equal(off.data.active, false);
  assert.equal((await member.call('GET', '/api/tasks')).status, 401, 'sessions revoked');
  assert.equal((await member.call('POST', '/api/auth/login', { username: MEMBER.username, password: MEMBER_PASS })).status, 403);
  assert.equal((await call('PATCH', `/api/users/${memberId}`, { reset_password: 'short' })).status, 400);
  await call('PATCH', `/api/users/${memberId}`, { active: true, reset_password: 'temp-again-789' });
  const l = await member.call('POST', '/api/auth/login', { username: MEMBER.username, password: 'temp-again-789' });
  assert.equal(l.status, 200);
  assert.equal(l.data.must_reset, true, 'must choose a new password + PIN again');
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

// ---------------- misc ----------------
test('dashboard stats', async () => {
  const d = await call('GET', '/api/dashboard');
  assert.equal(d.status, 200);
  assert.ok(typeof d.data.completion_rate === 'number');
});

test('task filters used by dashboard cards: done, due_soon, due_today, no_due', async () => {
  const today = iso(0, '23:58');
  const a = await call('POST', '/api/tasks', { title: 'TEST f today', due_date: today });
  const b = await call('POST', '/api/tasks', { title: 'TEST f nodue' });
  const c = await call('POST', '/api/tasks', { title: 'TEST f done', due_date: iso(3), status: 'done' });
  const ids = (r) => r.data.map((t) => t.id);
  assert.ok(ids(await call('GET', '/api/tasks?due_today=1')).includes(a.data.id));
  assert.ok(!ids(await call('GET', '/api/tasks?due_today=1')).includes(b.data.id));
  assert.ok(ids(await call('GET', '/api/tasks?due_soon=1')).includes(a.data.id));
  const nd = ids(await call('GET', '/api/tasks?no_due=1'));
  assert.ok(nd.includes(b.data.id) && !nd.includes(a.data.id));
  const done = await call('GET', '/api/tasks?status=done');
  assert.ok(done.data.every((t) => t.status === 'done') && ids(done).includes(c.data.id));
  for (const t of [a, b, c]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('on-time stat counts only done tasks with due date + completion, reported as X of Y', async () => {
  const before = (await call('GET', '/api/dashboard')).data.on_time;
  const late = await call('POST', '/api/tasks', { title: 'TEST late', due_date: iso(-2) });
  await call('PATCH', `/api/tasks/${late.data.id}`, { status: 'done' });           // finished after due → late
  const early = await call('POST', '/api/tasks', { title: 'TEST early', due_date: iso(5) });
  await call('PATCH', `/api/tasks/${early.data.id}`, { status: 'done' });          // on time
  const nodue = await call('POST', '/api/tasks', { title: 'TEST nodue done', status: 'done' }); // not graded
  const after = (await call('GET', '/api/dashboard')).data.on_time;
  assert.equal(after.total, before.total + 2, 'task without due date is not counted');
  assert.equal(after.on_time, before.on_time + 1);
  assert.equal(after.rate, Math.round((after.on_time / after.total) * 100));
  for (const t of [late, early, nodue]) await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('today panel: overdue, due today, no due date, next meeting', async () => {
  const o = await call('POST', '/api/tasks', { title: 'TEST today overdue', due_date: iso(-1) });
  const n = await call('POST', '/api/tasks', { title: 'TEST today nodue' });
  const m = await call('POST', '/api/meetings', { title: 'TEST next meeting', meeting_date: iso(0).slice(0, 10), start_time: '23:59' });
  const td = (await call('GET', '/api/dashboard')).data.today;
  assert.ok(td.overdue_count >= 1 && td.no_due_count >= 1);
  assert.ok(td.overdue.length <= 5 && td.no_due.length <= 5);
  assert.ok(td.next_meeting, 'has a next meeting');
  for (const t of [o, n]) await call('DELETE', `/api/tasks/${t.data.id}`);
  await call('DELETE', `/api/meetings/${m.data.id}`);
});

test('static files: security headers and no path traversal', async () => {
  const res = await fetch(BASE + '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await res.text(), /Work Management System/);
  const bad = await fetch(BASE + '/..%2f..%2fserver%2findex.js');
  assert.ok(!(await bad.text()).includes('require('), 'must not leak server source');
});

test('change password signs out other sessions; logout clears session', async () => {
  const other = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: PASS }) });
  const otherCookie = other.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('POST', '/api/auth/password', { current_password: 'bad', new_password: 'x'.repeat(10) })).status, 403);
  assert.equal((await call('POST', '/api/auth/password', { current_password: PASS, new_password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/auth/password', { current_password: PASS, new_password: PASS })).status, 200);
  const r = await fetch(BASE + '/api/tasks', { headers: { Cookie: otherCookie } });
  assert.equal(r.status, 401, 'other session revoked');
  assert.equal((await call('GET', '/api/tasks')).status, 200, 'current session kept');
  await call('POST', '/api/auth/logout');
  assert.equal((await call('GET', '/api/tasks')).status, 401);
});
