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
// session.user is set before any view renders; tasks the user may not touch get a read-only status
const statusSelect = (t) => `<select class="status-select s-${t.status}" data-act="noop" data-id="${t.id}" aria-label="เปลี่ยนสถานะ: ${esc(t.title)}"
  ${taskAccess(t) === 'none' ? 'disabled title="เปลี่ยนสถานะได้เฉพาะผู้รับผิดชอบ ผู้สร้างงาน หรือผู้ดูแลระบบ"' : ''}>${opts(LABEL.status, t.status)}</select>`;
const dataAttr = (obj) => esc(JSON.stringify(obj));
const argOf = (el) => (el.dataset.arg ? JSON.parse(el.dataset.arg) : {});

// ---------- auth ----------
const session = { username: null, user: null, vaultUntil: 0 };
// permissions mirror the server (server/index.js "permissions"); the UI only hides what the API would refuse
const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', member: 'สมาชิก' };
const me = () => session.user || {};
const isAdmin = () => me().role === 'admin';
/** 'full' (admin / creator) · 'progress' (assigned to me) · 'none' */
const taskAccess = (t) => (isAdmin() || (t.created_by && t.created_by === me().id) ? 'full' : t.assignee_user_id && t.assignee_user_id === me().id ? 'progress' : 'none');
const PROGRESS_KEYS = ['status', 'progress', 'checklist', 'blocked', 'blocked_reason'];
const canDeleteOwned = (x) => isAdmin() || (!!x.created_by && x.created_by === me().id);
const canEditNote = (n) => !n.id || n.owner_id === me().id || (isAdmin() && n.category !== 'password');
let authMode = 'login';
/** mode: 'login' | 'setup' (first admin) | 'reset' (account created/reset by an admin → choose own password + PIN) */
function showAuth(mode) {
  if (mode === true) mode = 'setup';
  if (!mode) mode = 'login';
  authMode = mode;
  document.body.classList.remove('booting');
  $('#authScreen').classList.remove('hidden');
  const T = {
    login: ['เข้าสู่ระบบ', 'การบริหารงานอย่างมีประสิทธิภาพ', 'เข้าสู่ระบบ', 'รหัสผ่าน'],
    setup: ['ตั้งค่าบัญชีผู้ดูแลระบบ', 'ใช้งานครั้งแรก — สร้างชื่อผู้ใช้ รหัสผ่าน และ PIN', 'สร้างบัญชีและเริ่มใช้งาน', 'รหัสผ่าน'],
    reset: ['ตั้งรหัสผ่านและ PIN ของคุณ', `สวัสดี ${session.user?.display_name || ''} — ผู้ดูแลสร้างบัญชีด้วยรหัสชั่วคราว กรุณาตั้งรหัสของคุณเอง`, 'บันทึกและเริ่มใช้งาน', 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)'],
  }[mode];
  [$('#authTitle').textContent, $('#authSub').textContent, $('#authSubmit').textContent, $('#a_passLabel').textContent] = T;
  $('.setup-only').classList.toggle('hidden', mode === 'login');
  $('#a_userWrap').classList.toggle('hidden', mode === 'reset');
  $('#a_nameWrap').classList.toggle('hidden', mode !== 'setup');
  $('#a_password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#authError').classList.add('hidden');
  (mode === 'reset' ? $('#a_password') : $('#a_username')).focus();
  stopPolling();
}
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const err = $('#authError');
  try {
    if (authMode !== 'login' && f.password !== f.password2) throw new Error('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    if (authMode === 'setup') {
      await api('/api/auth/setup', { method: 'POST', body: { username: f.username, display_name: f.display_name, password: f.password, pin: f.pin } });
    } else if (authMode === 'reset') {
      await api('/api/auth/first-login', { method: 'POST', body: { new_password: f.password, new_pin: f.pin } });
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
  session.username = null; session.user = null;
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
// suggestions for project / assignee inputs (refreshed on every view render)
const lookups = { projects: [], assignees: [], users: [] };
async function loadLookups() {
  try {
    const [p, a, u] = await Promise.all([api('/api/projects'), api('/api/assignees'), api('/api/users')]);
    lookups.projects = p.map((x) => x.name);
    lookups.assignees = a.map((x) => x.name);
    lookups.users = u;
  } catch { /* ignore */ }
}
// accounts first (picking one links the task to that person's "งานของฉัน"), then old free-text names
const freeTextPeople = () => lookups.assignees.filter((n) => !lookups.users.some((u) => u.display_name === n));
const datalists = () => `<datalist id="projList">${lookups.projects.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
  <datalist id="peopleList">${lookups.users.filter((u) => u.active).map((u) => `<option value="${esc(u.display_name)}" label="👤 บัญชีผู้ใช้ @${esc(u.username)}">`).join('')}
  ${freeTextPeople().map((p) => `<option value="${esc(p)}" label="ชื่อทั่วไป (ไม่มีบัญชี)">`).join('')}</datalist>`;
/** assignee label: linked account vs free text; "me" highlighted */
const whoChip = (t) => {
  if (!t.assignee) return '';
  if (t.assignee_user_id && t.assignee_user_id === me().id) return `<span class="who me" title="มอบหมายให้คุณ">🙋 ${esc(t.assignee)}</span>`;
  return t.assignee_user_id ? `<span class="who" title="ผู้ใช้ในระบบ">👤 ${esc(t.assignee)}</span>` : `<span class="who free" title="ชื่อทั่วไป — ไม่ได้ผูกกับบัญชีผู้ใช้">👤 ${esc(t.assignee)}</span>`;
};

/** fields: [{name,label,type,options,full,hint,value,attrs}] · buttons: [{label, cls, onClick}] */
function openForm({ title, fields, onSave, onDelete, onDeleteSeries, onPrint, saveLabel = 'บันทึก', extra = '', buttons = [], notice = '', readOnly = false }) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = (notice ? `<div class="field full form-notice"><span>${notice}</span></div>` : '') + fields.map(fieldHtml).join('') + extra + datalists();
  $('#modalSave').classList.toggle('hidden', readOnly);
  $('#formError').classList.add('hidden');
  $('#modalDelete').classList.toggle('hidden', !onDelete);
  $('#modalDeleteSeries').classList.toggle('hidden', !onDeleteSeries);
  $('#modalPrint').classList.toggle('hidden', !onPrint);
  $('#modalSave').textContent = saveLabel;
  $('#modalExtra').innerHTML = buttons.map((b, i) => `<button type="button" class="btn ${b.cls || 'ghost'}" data-modal-btn="${i}">${b.label}</button>`).join('');
  $$('[data-modal-btn]').forEach((el) => el.addEventListener('click', () => buttons[Number(el.dataset.modalBtn)].onClick()));
  modalHandlers = { onSave, onDelete, onDeleteSeries, onPrint, fields };
  if (!modal.open) modal.showModal();
  $('#modalBody').scrollTop = 0;
  const first = $('#modalBody input:not([type=checkbox]), #modalBody textarea');
  if (first) first.focus();
}
function fieldHtml(f) {
  const v = f.value ?? '';
  const common = `name="${f.name}" id="f_${f.name}" ${f.attrs || ''}`;
  let input;
  if (f.type === 'select') input = `<select ${common}>${opts(f.options, v)}</select>`;
  else if (f.type === 'textarea') input = `<textarea ${common} rows="${f.rows || 3}">${esc(v)}</textarea>`;
  else if (f.type === 'checkbox') return `<div class="field check ${f.full ? 'full' : ''}" id="wrap_${f.name}"><input type="checkbox" ${common} ${v ? 'checked' : ''}><label for="f_${f.name}">${f.label}</label></div>`;
  else if (f.type === 'range') input = `<input type="range" min="0" max="100" step="5" ${common} value="${esc(v)}"><span class="hint">${esc(v)}%</span>`;
  else if (f.type === 'checklist') input = `<div class="checklist-editor" id="f_${f.name}">${(v || []).map(checklistRow).join('')}</div>
      <div class="checklist-actions"><button type="button" class="btn sm ghost" data-act="addStep">＋ เพิ่มขั้นตอน</button><span class="hint" id="checklistSummary">${checklistSummary(v || [])}</span></div>`;
  else input = `<input type="${f.type || 'text'}" ${common} value="${esc(v)}">`;
  return `<div class="field ${f.full ? 'full' : ''}" id="wrap_${f.name}"><label for="f_${f.name}">${f.label}</label>${input}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}</div>`;
}
const checklistRow = (c = {}) => `<div class="step"><input type="checkbox" class="step-done" ${c.done ? 'checked' : ''} aria-label="ทำขั้นนี้แล้ว">
  <input type="text" class="step-text" value="${esc(c.text || '')}" placeholder="ขั้นตอน…" maxlength="200"><button type="button" class="chip-x" data-act="removeStep" aria-label="ลบขั้นนี้">✕</button></div>`;
const checklistSummary = (list) => (list.length ? `เสร็จ ${list.filter((c) => c.done).length} จาก ${list.length} ขั้น · ความคืบหน้าคำนวณจากเช็กลิสต์` : 'แบ่งงานเป็นขั้นย่อย แล้วติ๊กเมื่อทำเสร็จ');
const readChecklist = () => $$('#f_checklist .step').map((r) => ({ text: $('.step-text', r).value.trim(), done: $('.step-done', r).checked })).filter((c) => c.text);
function updateChecklistUi() {
  const list = readChecklist();
  const s = $('#checklistSummary'); if (s) s.textContent = checklistSummary(list);
  const range = $('#wrap_progress'); if (range) range.classList.toggle('hidden', list.length > 0);
}
ACTIONS.addStep = () => { $('#f_checklist').insertAdjacentHTML('beforeend', checklistRow()); $$('#f_checklist .step-text').at(-1).focus(); updateChecklistUi(); };
ACTIONS.removeStep = (el) => { el.closest('.step').remove(); updateChecklistUi(); };
document.addEventListener('change', (e) => { if (e.target.closest('#f_checklist')) updateChecklistUi(); if (e.target.id === 'f_blocked') $('#wrap_blocked_reason')?.classList.toggle('hidden', !e.target.checked); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.step-text')) { e.preventDefault(); ACTIONS.addStep(); } });

function readForm() {
  const out = {};
  for (const f of modalHandlers.fields) {
    if (f.type === 'checklist') { out[f.name] = readChecklist(); continue; }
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
const projChip = (p) => (p ? `<span class="proj-chip" data-act="openProject" data-arg="${dataAttr({ name: p })}" title="เปิดภาพรวมโครงการ">📁 ${esc(p)}</span>` : '');

// ---------- entity forms ----------
/** opts.duplicate: copy of an existing task — due date must be picked before saving */
function taskForm(t = {}, preset = {}, { duplicate = false } = {}) {
  t = { priority: 'medium', status: 'todo', progress: 0, ...preset, ...t };
  const checklist = t.checklist || [];
  const access = t.id ? taskAccess(t) : 'full';
  const lock = (f) => (access === 'full' || (access === 'progress' && PROGRESS_KEYS.includes(f.name)) ? f : { ...f, attrs: `${f.attrs || ''} disabled` });
  const creator = lookups.users.find((u) => u.id === t.created_by);
  const notice = access === 'progress' ? '🙋 งานนี้มอบหมายให้คุณ — ปรับ<b>สถานะ ความคืบหน้า เช็กลิสต์</b> และ<b>สถานะติดขัด</b>ได้ ส่วนรายละเอียดอื่นแก้ได้โดยผู้สร้างงานหรือผู้ดูแลระบบ'
    : access === 'none' ? `👀 ดูอย่างเดียว — แก้ไขได้เฉพาะผู้รับผิดชอบ ผู้สร้างงาน${creator ? ` (${esc(creator.display_name)})` : ''} หรือผู้ดูแลระบบ` : '';
  openForm({
    title: duplicate ? 'ทำสำเนางาน — เลือกวันส่งก่อนบันทึก' : !t.id ? 'เพิ่มงานใหม่' : access === 'full' ? 'แก้ไขงาน' : access === 'progress' ? 'อัปเดตงานของฉัน' : 'รายละเอียดงาน',
    notice, readOnly: access === 'none',
    fields: [
      { name: 'title', label: 'ชื่องาน *', full: true, value: t.title, attrs: 'required maxlength="200"' },
      { name: 'goal', label: '🎯 เป้าหมาย / ผลลัพธ์ที่คาดหวัง (SMART)', full: true, value: t.goal, hint: 'เฉพาะเจาะจง · วัดผลได้ · ทำได้จริง · สอดคล้อง · มีกรอบเวลา' },
      { name: 'description', label: 'รายละเอียด', type: 'textarea', full: true, value: t.description },
      { name: 'priority', label: 'ความสำคัญ', type: 'select', options: LABEL.priority, value: t.priority },
      { name: 'status', label: 'สถานะ', type: 'select', options: LABEL.status, value: t.status },
      { name: 'start_date', label: 'วันที่เริ่ม', type: 'date', value: t.start_date },
      { name: 'due_date', label: duplicate ? 'กำหนดเสร็จ * (เลือกวันส่งของงานใหม่)' : 'กำหนดเสร็จ (วันที่ + เวลา)', type: 'datetime-local', value: t.due_date && t.due_date.length === 10 ? t.due_date + 'T17:00' : t.due_date, attrs: duplicate ? 'required' : '' },
      { name: 'assignee', label: 'ผู้รับผิดชอบ', value: t.assignee, attrs: 'list="peopleList" autocomplete="off"',
        hint: t.assignee && !t.assignee_user_id ? 'ชื่อนี้ยังไม่ผูกกับบัญชีผู้ใช้ — เลือกจากรายชื่อเพื่อให้ขึ้นใน "งานของฉัน" ของคนนั้น' : 'เลือกผู้ใช้จากรายชื่อ หรือพิมพ์ชื่อคนนอกระบบ' },
      { name: 'project', label: '📁 โครงการ', value: t.project, attrs: 'list="projList" maxlength="80"', hint: 'พิมพ์ชื่อใหม่เพื่อสร้างโครงการ' },
      { name: 'category', label: 'หมวดหมู่', value: t.category || 'งานทั่วไป', attrs: 'list="catList"' },
      { name: 'remind_minutes', label: '⏰ แจ้งเตือนล่วงหน้า', type: 'select', options: REMIND('2 วัน'), value: t.remind_minutes ?? '' },
      { name: 'recurrence', label: '🔁 เกิดซ้ำ', type: 'select', options: LABEL.recurrence, value: t.recurrence || '', hint: 'เมื่อทำเสร็จ ระบบสร้างงานรอบถัดไปให้อัตโนมัติ' },
      { name: 'recurrence_until', label: 'เกิดซ้ำถึงวันที่', type: 'date', value: t.recurrence_until || '', hint: 'เว้นว่าง = ไม่มีวันสิ้นสุด' },
      { name: 'checklist', label: '☑️ เช็กลิสต์งานย่อย', type: 'checklist', full: true, value: checklist },
      { name: 'progress', label: 'ความคืบหน้า', type: 'range', full: true, value: t.progress },
      { name: 'blocked', label: '🚧 ติดขัด — ต้องการความช่วยเหลือ', type: 'checkbox', value: t.blocked },
      { name: 'blocked_reason', label: 'เหตุผลที่ติดขัด *', value: t.blocked_reason, attrs: 'maxlength="300" placeholder="เช่น รอข้อมูลจากฝ่ายขาย"' },
    ].map(lock),
    extra: `<datalist id="catList">${['งานทั่วไป', 'วางแผน', 'บริหารทีม', 'ติดตามผล', 'สื่อสาร/ประสานงาน', 'ปรับปรุงงาน', 'จัดการความรู้', 'พัฒนาบุคลากร', 'จากการประชุม'].map((c) => `<option value="${c}">`).join('')}</datalist>`,
    buttons: t.id ? [{ label: '📄 ทำสำเนา', onClick: () => duplicateTask(t) }] : [],
    onSave: async (d) => {
      if (duplicate && !d.due_date) throw new Error('กรุณาเลือกวันส่งของงานใหม่ก่อนบันทึก');
      if (d.blocked && !d.blocked_reason.trim()) throw new Error('กรุณาระบุเหตุผลที่ติดขัด');
      // an assignee may only send the progress fields (the API refuses anything else)
      const body = access === 'progress' ? Object.fromEntries(Object.entries(d).filter(([k]) => PROGRESS_KEYS.includes(k))) : d;
      const r = await api(t.id ? `/api/tasks/${t.id}` : '/api/tasks', { method: t.id ? (access === 'progress' ? 'PATCH' : 'PUT') : 'POST', body });
      toast(duplicate ? 'สร้างงานจากสำเนาแล้ว' : t.id ? 'บันทึกงานแล้ว' : 'เพิ่มงานแล้ว');
      if (r.next_task) toast(`🔁 สร้างงานรอบถัดไป: ${thDate(r.next_task.due_date)}`);
    },
    onDelete: t.id && access === 'full' ? () => api(`/api/tasks/${t.id}`, { method: 'DELETE' }) : null,
  });
  if (access === 'none') $$('#modalBody input, #modalBody select, #modalBody textarea, #modalBody .checklist-editor button, #modalBody .checklist-actions button').forEach((x) => { x.disabled = true; });
  $('#wrap_blocked_reason').classList.toggle('hidden', !t.blocked);
  $('#wrap_progress').classList.toggle('hidden', checklist.length > 0);
  if (duplicate) $('#f_due_date').focus();
}
function duplicateTask(t) {
  const copy = {
    title: t.title, description: t.description, goal: t.goal, assignee: t.assignee, category: t.category, priority: t.priority,
    project: t.project, remind_minutes: t.remind_minutes, checklist: (t.checklist || []).map((c) => ({ text: c.text, done: false })),
  };
  taskForm({}, copy, { duplicate: true });
}

// ---------- meeting action tracker: decisions → tasks with owner + due date, followed to done ----------
const parseActions = (text) => (text || '').split('\n').map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean).map((line) => {
  const [, title, who] = line.match(/^(.*?)(?:\s+@(\S+))?$/);
  return { title: title.slice(0, 200), assignee: who || '' };
});
function renderActionTracker(m) {
  const box = $('#actionTracker');
  if (!box) return;
  const linked = m.linked_tasks || [];
  const byTitle = new Map(linked.map((t) => [t.title, t]));
  const actions = parseActions($('#f_action_items')?.value ?? m.action_items);
  const pending = actions.filter((a) => !byTitle.has(a.title));
  const shownTitles = new Set(actions.map((a) => a.title));
  const others = linked.filter((t) => !shownTitles.has(t.title));
  const done = linked.filter((t) => t.status === 'done').length;
  const taskRow = (t) => `<tr class="${t.overdue ? 'overdue' : ''}">
      <td><b>${esc(t.title)}</b>${t.blocked ? `<div class="blocked-note">🚧 ${esc(t.blocked_reason)}</div>` : ''}</td>
      <td>${esc(t.assignee || '-')}</td>
      <td>${t.due_date ? thDate(t.due_date) : '<span class="hint">ไม่มีกำหนด</span>'} ${t.overdue ? '<span class="chip overdue">เลยกำหนด</span>' : ''}</td>
      <td><span class="chip s-${t.status}">${LABEL.status[t.status]}</span><div class="bar mini"><i style="width:${t.progress}%"></i></div></td>
      <td><button type="button" class="btn sm ghost" data-act="openLinkedTask" data-arg="${dataAttr({ id: t.id })}">เปิดงาน</button></td></tr>`;
  box.innerHTML = `
    <div class="tracker-head"><label>📌 ติดตามมติ / Action Items</label>
      ${linked.length ? `<span class="tracker-progress">เสร็จ <b>${done}</b> จาก <b>${linked.length}</b> งาน</span><div class="bar tracker-bar"><i style="width:${Math.round((done / linked.length) * 100)}%"></i></div>` : ''}</div>
    ${linked.length ? `<table class="tracker-table"><thead><tr><th>งาน</th><th>ผู้รับผิดชอบ</th><th>วันส่ง</th><th>สถานะ</th><th></th></tr></thead>
      <tbody>${actions.filter((a) => byTitle.has(a.title)).map((a) => taskRow(byTitle.get(a.title))).join('')}${others.map(taskRow).join('')}</tbody></table>` : ''}
    ${pending.length ? `<div class="pending-head">ยังไม่ได้สร้างเป็นงาน (${pending.length}) — เลือกรายการ กำหนดผู้รับผิดชอบและวันส่ง</div>
      <div class="pending-list">${pending.map((a, i) => `
        <div class="pending-row" data-i="${i}">
          <label class="pending-pick"><input type="checkbox" class="pa-pick" checked> <span>${esc(a.title)}</span></label>
          <input class="pa-title" type="hidden" value="${esc(a.title)}">
          <input class="pa-assignee" list="peopleList" placeholder="ผู้รับผิดชอบ" value="${esc(a.assignee)}" aria-label="ผู้รับผิดชอบ: ${esc(a.title)}">
          <input class="pa-due" type="datetime-local" aria-label="วันส่ง: ${esc(a.title)}">
          <select class="pa-priority" aria-label="ความสำคัญ: ${esc(a.title)}">${opts(LABEL.priority, 'medium')}</select>
        </div>`).join('')}</div>
      <button type="button" class="btn green sm" data-act="createActionTasks">⚡ สร้างงานจากรายการที่เลือก</button>
      ${m.id ? '' : '<span class="hint"> ระบบจะบันทึกการประชุมให้ก่อน แล้วจึงสร้างงาน</span>'}`
    : actions.length ? '' : '<div class="hint">พิมพ์ Action Items ด้านบน (บรรทัดละ 1 งาน, ใส่ @ชื่อ เพื่อระบุผู้รับผิดชอบ) แล้วเลือกสร้างเป็นงานได้ที่นี่</div>'}`;
}
let currentMeeting = null;
async function saveMeetingFromForm() {
  const d = readForm();
  const m = currentMeeting;
  const r = await api(m.id ? `/api/meetings/${m.id}` : '/api/meetings', { method: m.id ? 'PUT' : 'POST', body: d });
  currentMeeting = { ...m, ...r };
  return r;
}
ACTIONS.createActionTasks = async () => {
  const items = $$('#actionTracker .pending-row').filter((r) => $('.pa-pick', r).checked).map((r) => ({
    title: $('.pa-title', r).value, assignee: $('.pa-assignee', r).value.trim(), due_date: $('.pa-due', r).value, priority: $('.pa-priority', r).value,
  }));
  if (!items.length) return toast('เลือกอย่างน้อย 1 รายการ', 'warning');
  try {
    const saved = await saveMeetingFromForm();
    const r = await api(`/api/meetings/${saved.id}/tasks`, { method: 'POST', body: { items } });
    toast(`สร้าง ${r.created.length} งานจากมติที่ประชุมแล้ว`);
    meetingForm(await api(`/api/meetings/${saved.id}`)); // re-open with live statuses
    refresh();
  } catch (err) { $('#formError').textContent = err.message; $('#formError').classList.remove('hidden'); }
};
ACTIONS.openLinkedTask = async (el) => {
  try { await saveMeetingFromForm(); } catch (err) { $('#formError').textContent = err.message; $('#formError').classList.remove('hidden'); return; }
  openItem('task', argOf(el).id);
};
function meetingForm(m = {}, preset = {}) {
  m = { meeting_date: ymd(new Date()), ...preset, ...m };
  currentMeeting = m;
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
      { name: 'project', label: '📁 โครงการ', value: m.project, attrs: 'list="projList" maxlength="80"', hint: 'งานที่สร้างจากการประชุมนี้จะอยู่ในโครงการเดียวกัน' },
      ...recurrenceFields(m, '1 วัน', { isSeriesChild: true }),
      { name: 'agenda', label: 'วาระการประชุม', type: 'textarea', full: true, value: m.agenda },
      { name: 'minutes', label: 'บันทึกรายละเอียดการประชุม', type: 'textarea', rows: 5, full: true, value: m.minutes },
      { name: 'decisions', label: 'มติที่ประชุม', type: 'textarea', full: true, value: m.decisions },
      { name: 'action_items', label: 'สิ่งที่ต้องดำเนินการ (Action Items)', type: 'textarea', full: true, value: m.action_items, hint: 'บรรทัดละ 1 งาน · ใส่ @ชื่อ เพื่อระบุผู้รับผิดชอบ' },
    ],
    extra: '<div class="field full action-tracker" id="actionTracker"></div>',
    onSave: async () => {
      const r = await saveMeetingFromForm();
      toast(r.generated ? `บันทึกแล้ว · สร้างการประชุมที่เกิดซ้ำอีก ${r.generated} ครั้ง` : 'บันทึกการประชุมแล้ว');
    },
    onDelete: m.id && canDeleteOwned(m) ? () => api(`/api/meetings/${m.id}`, { method: 'DELETE' }) : null,
    onDeleteSeries: m.series_id && canDeleteOwned(m) ? () => api(`/api/meetings/${m.id}?scope=future`, { method: 'DELETE' }) : null,
    onPrint: (d) => printMeeting({ ...m, ...d }),
  });
  renderActionTracker(m);
  let t;
  $('#f_action_items').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => renderActionTracker(currentMeeting), 250); });
}
function printMeeting(m) {
  const row = (k, v) => `<tr><th>${k}</th><td class="pre">${esc(v || '-')}</td></tr>`;
  const section = (title, v) => (v ? `<h2>${title}</h2><div class="pre">${esc(v)}</div>` : '');
  const linked = m.linked_tasks || [];
  const actionTable = linked.length ? `<h2>การติดตามมติ (เสร็จ ${linked.filter((t) => t.status === 'done').length}/${linked.length})</h2>
    <table class="print-actions"><tr><th>งาน</th><th>ผู้รับผิดชอบ</th><th>วันส่ง</th><th>สถานะ</th></tr>
    ${linked.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.assignee || '-')}</td><td>${t.due_date ? thDate(t.due_date) : '-'}</td><td>${LABEL.status[t.status]}${t.overdue ? ' (เลยกำหนด)' : ''}</td></tr>`).join('')}</table>` : '';
  $('#printArea').innerHTML = `
    <div class="ph"><div class="brandline">WORK MANAGEMENT SYSTEM</div><h1>บันทึกการประชุม</h1><div>${esc(m.title)}</div></div>
    <table>${row('วันที่', thDate(m.meeting_date, false))}${row('เวลา', [m.start_time, m.end_time].filter(Boolean).join(' – ') + (m.start_time ? ' น.' : ''))}
      ${row('สถานที่ / ช่องทาง', m.location)}${m.project ? row('โครงการ', m.project) : ''}${row('ประธาน', m.chairperson)}${row('ผู้เข้าร่วม', m.attendees)}</table>
    ${section('วาระการประชุม', m.agenda)}${section('รายละเอียดการประชุม', m.minutes)}${section('มติที่ประชุม', m.decisions)}${section('สิ่งที่ต้องดำเนินการ (Action Items)', m.action_items)}
    ${actionTable}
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
    title: !n.id ? 'เพิ่มบันทึก' : canEditNote(n) ? 'แก้ไขบันทึก' : 'บันทึก (ดูอย่างเดียว)', readOnly: !canEditNote(n),
    notice: n.id && !canEditNote(n) ? `👀 บันทึกของ ${esc(n.owner_name || 'ผู้อื่น')} — แก้ไขได้เฉพาะเจ้าของหรือผู้ดูแลระบบ` : n.category === 'password' ? '🔒 บันทึกประเภท "รหัสผ่าน" เห็นได้เฉพาะคุณคนเดียว (ผู้ดูแลระบบก็มองไม่เห็น) และต้องใส่ PIN ของคุณเพื่อดูรหัส'
      : !n.id ? '💡 บันทึกทั่วไป / องค์ความรู้ / ไอเดีย แชร์ให้ทั้งทีมอ่าน · ประเภท "รหัสผ่าน" เห็นได้เฉพาะคุณ' : '',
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
    onDelete: n.id && canEditNote(n) ? () => api(`/api/notes/${n.id}`, { method: 'DELETE' }) : null,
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
    onDelete: e.id && canDeleteOwned(e) ? () => api(`/api/events/${e.id}`, { method: 'DELETE' }) : null,
    onDeleteSeries: e.series_id && canDeleteOwned(e) ? () => api(`/api/events/${e.id}?scope=future`, { method: 'DELETE' }) : null,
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
  mytasks: { title: 'งานของฉัน', sub: 'งานที่มอบหมายให้คุณ · อัปเดตสถานะและเช็กลิสต์ได้ทันที', render: renderTasks },
  tasks: { title: 'งาน (Tasks)', sub: 'ตั้งเป้าชัด วางแผนเป็น · ติดตามผลได้', render: renderTasks },
  calendar: { title: 'ปฏิทิน', sub: 'กิจกรรม · การประชุม · กำหนดส่งงาน', render: renderCalendar },
  projects: { title: 'โครงการ', sub: 'โครงการนี้ไปถึงไหนแล้ว และต้องตามอะไรต่อ', render: renderProjects },
  meetings: { title: 'บันทึกการประชุม', sub: 'สื่อสารดี ประสานงานเยี่ยม · ติดตามมติจนงานเสร็จ', render: renderMeetings },
  notes: { title: 'บันทึก / รหัสผ่าน', sub: 'จัดการความรู้ · เก็บข้อมูลสำคัญอย่างปลอดภัย', render: renderNotes },
  settings: { title: 'ตั้งค่า & สำรองข้อมูล', sub: 'บัญชีผู้ใช้ · ความปลอดภัย · ส่งออกข้อมูล', render: renderSettings },
};
const state = { view: 'dashboard', taskMode: localStorage.getItem('wms.taskMode') || 'board', taskFilter: {}, calMonth: null, calSelected: null, noteCat: '', search: '', project: '', views: [],
  dashScope: localStorage.getItem('wms.dashScope') || 'me' }; // dashboard defaults to "my tasks"
const DUE_LABEL = { overdue: '⚠️ เลยกำหนด', soon: '⏰ ใกล้ครบกำหนด', today: '📌 ครบกำหนดวันนี้', this_week: '📅 สัปดาห์นี้', next_week: '🗓️ สัปดาห์หน้า', none: '🗂️ ยังไม่มีกำหนด' };

async function renderDashboard(el) {
  const scope = state.dashScope;
  const d = await api('/api/dashboard?scope=' + scope);
  const t = d.totals;
  const td = d.today;
  const ot = d.on_time;
  const mine = scope === 'me';
  const pillar = (ico, cls, title, sub, metric) => `<div class="pillar"><div class="circle ${cls}">${ico}</div><b>${title}</b><span>${sub}</span><div class="metric">${metric}</div></div>`;
  // in "my tasks" scope every link opens the task list filtered to my tasks
  const filterArg = (f) => dataAttr(mine ? { assignee: 'me', ...f } : f);
  const miniList = (items, empty) => items.length ? `<ul class="mini-list">${items.map((x) => `
    <li data-open="task:${x.id}"><span class="t">${esc(x.title)}</span><span class="s">${x.due_date ? thDate(x.due_date) : 'ไม่มีกำหนด'}${x.assignee ? ' · ' + esc(x.assignee) : ''}</span></li>`).join('')}</ul>` : `<div class="mini-empty">${empty}</div>`;
  const seeAll = (count, shown, filter, label = 'ดูทั้งหมด') => count ? `<button class="link see-all" data-act="filterTasks" data-arg="${filterArg(filter)}">${label}${count > shown ? ` (${count})` : ''} →</button>` : '';
  const nm = td.next_meeting;
  const scoped = (f) => (mine ? { assignee: 'me', ...f } : f);
  el.innerHTML = `
    <div class="dash">
      <div class="hero dash-hero">
        <div>
          <h2>การบริหารงาน<em>อย่างมีประสิทธิภาพ</em></h2>
          <p>จัดการงานเป็นระบบ · บริหารทีมเป็นเลิศ · พาองค์กรสู่ความสำเร็จอย่างยั่งยืน</p>
        </div>
        <div class="rate"><b>${d.completion_rate}%</b>อัตราความสำเร็จของ${mine ? 'งานของฉัน' : 'งาน'} (${t.done}/${t.tasks})</div>
      </div>
      <div class="pillars dash-pillars">
        ${pillar('🎯', 'c-green', 'ตั้งเป้าชัด', 'วางแผนเป็น', `${t.tasks} งานในแผน`)}
        ${pillar('👥', 'c-navy', 'บริหารทีมได้', 'มีส่วนร่วม', `${t.meetings} การประชุมที่ผ่านมา`)}
        ${pillar('📈', 'c-orange', 'ติดตามผลได้', 'เห็นความสำเร็จ', `ความคืบหน้าเฉลี่ย ${d.avg_progress}%`)}
        ${pillar('💬', 'c-green', 'สื่อสารดี', 'ประสานงานเยี่ยม', `${t.events_upcoming} กิจกรรมใน 30 วัน`)}
        ${pillar('💡', 'c-navy', 'พัฒนาต่อเนื่อง', 'องค์กรแห่งการเรียนรู้', `${t.notes} บันทึกความรู้`)}
      </div>

      <div class="scope-bar dash-scope">
        <div class="seg" role="group" aria-label="ขอบเขตแดชบอร์ด">
          <button data-scope="me" class="${mine ? 'on' : ''}">🙋 งานของฉัน</button><button data-scope="all" class="${mine ? '' : 'on'}">👥 ทั้งทีม</button></div>
        <span class="scope-note">${mine ? `แสดงเฉพาะงานที่มอบหมายให้ <b>${esc(me().display_name)}</b>` : `แสดงงานของทุกคน (${d.team_tasks} งาน)`}</span>
        ${mine && !t.tasks && d.team_tasks ? `<span class="scope-empty">ยังไม่มีงานที่มอบหมายให้คุณ — <button class="link" data-scope="all">ดูงานทั้งทีม (${d.team_tasks})</button></span>` : ''}
      </div>
      <div class="grid kpi dash-kpi">
        ${kpi('📋', 'c-navy', t.tasks, mine ? 'งานของฉัน' : 'งานทั้งหมด', scoped({}))}
        ${kpi('✅', 'c-green', t.done, 'เสร็จแล้ว', scoped({ status: 'done' }))}
        ${kpi('⚠️', 'c-red', t.overdue, 'งานเลยกำหนด', scoped({ due: 'overdue' }))}
        ${kpi('⏰', 'c-orange', t.due_soon, 'ใกล้ครบกำหนด', scoped({ due: 'soon' }))}
      </div>

      <div class="card today-card dash-today">
        <div class="today-head"><div class="section-bar">วันนี้</div><span class="today-date">${thDate(d.now.slice(0, 10), false)}</span>
          <span class="spacer"></span>
          ${t.blocked ? `<button class="blocked-pill" data-act="filterTasks" data-arg="${filterArg({ blocked: '1' })}">🚧 ติดขัด ${t.blocked} งาน</button>` : ''}
          <button class="btn sm" data-act="weeklySummary">📋 สรุปรายสัปดาห์</button></div>
        <div class="today-grid">
          <div class="today-col danger">
            <h4>⚠️ เลยกำหนด <span class="count">${td.overdue_count}</span></h4>
            ${miniList(td.overdue, 'ไม่มีงานเลยกำหนด 🎉')}
            ${seeAll(td.overdue_count, td.overdue.length, { due: 'overdue' })}
          </div>
          <div class="today-col warning">
            <h4>📌 ครบกำหนดวันนี้ <span class="count">${td.due_today_count}</span></h4>
            ${miniList(td.due_today, 'ไม่มีงานครบกำหนดวันนี้')}
            ${seeAll(td.due_today_count, td.due_today.length, { due: 'today' })}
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
            ${seeAll(td.no_due_count, td.no_due.length, { due: 'none' })}
          </div>
        </div>
      </div>

      <div class="grid two dash-main">
        <div class="card">
          <div class="section-bar">งานที่ต้องติดตาม</div>
          ${d.upcoming.length ? `<ul class="num-list">${d.upcoming.map((x, i) => `
            <li data-open="task:${x.id}"><span class="num" style="${x.overdue ? 'background:var(--red)' : ''}">${i + 1}</span>
              <div class="grow"><div class="t">${x.blocked ? '🚧 ' : ''}${esc(x.title)}</div><div class="s">${thDate(x.due_date)} · ${esc(x.assignee || 'ไม่ระบุผู้รับผิดชอบ')} ${isRecurring(x) ? '· 🔁' : ''}${x.project ? ' · 📁 ' + esc(x.project) : ''}</div></div>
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

    </div>`;
  $$('[data-scope]', el).forEach((b) => b.addEventListener('click', () => {
    state.dashScope = b.dataset.scope;
    try { localStorage.setItem('wms.dashScope', state.dashScope); } catch { /* private mode */ }
    refresh();
  }));
}
function kpi(ico, cls, val, label, filter) {
  return `<div class="card kpi-card" role="button" tabindex="0" data-act="filterTasks" data-arg="${dataAttr(filter)}" title="ดู${label}"><div class="kpi-ico ${cls}">${ico}</div><div><div class="kpi-val">${val}</div><div class="kpi-label">${label}</div></div></div>`;
}
// every dashboard number opens the task list filtered to exactly those tasks
ACTIONS.filterTasks = (el) => {
  state.taskFilter = argOf(el);
  state.search = '';
  const target = state.taskFilter.assignee === 'me' ? 'mytasks' : 'tasks';
  if (state.view === target) refresh(); else { state.keepFilter = true; location.hash = target; }
};

async function renderTasks(el) {
  const f = state.taskFilter;
  // "งานของฉัน" is the task page locked to assignee=me; clearing that filter moves to the full task page
  if (state.view === 'mytasks' && f.assignee !== 'me') { state.keepFilter = true; state.keepSearch = true; location.hash = 'tasks'; return; }
  if (state.view === 'tasks' && f.assignee === 'me') { state.keepFilter = true; state.keepSearch = true; location.hash = 'mytasks'; return; }
  const myView = state.view === 'mytasks';
  const qs = new URLSearchParams({ ...f, ...(state.search ? { search: state.search } : {}) }).toString();
  const [tasks, views] = await Promise.all([api('/api/tasks?' + qs), loadViews()]);
  const sameFilter = (v) => JSON.stringify(Object.entries(v.filter).sort()) === JSON.stringify(Object.entries({ ...f, ...(state.search ? { search: state.search } : {}) }).sort());
  const sel = (id, label, map, value) => `<select id="${id}" aria-label="${label}"><option value="">${label}</option>${opts(map, value)}</select>`;
  const people = { me: '🙋 งานของฉัน', ...Object.fromEntries(lookups.assignees.map((a) => [a, '👤 ' + a])) };
  const projects = Object.fromEntries(lookups.projects.map((p) => [p, '📁 ' + p]));
  el.innerHTML = `
    <div class="views-bar">
      <span class="views-label">มุมมองที่บันทึก:</span>
      ${views.map((v) => `<span class="view-chip ${sameFilter(v) ? 'on' : ''} ${v.shared ? 'shared' : ''}"><button class="view-open" data-act="applyView" data-arg="${dataAttr({ id: v.id })}" title="${viewKind(v)}">${viewIcon(v)} ${esc(v.name)} <b>${v.count}</b></button>${canDeleteView(v) ? `<button class="chip-x" data-act="deleteView" data-arg="${dataAttr({ id: v.id, name: v.name })}" aria-label="ลบมุมมอง ${esc(v.name)}">✕</button>` : ''}</span>`).join('') || '<span class="hint">ยังไม่มี — ตั้งตัวกรองแล้วกด "บันทึกมุมมองนี้"</span>'}
    </div>
    <div class="toolbar">
      <input type="search" id="taskSearch" placeholder="🔍 ค้นหางาน / ผู้รับผิดชอบ / โครงการ" value="${esc(state.search)}">
      ${sel('fAssignee', 'ทุกคน', people, f.assignee)}
      ${sel('fStatus', 'ทุกสถานะ', LABEL.status, f.status)}
      ${sel('fDue', 'ทุกวันส่ง', DUE_LABEL, f.due)}
      ${sel('fPriority', 'ทุกความสำคัญ', LABEL.priority, f.priority)}
      ${lookups.projects.length ? sel('fProject', 'ทุกโครงการ', projects, f.project) : ''}
      <label class="check-inline"><input type="checkbox" id="fBlocked" ${f.blocked ? 'checked' : ''}> 🚧 ติดขัด</label>
      <span class="spacer"></span>
      <a class="btn ghost" href="/api/export/tasks.csv" download>⬇ Excel (CSV)</a>
      <div class="seg"><button data-mode="board" class="${state.taskMode === 'board' ? 'on' : ''}">▦ บอร์ด</button><button data-mode="list" class="${state.taskMode === 'list' ? 'on' : ''}">☰ รายการ</button></div>
      <button class="btn primary" data-act="new" data-arg="${dataAttr({ kind: 'task', preset: myView ? { assignee: me().display_name } : {} })}">＋ ${myView ? 'เพิ่มงานของฉัน' : 'เพิ่มงาน'}</button>
    </div>
    ${myView && !tasks.length && !state.search && Object.keys(f).length === 1 ? `<div class="card empty">ยังไม่มีงานที่มอบหมายให้คุณ 🎉 — ผู้ดูแลหรือเพื่อนร่วมทีมเลือกชื่อ <b>${esc(me().display_name)}</b> ในช่อง "ผู้รับผิดชอบ" แล้วงานจะขึ้นที่นี่</div>` : ''}
    ${filterBar(f, tasks.length, views.some(sameFilter))}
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
      <tbody>${tasks.map((t, i) => `<tr class="${t.overdue ? 'overdue' : ''}" data-open="task:${t.id}"><td>${i + 1}</td><td><b>${esc(t.title)}</b>${t.blocked ? `<div class="blocked-note">🚧 ${esc(t.blocked_reason)}</div>` : ''}<div style="font-size:12px;color:var(--muted)">${esc(t.category)} ${projChip(t.project)} ${recBadge(t)}</div></td>
        <td>${whoChip(t) || '-'}</td><td>${thDate(t.due_date)} ${dueChip(t)}</td><td>${prChip(t.priority)}</td><td>${statusSelect(t)}</td>
        <td><div class="bar"><i style="width:${t.progress}%"></i></div><span style="font-size:12px">${t.checklist_total ? `☑ ${t.checklist_done}/${t.checklist_total} ขั้น` : t.progress + '%'}</span></td></tr>`).join('')}</tbody></table>` : '<div class="card empty">ไม่พบงาน</div>';
  }
  bindSearch('#taskSearch');
  const bindSel = (id, key) => $(id)?.addEventListener('change', (e) => { state.taskFilter = { ...f, [key]: e.target.value || undefined }; clean(state.taskFilter); refresh(); });
  bindSel('#fAssignee', 'assignee'); bindSel('#fStatus', 'status'); bindSel('#fDue', 'due'); bindSel('#fPriority', 'priority'); bindSel('#fProject', 'project');
  $('#fBlocked').addEventListener('change', (e) => { state.taskFilter = { ...f, blocked: e.target.checked ? '1' : undefined }; clean(state.taskFilter); refresh(); });
  $$('[data-mode]', el).forEach((b) => b.addEventListener('click', () => { state.taskMode = b.dataset.mode; localStorage.setItem('wms.taskMode', state.taskMode); refresh(); }));
}
const clean = (o) => Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
const FILTER_LABEL = {
  due: (v) => DUE_LABEL[v] || v, status: (v) => `สถานะ: ${LABEL.status[v]}`, priority: (v) => `ความสำคัญ: ${LABEL.priority[v]}`,
  assignee: (v) => (v === 'me' ? '🙋 งานของฉัน' : `👤 ${esc(v)}`), project: (v) => `📁 ${esc(v)}`, blocked: () => '🚧 ติดขัด',
};
function filterBar(f, count, alreadySaved) {
  const chips = Object.entries(f).filter(([k]) => FILTER_LABEL[k]).map(([k, v]) =>
    `<span class="filter-chip">${FILTER_LABEL[k](v)}<button class="chip-x" data-act="removeFilter" data-arg="${dataAttr({ key: k })}" aria-label="เอาตัวกรองนี้ออก">✕</button></span>`);
  if (state.search) chips.push(`<span class="filter-chip">🔍 "${esc(state.search)}"<button class="chip-x" data-act="removeFilter" data-arg='{"key":"search"}' aria-label="ล้างคำค้นหา">✕</button></span>`);
  if (!chips.length) return '';
  return `<div class="filter-bar"><span class="filter-label">ตัวกรองที่ใช้อยู่ · พบ <b>${count}</b> งาน</span>${chips.join('')}
    <span class="spacer"></span>${alreadySaved ? '' : '<button class="btn sm green" data-act="saveView">💾 บันทึกมุมมองนี้</button>'}<button class="btn sm ghost" data-act="clearFilters">ล้างตัวกรองทั้งหมด</button></div>`;
}
ACTIONS.removeFilter = (el) => {
  const { key } = argOf(el);
  if (key === 'search') state.search = ''; else delete state.taskFilter[key];
  refresh();
};
ACTIONS.clearFilters = () => { state.taskFilter = {}; state.search = ''; refresh(); };

// ---------- saved views ----------
// personal views belong to one user; shared views (built-in or made by an admin) appear for everyone
const viewIcon = (v) => (v.builtin ? '⭐' : v.shared ? '👥' : '');
const viewKind = (v) => (v.builtin ? 'มุมมองมาตรฐานของระบบ (นับเฉพาะงานของคุณ)' : v.shared ? 'มุมมองที่แชร์ให้ทุกคน' : 'มุมมองส่วนตัวของคุณ');
const canDeleteView = (v) => !v.builtin && (v.mine || (v.shared && isAdmin()));
async function loadViews() {
  try { state.views = await api('/api/views'); } catch { state.views = []; }
  renderSideViews();
  return state.views;
}
function renderSideViews() {
  $('#sideViews').innerHTML = state.views.length ? `<div class="side-title">⭐ มุมมองที่บันทึก</div>${state.views.map((v) =>
    `<a href="#tasks" class="side-view" data-act="applyView" data-arg="${dataAttr({ id: v.id })}" title="${viewKind(v)}"><span>${viewIcon(v)} ${esc(v.name)}</span><b>${v.count}</b></a>`).join('')}` : '';
}
ACTIONS.applyView = (el) => {
  const v = state.views.find((x) => x.id === argOf(el).id);
  if (!v) return;
  const { search = '', ...filter } = v.filter;
  state.taskFilter = filter; state.search = search;
  $('#sidebar').classList.remove('open');
  const target = filter.assignee === 'me' ? 'mytasks' : 'tasks';
  if (state.view === target) refresh(); else { state.keepFilter = true; state.keepSearch = true; location.hash = target; }
};
ACTIONS.saveView = () => {
  const filter = { ...state.taskFilter, ...(state.search ? { search: state.search } : {}) };
  const guess = Object.entries(filter).map(([k, v]) => (FILTER_LABEL[k] ? FILTER_LABEL[k](v) : `"${v}"`).replace(/<[^>]+>/g, '')).join(' · ');
  openForm({
    title: '💾 บันทึกมุมมองนี้',
    fields: [
      { name: 'name', label: 'ชื่อมุมมอง *', full: true, value: guess.slice(0, 60), attrs: 'required maxlength="60"', hint: `ตัวกรอง: ${esc(guess)} — เปิดได้ในคลิกเดียวจากแถบด้านบนและเมนูด้านข้าง · เห็นเฉพาะคุณ` },
      ...(isAdmin() ? [{ name: 'shared', label: '👥 แชร์ให้ทุกคนในทีม (ผู้ดูแลระบบเท่านั้น)', type: 'checkbox', full: true, value: false }] : []),
    ],
    onSave: async (d) => { await api('/api/views', { method: 'POST', body: { name: d.name, filter, shared: !!d.shared } }); toast(`บันทึกมุมมอง "${d.name}" แล้ว`); },
  });
};
ACTIONS.deleteView = async (el) => {
  const { id, name } = argOf(el);
  if (!confirm(`ลบมุมมอง "${name}"?`)) return;
  try { await api(`/api/views/${id}`, { method: 'DELETE' }); toast('ลบมุมมองแล้ว'); refresh(); } catch (err) { toast(err.message, 'danger'); }
};

function taskCard(t) {
  return `<div class="task-card ${t.overdue ? 'overdue' : t.due_soon ? 'soon' : ''} ${t.status === 'done' ? 'done' : ''} ${t.blocked ? 'blocked' : ''}" draggable="${taskAccess(t) !== 'none'}" data-id="${t.id}" data-open="task:${t.id}">
    ${t.blocked ? `<div class="blocked-banner" title="ติดขัด">🚧 ติดขัด: ${esc(t.blocked_reason)}</div>` : ''}
    <div class="tt">${esc(t.title)}</div>
    ${t.goal ? `<div style="font-size:12.5px;color:var(--green);margin-bottom:6px">🎯 ${esc(t.goal)}</div>` : ''}
    <div class="meta">${prChip(t.priority)} ${dueChip(t)} ${recBadge(t)} ${projChip(t.project)}</div>
    <div class="meta" style="margin-top:6px"><span>📅 ${thDate(t.due_date)}</span>${whoChip(t)}</div>
    <div class="bar"><i style="width:${t.progress}%"></i></div>
    ${t.checklist_total ? `<div class="steps-line">☑ เสร็จ <b>${t.checklist_done}</b> จาก <b>${t.checklist_total}</b> ขั้น${t.checklist_done < t.checklist_total ? ` · ถัดไป: ${esc(t.checklist.find((c) => !c.done).text)}` : ' ✓'}</div>` : ''}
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
    <div class="meeting-list">${visible.map((m) => meetingCard(m, list, today)).join('') || '<div class="card empty">ยังไม่มีบันทึกการประชุม</div>'}</div>`;
  bindSearch('#mSearch');
}
function meetingCard(m, list = [], today = ymd(new Date())) {
  const [y, mo, d] = m.meeting_date.split('-').map(Number);
  const pendingActions = parseActions(m.action_items).filter((a) => !m.linked_tasks.some((t) => t.title === a.title)).length;
  const s = m.action_stats || { total: 0, done: 0, overdue: 0 };
  const upcomingInSeries = m.series_id ? list.filter((x) => x.series_id === m.series_id && x.meeting_date >= today).length : 0;
  return `<div class="card meeting" data-open="meeting:${m.id}">
    <div class="mdate ${m.meeting_date >= today ? 'upcoming' : ''}"><b>${d}</b><span>${TH_MON_S[mo - 1]} ${String(y + 543).slice(2)}</span></div>
    <div><h4>${esc(m.title)} ${recBadge(m)} ${projChip(m.project)}</h4>
      <div class="info"><span>🕘 ${m.start_time || '-'}${m.end_time ? '–' + m.end_time : ''}</span>${m.location ? `<span>📍 ${esc(m.location)}</span>` : ''}${m.attendees ? `<span>👥 ${esc(m.attendees)}</span>` : ''}</div>
      ${m.decisions || m.minutes ? `<div class="preview">${esc(m.decisions || m.minutes)}</div>` : '<div class="preview" style="color:var(--muted)">ยังไม่มีบันทึก — คลิกเพื่อจดบันทึกการประชุม</div>'}
      ${m.linked_tasks.length ? `<div class="linked">${m.linked_tasks.map((t) => `<span class="chip s-${t.status} ${t.overdue ? 'overdue-outline' : ''}" data-open="task:${t.id}" title="${esc(t.assignee || '')}${t.due_date ? ' · ' + thDate(t.due_date) : ''}">${t.status === 'done' ? '✅' : t.overdue ? '⚠️' : '🎯'} ${esc(t.title)}</span>`).join('')}</div>` : ''}
    </div>
    <div class="meeting-side">${m.meeting_date >= today ? '<span class="chip s-done">กำลังจะมาถึง</span>' : '<span class="chip s-todo">ประชุมแล้ว</span>'}
      ${s.total ? `<div class="action-progress"><span>มติเสร็จ <b>${s.done}/${s.total}</b></span><div class="bar"><i style="width:${Math.round((s.done / s.total) * 100)}%"></i></div>
        ${s.overdue ? `<span class="overdue-text">⚠️ เลยกำหนด ${s.overdue}</span>` : ''}</div>` : ''}
      ${pendingActions ? `<div class="pending-text">📝 ยังไม่สร้างเป็นงาน ${pendingActions}</div>` : ''}
      ${upcomingInSeries > 1 ? `<div style="font-size:12px;color:var(--navy-2);margin-top:4px">อีก ${upcomingInSeries - 1} ครั้งถัดไป (ดูในปฏิทิน)</div>` : ''}</div>
  </div>`;
}

// ---------- projects ----------
ACTIONS.openProject = (el) => { location.hash = 'projects/' + encodeURIComponent(argOf(el).name); };
async function renderProjects(el) {
  if (state.project) return renderProject(el, state.project);
  const list = await api('/api/projects');
  $('#pageTitle').textContent = 'โครงการ';
  el.innerHTML = list.length ? `<div class="project-grid">${list.map((p) => `
    <div class="card project-card" data-act="openProject" data-arg="${dataAttr({ name: p.name })}" role="button" tabindex="0">
      <h3>📁 ${esc(p.name)}</h3>
      <div class="pc-stats"><span><b>${p.open}</b> ค้าง</span><span><b>${p.done}</b> เสร็จ</span>${p.overdue ? `<span class="overdue-text"><b>${p.overdue}</b> เลยกำหนด</span>` : ''}${p.blocked ? `<span class="blocked-text"><b>${p.blocked}</b> ติดขัด</span>` : ''}<span><b>${p.meetings}</b> ประชุม</span></div>
      <div class="bar"><i style="width:${p.progress}%"></i></div>
      <div class="pc-foot"><span>ความคืบหน้า ${p.progress}%</span><span>${p.next_due ? 'ส่งถัดไป ' + thDate(p.next_due, false) : 'ไม่มีวันส่งค้าง'}</span></div>
    </div>`).join('')}</div>`
    : `<div class="card empty">ยังไม่มีโครงการ — ใส่ชื่อในช่อง "📁 โครงการ" ของงานหรือบันทึกการประชุม แล้วโครงการจะปรากฏที่นี่</div>`;
}
async function renderProject(el, name) {
  let p;
  try { p = await api('/api/project?name=' + encodeURIComponent(name)); } catch (err) {
    el.innerHTML = `<div class="card empty">${esc(err.message)} · <a href="#projects">กลับไปหน้าโครงการ</a></div>`; return;
  }
  $('#pageTitle').textContent = '📁 ' + p.name;
  const row = (t) => `<li data-open="task:${t.id}" class="${t.overdue ? 'is-overdue' : ''}">
      <div class="grow"><div class="t">${t.blocked ? '🚧 ' : ''}${esc(t.title)}</div>
      <div class="s">${t.due_date ? thDate(t.due_date) : 'ไม่มีกำหนด'} · ${esc(t.assignee || 'ไม่ระบุผู้รับผิดชอบ')}${t.checklist_total ? ` · ☑ ${t.checklist_done}/${t.checklist_total}` : ''}${t.blocked ? ` · <span class="blocked-text">${esc(t.blocked_reason)}</span>` : ''}</div></div>
      ${dueChip(t)} ${statusSelect(t)}</li>`;
  el.innerHTML = `
    <div class="toolbar"><a class="btn ghost" href="#projects">‹ ทุกโครงการ</a><span class="spacer"></span>
      <button class="btn" data-act="filterTasks" data-arg="${dataAttr({ project: p.name })}">ดูในหน้างาน</button>
      <button class="btn" data-act="new" data-arg="${dataAttr({ kind: 'meeting', preset: { project: p.name } })}">＋ บันทึกการประชุม</button>
      <button class="btn primary" data-act="new" data-arg="${dataAttr({ kind: 'task', preset: { project: p.name } })}">＋ เพิ่มงานในโครงการ</button></div>
    <div class="grid kpi">
      ${[['📋', 'c-navy', p.open, 'งานที่ยังค้าง'], ['✅', 'c-green', p.done, 'เสร็จแล้ว'], ['⚠️', 'c-red', p.overdue, 'เลยกำหนด'], ['🚧', 'c-orange', p.blocked, 'ติดขัด']]
        .map(([i, c, v, l]) => `<div class="card kpi-card"><div class="kpi-ico ${c}">${i}</div><div><div class="kpi-val">${v}</div><div class="kpi-label">${l}</div></div></div>`).join('')}
    </div>
    <div class="card" style="margin-top:18px"><div class="stat-row"><span>ความคืบหน้าโครงการ (เฉลี่ยจากทุกงาน)</span><b>${p.progress}%</b></div><div class="bar"><i style="width:${p.progress}%"></i></div></div>
    <div class="grid two" style="margin-top:18px">
      <div class="card">
        <div class="section-bar">งานที่ต้องตามต่อ (${p.open_tasks.length})</div>
        ${p.open_tasks.length ? `<ul class="num-list project-tasks">${p.open_tasks.map(row).join('')}</ul>` : '<div class="empty">ไม่มีงานค้าง 🎉</div>'}
        ${p.done_tasks.length ? `<h3 style="margin-top:18px">✅ เสร็จล่าสุด</h3><ul class="mini-list">${p.done_tasks.map((t) => `<li data-open="task:${t.id}"><span class="t">${esc(t.title)}</span><span class="s">เสร็จ ${thDate(t.completed_at)} · ${esc(t.assignee || '-')}</span></li>`).join('')}</ul>` : ''}
      </div>
      <div>
        <div class="card">
          <div class="section-bar">วันส่งสำคัญ</div>
          ${p.key_dates.length ? `<ul class="mini-list">${p.key_dates.map((k) => `<li data-open="${k.kind}:${k.id}"><span class="t">${k.kind === 'meeting' ? '👥' : k.overdue ? '⚠️' : '🎯'} ${esc(k.title)}</span><span class="s ${k.overdue ? 'overdue-text' : ''}">${thDate(k.at)}${k.overdue ? ' · เลยกำหนด' : ''}</span></li>`).join('')}</ul>` : '<div class="mini-empty">ไม่มีวันส่งที่กำลังจะมาถึง</div>'}
        </div>
        <div class="card" style="margin-top:18px">
          <div class="section-bar">บันทึกประชุมที่เกี่ยวข้อง (${p.meeting_list.length})</div>
          ${p.meeting_list.length ? `<div class="meeting-list compact">${p.meeting_list.map((m) => meetingCard(m)).join('')}</div>` : '<div class="mini-empty">ยังไม่มีบันทึกประชุมในโครงการนี้</div>'}
        </div>
      </div>
    </div>`;
}

// ---------- weekly summary (copy to team chat) ----------
ACTIONS.weeklySummary = () => openWeeklySummary('this');
async function openWeeklySummary(week) {
  let s;
  try { s = await api('/api/summary/weekly?week=' + week); } catch (err) { toast(err.message, 'danger'); return; }
  const list = (items, fmt) => items.length ? `<ul class="mini-list">${items.map((t) => `<li data-open="task:${t.id}"><span class="t">${esc(t.title)}</span><span class="s">${fmt(t)}</span></li>`).join('')}</ul>` : '<div class="mini-empty">-</div>';
  openForm({
    title: `📋 สรุปงานรายสัปดาห์ ${thDate(s.week.from, false)} – ${thDate(s.week.to, false)}`,
    fields: [],
    saveLabel: '📋 คัดลอกสรุปไปแชตทีม',
    extra: `<div class="field full summary-switch"><div class="seg"><button type="button" data-week="this" class="${week === 'this' ? 'on' : ''}">สัปดาห์นี้</button><button type="button" data-week="last" class="${week === 'last' ? 'on' : ''}">สัปดาห์ที่แล้ว</button></div></div>
      <div class="summary-grid full">
        <div class="today-col info"><h4>✅ เสร็จแล้ว <span class="count">${s.done.length}</span></h4>${list(s.done, (t) => `${esc(t.assignee || '-')} · เสร็จ ${thDate(t.completed_at)}`)}</div>
        <div class="today-col danger"><h4>⚠️ เลยกำหนด <span class="count">${s.overdue.length}</span></h4>${list(s.overdue, (t) => `${esc(t.assignee || '-')} · กำหนด ${thDate(t.due_date)}`)}</div>
        <div class="today-col warning"><h4>🚧 ติดขัด <span class="count">${s.blocked.length}</span></h4>${list(s.blocked, (t) => esc(t.blocked_reason))}</div>
        <div class="today-col muted"><h4>📅 ถึงกำหนดสัปดาห์หน้า <span class="count">${s.upcoming.length}</span></h4>${list(s.upcoming, (t) => `${esc(t.assignee || '-')} · ${thDate(t.due_date)}`)}</div>
      </div>
      <div class="field full"><label for="summaryText">ข้อความสำหรับวางในแชตทีม (แก้ไขได้ก่อนคัดลอก)</label><textarea id="summaryText" rows="12" class="summary-text">${esc(s.text)}</textarea></div>`,
    onSave: async () => {
      const text = $('#summaryText').value;
      try { await navigator.clipboard.writeText(text); toast('คัดลอกสรุปแล้ว — วางในแชตทีมได้เลย'); }
      catch { $('#summaryText').select(); throw new Error('คัดลอกอัตโนมัติไม่ได้ — ข้อความถูกเลือกไว้แล้ว กด Ctrl+C เพื่อคัดลอก'); }
    },
  });
  $$('[data-week]').forEach((b) => b.addEventListener('click', () => openWeeklySummary(b.dataset.week)));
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
        ${n.category === 'password' ? '<span class="chip private-chip" title="เห็นได้เฉพาะคุณ">🔒 ส่วนตัว</span>' : n.owner_id !== me().id && n.owner_name ? `<span class="note-owner">โดย ${esc(n.owner_name)}</span>` : ''}
        ${n.username ? `<div style="font-size:13px;margin-top:8px">👤 ${esc(n.username)}</div>` : ''}
        ${n.has_secret && n.owner_id === me().id ? `<div class="secret-row" data-act="noop"><span>🔑</span><span class="val" data-secret="${n.id}">••••••••</span>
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
  const u = st.user;
  const admin = isAdmin();
  const users = admin ? await api('/api/users') : [];
  const userRow = (x) => `<tr class="${x.active ? '' : 'inactive'}">
      <td><b>${esc(x.display_name)}</b>${x.id === u.id ? ' <span class="chip s-done">คุณ</span>' : ''}<div class="hint">@${esc(x.username)}</div></td>
      <td><span class="role-chip ${x.role}">${ROLE_LABEL[x.role]}</span></td>
      <td>${!x.active ? '<span class="chip s-todo">ปิดใช้งาน</span>' : x.must_reset ? '<span class="chip p-medium" title="ยังไม่ได้ตั้งรหัสผ่านของตัวเอง">รอเข้าใช้ครั้งแรก</span>' : '<span class="chip s-done">ใช้งานอยู่</span>'}</td>
      <td>${x.open_tasks}</td>
      <td><button class="btn sm ghost" data-act="editUser" data-arg="${dataAttr({ id: x.id })}">แก้ไข</button></td></tr>`;
  el.innerHTML = `
    <div class="settings-grid">
      <div class="card">
        <div class="section-bar">บัญชีของฉัน</div>
        <dl class="kv"><dt>ชื่อที่แสดง</dt><dd>${esc(u.display_name)}</dd><dt>ชื่อผู้ใช้</dt><dd>${esc(u.username)}</dd>
          <dt>สิทธิ์</dt><dd><span class="role-chip ${u.role}">${ROLE_LABEL[u.role]}</span></dd>
          <dt>การดูรหัสผ่าน</dt><dd>${st.vault_unlocked_until > Date.now() ? '🔓 ปลดล็อกอยู่' : '🔒 ล็อก (ต้องใส่ PIN)'}</dd></dl>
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
        <p>PIN ของคุณใช้ปลดล็อกการดู/คัดลอกรหัสผ่าน<b>ที่คุณเก็บไว้เอง</b> ครั้งละ 5 นาที — แต่ละคนมี PIN และคลังรหัสผ่านของตัวเอง</p>
        <form id="pinChangeForm" novalidate>
          <div class="field"><label for="pc_cur">รหัสผ่านเข้าระบบ</label><input type="password" id="pc_cur" autocomplete="current-password"></div>
          <div class="field"><label for="pc_new">PIN ใหม่ (ตัวเลข 4–8 หลัก)</label><input type="password" id="pc_new" inputmode="numeric" maxlength="8" autocomplete="off"></div>
          <div class="form-error hidden" id="pc_err"></div>
          <button class="btn primary" type="submit">เปลี่ยน PIN</button>
        </form>
      </div>
      ${admin ? `<div class="card wide">
        <div class="users-head"><div class="section-bar">👥 ผู้ใช้งานในทีม (${users.filter((x) => x.active).length})</div><span class="spacer"></span>
          <button class="btn primary" data-act="newUser">＋ เพิ่มผู้ใช้</button></div>
        <p>สร้างบัญชีด้วย<b>รหัสผ่านชั่วคราว</b> แล้วแจ้งชื่อผู้ใช้ + รหัสชั่วคราวให้เจ้าตัว — เข้าระบบครั้งแรกจะต้องตั้งรหัสผ่านและ PIN ของตัวเอง (ผู้ดูแลไม่รู้รหัสจริงของใคร)</p>
        <table class="users-table"><thead><tr><th>ชื่อ</th><th>สิทธิ์</th><th>สถานะ</th><th>งานค้าง</th><th></th></tr></thead><tbody>${users.map(userRow).join('')}</tbody></table>
      </div>` : ''}
      <div class="card wide">
        <div class="section-bar">สิทธิ์การใช้งาน</div>
        <table class="perm-table"><thead><tr><th>เรื่อง</th><th>ผู้ดูแลระบบ</th><th>สมาชิก</th></tr></thead><tbody>
          <tr><td>ดูงาน ประชุม ปฏิทิน โครงการ</td><td>✅ ทั้งหมด</td><td>✅ ทั้งหมด (โปร่งใสทั้งทีม)</td></tr>
          <tr><td>สร้างงาน / มอบหมายงาน</td><td>✅</td><td>✅ (เป็น "ผู้สร้างงาน")</td></tr>
          <tr><td>งานที่<b>ตัวเองสร้าง</b></td><td>✅ แก้ไข / ลบ</td><td>✅ แก้ไข / ลบ</td></tr>
          <tr><td>งานที่<b>มอบหมายให้ตัวเอง</b> (คนอื่นสร้าง)</td><td>✅ แก้ไข / ลบ</td><td>✏️ สถานะ · ความคืบหน้า · เช็กลิสต์ · ติดขัด · เลื่อนเตือน</td></tr>
          <tr><td>งานของคนอื่น</td><td>✅ แก้ไข / ลบ</td><td>👀 ดูอย่างเดียว</td></tr>
          <tr><td>บันทึกการประชุม / กิจกรรม</td><td>✅ แก้ไข / ลบ</td><td>✅ สร้าง/แก้ไขได้ทุกรายการ · ลบได้เฉพาะที่ตัวเองสร้าง</td></tr>
          <tr><td>บันทึกทั่วไป / ความรู้ / ไอเดีย</td><td>✅ แก้ไข / ลบ ทุกรายการ</td><td>✅ อ่านทั้งหมด · แก้ไข/ลบเฉพาะของตัวเอง</td></tr>
          <tr><td>🔒 รหัสผ่านที่เก็บไว้</td><td colspan="2">ส่วนตัวของแต่ละคน — <b>ผู้ดูแลระบบก็มองไม่เห็น</b> · ปลดล็อกด้วย PIN ของเจ้าของ</td></tr>
          <tr><td>มุมมองที่บันทึก</td><td>✅ ส่วนตัว + แชร์ให้ทุกคน</td><td>✅ ส่วนตัว (เห็นมุมมองที่แชร์ได้)</td></tr>
          <tr><td>จัดการผู้ใช้ · สำรอง/กู้คืนข้อมูล</td><td>✅</td><td>—</td></tr>
          <tr><td>ส่งออก Excel (CSV) / ปฏิทิน (.ics)</td><td>✅</td><td>✅</td></tr>
        </tbody></table>
      </div>
      ${admin ? `<div class="card">
        <div class="section-bar">สำรองและส่งออกข้อมูล</div>
        <p>ดาวน์โหลดข้อมูลทั้งหมด (งาน ประชุม บันทึก กิจกรรม มุมมอง) เป็นไฟล์ JSON เก็บไว้ หรือส่งออกเพื่อใช้กับโปรแกรมอื่น</p>
        <div class="actions">
          <a class="btn primary" href="/api/export/backup" download>💾 สำรองข้อมูล (JSON)</a>
          <a class="btn green" href="/api/export/tasks.csv" download>📊 งานทั้งหมด → Excel (CSV)</a>
          <a class="btn orange" href="/api/export/calendar.ics" download>📅 ปฏิทิน → Google / Outlook (.ics)</a>
        </div>
        <p style="margin-top:14px">💡 รหัสผ่านในไฟล์สำรองยังคงถูกเข้ารหัส — กู้คืนได้เฉพาะเซิร์ฟเวอร์ที่ใช้ <code>WMS_SECRET_KEY</code> เดียวกัน · บัญชีผู้ใช้ไม่อยู่ในไฟล์สำรอง</p>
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
      </div>` : `<div class="card">
        <div class="section-bar">ส่งออกข้อมูล</div>
        <p>การสำรอง/กู้คืนข้อมูลทั้งระบบทำได้โดยผู้ดูแลระบบ — คุณส่งออกงานและปฏิทินไปใช้กับโปรแกรมอื่นได้</p>
        <div class="actions">
          <a class="btn green" href="/api/export/tasks.csv" download>📊 งานทั้งหมด → Excel (CSV)</a>
          <a class="btn orange" href="/api/export/calendar.ics" download>📅 ปฏิทิน → Google / Outlook (.ics)</a>
        </div>
      </div>`}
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
  if (!$('#restoreForm')) return; // admins only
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

// ---------- user management (admin) ----------
function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => abc[b % abc.length]).join('');
}
ACTIONS.newUser = () => openForm({
  title: '＋ เพิ่มผู้ใช้ใหม่',
  notice: '📨 แจ้ง<b>ชื่อผู้ใช้</b>และ<b>รหัสผ่านชั่วคราว</b>ให้เจ้าตัว — เมื่อเข้าระบบครั้งแรกจะต้องตั้งรหัสผ่านใหม่และ PIN ของตัวเอง',
  fields: [
    { name: 'username', label: 'ชื่อผู้ใช้ (ใช้เข้าระบบ) *', value: '', attrs: 'required maxlength="50" autocomplete="off" placeholder="เช่น somchai"', hint: 'ใช้ @ชื่อผู้ใช้ ใน Action Items ของการประชุมได้' },
    { name: 'display_name', label: 'ชื่อที่แสดง *', value: '', attrs: 'required maxlength="60" placeholder="เช่น สมชาย"', hint: 'ชื่อนี้ใช้ในช่อง "ผู้รับผิดชอบ" — งานเดิมที่พิมพ์ชื่อนี้ไว้จะผูกกับบัญชีให้อัตโนมัติ' },
    { name: 'password', label: 'รหัสผ่านชั่วคราว *', value: tempPassword(), attrs: 'required minlength="8" autocomplete="off"', hint: 'สุ่มให้แล้ว — คัดลอกไปแจ้งเจ้าตัว' },
    { name: 'role', label: 'สิทธิ์', type: 'select', options: ROLE_LABEL, value: 'member' },
  ],
  saveLabel: 'สร้างบัญชี',
  onSave: async (d) => {
    const r = await api('/api/users', { method: 'POST', body: d });
    toast(`สร้างบัญชี ${r.display_name} แล้ว${r.linked_tasks ? ` · ผูกงานเดิม ${r.linked_tasks} งาน` : ''}`);
  },
});
ACTIONS.editUser = async (el) => {
  const u = (await api('/api/users')).find((x) => x.id === argOf(el).id);
  if (!u) return;
  const self = u.id === me().id;
  openForm({
    title: `แก้ไขผู้ใช้: ${u.display_name}`,
    notice: `ชื่อผู้ใช้ <b>@${esc(u.username)}</b> · งานค้าง ${u.open_tasks} งาน`,
    fields: [
      { name: 'display_name', label: 'ชื่อที่แสดง *', value: u.display_name, attrs: 'required maxlength="60"', hint: 'เปลี่ยนแล้วงานที่ผูกไว้จะแสดงชื่อใหม่ทันที' },
      { name: 'role', label: 'สิทธิ์', type: 'select', options: ROLE_LABEL, value: u.role },
      { name: 'active', label: 'เปิดใช้งานบัญชี (ปิด = เข้าระบบไม่ได้ งานเดิมยังอยู่)', type: 'checkbox', full: true, value: u.active, attrs: self ? 'disabled' : '' },
      { name: 'reset_password', label: '🔑 รีเซ็ตรหัสผ่าน (ใส่รหัสชั่วคราวใหม่)', value: '', full: true, attrs: 'autocomplete="off" placeholder="เว้นว่าง = ไม่เปลี่ยน"',
        hint: 'ผู้ใช้จะถูกออกจากระบบ และต้องตั้งรหัสผ่าน + PIN ใหม่เมื่อเข้าครั้งถัดไป' },
    ],
    buttons: [{ label: '🎲 สุ่มรหัสชั่วคราว', onClick: () => { $('#f_reset_password').value = tempPassword(); } }],
    onSave: async (d) => {
      const body = { display_name: d.display_name, role: d.role, active: self ? true : d.active };
      if (d.reset_password.trim()) body.reset_password = d.reset_password.trim();
      await api(`/api/users/${u.id}`, { method: 'PATCH', body });
      toast(body.reset_password ? `รีเซ็ตรหัสผ่านของ ${d.display_name} แล้ว — แจ้งรหัสชั่วคราวให้เจ้าตัว` : 'บันทึกผู้ใช้แล้ว');
      if (self) await boot();
    },
  });
};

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
  await loadLookups();
  const myOpen = lookups.users.find((u) => u.id === me().id)?.open_tasks || 0;
  $('#myCount').textContent = myOpen;
  $('#myCount').classList.toggle('hidden', !myOpen);
  try { await v.render($('#view')); } catch (err) { if (err.status !== 401) $('#view').innerHTML = `<div class="card empty">โหลดข้อมูลไม่สำเร็จ: ${esc(err.message)}</div>`; }
  if (state.view !== 'tasks') loadViews(); // keep sidebar counts fresh
  loadNotifications();
}
function route() {
  // "#projects/ชื่อโครงการ" opens one project
  const [v, ...rest] = (location.hash.slice(1) || 'dashboard').split('/');
  const next = VIEWS[v] ? v : 'dashboard';
  if (next !== state.view) {
    if (!state.keepSearch) state.search = '';
    if (!state.keepFilter) state.taskFilter = next === 'mytasks' ? { assignee: 'me' } : {};
  }
  state.keepFilter = false; state.keepSearch = false;
  state.project = next === 'projects' ? decodeURIComponent(rest.join('/')) : '';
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
const notifKey = (x) => `${x.kind}${x.id}${x.level}${x.at}`;
let firstLoad = true;
let pollTimer = null;
let lastItems = [];
function stopPolling() { clearInterval(pollTimer); pollTimer = null; }
async function loadNotifications() {
  let n;
  try { n = await api('/api/notifications'); } catch { return; }
  lastItems = n.items;
  const badge = $('#bellBadge');
  badge.textContent = n.count;
  badge.classList.toggle('hidden', !n.count);
  badge.style.background = n.overdue ? 'var(--red)' : 'var(--orange)';
  $('#notifList').innerHTML = (n.items.length ? n.items.map((x, i) => `
    <div class="notif ${x.level}" data-open="${x.kind}:${x.id}">
      <span class="dot"></span>
      <div class="notif-body"><div class="notif-title">${esc(x.title)}</div><div class="notif-msg">${esc(x.message)}</div>
        <div class="snooze-row"><span>เลื่อนเตือน:</span>
          <button class="snooze-btn" data-act="snooze" data-arg="${dataAttr({ i, preset: '1h' })}">⏰ อีก 1 ชม.</button>
          <button class="snooze-btn" data-act="snooze" data-arg="${dataAttr({ i, preset: 'tomorrow' })}">🌅 พรุ่งนี้เช้า</button></div></div></div>`).join('')
    : '<div class="empty">ไม่มีการแจ้งเตือน ✨</div>')
    + (n.snoozed ? `<div class="snoozed-foot">💤 เลื่อนเตือนไว้ ${n.snoozed} รายการ — จะกลับมาเตือนเมื่อถึงเวลา</div>` : '');
  // every item that newly reached its reminder time triggers a ring / browser notification once
  const fresh = n.items.filter((x) => !notified.has(notifKey(x)));
  if (fresh.length) {
    $('#bellBtn').classList.remove('ring'); void $('#bellBtn').offsetWidth; $('#bellBtn').classList.add('ring');
    if (n.overdue && firstLoad) toast(`⚠ มีงานเลยกำหนด ${n.overdue} งาน — คลิกที่กระดิ่งเพื่อดูรายละเอียด`, 'danger');
    else if (!firstLoad) fresh.slice(0, 3).forEach((x) => toast(`${x.level === 'danger' ? '⚠' : '⏰'} ${x.title} — ${x.message}`, x.level === 'info' ? '' : x.level));
    if ('Notification' in window && Notification.permission === 'granted') {
      const title = { danger: '⚠ งานเลยกำหนด', warning: '⏰ ใกล้ครบกำหนด', info: '🔔 ใกล้ถึงเวลา' };
      for (const x of fresh.slice(0, 3)) new Notification(title[x.level], { body: `${x.title}\n${x.message}`, icon: '/favicon.svg', tag: `${x.kind}${x.id}` });
    }
    fresh.forEach((x) => notified.add(notifKey(x)));
    sessionStorage.setItem('wms.notified', JSON.stringify([...notified]));
  }
  firstLoad = false;
}
// snooze keeps the due date; the reminder comes back (and rings again) when the snooze ends
ACTIONS.snooze = async (el) => {
  const { i, preset } = argOf(el);
  const x = lastItems[i];
  if (!x) return;
  try {
    const r = await api('/api/notifications/snooze', { method: 'POST', body: { kind: x.kind, id: x.id, preset } });
    notified.delete(notifKey(x));
    sessionStorage.setItem('wms.notified', JSON.stringify([...notified]));
    toast(`💤 เลื่อนเตือน "${x.title}" ถึง ${thDate(r.snooze_until)} — วันส่งเดิมไม่เปลี่ยน`);
    loadNotifications();
  } catch (err) { toast(err.message, 'danger'); }
};
$('#bellBtn').onclick = (e) => { e.stopPropagation(); $('#notifPanel').classList.toggle('hidden'); $('#userPanel').classList.add('hidden'); };
document.addEventListener('click', (e) => {
  const inBell = e.target.closest('.bell-wrap');
  if (!inBell || (e.target.closest('.notif') && !e.target.closest('.snooze-btn'))) $('#notifPanel').classList.add('hidden');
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
  if (!st.authenticated) { showAuth(st.setup_required ? 'setup' : 'login'); return; }
  session.user = st.user;
  if (st.must_reset) { showAuth('reset'); return; }
  session.username = st.username;
  $('#userName').textContent = '👤 ' + st.user.display_name;
  $('#userRole').textContent = ROLE_LABEL[st.user.role];
  document.body.classList.toggle('is-admin', isAdmin());
  setVault(st.vault_unlocked_until);
  document.body.classList.remove('booting');
  $('#authScreen').classList.add('hidden');
  firstLoad = true;
  stopPolling();
  pollTimer = setInterval(loadNotifications, 30_000);
  route();
}
boot().catch((err) => { document.body.classList.remove('booting'); toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + err.message, 'danger'); });
