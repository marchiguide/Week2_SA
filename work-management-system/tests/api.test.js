// API tests — run against a running instance:  BASE_URL=http://localhost:8080 node --test tests/
const { test } = require('node:test');
const assert = require('node:assert/strict');

const BASE = process.env.BASE_URL || 'http://localhost:8080';
async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.status === 204 ? null : await res.json() };
}
const iso = (offsetDays, time = '10:00') => { const d = new Date(Date.now() + offsetDays * 864e5); return d.toISOString().slice(0, 10) + 'T' + time; };

test('health check', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.app, 'Work Management System');
});

test('task CRUD + overdue flag + notification', async () => {
  const c = await call('POST', '/api/tasks', { title: 'TEST overdue task', priority: 'urgent', due_date: iso(-3) });
  assert.equal(c.status, 201);
  assert.equal(c.data.overdue, true);
  const n = await call('GET', '/api/notifications');
  assert.ok(n.data.items.some((i) => i.kind === 'task' && i.id === c.data.id && i.level === 'danger'), 'overdue task must appear in notifications');
  const done = await call('PATCH', `/api/tasks/${c.data.id}`, { status: 'done' });
  assert.equal(done.data.overdue, false);
  assert.equal(done.data.progress, 100);
  assert.ok(done.data.completed_at);
  const n2 = await call('GET', '/api/notifications');
  assert.ok(!n2.data.items.some((i) => i.kind === 'task' && i.id === c.data.id), 'done task must leave notifications');
  assert.equal((await call('DELETE', `/api/tasks/${c.data.id}`)).status, 204);
  assert.equal((await call('GET', `/api/tasks/${c.data.id}`)).status, 404);
});

test('task due soon', async () => {
  const c = await call('POST', '/api/tasks', { title: 'TEST soon', due_date: iso(1) });
  assert.equal(c.data.due_soon, true);
  await call('DELETE', `/api/tasks/${c.data.id}`);
});

test('validation errors', async () => {
  assert.equal((await call('POST', '/api/tasks', { title: '' })).status, 400);
  assert.equal((await call('POST', '/api/tasks', { title: 'x', priority: 'bogus' })).status, 400);
  assert.equal((await call('POST', '/api/tasks', { title: 'x', due_date: '28/11/2026' })).status, 400);
  assert.equal((await call('POST', '/api/meetings', { title: 'no date' })).status, 400);
  assert.equal((await call('POST', '/api/events', { title: 'bad', start: iso(2), end: iso(1) })).status, 400);
  assert.equal((await call('GET', '/api/calendar')).status, 400);
});

test('notes: secret is encrypted and only revealed on demand', async () => {
  const c = await call('POST', '/api/notes', { title: 'TEST secret', category: 'password', username: 'u', secret: 'P@ss-123' });
  assert.equal(c.status, 201);
  assert.equal(c.data.has_secret, true);
  assert.ok(!JSON.stringify(c.data).includes('P@ss-123'), 'secret must not be echoed');
  const list = await call('GET', '/api/notes?category=password');
  assert.ok(!JSON.stringify(list.data).includes('P@ss-123'));
  assert.ok(!JSON.stringify(list.data).includes('secret_enc'));
  const s = await call('GET', `/api/notes/${c.data.id}/secret`);
  assert.equal(s.data.secret, 'P@ss-123');
  // updating without "secret" keeps the old one
  await call('PUT', `/api/notes/${c.data.id}`, { title: 'TEST secret renamed' });
  assert.equal((await call('GET', `/api/notes/${c.data.id}/secret`)).data.secret, 'P@ss-123');
  await call('DELETE', `/api/notes/${c.data.id}`);
});

test('meeting action items become tasks (no duplicates)', async () => {
  const m = await call('POST', '/api/meetings', { title: 'TEST meeting', meeting_date: iso(0).slice(0, 10), start_time: '09:00', action_items: '- ทำรายงาน @สมชาย\n2. ส่งอีเมลสรุป' });
  assert.equal(m.status, 201);
  const r1 = await call('POST', `/api/meetings/${m.data.id}/tasks`, {});
  assert.equal(r1.data.created.length, 2);
  assert.equal(r1.data.created[0].assignee, 'สมชาย');
  assert.equal(r1.data.created[0].title, 'ทำรายงาน');
  const r2 = await call('POST', `/api/meetings/${m.data.id}/tasks`, {});
  assert.equal(r2.data.created.length, 0);
  const got = await call('GET', `/api/meetings/${m.data.id}`);
  assert.equal(got.data.linked_tasks.length, 2);
  for (const t of got.data.linked_tasks) await call('DELETE', `/api/tasks/${t.id}`);
  await call('DELETE', `/api/meetings/${m.data.id}`);
});

test('calendar merges events, meetings and task deadlines', async () => {
  const day = iso(20).slice(0, 10);
  const e = await call('POST', '/api/events', { title: 'TEST event', type: 'reminder', start: day + 'T08:00' });
  const m = await call('POST', '/api/meetings', { title: 'TEST cal meeting', meeting_date: day, start_time: '10:00' });
  const t = await call('POST', '/api/tasks', { title: 'TEST cal task', due_date: day + 'T17:00' });
  const cal = await call('GET', `/api/calendar?from=${day}&to=${day}`);
  const kinds = cal.data.filter((i) => i.title.startsWith('TEST')).map((i) => i.kind);
  assert.deepEqual(kinds, ['event', 'meeting', 'task']);
  await call('DELETE', `/api/events/${e.data.id}`);
  await call('DELETE', `/api/meetings/${m.data.id}`);
  await call('DELETE', `/api/tasks/${t.data.id}`);
});

test('dashboard stats', async () => {
  const d = await call('GET', '/api/dashboard');
  assert.equal(d.status, 200);
  assert.ok(typeof d.data.completion_rate === 'number');
  assert.ok('overdue' in d.data.totals);
});

test('static files and path traversal', async () => {
  const res = await fetch(BASE + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Work Management System/);
  const bad = await fetch(BASE + '/..%2f..%2fserver%2findex.js');
  assert.ok(!(await bad.text()).includes('require('), 'must not leak server source');
});
