/* Work Management System — frontend (vanilla JS, no build step, no inline handlers → strict CSP) */
'use strict';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_MON_S = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
function thDate(s, withTime = true) {
  if (!s) return '-';
  const [d, t] = s.split('T');
  const [y, m, dd] = d.split('-').map(Number);
  return `${dd} ${TH_MON_S[m - 1]} ${y + 543}${withTime && t ? ' ' + t + ' น.' : ''}`;
}
const LABEL = {
  priority: { urgent: 'ด่วนมาก', high: 'สูง', medium: 'ปานกลาง', low: 'ต่ำ' },
  status: { todo: 'รอดำเนินการ', in_progress: 'กำลังทำ', review: 'รอตรวจสอบ', done: 'เสร็จแล้ว' },
  noteCategory: { general: 'ทั่วไป', password: 'รหัสผ่าน', knowledge: 'องค์ความรู้', idea: 'ไอเดีย' },
  eventType: { event: 'กิจกรรม', meeting: 'ประชุม', deadline: 'กำหนดส่ง', reminder: 'เตือนความจำ' },
  recurrence: { '': 'ไม่เกิดซ้ำ', daily: 'ทุกวัน', weekdays: 'ทุกวันทำงาน (จ–ศ)', weekly: 'ทุกสัปดาห์', monthly: 'ทุกเดือน', yearly: 'ทุกปี' },
};
const REMIND = (defLabel) => ({ '': `ค่าเริ่มต้น (${defLabel})`, '-1': 'ไม่ต้องเตือน', 0: 'ตรงเวลา', 10: '10 นาที', 30: '30 นาที', 60: '1 ชั่วโมง', 180: '3 ชั่วโมง', 1440: '1 วัน', 2880: '2 วัน', 10080: '1 สัปดาห์' });
const opts = (map, sel) => Object.entries(map).map(([v, l]) => `<option value="${v}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${l}</option>`).join('');

class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', ...options, body: options.body ? JSON.stringify(options.body) : undefined });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) { showAuth(false); throw new ApiError(401, data.error || 'กรุณาเข้าสู่ระบบ'); }
  if (!res.ok) throw new ApiError(res.status, data.error || `HTTP ${res.status}`);
  return data;
}
function toast(msg, level = '') {
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

// ---------- event delegation (replaces inline onclick) ----------
const ACTIONS = {};
document.addEventListener('click', (e) => {
  if (e.target.closest('a[href^="http"]')) return; // external links inside cards
  const el = e.target.closest('[data-act],[data-open]');
  if (!el) return;
  if (el.dataset.act === 'noop') return; // e.g. status dropdown inside a clickable card
  if (el.dataset.act) { e.preventDefault(); ACTIONS[el.dataset.act]?.(el, e); return; }
  const [kind, id] = el.dataset.open.split(':');
  openItem(kind, id);
});
document.addEventListener('input', (e) => {
  if (e.target.matches('input[type=range]')) e.target.nextElementSibling.textContent = e.target.value + '%';
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
});
// quick status change from a task card / row
document.addEventListener('change', async (e) => {
  const sel = e.target.closest('select.status-select');
  if (!sel) return;
  try {
    const r = await api(`/api/tasks/${sel.dataset.id}`, { method: 'PATCH', body: { status: sel.value } });
    toast(`"${r.title}" → ${LABEL.status[r.status]}`);
    if (r.next_task) toast(`🔁 สร้างงานรอบถัดไป: ${thDate(r.next_task.due_date)}`);
    refresh();
  } catch (err) { toast(err.message, 'danger'); refresh(); }
});
const statusSelect = (t) => `<select class="status-select s-${t.status}" data-act="noop" data-id="${t.id}" aria-label="เปลี่ยนสถานะ: ${esc(t.title)}">${opts(LABEL.status, t.status)}</select>`;
const dataAttr = (obj) => esc(JSON.stringify(obj));
const argOf = (el) => (el.dataset.arg ? JSON.parse(el.dataset.arg) : {});

// ---------- auth ----------
const session = { username: null, vaultUntil: 0 };
let authMode = 'login';
function showAuth(setup) {
  authMode = setup ? 'setup' : 'login';
  document.body.classList.remove('booting');
  $('#authScreen').classList.remove('hidden');
  $('#authTitle').textContent = setup ? 'ตั้งค่าบัญชีผู้ดูแลระบบ' : 'เข้าสู่ระบบ';
  $('#authSub').textContent = setup ? 'ใช้งานครั้งแรก — สร้างชื่อผู้ใช้ รหัสผ่าน และ PIN' : 'การบริหารงานอย่างมีประสิทธิภาพ';
  $('#authSubmit').textContent = setup ? 'สร้างบัญชีและเริ่มใช้งาน' : 'เข้าสู่ระบบ';
  $('.setup-only').classList.toggle('hidden', !setup);
  $('#a_password').autocomplete = setup ? 'new-password' : 'current-password';
  $('#authError').classList.add('hidden');
  $('#a_username').focus();
  stopPolling();
}
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const err = $('#authError');
  try {
    if (authMode === 'setup') {
      if (f.password !== f.password2) throw new Error('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      await api('/api/auth/setup', { method: 'POST', body: { username: f.username, password: f.password, pin: f.pin } });
    } else {
      await api('/api/auth/login', { method: 'POST', body: { username: f.username, password: f.password } });
    }
    e.target.reset();
    $('#authScreen').classList.add('hidden');
    await boot();
  } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
});
async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  session.username = null;
  sessionStorage.removeItem('wms.notified');
  $('#view').innerHTML = '';
  showAuth(false);
}
$('#logoutBtn').onclick = logout;
$('#userBtn').onclick = (e) => { e.stopPropagation(); $('#userPanel').classList.toggle('hidden'); $('#notifPanel').classList.add('hidden'); };

// ---------- vault (PIN-protected passwords) ----------
function setVault(until) {
  session.vaultUntil = until || 0;
  $('#vaultBtn').classList.toggle('hidden', !(session.vaultUntil > Date.now()));
}
setInterval(() => { if (session.vaultUntil && session.vaultUntil <= Date.now()) { setVault(0); maskAllSecrets(); } }, 5000);
$('#vaultBtn').onclick = async () => { await api('/api/auth/lock', { method: 'POST' }); setVault(0); maskAllSecrets(); toast('ล็อกการดูรหัสผ่านแล้ว'); };
function askPin() {
  return new Promise((resolve) => {
    const dlg = $('#pinModal');
    $('#pinInput').value = '';
    $('#pinError').classList.add('hidden');
    dlg.showModal();
    $('#pinInput').focus();
    const done = (ok) => { dlg.close(); $('#pinForm').onsubmit = null; resolve(ok); };
    $('#pinCancel').onclick = () => done(false);
    dlg.oncancel = () => done(false);
    $('#pinForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/auth/unlock', { method: 'POST', body: { pin: $('#pinInput').value } });
        setVault(r.vault_unlocked_until);
        done(true);
      } catch (ex) { $('#pinError').textContent = ex.message; $('#pinError').classList.remove('hidden'); $('#pinInput').select(); }
    };
  });
}
async function getSecret(id) {
  try { return (await api(`/api/notes/${id}/secret`)).secret; } catch (ex) {
    if (ex.status !== 423) throw ex;
    if (!(await askPin())) return null;
    return (await api(`/api/notes/${id}/secret`)).secret;
  }
}
function maskAllSecrets() {
  $$('[data-secret]').forEach((s) => { s.textContent = '••••••••'; });
  $$('[data-act=toggleSecret]').forEach((b) => { b.textContent = 'แสดง'; });
}

// ---------- modal / forms ----------
const modal = $('#modal');
let modalHandlers = null;
/** fields: [{name,label,type,options,full,hint,value,attrs}] */
function openForm({ title, fields, onSave, onDelete, onDeleteSeries, onPrint, saveLabel = 'บันทึก', extra = '' }) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = fields.map(fieldHtml).join('') + extra;
  $('#formError').classList.add('hidden');
  $('#modalDelete').classList.toggle('hidden', !onDelete);
  $('#modalDeleteSeries').classList.toggle('hidden', !onDeleteSeries);
  $('#modalPrint').classList.toggle('hidden', !onPrint);
  $('#modalSave').textContent = saveLabel;
  modalHandlers = { onSave, onDelete, onDeleteSeries, onPrint, fields };
  modal.showModal();
  const first = $('#modalBody input, #modalBody textarea');
  if (first) first.focus();
}
function fieldHtml(f) {
  const v = f.value ?? '';
  const common = `name="${f.name}" id="f_${f.name}" ${f.attrs || ''}`;
  let input;
  if (f.type === 'select') input = `<select ${common}>${opts(f.options, v)}</select>`;
  else if (f.type === 'textarea') input = `<textarea ${common} rows="${f.rows || 3}">${esc(v)}</textarea>`;
  else if (f.type === 'checkbox') return `<div class="field check ${f.full ? 'full' : ''}"><input type="checkbox" ${common} ${v ? 'checked' : ''}><label for="f_${f.name}">${f.label}</label></div>`;
  else if (f.type === 'range') input = `<input type="range" min="0" max="100" step="5" ${common} value="${esc(v)}"><span class="hint">${esc(v)}%</span>`;
  else input = `<input type="${f.type || 'text'}" ${common} value="${esc(v)}">`;
  return `<div class="field ${f.full ? 'full' : ''}" id="wrap_${f.name}"><label for="f_${f.name}">${f.label}</label>${input}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}</div>`;
}
function readForm() {
  const out = {};
  for (const f of modalHandlers.fields) {
    const el = $(`#f_${f.name}`);
    if (!el) continue;
    out[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'range' ? Number(el.value) : el.value;
  }
  return out;
}
$('#modalForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await modalHandlers.onSave(readForm());
    modal.close();
    refresh();
  } catch (err) {
    $('#formError').textContent = err.message;
    $('#formError').classList.remove('hidden');
  }
});
$('#modalDelete').addEventListener('click', async () => {
  if (!confirm('ยืนยันการลบรายการนี้?')) return;
  try { await modalHandlers.onDelete(); modal.close(); toast('ลบเรียบร้อย'); refresh(); } catch (err) { toast(err.message, 'danger'); }
});
$('#modalDeleteSeries').addEventListener('click', async () => {
  if (!confirm('ลบรายการนี้และทุกครั้งถัดไปในชุดที่เกิดซ้ำ?')) return;
  try { const r = await modalHandlers.onDeleteSeries(); modal.close(); toast(`ลบ ${r.deleted} รายการ`); refresh(); } catch (err) { toast(err.message, 'danger'); }
});
$('#modalPrint').addEventListener('click', () => modalHandlers.onPrint(readForm()));
$$('[data-close]').forEach((b) => b.addEventListener('click', () => modal.close()));

// recurrence + reminder fields shared by tasks / meetings / events
function recurrenceFields(item, defRemind, { isSeriesChild } = {}) {
  const series = !!item.series_id;
  return [
    { name: 'recurrence', label: '🔁 เกิดซ้ำ', type: 'select', options: LABEL.recurrence, value: item.recurrence || '', attrs: series && isSeriesChild ? 'disabled' : '',
      hint: series ? 'รายการนี้อยู่ในชุดที่เกิดซ้ำ — การแก้ไขมีผลเฉพาะครั้งนี้' : '' },
    { name: 'recurrence_until', label: 'เกิดซ้ำถึงวันที่', type: 'date', value: item.recurrence_until || '', attrs: series && isSeriesChild ? 'disabled' : '',
      hint: 'เว้นว่าง = สร้างล่วงหน้า 6 เดือน (สูงสุด 100 ครั้ง)' },
    { name: 'remind_minutes', label: '⏰ แจ้งเตือนล่วงหน้า', type: 'select', options: REMIND(defRemind), value: item.remind_minutes ?? '' },
  ];
}
const isRecurring = (x) => !!(x.recurrence || x.series_id);
const recBadge = (x) => (isRecurring(x) ? `<span class="rec" title="เกิดซ้ำ">🔁 ${LABEL.recurrence[x.recurrence] || 'เกิดซ้ำ'}</span>` : '');

// ---------- entity forms ----------
function taskForm(t = {}, preset = {}) {
  t = { priority: 'medium', status: 'todo', progress: 0, ...preset, ...t };
  openForm({
    title: t.id ? 'แก้ไขงาน' : 'เพิ่มงานใหม่',
    fields: [
      { name: 'title', label: 'ชื่องาน *', full: true, value: t.title, attrs: 'required maxlength="200"' },
      { name: 'goal', label: '🎯 เป้าหมาย / ผลลัพธ์ที่คาดหวัง (SMART)', full: true, value: t.goal, hint: 'เฉพาะเจาะจง · วัดผลได้ · ทำได้จริง · สอดคล้อง · มีกรอบเวลา' },
      { name: 'description', label: 'รายละเอียด', type: 'textarea', full: true, value: t.description },
      { name: 'priority', label: 'ความสำคัญ', type: 'select', options: LABEL.priority, value: t.priority },
      { name: 'status', label: 'สถานะ', type: 'select', options: LABEL.status, value: t.status },
      { name: 'start_date', label: 'วันที่เริ่ม', type: 'date', value: t.start_date },
      { name: 'due_date', label: 'กำหนดเสร็จ (วันที่ + เวลา)', type: 'datetime-local', value: t.due_date && t.due_date.length === 10 ? t.due_date + 'T17:00' : t.due_date },
      { name: 'assignee', label: 'ผู้รับผิดชอบ', value: t.assignee },
      { name: 'category', label: 'หมวดหมู่', value: t.category || 'งานทั่วไป', attrs: 'list="catList"' },
      { name: 'recurrence', label: '🔁 เกิดซ้ำ', type: 'select', options: LABEL.recurrence, value: t.recurrence || '', hint: 'เมื่อทำเสร็จ ระบบสร้างงานรอบถัดไปให้อัตโนมัติ' },
      { name: 'recurrence_until', label: 'เกิดซ้ำถึงวันที่', type: 'date', value: t.recurrence_until || '', hint: 'เว้นว่าง = ไม่มีวันสิ้นสุด' },
      { name: 'remind_minutes', label: '⏰ แจ้งเตือนล่วงหน้า', type: 'select', options: REMIND('2 วัน'), value: t.remind_minutes ?? '' },
      { name: 'progress', label: 'ความคืบหน้า', type: 'range', value: t.progress },
    ],
    extra: `<datalist id="catList">${['งานทั่วไป', 'วางแผน', 'บริหารทีม', 'ติดตามผล', 'สื่อสาร/ประสานงาน', 'ปรับปรุงงาน', 'จัดการความรู้', 'พัฒนาบุคลากร', 'จากการประชุม'].map((c) => `<option value="${c}">`).join('')}</datalist>`,
    onSave: async (d) => {
      const r = await api(t.id ? `/api/tasks/${t.id}` : '/api/tasks', { method: t.id ? 'PUT' : 'POST', body: d });
      toast(t.id ? 'บันทึกงานแล้ว' : 'เพิ่มงานแล้ว');
      if (r.next_task) toast(`🔁 สร้างงานรอบถัดไป: ${thDate(r.next_task.due_date)}`);
    },
    onDelete: t.id ? () => api(`/api/tasks/${t.id}`, { method: 'DELETE' }) : null,
  });
}
function meetingForm(m = {}, preset = {}) {
  m = { meeting_date: ymd(new Date()), ...preset, ...m };
  const linked = (m.linked_tasks || []).map((t) => `<span class="chip s-${t.status}">${esc(t.title)}</span>`).join(' ');
  openForm({
    title: m.id ? 'บันทึกการประชุม' : 'สร้างบันทึกการประชุม',
    fields: [
      { name: 'title', label: 'หัวข้อการประชุม *', full: true, value: m.title, attrs: 'required' },
      { name: 'meeting_date', label: 'วันที่ประชุม *', type: 'date', value: m.meeting_date, attrs: 'required' },
      { name: 'location', label: 'สถานที่ / ช่องทาง', value: m.location },
      { name: 'start_time', label: 'เวลาเริ่ม', type: 'time', value: m.start_time },
      { name: 'end_time', label: 'เวลาสิ้นสุด', type: 'time', value: m.end_time },
      { name: 'chairperson', label: 'ประธาน', value: m.chairperson },
      { name: 'attendees', label: 'ผู้เข้าร่วม', value: m.attendees },
      ...recurrenceFields(m, '1 วัน', { isSeriesChild: true }),
      { name: 'agenda', label: 'วาระการประชุม', type: 'textarea', full: true, value: m.agenda },
      { name: 'minutes', label: 'บันทึกรายละเอียดการประชุม', type: 'textarea', rows: 5, full: true, value: m.minutes },
      { name: 'decisions', label: 'มติที่ประชุม', type: 'textarea', full: true, value: m.decisions },
      { name: 'action_items', label: 'สิ่งที่ต้องดำเนินการ (Action Items)', type: 'textarea', full: true, value: m.action_items, hint: 'บรรทัดละ 1 งาน · ใส่ @ชื่อ เพื่อระบุผู้รับผิดชอบ · กดปุ่มด้านล่างเพื่อแปลงเป็น Task' },
    ],
    extra: m.id ? `<div class="field full"><label>งานที่สร้างจากการประชุมนี้</label><div>${linked || '<span class="hint">ยังไม่มี</span>'}</div>
      <div><button type="button" class="btn green sm" data-act="meetingToTasks" data-arg="${dataAttr({ id: m.id })}">⚡ แปลง Action Items เป็น Task</button></div></div>` : '',
    onSave: async (d) => {
      const r = await api(m.id ? `/api/meetings/${m.id}` : '/api/meetings', { method: m.id ? 'PUT' : 'POST', body: d });
      toast(r.generated ? `บันทึกแล้ว · สร้างการประชุมที่เกิดซ้ำอีก ${r.generated} ครั้ง` : 'บันทึกการประชุมแล้ว');
    },
    onDelete: m.id ? () => api(`/api/meetings/${m.id}`, { method: 'DELETE' }) : null,
    onDeleteSeries: m.series_id ? () => api(`/api/meetings/${m.id}?scope=future`, { method: 'DELETE' }) : null,
    onPrint: (d) => printMeeting({ ...m, ...d }),
  });
}
ACTIONS.meetingToTasks = async (el) => {
  const { id } = argOf(el);
  try {
    await api(`/api/meetings/${id}`, { method: 'PUT', body: readForm() });
    const r = await api(`/api/meetings/${id}/tasks`, { method: 'POST', body: {} });
    toast(r.created.length ? `สร้าง ${r.created.length} งานจาก Action Items แล้ว` : 'ไม่มี Action Item ใหม่', r.created.length ? '' : 'warning');
    modal.close(); refresh();
  } catch (err) { toast(err.message, 'danger'); }
};
function printMeeting(m) {
  const row = (k, v) => `<tr><th>${k}</th><td class="pre">${esc(v || '-')}</td></tr>`;
  const section = (title, v) => (v ? `<h2>${title}</h2><div class="pre">${esc(v)}</div>` : '');
  $('#printArea').innerHTML = `
    <div class="ph"><div class="brandline">WORK MANAGEMENT SYSTEM</div><h1>บันทึกการประชุม</h1><div>${esc(m.title)}</div></div>
    <table>${row('วันที่', thDate(m.meeting_date, false))}${row('เวลา', [m.start_time, m.end_time].filter(Boolean).join(' – ') + (m.start_time ? ' น.' : ''))}
      ${row('สถานที่ / ช่องทาง', m.location)}${row('ประธาน', m.chairperson)}${row('ผู้เข้าร่วม', m.attendees)}</table>
    ${section('วาระการประชุม', m.agenda)}${section('รายละเอียดการประชุม', m.minutes)}${section('มติที่ประชุม', m.decisions)}${section('สิ่งที่ต้องดำเนินการ (Action Items)', m.action_items)}
    <div class="sign"><div>ลงชื่อ ................................<br>ผู้บันทึกการประชุม</div><div>ลงชื่อ ................................<br>ประธานในที่ประชุม</div></div>
    <div class="foot">พิมพ์เมื่อ ${thDate(ymd(new Date()) + 'T' + pad(new Date().getHours()) + ':' + pad(new Date().getMinutes()))}</div>`;
  document.body.classList.add('printing');
  const cleanup = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 1000);
}
function noteForm(n = {}, preset = {}) {
  n = { category: 'general', ...preset, ...n };
  openForm({
    title: n.id ? 'แก้ไขบันทึก' : 'เพิ่มบันทึก',
    fields: [
      { name: 'title', label: 'หัวข้อ *', full: true, value: n.title, attrs: 'required' },
      { name: 'category', label: 'ประเภท', type: 'select', options: LABEL.noteCategory, value: n.category },
      { name: 'tags', label: 'แท็ก (คั่นด้วย ,)', value: n.tags },
      { name: 'username', label: 'ชื่อผู้ใช้ / บัญชี', value: n.username },
      { name: 'secret', label: '🔒 รหัสผ่าน / ข้อมูลลับ', type: 'password', value: '', hint: n.has_secret ? 'มีรหัสเก็บไว้แล้ว — เว้นว่างเพื่อคงค่าเดิม' : 'จะถูกเข้ารหัส AES-256 ก่อนบันทึก', attrs: 'autocomplete="new-password"' },
      { name: 'url', label: 'ลิงก์ (URL)', full: true, value: n.url, type: 'url' },
      { name: 'content', label: 'เนื้อหา', type: 'textarea', rows: 6, full: true, value: n.content },
      { name: 'pinned', label: '📌 ปักหมุดไว้ด้านบน', type: 'checkbox', full: true, value: n.pinned },
    ],
    onSave: async (d) => {
      if (n.id && !d.secret) delete d.secret; // keep existing secret
      await api(n.id ? `/api/notes/${n.id}` : '/api/notes', { method: n.id ? 'PUT' : 'POST', body: d });
      toast('บันทึกแล้ว');
    },
    onDelete: n.id ? () => api(`/api/notes/${n.id}`, { method: 'DELETE' }) : null,
  });
}
function eventForm(e = {}, preset = {}) {
  e = { type: 'event', ...preset, ...e };
  openForm({
    title: e.id ? 'แก้ไขกิจกรรม' : 'เพิ่มกิจกรรมในปฏิทิน',
    fields: [
      { name: 'title', label: 'ชื่อกิจกรรม *', full: true, value: e.title, attrs: 'required' },
      { name: 'type', label: 'ประเภท', type: 'select', options: LABEL.eventType, value: e.type },
      { name: 'location', label: 'สถานที่', value: e.location },
      { name: 'start', label: 'เริ่ม *', type: 'datetime-local', value: e.start && e.start.length === 10 ? e.start + 'T09:00' : e.start, attrs: 'required' },
      { name: 'end', label: 'สิ้นสุด', type: 'datetime-local', value: e.end && e.end.length === 10 ? e.end + 'T17:00' : e.end },
      { name: 'all_day', label: 'ทั้งวัน', type: 'checkbox', full: true, value: e.all_day },
      ...recurrenceFields(e, '1 วัน', { isSeriesChild: true }),
      { name: 'description', label: 'รายละเอียด', type: 'textarea', full: true, value: e.description },
    ],
    onSave: async (d) => {
      if (d.all_day) { d.start = d.start.slice(0, 10); d.end = d.end ? d.end.slice(0, 10) : ''; }
      const r = await api(e.id ? `/api/events/${e.id}` : '/api/events', { method: e.id ? 'PUT' : 'POST', body: d });
      toast(r.generated ? `บันทึกแล้ว · สร้างกิจกรรมที่เกิดซ้ำอีก ${r.generated} ครั้ง` : 'บันทึกกิจกรรมแล้ว');
    },
    onDelete: e.id ? () => api(`/api/events/${e.id}`, { method: 'DELETE' }) : null,
    onDeleteSeries: e.series_id ? () => api(`/api/events/${e.id}?scope=future`, { method: 'DELETE' }) : null,
  });
}
async function openItem(kind, id) {
  try {
    if (kind === 'task') taskForm(await api(`/api/tasks/${id}`));
    else if (kind === 'meeting') meetingForm(await api(`/api/meetings/${id}`));
    else if (kind === 'event') eventForm(await api(`/api/events/${id}`));
    else if (kind === 'note') noteForm(await api(`/api/notes/${id}`));
  } catch (err) { toast(err.message, 'danger'); }
}
// generic "open new form" actions: data-act="new" data-arg='{"kind":"task","preset":{...}}'
ACTIONS.new = (el) => {
  const { kind, preset = {} } = argOf(el);
  ({ task: taskForm, meeting: meetingForm, note: noteForm, event: eventForm })[kind]({}, preset);
};

// ---------- chips ----------
const prChip = (p) => `<span class="chip p-${p}">${LABEL.priority[p]}</span>`;
const stChip = (s) => `<span class="chip s-${s}">${LABEL.status[s]}</span>`;
const dueChip = (t) => t.overdue ? '<span class="chip overdue">⚠ เลยกำหนด</span>' : t.due_soon ? '<span class="chip soon">⏰ ใกล้ครบกำหนด</span>' : '';

// ---------- views ----------
const VIEWS = {
  dashboard: { title: 'แดชบอร์ด', sub: 'ภาพรวมการบริหารงานอย่างมีประสิทธิภาพ', render: renderDashboard },
  tasks: { title: 'งาน (Tasks)', sub: 'ตั้งเป้าชัด วางแผนเป็น · ติดตามผลได้', render: renderTasks },
  calendar: { title: 'ปฏิทิน', sub: 'กิจกรรม · การประชุม · กำหนดส่งงาน', render: renderCalendar },
  meetings: { title: 'บันทึกการประชุม', sub: 'สื่อสารดี ประสานงานเยี่ยม', render: renderMeetings },
  notes: { title: 'บันทึก / รหัสผ่าน', sub: 'จัดการความรู้ · เก็บข้อมูลสำคัญอย่างปลอดภัย', render: renderNotes },
  settings: { title: 'ตั้งค่า & สำรองข้อมูล', sub: 'บัญชีผู้ใช้ · ความปลอดภัย · ส่งออกข้อมูล', render: renderSettings },
};
const state = { view: 'dashboard', taskMode: localStorage.getItem('wms.taskMode') || 'board', taskFilter: {}, calMonth: null, calSelected: null, noteCat: '', search: '' };

async function renderDashboard(el) {
  const d = await api('/api/dashboard');
  const t = d.totals;
  const td = d.today;
  const ot = d.on_time;
  const pillar = (ico, cls, title, sub, metric) => `<div class="pillar"><div class="circle ${cls}">${ico}</div><b>${title}</b><span>${sub}</span><div class="metric">${metric}</div></div>`;
  const filterArg = (f) => dataAttr(f);
  const miniList = (items, empty) => items.length ? `<ul class="mini-list">${items.map((x) => `
    <li data-open="task:${x.id}"><span class="t">${esc(x.title)}</span><span class="s">${x.due_date ? thDate(x.due_date) : 'ไม่มีกำหนด'}${x.assignee ? ' · ' + esc(x.assignee) : ''}</span></li>`).join('')}</ul>` : `<div class="mini-empty">${empty}</div>`;
  const seeAll = (count, shown, filter, label = 'ดูทั้งหมด') => count ? `<button class="link see-all" data-act="filterTasks" data-arg="${filterArg(filter)}">${label}${count > shown ? ` (${count})` : ''} →</button>` : '';
  const nm = td.next_meeting;
  el.innerHTML = `
    <div class="dash">
      <div class="grid kpi dash-kpi">
        ${kpi('📋', 'c-navy', t.tasks, 'งานทั้งหมด', {})}
        ${kpi('✅', 'c-green', t.done, 'เสร็จแล้ว', { status: 'done' })}
        ${kpi('⚠️', 'c-red', t.overdue, 'งานเลยกำหนด', { overdue: '1' })}
        ${kpi('⏰', 'c-orange', t.due_soon, 'ใกล้ครบกำหนด', { due_soon: '1' })}
      </div>

      <div class="card today-card dash-today">
        <div class="today-head"><div class="section-bar">วันนี้</div><span class="today-date">${thDate(d.now.slice(0, 10), false)}</span></div>
        <div class="today-grid">
          <div class="today-col danger">
            <h4>⚠️ เลยกำหนด <span class="count">${td.overdue_count}</span></h4>
            ${miniList(td.overdue, 'ไม่มีงานเลยกำหนด 🎉')}
            ${seeAll(td.overdue_count, td.overdue.length, { overdue: '1' })}
          </div>
          <div class="today-col warning">
            <h4>📌 ครบกำหนดวันนี้ <span class="count">${td.due_today_count}</span></h4>
            ${miniList(td.due_today, 'ไม่มีงานครบกำหนดวันนี้')}
            ${seeAll(td.due_today_count, td.due_today.length, { due_today: '1' })}
          </div>
          <div class="today-col info">
            <h4>👥 ประชุมถัดไป</h4>
            ${nm ? `<div class="next-meeting" data-open="meeting:${nm.id}">
                <div class="t">${esc(nm.title)} ${nm.recurring ? '<span class="rec">🔁</span>' : ''}</div>
                <div class="s">${thDate(nm.meeting_date, false)}${nm.start_time ? ' · ' + nm.start_time + ' น.' : ''}${nm.location ? ' · 📍 ' + esc(nm.location) : ''}</div>
              </div>` : '<div class="mini-empty">ไม่มีการประชุมที่กำลังจะมาถึง</div>'}
            <a class="link see-all" href="#meetings">ดูการประชุมทั้งหมด →</a>
          </div>
          <div class="today-col muted">
            <h4>🗂️ งานยังไม่มีกำหนด <span class="count">${td.no_due_count}</span></h4>
            ${miniList(td.no_due, 'ทุกงานมีวันกำหนดแล้ว')}
            ${seeAll(td.no_due_count, td.no_due.length, { no_due: '1' })}
          </div>
        </div>
      </div>

      <div class="grid two dash-main">
        <div class="card">
          <div class="section-bar">งานที่ต้องติดตาม</div>
          ${d.upcoming.length ? `<ul class="num-list">${d.upcoming.map((x, i) => `
            <li data-open="task:${x.id}"><span class="num" style="${x.overdue ? 'background:var(--red)' : ''}">${i + 1}</span>
              <div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${thDate(x.due_date)} · ${esc(x.assignee || 'ไม่ระบุผู้รับผิดชอบ')} ${isRecurring(x) ? '· 🔁' : ''}</div></div>
              ${dueChip(x)} ${prChip(x.priority)}</li>`).join('')}</ul>` : '<div class="empty">ไม่มีงานค้าง 🎉</div>'}
          ${d.upcoming_count > d.upcoming.length ? `<button class="link see-all" data-act="filterTasks" data-arg="${filterArg({})}">ดูงานทั้งหมด (${d.upcoming_count} งานที่มีกำหนด) →</button>` : ''}
        </div>
        <div class="card">
          <div class="section-bar">ผลการดำเนินงาน</div>
          ${Object.entries(LABEL.status).map(([k, l]) => { const n = d.by_status[k] || 0; const p = t.tasks ? Math.round((n / t.tasks) * 100) : 0; return `<div class="stat-row stat-link" data-act="filterTasks" data-arg="${filterArg({ status: k })}"><span>${l}</span><b>${n} งาน</b></div><div class="bar"><i style="width:${p}%;${k === 'done' ? '' : k === 'todo' ? 'background:#9aa6b8' : k === 'review' ? 'background:#e0b400' : 'background:var(--navy-2)'}"></i></div>`; }).join('')}
          <div class="stat-row" style="margin-top:16px"><span>ส่งงานตรงเวลา (On-time)</span><b>${ot.rate == null ? '–' : ot.rate + '%'}</b></div>
          <div class="bar"><i style="width:${ot.rate || 0}%;background:var(--orange)"></i></div>
          <div class="stat-note">${ot.total ? `ตรงเวลา <b>${ot.on_time}</b> จาก <b>${ot.total}</b> งาน` : 'ยังไม่มีงานที่เสร็จและมีวันกำหนด'} · นับเฉพาะงานที่มีทั้งวันกำหนดและเวลาที่ทำเสร็จ</div>
          <h3 style="margin-top:20px">📅 7 วันข้างหน้า</h3>
          ${d.agenda.length ? `<ul class="num-list">${d.agenda.map((a) => `<li data-open="${a.kind}:${a.id}"><span class="ev ${a.overdue ? 'overdue' : a.type}" style="width:12px;height:12px;padding:0;border-radius:50%"></span>
            <div class="grow"><div class="t">${esc(a.title)}</div><div class="s">${thDate(a.start)} · ${LABEL.eventType[a.type]} ${a.recurring ? '· 🔁' : ''}</div></div></li>`).join('')}</ul>` : '<div class="empty">ไม่มีกิจกรรม</div>'}
          <a class="link see-all" href="#calendar">เปิดปฏิทิน →</a>
        </div>
      </div>

      <div class="hero dash-hero">
        <div>
          <h2>การบริหารงาน<em>อย่างมีประสิทธิภาพ</em></h2>
          <p>จัดการงานเป็นระบบ · บริหารทีมเป็นเลิศ · พาองค์กรสู่ความสำเร็จอย่างยั่งยืน</p>
        </div>
        <div class="rate"><b>${d.completion_rate}%</b>อัตราความสำเร็จของงาน (${t.done}/${t.tasks})</div>
      </div>
      <div class="pillars dash-pillars">
        ${pillar('🎯', 'c-green', 'ตั้งเป้าชัด', 'วางแผนเป็น', `${t.tasks} งานในแผน`)}
        ${pillar('👥', 'c-navy', 'บริหารทีมได้', 'มีส่วนร่วม', `${t.meetings} การประชุมที่ผ่านมา`)}
        ${pillar('📈', 'c-orange', 'ติดตามผลได้', 'เห็นความสำเร็จ', `ความคืบหน้าเฉลี่ย ${d.avg_progress}%`)}
        ${pillar('💬', 'c-green', 'สื่อสารดี', 'ประสานงานเยี่ยม', `${t.events_upcoming} กิจกรรมใน 30 วัน`)}
        ${pillar('💡', 'c-navy', 'พัฒนาต่อเนื่อง', 'องค์กรแห่งการเรียนรู้', `${t.notes} บันทึกความรู้`)}
      </div>
    </div>`;
}
function kpi(ico, cls, val, label, filter) {
  return `<div class="card kpi-card" role="button" tabindex="0" data-act="filterTasks" data-arg="${dataAttr(filter)}" title="ดู${label}"><div class="kpi-ico ${cls}">${ico}</div><div><div class="kpi-val">${val}</div><div class="kpi-label">${label}</div></div></div>`;
}
// every dashboard number opens the task list filtered to exactly those tasks
ACTIONS.filterTasks = (el) => {
  state.taskFilter = argOf(el);
  state.search = '';
  if (state.view === 'tasks') refresh(); else { state.keepFilter = true; location.hash = 'tasks'; }
};

async function renderTasks(el) {
  const f = state.taskFilter;
  const qs = new URLSearchParams({ ...f, search: state.search }).toString();
  const tasks = await api('/api/tasks?' + qs);
  el.innerHTML = `
    <div class="toolbar">
      <input type="search" id="taskSearch" placeholder="🔍 ค้นหางาน / ผู้รับผิดชอบ" value="${esc(state.search)}">
      <select id="fPriority"><option value="">ทุกความสำคัญ</option>${opts(LABEL.priority, f.priority)}</select>
      <label style="display:flex;gap:6px;align-items:center;font-size:14px"><input type="checkbox" id="fOverdue" ${f.overdue ? 'checked' : ''}> เฉพาะงานเลยกำหนด</label>
      <span class="spacer"></span>
      <a class="btn ghost" href="/api/export/tasks.csv" download>⬇ Excel (CSV)</a>
      <div class="seg"><button data-mode="board" class="${state.taskMode === 'board' ? 'on' : ''}">▦ บอร์ด</button><button data-mode="list" class="${state.taskMode === 'list' ? 'on' : ''}">☰ รายการ</button></div>
      <button class="btn primary" data-act="new" data-arg='{"kind":"task"}'>＋ เพิ่มงาน</button>
    </div>
    ${filterBar(f, tasks.length)}
    <div id="taskArea"></div>`;
  const area = $('#taskArea');
  if (state.taskMode === 'board') {
    area.innerHTML = `<div class="kanban">${Object.entries(LABEL.status).map(([s, l]) => {
      const list = tasks.filter((t) => t.status === s);
      return `<div class="col" data-status="${s}"><div class="col-head"><span>${l}</span><span class="count">${list.length}</span></div>
        ${list.map(taskCard).join('') || '<div class="empty" style="padding:16px">ลากงานมาวางที่นี่</div>'}</div>`;
    }).join('')}</div>`;
    setupDnD(area);
  } else {
    area.innerHTML = tasks.length ? `<table><thead><tr><th>#</th><th>งาน</th><th>ผู้รับผิดชอบ</th><th>กำหนดเสร็จ</th><th>ความสำคัญ</th><th>สถานะ</th><th style="width:140px">ความคืบหน้า</th></tr></thead>
      <tbody>${tasks.map((t, i) => `<tr class="${t.overdue ? 'overdue' : ''}" data-open="task:${t.id}"><td>${i + 1}</td><td><b>${esc(t.title)}</b><div style="font-size:12px;color:var(--muted)">${esc(t.category)} ${recBadge(t)}</div></td>
        <td>${esc(t.assignee || '-')}</td><td>${thDate(t.due_date)} ${dueChip(t)}</td><td>${prChip(t.priority)}</td><td>${statusSelect(t)}</td>
        <td><div class="bar"><i style="width:${t.progress}%"></i></div><span style="font-size:12px">${t.progress}%</span></td></tr>`).join('')}</tbody></table>` : '<div class="card empty">ไม่พบงาน</div>';
  }
  bindSearch('#taskSearch');
  $('#fPriority').addEventListener('change', (e) => { state.taskFilter = { ...f, priority: e.target.value || undefined }; clean(state.taskFilter); refresh(); });
  $('#fOverdue').addEventListener('change', (e) => { state.taskFilter = { ...f, overdue: e.target.checked ? '1' : undefined }; clean(state.taskFilter); refresh(); });
  $$('[data-mode]', el).forEach((b) => b.addEventListener('click', () => { state.taskMode = b.dataset.mode; localStorage.setItem('wms.taskMode', state.taskMode); refresh(); }));
}
const clean = (o) => Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
const FILTER_LABEL = {
  overdue: () => '⚠️ งานเลยกำหนด', due_soon: () => '⏰ ใกล้ครบกำหนด', due_today: () => '📌 ครบกำหนดวันนี้', no_due: () => '🗂️ ยังไม่มีกำหนด',
  status: (v) => `สถานะ: ${LABEL.status[v]}`, priority: (v) => `ความสำคัญ: ${LABEL.priority[v]}`,
};
function filterBar(f, count) {
  const chips = Object.entries(f).filter(([k]) => FILTER_LABEL[k]).map(([k, v]) =>
    `<span class="filter-chip">${FILTER_LABEL[k](v)}<button class="chip-x" data-act="removeFilter" data-arg="${dataAttr({ key: k })}" aria-label="เอาตัวกรองนี้ออก">✕</button></span>`);
  if (state.search) chips.push(`<span class="filter-chip">🔍 "${esc(state.search)}"<button class="chip-x" data-act="removeFilter" data-arg='{"key":"search"}' aria-label="ล้างคำค้นหา">✕</button></span>`);
  if (!chips.length) return '';
  return `<div class="filter-bar"><span class="filter-label">ตัวกรองที่ใช้อยู่ · พบ <b>${count}</b> งาน</span>${chips.join('')}<button class="btn sm ghost" data-act="clearFilters">ล้างตัวกรองทั้งหมด</button></div>`;
}
ACTIONS.removeFilter = (el) => {
  const { key } = argOf(el);
  if (key === 'search') state.search = ''; else delete state.taskFilter[key];
  refresh();
};
ACTIONS.clearFilters = () => { state.taskFilter = {}; state.search = ''; refresh(); };
function taskCard(t) {
  return `<div class="task-card ${t.overdue ? 'overdue' : t.due_soon ? 'soon' : ''} ${t.status === 'done' ? 'done' : ''}" draggable="true" data-id="${t.id}" data-open="task:${t.id}">
    <div class="tt">${esc(t.title)}</div>
    ${t.goal ? `<div style="font-size:12.5px;color:var(--green);margin-bottom:6px">🎯 ${esc(t.goal)}</div>` : ''}
    <div class="meta">${prChip(t.priority)} ${dueChip(t)} ${recBadge(t)}</div>
    <div class="meta" style="margin-top:6px"><span>📅 ${thDate(t.due_date)}</span>${t.assignee ? `<span>👤 ${esc(t.assignee)}</span>` : ''}</div>
    <div class="bar"><i style="width:${t.progress}%"></i></div>
    <div class="card-foot"><span class="hint">สถานะ</span>${statusSelect(t)}</div>
  </div>`;
}
function setupDnD(area) {
  $$('.task-card', area).forEach((c) => c.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', c.dataset.id)));
  $$('.col', area).forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault(); col.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      if (!id) return;
      try {
        const r = await api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: col.dataset.status } });
        toast(`ย้ายไป "${LABEL.status[col.dataset.status]}"`);
        if (r.next_task) toast(`🔁 สร้างงานรอบถัดไป: ${thDate(r.next_task.due_date)}`);
        refresh();
      } catch (err) { toast(err.message, 'danger'); }
    });
  });
}

async function renderCalendar(el) {
  const today = new Date();
  if (!state.calMonth) state.calMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const m = state.calMonth;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const end = new Date(start); end.setDate(start.getDate() + 41);
  const items = await api(`/api/calendar?from=${ymd(start)}&to=${ymd(end)}`);
  const byDay = {};
  for (const it of items) {
    const s = it.start.slice(0, 10);
    const e = (it.end || it.start).slice(0, 10);
    for (let d = new Date(s + 'T00:00'); ymd(d) <= e; d.setDate(d.getDate() + 1)) (byDay[ymd(d)] ||= []).push(it);
  }
  const cls = (it) => it.kind === 'task' ? (it.status === 'done' ? 'done' : it.overdue ? 'overdue' : 'deadline') : it.type;
  const icon = (it) => it.kind === 'task' ? '🎯' : it.type === 'meeting' ? '👥' : it.type === 'reminder' ? '🔔' : it.type === 'deadline' ? '⏰' : '📌';
  const sel = state.calSelected || ymd(today);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = ymd(d);
    const list = byDay[key] || [];
    cells.push(`<div class="cal-cell ${d.getMonth() !== m.getMonth() ? 'other' : ''} ${key === ymd(today) ? 'today' : ''} ${key === sel ? 'selected' : ''}" data-act="calDay" data-day="${key}" ${key === sel ? 'aria-current="date"' : ''}>
      <span class="dnum">${d.getDate()}</span>
      ${list.slice(0, 3).map((it) => `<div class="ev ${cls(it)}" title="${esc(it.title)}" data-open="${it.kind}:${it.id}">${icon(it)} ${it.start.length > 10 && !it.all_day && it.start.slice(0, 10) === key ? it.start.slice(11) + ' ' : ''}${esc(it.title)}</div>`).join('')}
      ${list.length > 3 ? `<div class="more">+${list.length - 3} รายการ</div>` : ''}</div>`);
  }
  const selList = byDay[sel] || [];
  const newBtn = (kind, preset, cls2, label) => `<button class="btn ${cls2} sm" data-act="new" data-arg="${dataAttr({ kind, preset })}">${label}</button>`;
  el.innerHTML = `
    <div class="cal-head">
      <button class="btn ghost" data-act="calMove" data-arg='{"n":-1}'>‹</button>
      <h2>${TH_MONTHS[m.getMonth()]} ${m.getFullYear() + 543}</h2>
      <button class="btn ghost" data-act="calMove" data-arg='{"n":1}'>›</button>
      <button class="btn" data-act="calToday">วันนี้</button>
      <a class="btn ghost sm" href="/api/export/calendar.ics" download title="นำเข้า Google Calendar / Outlook">⬇ .ics</a>
      <div class="cal-legend"><span><i style="background:var(--navy-2)"></i>ประชุม</span><span><i style="background:var(--green)"></i>กิจกรรม</span><span><i style="background:var(--orange)"></i>กำหนดส่ง</span><span><i style="background:#7c4dcc"></i>เตือนความจำ</span><span><i style="background:var(--red)"></i>เลยกำหนด</span></div>
    </div>
    <div class="cal-grid">${TH_DOW.map((d) => `<div class="cal-dow">${d}</div>`).join('')}${cells.join('')}</div>
    <div class="card day-panel">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
        <h3 style="margin:0">📅 ${thDate(sel, false)} <span class="sel-note">วันที่เลือก</span></h3><span class="spacer" style="flex:1"></span>
        ${newBtn('event', { start: sel + 'T09:00' }, 'green', '＋ กิจกรรม')}
        ${newBtn('meeting', { meeting_date: sel, start_time: '09:00' }, '', '＋ ประชุม')}
        ${newBtn('task', { due_date: sel + 'T17:00' }, 'orange', '＋ งานที่ต้องเสร็จ')}
      </div>
      ${selList.length ? `<ul class="num-list">${selList.map((it, i) => `<li data-open="${it.kind}:${it.id}"><span class="num ev ${cls(it)}" style="margin:0">${i + 1}</span>
        <div class="grow"><div class="t">${icon(it)} ${esc(it.title)} ${it.recurring ? '<span class="rec">🔁</span>' : ''}</div><div class="s">${it.all_day ? 'ทั้งวัน' : thDate(it.start)}${it.end ? ' – ' + thDate(it.end) : ''}${it.location ? ' · 📍 ' + esc(it.location) : ''}</div></div>
        <span class="chip ${it.overdue ? 'overdue' : 'p-medium'}">${it.kind === 'task' ? (it.overdue ? 'เลยกำหนด' : LABEL.status[it.status]) : LABEL.eventType[it.type]}</span></li>`).join('')}</ul>` : '<div class="empty">ไม่มีรายการในวันนี้ — คลิกปุ่มด้านบนเพื่อเพิ่ม</div>'}
    </div>`;
  $$('.cal-cell', el).forEach((c) => c.addEventListener('dblclick', () => eventForm({}, { start: c.dataset.day + 'T09:00' })));
}
// keep the selected day inside the visible month: today when it is the current month, otherwise the 1st
function selectMonth(month) {
  state.calMonth = month;
  const today = new Date();
  const isCurrent = month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();
  state.calSelected = isCurrent ? ymd(today) : ymd(month);
}
ACTIONS.calMove = (el) => { const m = state.calMonth; selectMonth(new Date(m.getFullYear(), m.getMonth() + argOf(el).n, 1)); refresh(); };
ACTIONS.calToday = () => { state.calMonth = null; state.calSelected = null; refresh(); };
ACTIONS.calDay = (el) => {
  const day = el.dataset.day;
  state.calSelected = day;
  // clicking a leading/trailing day from another month switches to that month
  const [y, mo] = day.split('-').map(Number);
  if (y !== state.calMonth.getFullYear() || mo - 1 !== state.calMonth.getMonth()) state.calMonth = new Date(y, mo - 1, 1);
  refresh();
};

async function renderMeetings(el) {
  const list = await api('/api/meetings' + (state.search ? '?search=' + encodeURIComponent(state.search) : ''));
  const today = ymd(new Date());
  // show past meetings + only the next occurrence of each recurring series
  const seenSeries = new Set();
  const visible = [...list].reverse().filter((m) => {
    if (!m.series_id || m.meeting_date < today) return true;
    if (seenSeries.has(m.series_id)) return false;
    seenSeries.add(m.series_id);
    return true;
  }).reverse();
  el.innerHTML = `
    <div class="toolbar">
      <input type="search" id="mSearch" placeholder="🔍 ค้นหาหัวข้อ / เนื้อหาการประชุม" value="${esc(state.search)}">
      <span class="spacer"></span>
      <button class="btn primary" data-act="new" data-arg='{"kind":"meeting"}'>＋ บันทึกการประชุม</button>
    </div>
    <div class="meeting-list">${visible.map((m) => {
      const [y, mo, d] = m.meeting_date.split('-').map(Number);
      const actions = (m.action_items || '').split('\n').filter((l) => l.trim()).length;
      const upcomingInSeries = m.series_id ? list.filter((x) => x.series_id === m.series_id && x.meeting_date >= today).length : 0;
      return `<div class="card meeting" data-open="meeting:${m.id}">
        <div class="mdate ${m.meeting_date >= today ? 'upcoming' : ''}"><b>${d}</b><span>${TH_MON_S[mo - 1]} ${String(y + 543).slice(2)}</span></div>
        <div><h4>${esc(m.title)} ${recBadge(m)}</h4>
          <div class="info"><span>🕘 ${m.start_time || '-'}${m.end_time ? '–' + m.end_time : ''}</span>${m.location ? `<span>📍 ${esc(m.location)}</span>` : ''}${m.attendees ? `<span>👥 ${esc(m.attendees)}</span>` : ''}</div>
          ${m.decisions || m.minutes ? `<div class="preview">${esc(m.decisions || m.minutes)}</div>` : '<div class="preview" style="color:var(--muted)">ยังไม่มีบันทึก — คลิกเพื่อจดบันทึกการประชุม</div>'}
          ${m.linked_tasks.length ? `<div class="linked">${m.linked_tasks.map((t) => `<span class="chip s-${t.status}">🎯 ${esc(t.title)}</span>`).join('')}</div>` : ''}
        </div>
        <div style="text-align:right">${m.meeting_date >= today ? '<span class="chip s-done">กำลังจะมาถึง</span>' : '<span class="chip s-todo">ประชุมแล้ว</span>'}
          <div style="font-size:12px;color:var(--muted);margin-top:6px">${actions} action items</div>
          ${upcomingInSeries > 1 ? `<div style="font-size:12px;color:var(--navy-2);margin-top:4px">อีก ${upcomingInSeries - 1} ครั้งถัดไป (ดูในปฏิทิน)</div>` : ''}</div>
      </div>`;
    }).join('') || '<div class="card empty">ยังไม่มีบันทึกการประชุม</div>'}</div>`;
  bindSearch('#mSearch');
}

async function renderNotes(el) {
  const qs = new URLSearchParams({ ...(state.noteCat ? { category: state.noteCat } : {}), ...(state.search ? { search: state.search } : {}) });
  const notes = await api('/api/notes?' + qs);
  el.innerHTML = `
    <div class="toolbar">
      <input type="search" id="nSearch" placeholder="🔍 ค้นหาบันทึก / แท็ก" value="${esc(state.search)}">
      <div class="seg">${[['', 'ทั้งหมด'], ...Object.entries(LABEL.noteCategory)].map(([v, l]) => `<button data-cat="${v}" class="${state.noteCat === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="spacer"></span>
      <button class="btn orange" data-act="new" data-arg='{"kind":"note","preset":{"category":"password"}}'>🔒 เก็บรหัสผ่าน</button>
      <button class="btn primary" data-act="new" data-arg='{"kind":"note"}'>＋ บันทึกใหม่</button>
    </div>
    <div class="notes-grid">${notes.map((n) => `
      <div class="card note ${n.category}" data-open="note:${n.id}">
        ${n.pinned ? '<span class="pin">📌</span>' : ''}
        <h4>${esc(n.title)}</h4>
        <span class="chip ${n.category === 'password' ? 'p-high' : n.category === 'knowledge' ? 's-done' : 'p-medium'}">${LABEL.noteCategory[n.category]}</span>
        ${n.username ? `<div style="font-size:13px;margin-top:8px">👤 ${esc(n.username)}</div>` : ''}
        ${n.has_secret ? `<div class="secret-row" data-act="noop"><span>🔑</span><span class="val" data-secret="${n.id}">••••••••</span>
          <button class="btn sm ghost" data-act="toggleSecret" data-arg='{"id":${n.id}}'>แสดง</button><button class="btn sm ghost" data-act="copySecret" data-arg='{"id":${n.id}}'>คัดลอก</button></div>` : ''}
        ${n.url ? `<div style="font-size:13px;margin:6px 0"><a href="${esc(/^https?:\/\//i.test(n.url) ? n.url : 'https://' + n.url)}" target="_blank" rel="noopener noreferrer">🔗 ${esc(n.url)}</a></div>` : ''}
        ${n.content ? `<div class="body">${esc(n.content)}</div>` : ''}
        ${n.tags ? `<div class="tags">${n.tags.split(',').map((t) => t.trim()).filter(Boolean).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
        <div style="font-size:11.5px;color:var(--muted);margin-top:10px">แก้ไขล่าสุด ${thDate(n.updated_at)}</div>
      </div>`).join('') || '<div class="card empty">ยังไม่มีบันทึก</div>'}</div>`;
  $$('[data-cat]', el).forEach((b) => b.addEventListener('click', () => { state.noteCat = b.dataset.cat; refresh(); }));
  bindSearch('#nSearch');
}
ACTIONS.noop = () => {};
ACTIONS.toggleSecret = async (btn) => {
  const { id } = argOf(btn);
  const span = $(`[data-secret="${id}"]`);
  if (btn.textContent === 'ซ่อน') { span.textContent = '••••••••'; btn.textContent = 'แสดง'; return; }
  try {
    const secret = await getSecret(id);
    if (secret == null) return;
    span.textContent = secret; btn.textContent = 'ซ่อน';
    setTimeout(() => { if (btn.isConnected && btn.textContent === 'ซ่อน') { span.textContent = '••••••••'; btn.textContent = 'แสดง'; } }, 15000);
  } catch (err) { toast(err.message, 'danger'); }
};
ACTIONS.copySecret = async (btn) => {
  try {
    const secret = await getSecret(argOf(btn).id);
    if (secret == null) return;
    await navigator.clipboard.writeText(secret);
    toast('คัดลอกรหัสแล้ว (ล้างคลิปบอร์ดเองเมื่อใช้เสร็จ)');
  } catch (err) { toast(err.message || 'คัดลอกไม่สำเร็จ', 'warning'); }
};

// ---------- settings: account, security, backup / export ----------
async function renderSettings(el) {
  const st = await api('/api/auth/status');
  el.innerHTML = `
    <div class="settings-grid">
      <div class="card">
        <div class="section-bar">สำรองและส่งออกข้อมูล</div>
        <p>ดาวน์โหลดข้อมูลทั้งหมด (งาน ประชุม บันทึก กิจกรรม) เป็นไฟล์ JSON เก็บไว้ หรือส่งออกเพื่อใช้กับโปรแกรมอื่น</p>
        <div class="actions">
          <a class="btn primary" href="/api/export/backup" download>💾 สำรองข้อมูล (JSON)</a>
          <a class="btn green" href="/api/export/tasks.csv" download>📊 งานทั้งหมด → Excel (CSV)</a>
          <a class="btn orange" href="/api/export/calendar.ics" download>📅 ปฏิทิน → Google / Outlook (.ics)</a>
        </div>
        <p style="margin-top:14px">💡 รหัสผ่านในไฟล์สำรองยังคงถูกเข้ารหัส — กู้คืนได้เฉพาะเซิร์ฟเวอร์ที่ใช้ <code>WMS_SECRET_KEY</code> เดียวกัน</p>
      </div>
      <div class="card danger-zone">
        <h3>♻️ กู้คืนข้อมูลจากไฟล์สำรอง</h3>
        <p><b>ข้อมูลปัจจุบันทั้งหมดจะถูกแทนที่</b>ด้วยข้อมูลในไฟล์ (บัญชีผู้ใช้ไม่ถูกเปลี่ยน) — แนะนำให้สำรองข้อมูลปัจจุบันก่อน</p>
        <form id="restoreForm" novalidate>
          <div class="field"><label for="r_file">ไฟล์สำรองข้อมูล (.json)</label><input type="file" id="r_file" accept=".json,application/json" required></div>
          <div class="field"><label for="r_pass">ยืนยันด้วยรหัสผ่านเข้าระบบ</label><input type="password" id="r_pass" autocomplete="current-password" required></div>
          <div class="form-error hidden" id="r_err"></div>
          <button class="btn danger ghost" type="submit">กู้คืนข้อมูล</button>
        </form>
      </div>
      <div class="card">
        <div class="section-bar">บัญชีผู้ใช้</div>
        <dl class="kv"><dt>ชื่อผู้ใช้</dt><dd>${esc(st.username)}</dd><dt>การดูรหัสผ่าน</dt><dd>${st.vault_unlocked_until > Date.now() ? '🔓 ปลดล็อกอยู่' : '🔒 ล็อก (ต้องใส่ PIN)'}</dd></dl>
        <h3 style="margin-top:18px">เปลี่ยนรหัสผ่านเข้าระบบ</h3>
        <form id="pwForm" novalidate>
          <div class="field"><label for="p_cur">รหัสผ่านปัจจุบัน</label><input type="password" id="p_cur" autocomplete="current-password"></div>
          <div class="field"><label for="p_new">รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)</label><input type="password" id="p_new" autocomplete="new-password"></div>
          <div class="field"><label for="p_new2">ยืนยันรหัสผ่านใหม่</label><input type="password" id="p_new2" autocomplete="new-password"></div>
          <div class="form-error hidden" id="p_err"></div>
          <button class="btn primary" type="submit">เปลี่ยนรหัสผ่าน</button>
        </form>
      </div>
      <div class="card">
        <div class="section-bar">เปลี่ยน PIN ดูรหัสผ่าน</div>
        <p>PIN ใช้ปลดล็อกการดู/คัดลอกรหัสผ่านที่เก็บไว้ ครั้งละ 5 นาที</p>
        <form id="pinChangeForm" novalidate>
          <div class="field"><label for="pc_cur">รหัสผ่านเข้าระบบ</label><input type="password" id="pc_cur" autocomplete="current-password"></div>
          <div class="field"><label for="pc_new">PIN ใหม่ (ตัวเลข 4–8 หลัก)</label><input type="password" id="pc_new" inputmode="numeric" maxlength="8" autocomplete="off"></div>
          <div class="form-error hidden" id="pc_err"></div>
          <button class="btn primary" type="submit">เปลี่ยน PIN</button>
        </form>
      </div>
    </div>`;
  const fail = (id, msg) => { const e = $(id); e.textContent = msg; e.classList.remove('hidden'); };
  $('#pwForm').onsubmit = async (e) => {
    e.preventDefault();
    if ($('#p_new').value !== $('#p_new2').value) return fail('#p_err', 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
    try { await api('/api/auth/password', { method: 'POST', body: { current_password: $('#p_cur').value, new_password: $('#p_new').value } }); toast('เปลี่ยนรหัสผ่านแล้ว (อุปกรณ์อื่นถูกออกจากระบบ)'); refresh(); } catch (ex) { fail('#p_err', ex.message); }
  };
  $('#pinChangeForm').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/auth/pin', { method: 'POST', body: { current_password: $('#pc_cur').value, new_pin: $('#pc_new').value } }); setVault(0); toast('เปลี่ยน PIN แล้ว'); refresh(); } catch (ex) { fail('#pc_err', ex.message); }
  };
  $('#restoreForm').onsubmit = async (e) => {
    e.preventDefault();
    const file = $('#r_file').files[0];
    if (!file) return fail('#r_err', 'กรุณาเลือกไฟล์สำรองข้อมูล');
    let backup;
    try { backup = JSON.parse(await file.text()); } catch { return fail('#r_err', 'ไฟล์ไม่ใช่ JSON ที่ถูกต้อง'); }
    const n = Object.values(backup.tables || {}).reduce((s, a) => s + (Array.isArray(a) ? a.length : 0), 0);
    if (!confirm(`กู้คืน ${n} รายการจากไฟล์ "${file.name}" และแทนที่ข้อมูลปัจจุบันทั้งหมด?`)) return;
    try {
      const r = await api('/api/import/backup', { method: 'POST', body: { current_password: $('#r_pass').value, backup } });
      toast(`กู้คืนแล้ว: งาน ${r.restored.tasks} · ประชุม ${r.restored.meetings} · บันทึก ${r.restored.notes} · กิจกรรม ${r.restored.events}`);
      location.hash = 'dashboard';
    } catch (ex) { fail('#r_err', ex.message); }
  };
}

function bindSearch(sel) {
  let timer;
  $(sel).addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { state.search = e.target.value; refresh().then(() => { const s = $(sel); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); }, 300); });
}

// ---------- routing ----------
async function refresh() {
  if (!session.username) return;
  const v = VIEWS[state.view];
  $('#pageTitle').textContent = v.title;
  $('#pageSub').textContent = v.sub;
  $$('nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === state.view));
  try { await v.render($('#view')); } catch (err) { if (err.status !== 401) $('#view').innerHTML = `<div class="card empty">โหลดข้อมูลไม่สำเร็จ: ${esc(err.message)}</div>`; }
  loadNotifications();
}
function route() {
  const v = location.hash.slice(1) || 'dashboard';
  const next = VIEWS[v] ? v : 'dashboard';
  if (next !== state.view) { state.search = ''; if (!state.keepFilter) state.taskFilter = {}; }
  state.keepFilter = false;
  state.view = next;
  $('#sidebar').classList.remove('open');
  $('#userPanel').classList.add('hidden');
  refresh();
}
window.addEventListener('hashchange', route);
$('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
$('#quickAdd').onclick = () => taskForm();

// ---------- notifications ----------
const notified = new Set(JSON.parse(sessionStorage.getItem('wms.notified') || '[]'));
let firstLoad = true;
let pollTimer = null;
function stopPolling() { clearInterval(pollTimer); pollTimer = null; }
async function loadNotifications() {
  let n;
  try { n = await api('/api/notifications'); } catch { return; }
  const badge = $('#bellBadge');
  badge.textContent = n.count;
  badge.classList.toggle('hidden', !n.count);
  badge.style.background = n.overdue ? 'var(--red)' : 'var(--orange)';
  $('#notifList').innerHTML = n.items.length ? n.items.map((x) => `
    <div class="notif ${x.level}" data-open="${x.kind}:${x.id}">
      <span class="dot"></span><div><div class="notif-title">${esc(x.title)}</div><div class="notif-msg">${esc(x.message)}</div></div></div>`).join('') : '<div class="empty">ไม่มีการแจ้งเตือน ✨</div>';
  // every item that newly reached its reminder time triggers a ring / browser notification once
  const fresh = n.items.filter((x) => !notified.has(`${x.kind}${x.id}${x.level}${x.at}`));
  if (fresh.length) {
    $('#bellBtn').classList.remove('ring'); void $('#bellBtn').offsetWidth; $('#bellBtn').classList.add('ring');
    if (n.overdue && firstLoad) toast(`⚠ มีงานเลยกำหนด ${n.overdue} งาน — คลิกที่กระดิ่งเพื่อดูรายละเอียด`, 'danger');
    else if (!firstLoad) fresh.slice(0, 3).forEach((x) => toast(`${x.level === 'danger' ? '⚠' : '⏰'} ${x.title} — ${x.message}`, x.level === 'info' ? '' : x.level));
    if ('Notification' in window && Notification.permission === 'granted') {
      const title = { danger: '⚠ งานเลยกำหนด', warning: '⏰ ใกล้ครบกำหนด', info: '🔔 ใกล้ถึงเวลา' };
      for (const x of fresh.slice(0, 3)) new Notification(title[x.level], { body: `${x.title}\n${x.message}`, icon: '/favicon.svg', tag: `${x.kind}${x.id}` });
    }
    fresh.forEach((x) => notified.add(`${x.kind}${x.id}${x.level}${x.at}`));
    sessionStorage.setItem('wms.notified', JSON.stringify([...notified]));
  }
  firstLoad = false;
}
$('#bellBtn').onclick = (e) => { e.stopPropagation(); $('#notifPanel').classList.toggle('hidden'); $('#userPanel').classList.add('hidden'); };
document.addEventListener('click', (e) => {
  if (!e.target.closest('.bell-wrap') || e.target.closest('.notif')) $('#notifPanel').classList.add('hidden');
  if (!e.target.closest('.user-wrap')) $('#userPanel').classList.add('hidden');
});
$('#enablePush').onclick = async (e) => {
  e.stopPropagation();
  if (!('Notification' in window)) return toast('เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน', 'warning');
  const p = await Notification.requestPermission();
  toast(p === 'granted' ? 'เปิดการแจ้งเตือนบนเบราว์เซอร์แล้ว' : 'ไม่ได้รับอนุญาตให้แจ้งเตือน', p === 'granted' ? '' : 'warning');
  if (p === 'granted') { notified.clear(); loadNotifications(); }
};

// ---------- clock ----------
function tick() {
  const d = new Date();
  $('#clock').textContent = `${TH_DOW[d.getDay()]}. ${d.getDate()} ${TH_MON_S[d.getMonth()]} ${d.getFullYear() + 543} · ${pad(d.getHours())}:${pad(d.getMinutes())} น.`;
}
tick(); setInterval(tick, 30_000);

// ---------- boot ----------
async function boot() {
  const st = await api('/api/auth/status');
  if (!st.authenticated) { showAuth(st.setup_required); return; }
  session.username = st.username;
  $('#userName').textContent = '👤 ' + st.username;
  setVault(st.vault_unlocked_until);
  document.body.classList.remove('booting');
  $('#authScreen').classList.add('hidden');
  firstLoad = true;
  stopPolling();
  pollTimer = setInterval(loadNotifications, 30_000);
  route();
}
boot().catch((err) => { document.body.classList.remove('booting'); toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + err.message, 'danger'); });
