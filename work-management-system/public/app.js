/* Work Management System — frontend (vanilla JS, no build step) */
'use strict';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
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
};
const opts = (map, sel) => Object.entries(map).map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${l}</option>`).join('');

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options, body: options.body ? JSON.stringify(options.body) : undefined });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
function toast(msg, level = '') {
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

// ---------- modal / forms ----------
const modal = $('#modal');
let modalHandlers = null;
/** fields: [{name,label,type,options,full,hint,value,attrs}] */
function openForm({ title, fields, onSave, onDelete, saveLabel = 'บันทึก', extra = '' }) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = fields.map(fieldHtml).join('') + extra;
  $('#formError').classList.add('hidden');
  $('#modalDelete').classList.toggle('hidden', !onDelete);
  $('#modalSave').textContent = saveLabel;
  modalHandlers = { onSave, onDelete, fields };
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
  else if (f.type === 'range') input = `<input type="range" min="0" max="100" step="5" ${common} value="${esc(v)}" oninput="this.nextElementSibling.textContent=this.value+'%'"><span class="hint">${esc(v)}%</span>`;
  else input = `<input type="${f.type || 'text'}" ${common} value="${esc(v)}">`;
  return `<div class="field ${f.full ? 'full' : ''}"><label for="f_${f.name}">${f.label}</label>${input}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}</div>`;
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
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => modal.close()));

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
      { name: 'progress', label: 'ความคืบหน้า', type: 'range', full: true, value: t.progress },
    ],
    extra: `<datalist id="catList">${['งานทั่วไป', 'วางแผน', 'บริหารทีม', 'ติดตามผล', 'สื่อสาร/ประสานงาน', 'ปรับปรุงงาน', 'จัดการความรู้', 'พัฒนาบุคลากร', 'จากการประชุม'].map((c) => `<option value="${c}">`).join('')}</datalist>`,
    onSave: async (d) => {
      await api(t.id ? `/api/tasks/${t.id}` : '/api/tasks', { method: t.id ? 'PUT' : 'POST', body: d });
      toast(t.id ? 'บันทึกงานแล้ว' : 'เพิ่มงานแล้ว');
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
      { name: 'agenda', label: 'วาระการประชุม', type: 'textarea', full: true, value: m.agenda },
      { name: 'minutes', label: 'บันทึกรายละเอียดการประชุม', type: 'textarea', rows: 5, full: true, value: m.minutes },
      { name: 'decisions', label: 'มติที่ประชุม', type: 'textarea', full: true, value: m.decisions },
      { name: 'action_items', label: 'สิ่งที่ต้องดำเนินการ (Action Items)', type: 'textarea', full: true, value: m.action_items, hint: 'บรรทัดละ 1 งาน · ใส่ @ชื่อ เพื่อระบุผู้รับผิดชอบ · กดปุ่มด้านล่างเพื่อแปลงเป็น Task' },
    ],
    extra: m.id ? `<div class="field full"><label>งานที่สร้างจากการประชุมนี้</label><div>${linked || '<span class="hint">ยังไม่มี</span>'}</div>
      <div><button type="button" class="btn green sm" id="toTasks">⚡ แปลง Action Items เป็น Task</button></div></div>` : '',
    onSave: async (d) => {
      await api(m.id ? `/api/meetings/${m.id}` : '/api/meetings', { method: m.id ? 'PUT' : 'POST', body: d });
      toast('บันทึกการประชุมแล้ว');
    },
    onDelete: m.id ? () => api(`/api/meetings/${m.id}`, { method: 'DELETE' }) : null,
  });
  const btn = $('#toTasks');
  if (btn) btn.addEventListener('click', async () => {
    try {
      await api(`/api/meetings/${m.id}`, { method: 'PUT', body: readForm() });
      const r = await api(`/api/meetings/${m.id}/tasks`, { method: 'POST', body: {} });
      toast(r.created.length ? `สร้าง ${r.created.length} งานจาก Action Items แล้ว` : 'ไม่มี Action Item ใหม่', r.created.length ? '' : 'warning');
      modal.close(); refresh();
    } catch (err) { toast(err.message, 'danger'); }
  });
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
      { name: 'description', label: 'รายละเอียด', type: 'textarea', full: true, value: e.description },
    ],
    onSave: async (d) => {
      if (d.all_day) { d.start = d.start.slice(0, 10); d.end = d.end ? d.end.slice(0, 10) : ''; }
      await api(e.id ? `/api/events/${e.id}` : '/api/events', { method: e.id ? 'PUT' : 'POST', body: d });
      toast('บันทึกกิจกรรมแล้ว');
    },
    onDelete: e.id ? () => api(`/api/events/${e.id}`, { method: 'DELETE' }) : null,
  });
}
async function openItem(kind, id) {
  if (kind === 'task') taskForm(await api(`/api/tasks/${id}`));
  else if (kind === 'meeting') meetingForm(await api(`/api/meetings/${id}`));
  else if (kind === 'event') eventForm(await api(`/api/events/${id}`));
  else if (kind === 'note') noteForm(await api(`/api/notes/${id}`));
}
window.openItem = openItem;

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
};
const state = { view: 'dashboard', taskMode: localStorage.getItem('wms.taskMode') || 'board', taskFilter: {}, calMonth: null, calSelected: null, noteCat: '', search: '' };

async function renderDashboard(el) {
  const d = await api('/api/dashboard');
  const t = d.totals;
  const pillar = (ico, cls, title, sub, metric) => `<div class="pillar"><div class="circle ${cls}">${ico}</div><b>${title}</b><span>${sub}</span><div class="metric">${metric}</div></div>`;
  el.innerHTML = `
    <div class="hero">
      <div>
        <h2>การบริหารงาน<em>อย่างมีประสิทธิภาพ</em></h2>
        <p>จัดการงานเป็นระบบ · บริหารทีมเป็นเลิศ · พาองค์กรสู่ความสำเร็จอย่างยั่งยืน</p>
      </div>
      <div class="rate"><b>${d.completion_rate}%</b>อัตราความสำเร็จของงาน</div>
    </div>
    <div style="height:18px"></div>
    <div class="pillars">
      ${pillar('🎯', 'c-green', 'ตั้งเป้าชัด', 'วางแผนเป็น', `${t.tasks} งานในแผน`)}
      ${pillar('👥', 'c-navy', 'บริหารทีมได้', 'มีส่วนร่วม', `${t.meetings} การประชุม`)}
      ${pillar('📈', 'c-orange', 'ติดตามผลได้', 'เห็นความสำเร็จ', `ความคืบหน้าเฉลี่ย ${d.avg_progress}%`)}
      ${pillar('💬', 'c-green', 'สื่อสารดี', 'ประสานงานเยี่ยม', `${t.events_upcoming} กิจกรรมข้างหน้า`)}
      ${pillar('💡', 'c-navy', 'พัฒนาต่อเนื่อง', 'องค์กรแห่งการเรียนรู้', `${t.notes} บันทึกความรู้`)}
    </div>
    <div style="height:18px"></div>
    <div class="grid kpi">
      ${kpi('📋', 'c-navy', t.tasks, 'งานทั้งหมด', "location.hash='tasks'")}
      ${kpi('✅', 'c-green', t.done, 'เสร็จแล้ว', "location.hash='tasks'")}
      ${kpi('⚠️', 'c-red', t.overdue, 'งานเลยกำหนด', "showOverdue()")}
      ${kpi('⏰', 'c-orange', t.due_soon, 'ใกล้ครบกำหนด (2 วัน)', "location.hash='tasks'")}
    </div>
    <div style="height:18px"></div>
    <div class="grid two">
      <div class="card">
        <div class="section-bar">งานที่ต้องติดตาม</div>
        ${d.upcoming.length ? `<ul class="num-list">${d.upcoming.map((x, i) => `
          <li onclick="openItem('task', ${x.id})"><span class="num" style="${x.overdue ? 'background:var(--red)' : ''}">${i + 1}</span>
            <div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${thDate(x.due_date)} · ${esc(x.assignee || 'ไม่ระบุผู้รับผิดชอบ')}</div></div>
            ${dueChip(x)} ${prChip(x.priority)}</li>`).join('')}</ul>` : '<div class="empty">ไม่มีงานค้าง 🎉</div>'}
      </div>
      <div class="card">
        <div class="section-bar">ผลการดำเนินงาน</div>
        ${Object.entries(LABEL.status).map(([k, l]) => { const n = d.by_status[k] || 0; const p = t.tasks ? Math.round((n / t.tasks) * 100) : 0; return `<div class="stat-row"><span>${l}</span><b>${n} งาน</b></div><div class="bar"><i style="width:${p}%;${k === 'done' ? '' : k === 'todo' ? 'background:#9aa6b8' : k === 'review' ? 'background:#e0b400' : 'background:var(--navy-2)'}"></i></div>`; }).join('')}
        <div class="stat-row" style="margin-top:16px"><span>ส่งงานตรงเวลา (On-time)</span><b>${d.on_time_rate}%</b></div>
        <div class="bar"><i style="width:${d.on_time_rate}%;background:var(--orange)"></i></div>
        <h3 style="margin-top:20px">📅 7 วันข้างหน้า</h3>
        ${d.agenda.length ? `<ul class="num-list">${d.agenda.map((a) => `<li onclick="openItem('${a.kind}', ${a.id})"><span class="ev ${a.overdue ? 'overdue' : a.type}" style="width:12px;height:12px;padding:0;border-radius:50%"></span>
          <div class="grow"><div class="t">${esc(a.title)}</div><div class="s">${thDate(a.start)} · ${LABEL.eventType[a.type]}</div></div></li>`).join('')}</ul>` : '<div class="empty">ไม่มีกิจกรรม</div>'}
      </div>
    </div>`;
}
function kpi(ico, cls, val, label, onclick) {
  return `<div class="card kpi-card" style="cursor:pointer" onclick="${onclick}"><div class="kpi-ico ${cls}">${ico}</div><div><div class="kpi-val">${val}</div><div class="kpi-label">${label}</div></div></div>`;
}
window.showOverdue = () => { state.taskFilter = { overdue: '1' }; location.hash = 'tasks'; if (state.view === 'tasks') refresh(); };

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
      <div class="seg"><button data-mode="board" class="${state.taskMode === 'board' ? 'on' : ''}">▦ บอร์ด</button><button data-mode="list" class="${state.taskMode === 'list' ? 'on' : ''}">☰ รายการ</button></div>
      <button class="btn primary" onclick="taskForm()">＋ เพิ่มงาน</button>
    </div>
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
      <tbody>${tasks.map((t, i) => `<tr class="${t.overdue ? 'overdue' : ''}" onclick="openItem('task', ${t.id})"><td>${i + 1}</td><td><b>${esc(t.title)}</b><div style="font-size:12px;color:var(--muted)">${esc(t.category)}</div></td>
        <td>${esc(t.assignee || '-')}</td><td>${thDate(t.due_date)} ${dueChip(t)}</td><td>${prChip(t.priority)}</td><td>${stChip(t.status)}</td>
        <td><div class="bar"><i style="width:${t.progress}%"></i></div><span style="font-size:12px">${t.progress}%</span></td></tr>`).join('')}</tbody></table>` : '<div class="card empty">ไม่พบงาน</div>';
  }
  let timer;
  $('#taskSearch').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { state.search = e.target.value; refresh().then(() => { const s = $('#taskSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); }, 300); });
  $('#fPriority').addEventListener('change', (e) => { state.taskFilter = { ...f, priority: e.target.value || undefined }; clean(state.taskFilter); refresh(); });
  $('#fOverdue').addEventListener('change', (e) => { state.taskFilter = { ...f, overdue: e.target.checked ? '1' : undefined }; clean(state.taskFilter); refresh(); });
  el.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { state.taskMode = b.dataset.mode; localStorage.setItem('wms.taskMode', state.taskMode); refresh(); }));
}
const clean = (o) => Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
function taskCard(t) {
  return `<div class="task-card ${t.overdue ? 'overdue' : t.due_soon ? 'soon' : ''} ${t.status === 'done' ? 'done' : ''}" draggable="true" data-id="${t.id}" onclick="openItem('task', ${t.id})">
    <div class="tt">${esc(t.title)}</div>
    ${t.goal ? `<div style="font-size:12.5px;color:var(--green);margin-bottom:6px">🎯 ${esc(t.goal)}</div>` : ''}
    <div class="meta">${prChip(t.priority)} ${dueChip(t)}</div>
    <div class="meta" style="margin-top:6px"><span>📅 ${thDate(t.due_date)}</span>${t.assignee ? `<span>👤 ${esc(t.assignee)}</span>` : ''}</div>
    <div class="bar"><i style="width:${t.progress}%"></i></div>
  </div>`;
}
function setupDnD(area) {
  area.querySelectorAll('.task-card').forEach((c) => c.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', c.dataset.id)));
  area.querySelectorAll('.col').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault(); col.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      try { await api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: col.dataset.status } }); toast(`ย้ายไป "${LABEL.status[col.dataset.status]}"`); refresh(); } catch (err) { toast(err.message, 'danger'); }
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
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = ymd(d);
    const list = byDay[key] || [];
    cells.push(`<div class="cal-cell ${d.getMonth() !== m.getMonth() ? 'other' : ''} ${key === ymd(today) ? 'today' : ''}" data-day="${key}">
      <span class="dnum">${d.getDate()}</span>
      ${list.slice(0, 3).map((it) => `<div class="ev ${cls(it)}" title="${esc(it.title)}" data-kind="${it.kind}" data-id="${it.id}">${icon(it)} ${it.start.length > 10 && !it.all_day && it.start.slice(0, 10) === key ? it.start.slice(11) + ' ' : ''}${esc(it.title)}</div>`).join('')}
      ${list.length > 3 ? `<div class="more">+${list.length - 3} รายการ</div>` : ''}</div>`);
  }
  const sel = state.calSelected || ymd(today);
  const selList = byDay[sel] || [];
  el.innerHTML = `
    <div class="cal-head">
      <button class="btn ghost" id="calPrev">‹</button>
      <h2>${TH_MONTHS[m.getMonth()]} ${m.getFullYear() + 543}</h2>
      <button class="btn ghost" id="calNext">›</button>
      <button class="btn" id="calToday">วันนี้</button>
      <div class="cal-legend"><span><i style="background:var(--navy-2)"></i>ประชุม</span><span><i style="background:var(--green)"></i>กิจกรรม</span><span><i style="background:var(--orange)"></i>กำหนดส่ง</span><span><i style="background:#7c4dcc"></i>เตือนความจำ</span><span><i style="background:var(--red)"></i>เลยกำหนด</span></div>
    </div>
    <div class="cal-grid">${TH_DOW.map((d) => `<div class="cal-dow">${d}</div>`).join('')}${cells.join('')}</div>
    <div class="card day-panel">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
        <h3 style="margin:0">📅 ${thDate(sel, false)}</h3><span class="spacer" style="flex:1"></span>
        <button class="btn green sm" onclick="eventForm({}, {start:'${sel}T09:00'})">＋ กิจกรรม</button>
        <button class="btn sm" onclick="meetingForm({}, {meeting_date:'${sel}', start_time:'09:00'})">＋ ประชุม</button>
        <button class="btn orange sm" onclick="taskForm({}, {due_date:'${sel}T17:00'})">＋ งานที่ต้องเสร็จ</button>
      </div>
      ${selList.length ? `<ul class="num-list">${selList.map((it, i) => `<li onclick="openItem('${it.kind}', ${it.id})"><span class="num ev ${cls(it)}" style="margin:0">${i + 1}</span>
        <div class="grow"><div class="t">${icon(it)} ${esc(it.title)}</div><div class="s">${it.all_day ? 'ทั้งวัน' : thDate(it.start)}${it.end ? ' – ' + thDate(it.end) : ''}${it.location ? ' · 📍 ' + esc(it.location) : ''}</div></div>
        <span class="chip ${it.overdue ? 'overdue' : 'p-medium'}">${it.kind === 'task' ? (it.overdue ? 'เลยกำหนด' : LABEL.status[it.status]) : LABEL.eventType[it.type]}</span></li>`).join('')}</ul>` : '<div class="empty">ไม่มีรายการในวันนี้ — คลิกปุ่มด้านบนเพื่อเพิ่ม</div>'}
    </div>`;
  $('#calPrev').onclick = () => { state.calMonth = new Date(m.getFullYear(), m.getMonth() - 1, 1); refresh(); };
  $('#calNext').onclick = () => { state.calMonth = new Date(m.getFullYear(), m.getMonth() + 1, 1); refresh(); };
  $('#calToday').onclick = () => { state.calMonth = null; state.calSelected = null; refresh(); };
  el.querySelectorAll('.cal-cell').forEach((c) => c.addEventListener('click', (e) => {
    const ev = e.target.closest('.ev');
    if (ev) { openItem(ev.dataset.kind, ev.dataset.id); return; }
    state.calSelected = c.dataset.day; refresh();
  }));
  el.querySelectorAll('.cal-cell').forEach((c) => c.addEventListener('dblclick', () => eventForm({}, { start: c.dataset.day + 'T09:00' })));
}

async function renderMeetings(el) {
  const list = await api('/api/meetings' + (state.search ? '?search=' + encodeURIComponent(state.search) : ''));
  const today = ymd(new Date());
  el.innerHTML = `
    <div class="toolbar">
      <input type="search" id="mSearch" placeholder="🔍 ค้นหาหัวข้อ / เนื้อหาการประชุม" value="${esc(state.search)}">
      <span class="spacer"></span>
      <button class="btn primary" onclick="meetingForm()">＋ บันทึกการประชุม</button>
    </div>
    <div class="meeting-list">${list.map((m) => {
      const [y, mo, d] = m.meeting_date.split('-').map(Number);
      const actions = (m.action_items || '').split('\n').filter((l) => l.trim()).length;
      return `<div class="card meeting" onclick="openItem('meeting', ${m.id})">
        <div class="mdate ${m.meeting_date >= today ? 'upcoming' : ''}"><b>${d}</b><span>${TH_MON_S[mo - 1]} ${String(y + 543).slice(2)}</span></div>
        <div><h4>${esc(m.title)}</h4>
          <div class="info"><span>🕘 ${m.start_time || '-'}${m.end_time ? '–' + m.end_time : ''}</span>${m.location ? `<span>📍 ${esc(m.location)}</span>` : ''}${m.attendees ? `<span>👥 ${esc(m.attendees)}</span>` : ''}</div>
          ${m.decisions || m.minutes ? `<div class="preview">${esc(m.decisions || m.minutes)}</div>` : '<div class="preview" style="color:var(--muted)">ยังไม่มีบันทึก — คลิกเพื่อจดบันทึกการประชุม</div>'}
          ${m.linked_tasks.length ? `<div class="linked">${m.linked_tasks.map((t) => `<span class="chip s-${t.status}">🎯 ${esc(t.title)}</span>`).join('')}</div>` : ''}
        </div>
        <div style="text-align:right">${m.meeting_date >= today ? '<span class="chip s-done">กำลังจะมาถึง</span>' : '<span class="chip s-todo">ประชุมแล้ว</span>'}<div style="font-size:12px;color:var(--muted);margin-top:6px">${actions} action items</div></div>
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
      <button class="btn orange" onclick="noteForm({}, {category:'password'})">🔒 เก็บรหัสผ่าน</button>
      <button class="btn primary" onclick="noteForm()">＋ บันทึกใหม่</button>
    </div>
    <div class="notes-grid">${notes.map((n) => `
      <div class="card note ${n.category}" onclick="openItem('note', ${n.id})">
        ${n.pinned ? '<span class="pin">📌</span>' : ''}
        <h4>${esc(n.title)}</h4>
        <span class="chip ${n.category === 'password' ? 'p-high' : n.category === 'knowledge' ? 's-done' : 'p-medium'}">${LABEL.noteCategory[n.category]}</span>
        ${n.username ? `<div style="font-size:13px;margin-top:8px">👤 ${esc(n.username)}</div>` : ''}
        ${n.has_secret ? `<div class="secret-row" onclick="event.stopPropagation()"><span>🔑</span><span class="val" data-secret="${n.id}">••••••••</span>
          <button class="btn sm ghost" onclick="toggleSecret(${n.id}, this)">แสดง</button><button class="btn sm ghost" onclick="copySecret(${n.id})">คัดลอก</button></div>` : ''}
        ${n.url ? `<div style="font-size:13px;margin:6px 0"><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">🔗 ${esc(n.url)}</a></div>` : ''}
        ${n.content ? `<div class="body">${esc(n.content)}</div>` : ''}
        ${n.tags ? `<div class="tags">${n.tags.split(',').map((t) => t.trim()).filter(Boolean).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
        <div style="font-size:11.5px;color:var(--muted);margin-top:10px">แก้ไขล่าสุด ${thDate(n.updated_at)}</div>
      </div>`).join('') || '<div class="card empty">ยังไม่มีบันทึก</div>'}</div>`;
  el.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { state.noteCat = b.dataset.cat; refresh(); }));
  bindSearch('#nSearch');
}
window.toggleSecret = async (id, btn) => {
  const span = document.querySelector(`[data-secret="${id}"]`);
  if (btn.textContent === 'ซ่อน') { span.textContent = '••••••••'; btn.textContent = 'แสดง'; return; }
  const { secret } = await api(`/api/notes/${id}/secret`);
  span.textContent = secret; btn.textContent = 'ซ่อน';
  setTimeout(() => { if (btn.isConnected && btn.textContent === 'ซ่อน') { span.textContent = '••••••••'; btn.textContent = 'แสดง'; } }, 15000);
};
window.copySecret = async (id) => {
  const { secret } = await api(`/api/notes/${id}/secret`);
  try { await navigator.clipboard.writeText(secret); toast('คัดลอกรหัสแล้ว'); } catch { toast('คัดลอกไม่สำเร็จ', 'warning'); }
};
function bindSearch(sel) {
  let timer;
  $(sel).addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { state.search = e.target.value; refresh().then(() => { const s = $(sel); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); }, 300); });
}
Object.assign(window, { taskForm, meetingForm, noteForm, eventForm });

// ---------- routing ----------
async function refresh() {
  const v = VIEWS[state.view];
  $('#pageTitle').textContent = v.title;
  $('#pageSub').textContent = v.sub;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === state.view));
  try { await v.render($('#view')); } catch (err) { $('#view').innerHTML = `<div class="card empty">โหลดข้อมูลไม่สำเร็จ: ${esc(err.message)}</div>`; }
  loadNotifications();
}
function route() {
  const v = location.hash.slice(1) || 'dashboard';
  const next = VIEWS[v] ? v : 'dashboard';
  if (next !== state.view) { state.search = ''; if (next !== 'tasks') state.taskFilter = {}; }
  state.view = next;
  $('#sidebar').classList.remove('open');
  refresh();
}
window.addEventListener('hashchange', route);
$('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
$('#quickAdd').onclick = () => taskForm();

// ---------- notifications ----------
const notified = new Set(JSON.parse(sessionStorage.getItem('wms.notified') || '[]'));
let firstLoad = true;
async function loadNotifications() {
  let n;
  try { n = await api('/api/notifications'); } catch { return; }
  const badge = $('#bellBadge');
  badge.textContent = n.count;
  badge.classList.toggle('hidden', !n.count);
  badge.style.background = n.overdue ? 'var(--red)' : 'var(--orange)';
  $('#notifList').innerHTML = n.items.length ? n.items.map((x) => `
    <div class="notif ${x.level}" onclick="openItem('${x.kind}', ${x.id}); document.getElementById('notifPanel').classList.add('hidden')">
      <span class="dot"></span><div><div class="notif-title">${esc(x.title)}</div><div class="notif-msg">${esc(x.message)}</div></div></div>`).join('') : '<div class="empty">ไม่มีการแจ้งเตือน ✨</div>';
  const fresh = n.items.filter((x) => x.level !== 'info' && !notified.has(`${x.kind}${x.id}${x.level}`));
  if (fresh.length) {
    if (firstLoad || fresh.some((x) => x.level === 'danger')) {
      $('#bellBtn').classList.remove('ring'); void $('#bellBtn').offsetWidth; $('#bellBtn').classList.add('ring');
    }
    if (n.overdue && firstLoad) toast(`⚠ มีงานเลยกำหนด ${n.overdue} งาน — คลิกที่กระดิ่งเพื่อดูรายละเอียด`, 'danger');
    if ('Notification' in window && Notification.permission === 'granted') {
      for (const x of fresh.slice(0, 3)) new Notification(x.level === 'danger' ? '⚠ งานเลยกำหนด' : '⏰ ใกล้ครบกำหนด', { body: `${x.title}\n${x.message}`, icon: '/favicon.svg', tag: `${x.kind}${x.id}` });
    }
    fresh.forEach((x) => notified.add(`${x.kind}${x.id}${x.level}`));
    sessionStorage.setItem('wms.notified', JSON.stringify([...notified]));
  }
  firstLoad = false;
}
$('#bellBtn').onclick = (e) => { e.stopPropagation(); $('#notifPanel').classList.toggle('hidden'); };
document.addEventListener('click', (e) => { if (!e.target.closest('.bell-wrap')) $('#notifPanel').classList.add('hidden'); });
$('#enablePush').onclick = async (e) => {
  e.stopPropagation();
  if (!('Notification' in window)) return toast('เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน', 'warning');
  const p = await Notification.requestPermission();
  toast(p === 'granted' ? 'เปิดการแจ้งเตือนบนเบราว์เซอร์แล้ว' : 'ไม่ได้รับอนุญาตให้แจ้งเตือน', p === 'granted' ? '' : 'warning');
  if (p === 'granted') { notified.clear(); loadNotifications(); }
};
setInterval(loadNotifications, 60_000);

// ---------- clock ----------
function tick() {
  const d = new Date();
  $('#clock').textContent = `${TH_DOW[d.getDay()]}. ${d.getDate()} ${TH_MON_S[d.getMonth()]} ${d.getFullYear() + 543} · ${pad(d.getHours())}:${pad(d.getMinutes())} น.`;
}
tick(); setInterval(tick, 30_000);

route();
