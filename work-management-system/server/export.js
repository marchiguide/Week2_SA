// Backup / restore (JSON), task export (CSV) and calendar export (iCalendar .ics)
const { db } = require('./db');

const DATA_TABLES = ['meetings', 'tasks', 'notes', 'events', 'saved_views']; // order matters for FK (tasks -> meetings)
const BACKUP_VERSION = 3; // v3 (1.4): user links — tasks.assignee_user_id/created_by, notes.owner_id, saved_views.user_id

const columnsOf = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

// ---------- JSON backup ----------
function buildBackup(nowLocal) {
  const tables = {};
  for (const t of DATA_TABLES) tables[t] = db.prepare(`SELECT * FROM ${t} ORDER BY id`).all();
  return {
    app: 'work-management-system',
    version: BACKUP_VERSION,
    exported_at: nowLocal,
    note: 'Passwords in notes stay encrypted (secret_enc). Restore them on a server with the same SECRET_KEY.',
    tables,
  };
}

/** Replace all data with the backup content. Throws Error(message) on invalid input. */
function restoreBackup(backup) {
  if (!backup || backup.app !== 'work-management-system' || typeof backup.tables !== 'object') {
    throw new Error('ไฟล์สำรองข้อมูลไม่ถูกต้อง (ไม่ใช่ไฟล์ของ Work Management System)');
  }
  for (const t of DATA_TABLES) {
    if (backup.tables[t] !== undefined && !Array.isArray(backup.tables[t])) throw new Error(`ข้อมูลตาราง ${t} ไม่ถูกต้อง`);
  }
  const counts = {};
  db.exec('BEGIN');
  try {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of [...DATA_TABLES].reverse()) db.exec(`DELETE FROM ${t}`);
    for (const t of DATA_TABLES) {
      const cols = columnsOf(t);
      const rows = backup.tables[t] || [];
      for (const row of rows) {
        if (!row || typeof row !== 'object' || !(row.title || row.name)) throw new Error(`พบรายการที่ไม่มีชื่อในตาราง ${t}`);
        const use = cols.filter((c) => row[c] !== undefined);
        db.prepare(`INSERT INTO ${t} (${use.join(',')}) VALUES (${use.map(() => '?').join(',')})`)
          .run(...use.map((c) => (row[c] === true ? 1 : row[c] === false ? 0 : row[c])));
      }
      counts[t] = rows.length;
    }
    // accounts are not part of the backup: drop links to users that do not exist on this server
    // (tasks keep the assignee name as free text; ownerless notes go to the first admin afterwards)
    const noUser = (col) => `${col} IS NOT NULL AND ${col} NOT IN (SELECT id FROM users)`;
    db.exec(`UPDATE tasks SET assignee_user_id = NULL WHERE ${noUser('assignee_user_id')};
      UPDATE tasks SET created_by = NULL WHERE ${noUser('created_by')};
      UPDATE meetings SET created_by = NULL WHERE ${noUser('created_by')};
      UPDATE events SET created_by = NULL WHERE ${noUser('created_by')};
      UPDATE notes SET owner_id = NULL WHERE ${noUser('owner_id')};
      DELETE FROM saved_views WHERE ${noUser('user_id')};`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err.message?.includes('constraint') ? new Error('ข้อมูลในไฟล์ไม่สอดคล้องกัน: ' + err.message) : err;
  }
  return counts;
}

// ---------- CSV ----------
const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function tasksCsv(tasks) {
  const head = ['ID', 'ชื่องาน', 'สถานะ', 'ความสำคัญ', 'ผู้รับผิดชอบ', 'หมวดหมู่', 'วันที่เริ่ม', 'กำหนดเสร็จ', 'ความคืบหน้า (%)', 'เลยกำหนด', 'เกิดซ้ำ', 'เป้าหมาย', 'รายละเอียด', 'เสร็จเมื่อ'];
  const ST = { todo: 'รอดำเนินการ', in_progress: 'กำลังทำ', review: 'รอตรวจสอบ', done: 'เสร็จแล้ว' };
  const PR = { urgent: 'ด่วนมาก', high: 'สูง', medium: 'ปานกลาง', low: 'ต่ำ' };
  const rows = tasks.map((t) => [t.id, t.title, ST[t.status], PR[t.priority], t.assignee, t.category, t.start_date, (t.due_date || '').replace('T', ' '),
    t.progress, t.overdue ? 'ใช่' : '', t.recurrence, t.goal, t.description, (t.completed_at || '').replace('T', ' ')]);
  // BOM so Excel opens UTF-8 Thai correctly
  return '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------- iCalendar ----------
function makeIcs(items, { tz, nowLocal }) {
  const pad = (n) => String(n).padStart(2, '0');
  // convert local "YYYY-MM-DDTHH:mm" in APP_TZ to a UTC Date
  const localToUtc = (local) => {
    const asUtc = Date.parse(local + ':00Z');
    const shown = new Date(asUtc).toLocaleString('sv-SE', { timeZone: tz }).replace(' ', 'T');
    const offset = Date.parse(shown.slice(0, 19) + 'Z') - asUtc;
    return new Date(asUtc - offset);
  };
  const utcStamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
  const dateOnly = (ymd) => ymd.replace(/-/g, '');
  const nextDay = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  // fold lines at 75 octets (RFC 5545), never splitting a UTF-8 character
  const fold = (line) => {
    const out = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
      const b = Buffer.byteLength(ch);
      if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  };
  const stamp = utcStamp(localToUtc(nowLocal));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Work Management System//TH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Work Management System'];
  for (const it of items) {
    const allDay = it.all_day || it.start.length === 10;
    lines.push('BEGIN:VEVENT', `UID:${it.kind}-${it.id}@wms.local`, `DTSTAMP:${stamp}`);
    if (allDay) {
      const endYmd = it.end ? it.end.slice(0, 10) : it.start.slice(0, 10);
      lines.push(`DTSTART;VALUE=DATE:${dateOnly(it.start.slice(0, 10))}`, `DTEND;VALUE=DATE:${dateOnly(nextDay(endYmd))}`);
    } else {
      const start = localToUtc(it.start);
      const end = it.end && it.end.length > 10 ? localToUtc(it.end) : new Date(start.getTime() + (it.kind === 'task' ? 0 : 3600_000));
      lines.push(`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`);
    }
    const prefix = it.kind === 'task' ? '[กำหนดส่ง] ' : it.kind === 'meeting' ? '[ประชุม] ' : '';
    lines.push(`SUMMARY:${esc(prefix + it.title)}`);
    if (it.location) lines.push(`LOCATION:${esc(it.location)}`);
    if (it.description) lines.push(`DESCRIPTION:${esc(it.description)}`);
    if (it.kind === 'task' && it.status === 'done') lines.push('STATUS:CANCELLED');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { buildBackup, restoreBackup, tasksCsv, makeIcs, DATA_TABLES };
