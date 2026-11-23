import { Page } from '@playwright/test';
import {
  test, expect, tid, rowBy, cn, okJson, expectStatus, dashboard, approve, issue, reject, getCase,
  downloadBy, pdfText, xlsxFirstSheet, expectNoPii, auditApi,
} from '../helpers/api';

type Kpi = { received: string; closed: string; pct: string; backlog: string; overdue: string };

async function choose(page: Page, period: string, service: string) {
  if ((await tid(page, 'period-select').inputValue()) !== period) await tid(page, 'period-select').selectOption(period);
  if ((await tid(page, 'service-select').inputValue()) !== service) await tid(page, 'service-select').selectOption(service);
  await expect(tid(page, 'period-select')).toHaveValue(period);
  await expect(tid(page, 'service-select')).toHaveValue(service);
}

async function expectKpi(page: Page, k: Partial<Kpi>, label: string, soft = false) {
  const e = soft ? expect.soft : expect;
  if (k.received !== undefined) await e(tid(page, 'kpi-received'), `${label} kpi-received`).toHaveText(k.received);
  if (k.closed !== undefined) await e(tid(page, 'kpi-closed'), `${label} kpi-closed`).toHaveText(k.closed);
  if (k.pct !== undefined) await e(tid(page, 'kpi-ontime-pct'), `${label} kpi-ontime-pct`).toHaveText(k.pct);
  if (k.backlog !== undefined) await e(tid(page, 'kpi-backlog'), `${label} kpi-backlog`).toHaveText(k.backlog);
  if (k.overdue !== undefined) await e(tid(page, 'kpi-overdue'), `${label} kpi-overdue`).toHaveText(k.overdue);
}

const pctNum = (p: string) => (p === '–' ? null : Number(p.replace('%', '')));

test('TC-DASH-01 · Dashboard ตัวเลขเริ่มต้น', async ({ env }) => {
  const exec = await env.loginS('exec1');
  const page = await env.page(exec);
  await page.goto('/dashboard');
  await expect(tid(page, 'period-select')).toHaveValue('2026-12');
  await expect(tid(page, 'service-select')).toHaveValue('ALL');
  await expectKpi(page, { received: '3', closed: '0', pct: '–', backlog: '21', overdue: '1' }, 'ธ.ค. ALL');
  const api = await dashboard(exec, '2026-12', 'ALL');
  expect({ received: api.received, closed: api.closed, ontimePct: api.ontimePct, backlog: api.backlog, overdue: api.overdue }).toEqual({
    received: 3, closed: 0, ontimePct: null, backlog: 21, overdue: 1,
  });
  await expect(tid(page, 'workload-row')).toHaveCount(3);
  for (const [u, n] of [['off.reg1', '3'], ['off.reg2', '9'], ['off.works1', '0']]) {
    await expect(tid(rowBy(page, 'workload-row', 'data-username', u), 'workload-value'), `งานในมือ ${u}`).toHaveText(n);
  }
  const wl = Object.fromEntries((api.workload as any[]).map((w) => [w.username, w.count]));
  expect(wl).toEqual({ 'off.reg1': 3, 'off.reg2': 9, 'off.works1': 0 });
  expectNoPii(await page.locator('body').innerText(), '/dashboard innerText');

  for (const [svc, k] of [
    ['SV-01', { received: '3', closed: '0', pct: '–', backlog: '11', overdue: '1' }],
    ['SV-02', { received: '0', closed: '0', pct: '–', backlog: '7', overdue: '0' }],
    ['SV-03', { received: '0', closed: '0', pct: '–', backlog: '3', overdue: '0' }],
  ] as const) {
    await choose(page, '2026-12', svc);
    await expectKpi(page, k, `ธ.ค. ${svc}`, true);
    const a = await dashboard(exec, '2026-12', svc);
    expect.soft([a.received, a.closed, a.ontimePct, a.backlog, a.overdue], `API ธ.ค. ${svc}`).toEqual([
      Number(k.received), Number(k.closed), null, Number(k.backlog), Number(k.overdue),
    ]);
  }
});

test('TC-DASH-02 · Dashboard ย้อนหลัง พ.ย. ต.ค. รายปี', async ({ env }) => {
  const exec = await env.loginS('exec1');
  const page = await env.page(exec);
  await page.goto('/dashboard');
  const now: Record<string, [string, string]> = { ALL: ['21', '1'], 'SV-01': ['11', '1'], 'SV-02': ['7', '0'], 'SV-03': ['3', '0'] };
  const rows: [string, string, string, string, string][] = [
    ['2026-10', 'ALL', '1', '1', '100.0%'],
    ['2026-11', 'ALL', '26', '7', '85.7%'],
    ['2026-11', 'SV-01', '12', '3', '100.0%'],
    ['2026-11', 'SV-02', '10', '3', '66.7%'],
    ['2026-11', 'SV-03', '4', '1', '100.0%'],
    ['2026', 'ALL', '30', '8', '87.5%'],
    ['2026', 'SV-01', '16', '4', '100.0%'],
    ['2026', 'SV-02', '10', '3', '66.7%'],
    ['2026', 'SV-03', '4', '1', '100.0%'],
  ];
  for (const [period, svc, rec, closed, pct] of rows) {
    await test.step(`${period} ${svc}`, async () => {
      await choose(page, period, svc);
      const [backlog, overdue] = now[svc];
      await expectKpi(page, { received: rec, closed, pct, backlog, overdue }, `${period} ${svc}`, true);
      const a = await dashboard(exec, period, svc);
      expect.soft([a.received, a.closed, a.ontimePct, a.backlog, a.overdue], `API ${period} ${svc}`).toEqual([
        Number(rec), Number(closed), pctNum(pct), Number(backlog), Number(overdue),
      ]);
    });
  }
});

test('TC-DASH-03 · ส่งออก Excel/PDF เท่าหน้าจอ และไม่มีข้อมูลส่วนบุคคล', async ({ env }) => {
  const exec = await env.loginS('exec1');
  const page = await env.page(exec);
  await page.goto('/dashboard');
  const LABELS = ['รับเรื่อง', 'ปิดงาน', 'ทันกำหนด %', 'งานคงค้าง', 'เกินกำหนดคงค้าง'];
  const screen = async () =>
    Promise.all(['kpi-received', 'kpi-closed', 'kpi-ontime-pct', 'kpi-backlog', 'kpi-overdue'].map(async (t) => ((await tid(page, t).textContent()) ?? '').trim()));

  const checkXlsx = async (expected: string[], label: string) => {
    const { buf } = await downloadBy(page, tid(page, 'export-xlsx-btn'));
    const rows = await xlsxFirstSheet(buf);
    expect(rows[0]?.slice(0, 2), `${label} หัวตาราง`).toEqual(['ตัวชี้วัด', 'ค่า']);
    expect(rows.slice(1, 6).map((r) => r.slice(0, 2)), `${label} แถว 2–6`).toEqual(LABELS.map((l, i) => [l, expected[i]]));
    expect(rows.slice(1, 6).map((r) => r[1]), `${label} เท่าหน้าจอ`).toEqual(await screen());
    expectNoPii(rows.flat().join('\n'), `${label} เซลล์`);
  };

  await choose(page, '2026-11', 'ALL');
  await expectKpi(page, { received: '26', closed: '7', pct: '85.7%', backlog: '21', overdue: '1' }, 'พ.ย.');
  await checkXlsx(['26', '7', '85.7%', '21', '1'], 'xlsx พ.ย.');

  let pdfType = '';
  const onResp = (r: any) => {
    if (r.url().includes('/api/dashboard/export') && r.url().includes('format=pdf')) pdfType = r.headers()['content-type'] ?? '';
  };
  page.on('response', onResp);
  const { buf: pdf } = await downloadBy(page, tid(page, 'export-pdf-btn'));
  page.off('response', onResp);
  expect(pdf.subarray(0, 4).toString('latin1'), 'ไฟล์ PDF ขึ้นต้น %PDF').toBe('%PDF');
  if (pdfType) expect(pdfType).toContain('application/pdf');
  const text = pdfText(pdf);
  expect(text, 'บรรทัด ASCII ใน PDF').toContain('kpi received=26 closed=7 ontime=85.7% backlog=21 overdue=1');
  const kpiLine = text.split(/\r?\n/).find((l) => l.includes('kpi received=')) ?? '';
  expectNoPii(kpiLine, 'บรรทัด PDF');

  await choose(page, '2026-12', 'ALL');
  await expectKpi(page, { received: '3', closed: '0', pct: '–', backlog: '21', overdue: '1' }, 'ธ.ค.');
  await checkXlsx(['3', '0', '–', '21', '1'], 'xlsx ธ.ค.');

  const audit = await env.loginS('audit1');
  const ap = await env.page(audit);
  await ap.goto('/audit');
  await tid(ap, 'audit-filter-event').selectOption('EXPORT');
  await tid(ap, 'audit-apply-btn').click();
  await expect(tid(ap, 'audit-count')).toHaveText('3');
  const a = await auditApi(audit, { event: 'EXPORT' });
  expect(a.items.map((i) => i.username)).toEqual(['exec1', 'exec1', 'exec1']);
  expect(a.items.map((i) => i.role)).toEqual(['executive', 'executive', 'executive']);
  const details = a.items.map((i) => String(i.detail));
  for (const [fmt, per] of [['xlsx', '2026-11'], ['pdf', '2026-11'], ['xlsx', '2026-12']]) {
    expect(details.some((d) => d.includes(fmt) && d.includes(per)), `EXPORT detail มี ${fmt} ${per}: ${details.join(' | ')}`).toBe(true);
  }
});

test('TC-DASH-04 · ค่าขอบ "ทันกำหนด" 16:29:59 / 16:30:00 / 16:30:01', async ({ env }) => {
  await env.clock('2026-12-03T16:00:00+07:00');
  const reg1 = await env.loginS('off.reg1');
  const reg2 = await env.loginS('off.reg2');
  const exec = await env.loginS('exec1');
  const ep = await env.page(exec);
  await expectStatus(await approve(reg2, cn(25)), 200, 'off.reg2 approve 000025 @16:00');
  await expectStatus(await approve(reg1, cn(23)), 200, 'off.reg1 approve 000023 @16:00');

  const after = async (step: number, caseNo: string, req: any, closedAt: string, closed: number, onTime: number) => {
    const c = await getCase(req, caseNo);
    expect(c.closedAt, `ขั้น ${step} closedAt ${caseNo}`).toBe(closedAt);
    const op = await env.page(req);
    await op.goto(`/officer/cases/${caseNo}`);
    await expect(tid(op, 'closed-at'), `ขั้น ${step} closed-at`).toHaveAttribute('data-iso', closedAt);
    const d = await dashboard(exec, '2026-12', 'ALL');
    expect({ closed: d.closed, onTime: d.onTime }, `ขั้น ${step} dashboard`).toEqual({ closed, onTime });
    await ep.goto('/dashboard');
    await expect(tid(ep, 'kpi-closed'), `ขั้น ${step} kpi-closed`).toHaveText(String(closed));
  };

  await env.clock('2026-12-03T16:29:59+07:00');
  await expectStatus(await issue(reg2, cn(25)), 200, 'ขั้น 2 issue 000025');
  await after(2, cn(25), reg2, '2026-12-03T16:29:59+07:00', 1, 1);

  await env.clock('2026-12-03T16:30:00+07:00');
  const rj = await okJson(await reject(reg2, cn(26), 'xxxxxxxxxx'), 200, 'ขั้น 3 reject 000026');
  expect(rj.status).toBe('REJECTED');
  await after(3, cn(26), reg2, '2026-12-03T16:30:00+07:00', 2, 2);

  await env.clock('2026-12-03T16:30:01+07:00');
  await expectStatus(await issue(reg1, cn(23)), 200, 'ขั้น 4 issue 000023');
  await after(4, cn(23), reg1, '2026-12-03T16:30:01+07:00', 3, 2);

  expect((await dashboard(exec, '2026-12', 'ALL')).backlog, 'backlog 21 − 3').toBe(18);
  await ep.goto('/dashboard');
  await expect(tid(ep, 'kpi-backlog')).toHaveText('18');
});
