/**
 * หมวด RBAC (TEST-PLAN ข้อ 15) · TC-RBAC-01 … TC-RBAC-06
 * TC สิทธิ์ยิง API ตรงทุกข้อ (ไม่เชื่อว่าปุ่มซ่อน = ปลอดภัย) แล้วตรวจหน้าจอประกอบ
 */
import * as fs from 'fs';
import { APIRequestContext, Page } from '@playwright/test';
import {
  test,
  expect,
  Env,
  ID,
  cn,
  tid,
  rowBy,
  attrList,
  pathOf,
  expectPath,
  expectStatus,
  expectApiError,
  okJson,
  getCase,
  approve,
  reject,
  claim,
  queueItems,
  auditApi,
  auditUi,
  auditRows,
  newPaid,
  fillField,
} from '../helpers/api';

const NOT_FOUND = { code: 'NOT_FOUND', message: 'ไม่พบคำขอ' };
const FORBIDDEN_PAGE = 'ไม่มีสิทธิ์เข้าถึงหน้านี้';

// ------------------------------------------------------------------ TC-RBAC-01

test('TC-RBAC-01 · ประชาชนเปิดคำขอคนอื่นไม่ได้ (IDOR)', async ({ env }) => {
  const somying = await env.loginC(ID.somying);

  await test.step('UI /citizen/cases/EG-2569-000005 (ของสมชาย) → 404', async () => {
    const page = await env.page(somying);
    const res = await page.goto(`/citizen/cases/${cn(5)}`);
    expect(res?.status(), 'HTTP ของหน้าคำขอคนอื่น').toBe(404);
    await expect(tid(page, 'not-found-msg')).toHaveText('ไม่พบคำขอ');
    await expect(tid(page, 'case-no'), 'case-no ต้องไม่มี').toHaveCount(0);
    await expect(tid(page, 'case-status'), 'case-status ต้องไม่มี').toHaveCount(0);
    const html = await page.content();
    expect(html.includes('สมชาย'), 'HTML ต้องไม่มีชื่อ สมชาย').toBe(false);
  });

  await test.step('API ของคนอื่น = ไม่มีจริง (แยกไม่ออก)', async () => {
    const other = await somying.get(`/api/cases/${cn(5)}`);
    await expectStatus(other, 404, `สมหญิง GET /api/cases/${cn(5)}`);
    const otherBody = await other.text();
    expect(JSON.parse(otherBody), 'body 404').toEqual(NOT_FOUND);
    const none = await somying.get(`/api/cases/EG-2569-999999`);
    await expectStatus(none, 404, 'GET /api/cases/EG-2569-999999');
    expect(await none.text(), 'body ของเลขไม่มีจริงต้องเหมือนของคนอื่นทุกตัวอักษร').toBe(otherBody);
  });

  await test.step('ทรัพยากรอื่นของสมชาย → 404', async () => {
    await expectStatus(await somying.get('/api/documents/DOC-2569-000001/pdf'), 404, 'GET /api/documents/DOC-2569-000001/pdf');
    await expectStatus(await somying.get('/api/drafts/DR-0001'), 404, 'GET /api/drafts/DR-0001');
    await expectStatus(await somying.post(`/api/cases/${cn(30)}/cancel`), 404, `POST /api/cases/${cn(30)}/cancel`);
  });

  await test.step('ตัวควบคุมบวก', async () => {
    const page = await env.page(somying);
    const res = await page.goto(`/citizen/cases/${cn(7)}`);
    expect(res?.status(), 'HTTP หน้าคำขอของตัวเอง').toBe(200);
    await expect(tid(page, 'case-no')).toHaveText(cn(7));
    const somchai = await env.loginC(ID.somchai);
    const c = await getCase(somchai, cn(5));
    expect(c.caseNo).toBe(cn(5));
    // ยกเลิก 000030 ไม่ได้เกิดจริง (สถานะยังเดิม)
    expect((await getCase(somchai, cn(30))).status, `${cn(30)} หลังสมหญิงพยายามยกเลิก`).toBe('SUBMITTED');
  });
});

// ------------------------------------------------------------------ TC-RBAC-02

test('TC-RBAC-02 · เจ้าหน้าที่อนุมัติ SV-02 ไม่ได้ (ตรวจที่ API)', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const status = async (r: APIRequestContext, n: number) => (await getCase(r, cn(n))).status;

  await test.step('1 off.reg2 approve 000014 (PENDING_APPROVAL) → 403', async () => {
    await expectApiError(await approve(reg2, cn(14)), 403, 'FORBIDDEN', `off.reg2 approve ${cn(14)}`);
    expect(await status(reg2, 14), `${cn(14)} สถานะหลังถูกปฏิเสธ`).toBe('PENDING_APPROVAL');
  });
  await test.step('2 off.reg2 approve 000013 (ตัวเองถือ IN_REVIEW) → 403', async () => {
    await expectApiError(await approve(reg2, cn(13)), 403, 'FORBIDDEN', `off.reg2 approve ${cn(13)}`);
    expect(await status(reg2, 13), `${cn(13)} สถานะ`).toBe('IN_REVIEW');
  });
  await test.step('3 off.reg2 reject 000014 → 403', async () => {
    await expectApiError(await reject(reg2, cn(14), 'xxxxxxxxxx'), 403, 'FORBIDDEN', `off.reg2 reject ${cn(14)}`);
    expect(await status(reg2, 14)).toBe('PENDING_APPROVAL');
  });
  await test.step('4 UI ไม่มี approve-btn', async () => {
    const page = await env.page(reg2);
    for (const n of [13, 14]) {
      await page.goto(`/officer/cases/${cn(n)}`);
      await expect(tid(page, 'case-no')).toHaveText(cn(n));
      await expect(tid(page, 'approve-btn'), `approve-btn ใน /officer/cases/${cn(n)}`).toHaveCount(0);
    }
  });
  const head = await env.loginS('head1');
  await test.step('5 head1 approve 000025 (SV-01) → 403', async () => {
    await expectApiError(await approve(head, cn(25)), 403, 'FORBIDDEN', `head1 approve ${cn(25)}`);
    expect(await status(head, 25)).toBe('IN_REVIEW');
  });
  await test.step('6 head1 approve 000014 → 200 APPROVED', async () => {
    const b = await okJson(await approve(head, cn(14)), 200, `head1 approve ${cn(14)}`);
    expect(b.status).toBe('APPROVED');
    expect(await status(head, 14)).toBe('APPROVED');
  });
  await test.step('7 audit1 เห็น APPROVE 1 แถวของ head1', async () => {
    const aud = await env.loginS('audit1');
    const api = await auditApi(aud, { event: 'APPROVE' });
    expect(api.count, 'GET /api/audit?event=APPROVE count').toBe(1);
    expect(api.items.map((i) => `${i.username}|${i.caseNo}`)).toEqual([`head1|${cn(14)}`]);
    const page = await env.page(aud);
    await auditUi(page, { event: 'APPROVE' });
    await expect(tid(page, 'audit-count')).toHaveText('1');
    const rows = await auditRows(page);
    expect(rows.map((r) => `${r.event}|${r.actor}|${r.caseNo}`), 'แถว APPROVE บนจอ').toEqual([`APPROVE|head1|${cn(14)}`]);
  });
});

// ------------------------------------------------------------------ TC-RBAC-03

type Role = 'anon' | 'citizen' | 'officer' | 'head' | 'executive' | 'auditor' | 'admin';
const ROLES: Role[] = ['anon', 'citizen', 'officer', 'head', 'executive', 'auditor', 'admin'];
const USER: Record<Exclude<Role, 'anon' | 'citizen'>, string> = {
  officer: 'off.reg1',
  head: 'head1',
  executive: 'exec1',
  auditor: 'audit1',
  admin: 'admin1',
};

/** ✓ = 200 · F = 403 forbidden-msg · L = redirect /login */
const PAGE_TABLE: [string, Record<Role, 'ok' | 'F' | 'L'>][] = (() => {
  const row = (ok: Role[]) =>
    Object.fromEntries(ROLES.map((r) => [r, r === 'anon' ? 'L' : ok.includes(r) ? 'ok' : 'F'])) as Record<Role, 'ok' | 'F' | 'L'>;
  return [
    ['/citizen', row(['citizen'])],
    ['/officer/queue', row(['officer', 'head'])],
    ['/head/approvals', row(['head'])],
    ['/dashboard', row(['executive'])],
    ['/audit', row(['auditor'])],
    ['/admin/services', row(['admin'])],
    ['/admin/holidays', row(['admin'])],
    ['/admin/users', row(['admin'])],
    ['/notifications', row(['officer', 'head'])],
    ['/verify/K7M2Q9XA', Object.fromEntries(ROLES.map((r) => [r, 'ok'])) as Record<Role, 'ok'>],
  ];
})();

type ApiRow = { label: string; call: (r: APIRequestContext) => Promise<any>; exp: Record<Role, number> };
const API_TABLE: ApiRow[] = [
  { label: 'GET /api/officer/queue', call: (r) => r.get('/api/officer/queue'), exp: { anon: 401, citizen: 403, officer: 200, head: 200, executive: 403, auditor: 403, admin: 403 } },
  { label: 'GET /api/notifications', call: (r) => r.get('/api/notifications'), exp: { anon: 401, citizen: 403, officer: 200, head: 200, executive: 403, auditor: 403, admin: 403 } },
  { label: 'GET /api/dashboard?period=2026-12&service=ALL', call: (r) => r.get('/api/dashboard?period=2026-12&service=ALL'), exp: { anon: 401, citizen: 403, officer: 403, head: 403, executive: 200, auditor: 403, admin: 403 } },
  { label: 'GET /api/audit', call: (r) => r.get('/api/audit'), exp: { anon: 401, citizen: 403, officer: 403, head: 403, executive: 403, auditor: 200, admin: 403 } },
  { label: 'GET /api/admin/services', call: (r) => r.get('/api/admin/services'), exp: { anon: 401, citizen: 403, officer: 403, head: 403, executive: 403, auditor: 403, admin: 200 } },
  { label: 'POST /api/drafts SV-01 qty 1', call: (r) => r.post('/api/drafts', { data: { serviceId: 'SV-01', qty: 1 } }), exp: { anon: 401, citizen: 201, officer: 403, head: 403, executive: 403, auditor: 403, admin: 403 } },
  { label: `GET /api/cases/${cn(25)}`, call: (r) => r.get(`/api/cases/${cn(25)}`), exp: { anon: 401, citizen: 200, officer: 200, head: 200, executive: 403, auditor: 403, admin: 403 } },
  // แถว claim เป็นลำดับสุดท้ายเสมอ
  { label: `POST /api/officer/cases/${cn(28)}/claim`, call: (r) => claim(r, cn(28)), exp: { anon: 401, citizen: 403, officer: 200, head: 403, executive: 403, auditor: 403, admin: 403 } },
];

const NAVS = ['nav-my-cases', 'nav-queue', 'nav-approvals', 'nav-bell', 'nav-dashboard', 'nav-audit', 'nav-admin-services', 'nav-admin-holidays', 'nav-admin-users'];
const NAV_OF: Record<Exclude<Role, 'anon'>, string[]> = {
  citizen: ['nav-my-cases'],
  officer: ['nav-queue', 'nav-bell'],
  head: ['nav-queue', 'nav-approvals', 'nav-bell'],
  executive: ['nav-dashboard'],
  auditor: ['nav-audit'],
  admin: ['nav-admin-services', 'nav-admin-holidays', 'nav-admin-users'],
};

async function loginRole(env: Env, role: Role, citizenId: string = ID.somchai): Promise<APIRequestContext> {
  if (role === 'anon') return env.anon();
  if (role === 'citizen') return env.loginC(citizenId);
  return env.loginS(USER[role]);
}

test('TC-RBAC-03 · ตารางสิทธิ์หน้า/API ตามบทบาท', async ({ env }) => {
  const fails: string[] = [];
  for (const role of ROLES) {
    await test.step(`บทบาท ${role}`, async () => {
      await env.reset(); // RESET ก่อนแต่ละบทบาท
      // ส่วน A หน้า + ส่วน D เมนู (ประชาชนตัวแทน = สมชาย)
      const req = await loginRole(env, role);
      const page = await env.page(role === 'anon' ? undefined : req);
      for (const [path, exp] of PAGE_TABLE) {
        const res = await page.goto(path);
        const st = res?.status();
        const at = pathOf(page);
        const want = exp[role];
        if (want === 'L') {
          if (at !== '/login') fails.push(`A ${role} ${path}: คาดหวัง redirect /login ได้จริง path=${at} HTTP ${st}`);
        } else if (want === 'F') {
          const msg = (await tid(page, 'forbidden-msg').textContent().catch(() => null))?.trim() ?? null;
          if (st !== 403 || msg !== FORBIDDEN_PAGE)
            fails.push(`A ${role} ${path}: คาดหวัง 403 + "${FORBIDDEN_PAGE}" ได้จริง HTTP ${st} path=${at} forbidden-msg=${msg}`);
        } else {
          if (st !== 200 || at !== path) fails.push(`A ${role} ${path}: คาดหวัง 200 ที่ ${path} ได้จริง HTTP ${st} path=${at}`);
        }
      }
      if (role !== 'anon') {
        await page.goto('/');
        await expect(tid(page, 'app-header'), `${role}: app-header`).toBeVisible();
        for (const nav of NAVS) {
          const n = await tid(page, nav).count();
          const want = NAV_OF[role].includes(nav) ? 1 : 0;
          if ((want === 1 && n < 1) || (want === 0 && n !== 0)) fails.push(`D ${role} ${nav}: คาดหวัง ${want ? '≥1' : '0'} ได้จริง ${n}`);
        }
      }
      // ส่วน B API (แถว GET /api/cases/000025 ใช้สมหญิงเป็นประชาชนตัวแทน)
      const somying = role === 'citizen' ? await env.loginC(ID.somying) : null;
      for (const row of API_TABLE) {
        const caller = row.label.startsWith('GET /api/cases/') && somying ? somying : req;
        const res = await row.call(caller);
        const want = row.exp[role];
        const st = res.status();
        if (st !== want) {
          fails.push(`B ${role} ${row.label}: คาดหวัง ${want} ได้จริง ${st} body=${(await res.text()).slice(0, 160)}`);
          continue;
        }
        if (want === 401 || want === 403) {
          const code = (await res.json().catch(() => ({}))).code;
          const wantCode = want === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN';
          if (code !== wantCode) fails.push(`B ${role} ${row.label}: code คาดหวัง ${wantCode} ได้จริง ${code}`);
        }
        if (row.label.includes('/claim') && want === 200) {
          const owner = (await res.json()).owner;
          if (owner !== 'off.reg1') fails.push(`B ${role} claim owner: คาดหวัง off.reg1 ได้จริง ${owner}`);
        }
      }
    });
  }

  await test.step('ส่วน C ขอบเขตแผนก (RESET)', async () => {
    await env.reset();
    const works = await env.loginS('off.works1');
    const reg1 = await env.loginS('off.reg1');
    await expectApiError(await claim(works, cn(28)), 403, 'FORBIDDEN', `off.works1 claim ${cn(28)} (ทะเบียน)`);
    await expectApiError(await claim(reg1, cn(10)), 403, 'FORBIDDEN', `off.reg1 claim ${cn(10)} (อยู่ฝ่ายโยธา)`);
    const q = await queueItems(works, 'all');
    expect(q.map((i) => i.caseNo), 'คิวของ off.works1').toEqual([cn(10)]);
  });

  expect(fails, `ช่องที่ไม่ตรงตาราง (${fails.length})`).toEqual([]);
});

// ------------------------------------------------------------------ TC-RBAC-04

async function holidayDates(page: Page): Promise<string[]> {
  return attrList(tid(page, 'holiday-row'), 'data-date');
}

test('TC-RBAC-04 · ผู้ดูแลระบบ: บริการ วันหยุด ผู้ใช้ และยอดที่ล็อก', async ({ env }) => {
  const admin = await env.loginS('admin1');
  const adminPage = await env.page(admin);
  adminPage.on('dialog', (d) => d.accept());
  const SEED_HOL = ['2026-12-07', '2026-12-10', '2026-12-31', '2027-01-01'];

  await test.step('1 /admin/holidays = 4 วัน', async () => {
    await adminPage.goto('/admin/holidays');
    await expect(tid(adminPage, 'holiday-row')).toHaveCount(4);
    expect((await holidayDates(adminPage)).sort(), 'data-date ของ holiday-row').toEqual(SEED_HOL);
  });

  let somchai!: APIRequestContext;
  await test.step('2 NEW_PAID ก่อนแก้ → 000031 dueAt 4 ธ.ค.', async () => {
    const p = await newPaid(env, { idNo: ID.somchai, service: 'SV-01', qty: 1, at: '2026-12-01T09:00:00+07:00' });
    somchai = p.req;
    expect(p.fee, 'ค่าธรรมเนียม SV-01 qty 1 ก่อนแก้').toBe(20);
    expect(p.caseNo).toBe(cn(31));
    expect((await getCase(somchai, cn(31))).dueAt, `${cn(31)} dueAt`).toBe('2026-12-04T16:30:00+07:00');
  });

  await test.step('3 admin แก้ค่าธรรมเนียม SV-01 = 25 · SV-02 = 600', async () => {
    await adminPage.goto('/admin/services');
    await fillField(tid(adminPage, 'svc-fee-SV-01'), '25');
    await tid(adminPage, 'svc-save-SV-01').click();
    await expect(tid(adminPage, 'action-success'), 'บันทึก SV-01').toBeVisible();
    await adminPage.goto('/admin/services');
    await fillField(tid(adminPage, 'svc-fee-SV-02'), '600');
    await tid(adminPage, 'svc-save-SV-02').click();
    await expect(tid(adminPage, 'action-success'), 'บันทึก SV-02').toBeVisible();
    const svc = await okJson(await admin.get('/api/admin/services'), 200, 'GET /api/admin/services');
    const byId = Object.fromEntries(svc.items.map((i: any) => [i.id, i.fee]));
    expect({ 'SV-01': byId['SV-01'], 'SV-02': byId['SV-02'] }, 'ค่าที่เก็บหลังแก้').toEqual({ 'SV-01': 25, 'SV-02': 600 });
  });

  await test.step('4 ร่างใหม่ใช้ค่าใหม่ · คำขอเดิมไม่เปลี่ยน', async () => {
    const page = await env.page(somchai);
    await page.goto('/citizen/new/SV-01');
    await fillField(tid(page, 'qty-input'), '5');
    await expect(tid(page, 'fee-total'), 'SV-01 qty 5').toHaveText('฿125');
    await fillField(tid(page, 'qty-input'), '1');
    await expect(tid(page, 'fee-total'), 'SV-01 qty 1').toHaveText('฿25');
    await page.goto('/citizen/new/SV-02');
    await expect(tid(page, 'fee-total'), 'SV-02').toHaveText('฿600');
    await page.goto(`/citizen/cases/${cn(30)}`);
    await expect(tid(page, 'case-fee'), `${cn(30)} case-fee`).toHaveText('฿20');
  });

  await test.step('5 PP-0001 ยอดที่ล็อก ฿500', async () => {
    const page = await env.page(somchai);
    await page.goto('/citizen/new/SV-02?draft=DR-0002');
    await expect(tid(page, 'payment-amount'), 'DR-0002 payment-amount').toHaveText('฿500');
    await expectApiError(await env.pay('PP-0001', 600), 422, 'AMOUNT_MISMATCH', 'pay PP-0001 amount 600', 'ยอดเงินไม่ตรงกับค่าธรรมเนียม');
    const b = await okJson(await env.pay('PP-0001', 500), 200, 'pay PP-0001 amount 500');
    expect({ status: b.status, caseNo: b.caseNo }).toEqual({ status: 'PAID', caseNo: cn(32) });
  });

  await test.step('6 เพิ่มวันหยุด 2026-12-02 · คำขอเดิมไม่คำนวณใหม่', async () => {
    await adminPage.goto('/admin/holidays');
    await tid(adminPage, 'holiday-date-input').fill('2026-12-02');
    await tid(adminPage, 'holiday-name-input').fill('วันหยุดทดสอบ');
    await tid(adminPage, 'holiday-add-btn').click();
    await expect(tid(adminPage, 'holiday-row')).toHaveCount(5);
    await expect(rowBy(adminPage, 'holiday-row', 'data-date', '2026-12-02')).toHaveCount(1);
    expect((await getCase(somchai, cn(31))).dueAt, `${cn(31)} dueAt หลังเพิ่มวันหยุด`).toBe('2026-12-04T16:30:00+07:00');
  });

  await test.step('7 NEW_PAID หลังเพิ่มวันหยุด → 000033 dueAt 8 ธ.ค.', async () => {
    const p = await newPaid(env, { req: somchai, service: 'SV-01', qty: 1, at: '2026-12-01T09:00:00+07:00' });
    expect(p.fee, 'ค่าธรรมเนียม SV-01 qty 1 หลังแก้').toBe(25);
    expect(p.caseNo).toBe(cn(33));
    expect((await getCase(somchai, cn(33))).dueAt, `${cn(33)} dueAt`).toBe('2026-12-08T16:30:00+07:00');
  });

  let exec!: APIRequestContext;
  await test.step('8 เปลี่ยน exec1 → auditor', async () => {
    await expectStatus(await admin.put('/api/admin/users/exec1', { data: { role: 'auditor', dept: '' } }), 200, 'PUT /api/admin/users/exec1');
    exec = await env.loginS('exec1');
    const me = await okJson(await exec.get('/api/me'), 200, 'exec1 GET /api/me');
    expect(me.role, 'exec1 role หลังล็อกอินใหม่').toBe('auditor');
    const page = await env.page(exec);
    await page.goto('/');
    await expectPath(page, '/audit', 'หน้าตั้งต้น exec1');
    const res = await page.goto('/dashboard');
    expect(res?.status(), 'exec1 /dashboard').toBe(403);
    await expect(tid(page, 'forbidden-msg')).toHaveText(FORBIDDEN_PAGE);
  });

  const DETAILS4 = ['SV-01 fee 20 → 25', 'SV-02 fee 500 → 600', 'holiday add 2026-12-02', 'exec1 role executive → auditor'];
  await test.step('9 Audit ADMIN_CHANGE = 4', async () => {
    const page = await env.page(exec);
    await auditUi(page, { event: 'ADMIN_CHANGE' });
    await expect(tid(page, 'audit-count')).toHaveText('4');
    const rows = await auditRows(page);
    expect(rows.map((r) => r.actor), 'ผู้ทำ').toEqual(['admin1', 'admin1', 'admin1', 'admin1']);
    expect(rows.map((r) => r.role), 'audit-role').toEqual(['admin', 'admin', 'admin', 'admin']);
    for (const d of DETAILS4) expect(rows.some((r) => r.detail.includes(d)), `มีแถว detail "${d}" · ได้จริง ${JSON.stringify(rows.map((r) => r.detail))}`).toBe(true);
  });

  await test.step('10 admin POST /api/drafts → 403', async () => {
    await expectApiError(await admin.post('/api/drafts', { data: { serviceId: 'SV-01', qty: 1 } }), 403, 'FORBIDDEN', 'admin POST /api/drafts');
  });

  await test.step('11 ลบวันหยุด 2026-12-02', async () => {
    await adminPage.goto('/admin/holidays');
    await rowBy(adminPage, 'holiday-row', 'data-date', '2026-12-02').getByTestId('holiday-delete-btn').click();
    await expect(tid(adminPage, 'holiday-row')).toHaveCount(4);
    expect((await holidayDates(adminPage)).sort()).toEqual(SEED_HOL);
    const a = await auditApi(exec, { event: 'ADMIN_CHANGE' });
    expect(a.count, 'ADMIN_CHANGE หลังลบวันหยุด').toBe(5);
    expect(a.items.some((i) => String(i.detail).includes('holiday delete 2026-12-02')), 'มี detail holiday delete 2026-12-02').toBe(true);
  });
});

// ------------------------------------------------------------------ TC-RBAC-05

test('TC-RBAC-05 · สิทธิ์เปิด/ดาวน์โหลดไฟล์แนบ', async ({ env }) => {
  const SV01 = ['id-card.pdf'];
  const SV03 = ['deed.pdf', 'id-card.pdf', 'plan.pdf'];
  const head = await env.loginS('head1');

  // fileId อ้างอิงจากผู้มีสิทธิ์ (head ทุกแผนก)
  const ref: Record<number, string> = {};
  for (const n of [25, 10, 11, 12]) {
    const b = await okJson(await head.get(`/api/cases/${cn(n)}/files`), 200, `head1 GET /api/cases/${cn(n)}/files`);
    expect(b.items.length, `${cn(n)} ต้องมีไฟล์`).toBeGreaterThan(0);
    ref[n] = b.items[0].fileId;
  }

  const fails: string[] = [];
  async function check(who: string, req: APIRequestContext, n: number, want: number, names?: string[]) {
    const lr = await req.get(`/api/cases/${cn(n)}/files`);
    let fileId = ref[n];
    if (lr.status() !== want) fails.push(`${who} /api/cases/${cn(n)}/files: คาดหวัง ${want} ได้จริง ${lr.status()}`);
    else if (want === 200) {
      const items = (await lr.json()).items as any[];
      const got = items.map((i) => i.name).sort();
      if (JSON.stringify(got) !== JSON.stringify(names)) fails.push(`${who} ${cn(n)} รายการไฟล์: คาดหวัง ${names} ได้จริง ${got}`);
      fileId = items[0]?.fileId ?? fileId;
    } else if (want === 403 || want === 401) {
      const code = (await lr.json().catch(() => ({}))).code;
      const wc = want === 403 ? 'FORBIDDEN' : 'UNAUTHENTICATED';
      if (code !== wc) fails.push(`${who} ${cn(n)}/files code: คาดหวัง ${wc} ได้จริง ${code}`);
    }
    const fr = await req.get(`/api/files/${fileId}`);
    if (fr.status() !== want) fails.push(`${who} /api/files/${fileId} (${cn(n)}): คาดหวัง ${want} ได้จริง ${fr.status()}`);
    else if (want === 200) {
      const body = await fr.body();
      const ct = fr.headers()['content-type'] ?? '';
      if (body.subarray(0, 4).toString('latin1') !== '%PDF') fails.push(`${who} /api/files/${fileId}: เนื้อไฟล์ต้องขึ้นต้น %PDF ได้จริง ${JSON.stringify(body.subarray(0, 8).toString('latin1'))}`);
      if (!ct.startsWith('application/pdf')) fails.push(`${who} /api/files/${fileId}: Content-Type คาดหวัง application/pdf ได้จริง ${ct}`);
    }
  }

  const reg1 = await env.loginS('off.reg1');
  const reg2 = await env.loginS('off.reg2');
  const works = await env.loginS('off.works1');
  await check('off.reg1', reg1, 25, 200, SV01);
  await check('off.works1', works, 25, 403);
  await check('off.reg2', reg2, 12, 200, SV03);
  await check('off.works1', works, 12, 403);
  await check('off.works1', works, 10, 200, SV03);
  await check('off.reg1', reg1, 10, 200, SV03);
  await check('off.works1', works, 11, 200, SV03);
  await check('head1', head, 25, 200, SV01);
  await check('head1', head, 10, 200, SV03);
  await check('head1', head, 12, 200, SV03);
  const somying = await env.loginC(ID.somying);
  await check('สมหญิง', somying, 25, 200, SV01);
  const somchai = await env.loginC(ID.somchai);
  await check('สมชาย', somchai, 25, 404);
  for (const u of ['exec1', 'audit1', 'admin1']) await check(u, await env.loginS(u), 25, 403);
  await check('ไม่ล็อกอิน', await env.anon(), 25, 401);
  expect(fails, `ช่องที่ไม่ตรงตาราง (${fails.length})`).toEqual([]);

  await test.step('fileId ที่ไม่มี → 404', async () => {
    await expectStatus(await reg1.get('/api/files/NO-SUCH-FILE-999999'), 404, 'off.reg1 GET /api/files/<ไม่มี>');
  });

  await test.step('UI doc-item + ดาวน์โหลด', async () => {
    const page = await env.page(reg1);
    await page.goto(`/officer/cases/${cn(25)}`);
    await expect(tid(page, 'doc-item')).toHaveCount(1);
    await expect(tid(page, 'doc-item').first()).toHaveAttribute('data-name', 'id-card.pdf');
    const link = tid(page, 'doc-item').first().getByTestId('doc-download-link');
    await expect(link).toHaveCount(1);
    const href = await link.getAttribute('href');
    expect(href ?? '', 'doc-download-link href').toMatch(/\/api\/files\//);
    // กดจริง: รับได้ทั้งแบบ download และแบบเปิดไฟล์ (response) แล้วนับไบต์
    const ctx = page.context();
    const viaDownload = new Promise<number>((resolve) => {
      const onDl = async (d: any) => {
        try {
          resolve(fs.readFileSync((await d.path())!).length);
        } catch {
          resolve(-1);
        }
      };
      page.on('download', onDl);
      ctx.on('page', (p) => p.on('download', onDl));
    });
    const viaResponse = ctx
      .waitForEvent('response', { predicate: (r) => r.url().includes('/api/files/'), timeout: 10_000 })
      .then(async (r) => (r.status() === 200 ? (await r.body().catch(() => Buffer.alloc(0))).length : -r.status()))
      .catch(() => -1);
    await link.click();
    const size = await Promise.race([viaDownload, viaResponse, new Promise<number>((r) => setTimeout(() => r(-1), 12_000))]);
    const direct = await page.request.get(href!);
    const dsize = (await direct.body()).length;
    expect(direct.status(), 'GET href ของ doc-download-link').toBe(200);
    expect(Math.max(size, dsize), `ขนาดไฟล์ที่ได้จากการกด (click=${size}, href=${dsize}) ต้อง > 0`).toBeGreaterThan(0);

    const p2 = await env.page(reg2);
    await p2.goto(`/officer/cases/${cn(12)}`);
    await expect(tid(p2, 'doc-item'), `off.reg2 ${cn(12)} doc-item`).toHaveCount(3);
    const p3 = await env.page(somying);
    await p3.goto(`/citizen/cases/${cn(25)}`);
    await expect(tid(p3, 'doc-item'), `สมหญิง ${cn(25)} doc-item`).toHaveCount(1);
  });
});

// ------------------------------------------------------------------ TC-RBAC-06

test('TC-RBAC-06 · ผู้ดูแลระบบ: ช่วงค่าที่ยอมรับ', async ({ env }) => {
  const admin = await env.loginS('admin1');
  const page = await env.page(admin);
  const FEE_ERR = 'ค่าธรรมเนียมต้องเป็นจำนวนเต็ม 0–100,000 บาท';
  const SLA_ERR = 'SLA ต้องเป็นจำนวนเต็ม 1–60 วันทำการ';

  const sv01 = async () => {
    const b = await okJson(await admin.get('/api/admin/services'), 200, 'GET /api/admin/services');
    const it = b.items.find((i: any) => i.id === 'SV-01');
    return { fee: it.fee, sla: it.sla };
  };
  const put = (fee: number, sla: number) => admin.put('/api/admin/services/SV-01', { data: { fee, sla } });
  async function ui(fee: number, sla: number) {
    await page.goto('/admin/services');
    await fillField(tid(page, 'svc-fee-SV-01'), String(fee));
    await fillField(tid(page, 'svc-sla-SV-01'), String(sla));
    await tid(page, 'svc-save-SV-01').click();
  }
  async function uiErr(fee: number, sla: number, msg: string) {
    await ui(fee, sla);
    await expect(tid(page, 'action-error'), `UI fee=${fee} sla=${sla}`).toHaveText(msg);
  }
  async function uiOk(fee: number, sla: number) {
    await ui(fee, sla);
    await expect(tid(page, 'action-success'), `UI fee=${fee} sla=${sla} ต้องสำเร็จ`).toBeVisible();
    await expect(tid(page, 'action-error'), `UI fee=${fee} sla=${sla} ต้องไม่มี action-error`).toHaveCount(0);
  }

  expect(await sv01(), 'ค่าเริ่มต้น SV-01').toEqual({ fee: 20, sla: 3 });

  await test.step('fee −1 ✗', async () => {
    await uiErr(-1, 3, FEE_ERR);
    await expectApiError(await put(-1, 3), 400, 'INVALID_FEE', 'PUT fee -1', FEE_ERR);
    expect(await sv01(), 'ค่าไม่เปลี่ยน').toEqual({ fee: 20, sla: 3 });
  });
  await test.step('fee 0 ✓ (UI)', async () => {
    await uiOk(0, 3);
    expect(await sv01()).toEqual({ fee: 0, sla: 3 });
  });
  await test.step('fee 100000 ✓ (API)', async () => {
    await expectStatus(await put(100000, 3), 200, 'PUT fee 100000');
    expect(await sv01()).toEqual({ fee: 100000, sla: 3 });
  });
  await test.step('fee 100001 ✗', async () => {
    await uiErr(100001, 3, FEE_ERR);
    await expectApiError(await put(100001, 3), 400, 'INVALID_FEE', 'PUT fee 100001', FEE_ERR);
    expect(await sv01()).toEqual({ fee: 100000, sla: 3 });
  });
  await test.step('sla 0 ✗', async () => {
    await uiErr(100000, 0, SLA_ERR);
    await expectApiError(await put(100000, 0), 400, 'INVALID_SLA', 'PUT sla 0', SLA_ERR);
    expect(await sv01()).toEqual({ fee: 100000, sla: 3 });
  });
  await test.step('sla 1 ✓ (UI)', async () => {
    await uiOk(100000, 1);
    expect(await sv01()).toEqual({ fee: 100000, sla: 1 });
  });
  await test.step('sla 60 ✓ (API)', async () => {
    await expectStatus(await put(100000, 60), 200, 'PUT sla 60');
    expect(await sv01()).toEqual({ fee: 100000, sla: 60 });
  });
  await test.step('sla 61 ✗', async () => {
    await uiErr(100000, 61, SLA_ERR);
    await expectApiError(await put(100000, 61), 400, 'INVALID_SLA', 'PUT sla 61', SLA_ERR);
    expect(await sv01()).toEqual({ fee: 100000, sla: 60 });
  });

  await test.step('วันหยุดซ้ำ ✗ · วันเสาร์ ✓', async () => {
    await expectApiError(
      await admin.post('/api/admin/holidays', { data: { date: '2026-12-07', name: 'ซ้ำ' } }),
      409,
      'DUPLICATE_HOLIDAY',
      'POST holiday 2026-12-07 ซ้ำ',
      'มีวันหยุดนี้อยู่แล้ว',
    );
    await page.goto('/admin/holidays');
    await expect(tid(page, 'holiday-row'), 'holiday-row หลังเพิ่มซ้ำ').toHaveCount(4);
    await expectStatus(await admin.post('/api/admin/holidays', { data: { date: '2026-12-05', name: 'วันเสาร์' } }), 201, 'POST holiday 2026-12-05');
    await page.goto('/admin/holidays');
    await expect(tid(page, 'holiday-row'), 'holiday-row หลังเพิ่มวันเสาร์').toHaveCount(5);
  });

  await test.step('เปลี่ยนบทบาทตัวเอง ✗', async () => {
    await expectApiError(
      await admin.put('/api/admin/users/admin1', { data: { role: 'executive', dept: '' } }),
      409,
      'SELF_ROLE_CHANGE',
      'PUT /api/admin/users/admin1',
      'ไม่สามารถเปลี่ยนบทบาทของตัวเองได้',
    );
    const me = await okJson(await admin.get('/api/me'), 200, 'GET /api/me');
    expect(me.role, 'admin1 role').toBe('admin');
  });

  await test.step('Audit ADMIN_CHANGE = 5 (ที่ถูกปฏิเสธไม่บันทึก)', async () => {
    const aud = await env.loginS('audit1');
    const ap = await env.page(aud);
    await auditUi(ap, { event: 'ADMIN_CHANGE' });
    await expect(tid(ap, 'audit-count')).toHaveText('5');
    const rows = await auditRows(ap);
    expect(rows.length, 'audit-row').toBe(5);
    const want = ['SV-01 fee 20 → 0', 'SV-01 fee 0 → 100000', 'SV-01 sla 3 → 1', 'SV-01 sla 1 → 60', 'holiday add 2026-12-05'];
    for (const d of want) expect(rows.some((r) => r.detail.includes(d)), `มี detail "${d}" · ได้จริง ${JSON.stringify(rows.map((r) => r.detail))}`).toBe(true);
    expect(rows.every((r) => r.actor === 'admin1'), 'ผู้ทำทุกแถว = admin1').toBe(true);
  });
});
