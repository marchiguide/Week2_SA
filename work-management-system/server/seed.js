// Demo data (only when SEED_DEMO=true and the DB is empty). Dates are relative to "now".
function seed(h) {
  const now = h.nowLocal();
  const d = (days, time = '17:00') => h.addDays(now, days).slice(0, 10) + (time ? 'T' + time : '');
  const day = (days) => h.addDays(now, days).slice(0, 10);

  const m1 = h.insert('meetings', h.MEETING_COLS, h.meetingFromBody({
    title: 'ประชุมวางแผนเป้าหมายไตรมาส 1 (SMART Goal)', meeting_date: day(-3), start_time: '09:30', end_time: '11:00',
    location: 'ห้องประชุม 3A', chairperson: 'ผู้จัดการฝ่าย', attendees: 'ทีมพัฒนา, ทีมการตลาด, ทีม HR',
    agenda: '1. ทบทวนผลงานไตรมาสที่ผ่านมา\n2. กำหนดเป้าหมาย SMART ไตรมาส 1\n3. แบ่งความรับผิดชอบ',
    minutes: 'ที่ประชุมทบทวน KPI ไตรมาสที่ผ่านมา บรรลุ 82% ของเป้าหมาย\nเสนอให้ใช้ระบบติดตามงานกลางเพื่อลดงานตกหล่น',
    decisions: 'อนุมัติเป้าหมายเพิ่มยอดบริการออนไลน์ 20% ภายใน 31 มี.ค.\nใช้ Work Management System เป็นเครื่องมือหลัก',
    action_items: '- จัดทำแผนปฏิบัติการ (Action Plan) รายเดือน @สมชาย\n- สรุปตัวชี้วัด KPI ของแต่ละทีม @วิภา\n- เตรียมหลักสูตรอบรม Effective Communication @HR\n- นัดประชุมติดตามผลกับทีมขาย @PM',
    project: 'แผนกลยุทธ์ Q1',
  }));
  h.createItem('meetings', h.MEETING_COLS, h.meetingFromBody({
    title: 'ประชุมติดตามผลการปฏิบัติงานประจำสัปดาห์', meeting_date: day(1), start_time: '14:00', end_time: '15:00',
    location: 'Microsoft Teams', chairperson: 'หัวหน้าทีม', attendees: 'ทีมพัฒนาทั้งหมด',
    agenda: '1. อัปเดตความคืบหน้างาน\n2. ปัญหาและอุปสรรค\n3. แผนสัปดาห์ถัดไป',
    recurrence: 'weekly', recurrence_until: day(60), remind_minutes: 30,
  }));

  const Q1 = 'แผนกลยุทธ์ Q1';
  const tasks = [
    { title: 'จัดทำแผนปฏิบัติการ (Action Plan) รายเดือน', goal: 'แผนครบ 3 เดือน อนุมัติภายในสัปดาห์นี้', priority: 'high', status: 'in_progress', assignee: 'สมชาย', due_date: d(-1), progress: 60, category: 'วางแผน', meeting_id: m1, project: Q1 },
    { title: 'สรุปตัวชี้วัด KPI ของแต่ละทีม', goal: 'KPI ทีมละ 3–5 ตัว วัดผลได้', priority: 'urgent', status: 'todo', assignee: 'วิภา', due_date: d(-2, '12:00'), progress: 10, category: 'ติดตามผล', meeting_id: m1, project: Q1 },
    { title: 'เตรียมหลักสูตรอบรม Effective Communication', priority: 'medium', status: 'todo', assignee: 'HR', due_date: d(5), progress: 0, category: 'พัฒนาบุคลากร', meeting_id: m1, project: Q1 },
    { title: 'รีวิวรายงานผลการดำเนินงานประจำเดือน', priority: 'high', status: 'review', assignee: 'ผู้จัดการ', due_date: d(1, '10:00'), progress: 90, category: 'ติดตามผล', recurrence: 'monthly', remind_minutes: 1440 },
    { title: 'อัปเดตคู่มือการทำงาน (Knowledge Base)', goal: 'คู่มือครบทุกกระบวนการหลัก', priority: 'low', status: 'in_progress', assignee: 'ทีมเอกสาร', due_date: d(10), category: 'จัดการความรู้', project: 'Knowledge Base',
      checklist: [{ text: 'รวบรวมกระบวนการหลัก', done: true }, { text: 'เขียนคู่มือฝ่ายขาย', done: true }, { text: 'เขียนคู่มือฝ่ายบัญชี', done: true }, { text: 'ให้หัวหน้าทีมรีวิว', done: false }, { text: 'เผยแพร่บนอินทราเน็ต', done: false }] },
    { title: 'ส่งใบเสนอราคาลูกค้า A', priority: 'urgent', status: 'in_progress', assignee: 'ฝ่ายขาย', due_date: d(0, '23:00'), progress: 50, category: 'งานทั่วไป', blocked: true, blocked_reason: 'รอข้อมูลราคาจากฝ่ายจัดซื้อ' },
    { title: 'จัดประชุม Kick-off โครงการใหม่', priority: 'medium', status: 'done', assignee: 'PM', due_date: d(2), progress: 100, category: 'บริหารทีม', project: Q1 },
    { title: 'ปรับปรุงขั้นตอนอนุมัติเอกสาร (Work Improvement)', priority: 'medium', status: 'todo', assignee: 'ทีม Process', start_date: day(2), due_date: d(14), category: 'ปรับปรุงงาน', project: 'ปรับปรุงกระบวนการ',
      checklist: [{ text: 'สำรวจขั้นตอนปัจจุบัน', done: false }, { text: 'ออกแบบขั้นตอนใหม่', done: false }, { text: 'ทดลองใช้ 1 ทีม', done: false }] },
  ];
  for (const t of tasks) h.insert('tasks', h.TASK_COLS, h.taskFromBody(t));

  const notes = [
    { title: 'บัญชีระบบ ERP (ทดสอบ)', category: 'password', username: 'demo.user', secret: 'Demo@1234', url: 'https://erp.example.com', tags: 'ระบบ, บัญชี', pinned: true, content: 'บัญชีตัวอย่างสำหรับ demo — เปลี่ยนเป็นของจริงได้ รหัสจะถูกเข้ารหัส AES-256-GCM' },
    { title: 'Wi-Fi ห้องประชุม (ตัวอย่าง)', category: 'password', username: 'MeetingRoom-5G', secret: 'guest-wifi-demo', tags: 'wifi' },
    { title: 'หลัก SMART Goal', category: 'knowledge', pinned: true, tags: 'เป้าหมาย, การวางแผน', content: 'S – Specific เฉพาะเจาะจง\nM – Measurable วัดผลได้\nA – Achievable ทำได้จริง\nR – Relevant สอดคล้องกับองค์กร\nT – Time-bound มีกรอบเวลา' },
    { title: 'ไอเดียลดงานซ้ำซ้อน', category: 'idea', tags: 'ปรับปรุงงาน', content: 'ใช้แบบฟอร์มกลาง + แจ้งเตือนอัตโนมัติเมื่อใกล้ครบกำหนด' },
  ];
  for (const n of notes) h.insert('notes', h.NOTE_COLS, h.noteFromBody(n));

  const events = [
    { title: 'ส่งรายงานผู้บริหาร', type: 'deadline', start: d(3, '16:00') },
    { title: 'อบรมหลักสูตร Effective Task Management', type: 'event', start: day(7) + 'T09:00', end: day(8) + 'T16:00', location: 'People Develop Center' },
    { title: 'โทรติดตามลูกค้า B', type: 'reminder', start: d(1, '09:30'), remind_minutes: 1440 },
    { title: 'สรุปงานประจำวัน', type: 'reminder', start: d(1, '17:30'), recurrence: 'weekdays', recurrence_until: day(30), remind_minutes: 10 },
    { title: 'วันหยุดบริษัท', type: 'event', start: day(12), all_day: true },
  ];
  for (const e of events) h.createItem('events', h.EVENT_COLS, h.eventFromBody(e));

  h.addView('งานสัปดาห์นี้', { due: 'this_week' });
  h.addView('งานที่รอตรวจ', { status: 'review' });
  h.addView('งานติดขัด', { blocked: '1' });
}
module.exports = { seed };
