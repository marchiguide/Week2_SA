import {
  test, expect, tid, rowBy, ID, cn, okJson, expectStatus, newPaid, getCase, claim, ret, resubmit, LEVEL_TH,
} from '../helpers/api';
import { APIRequestContext, Page } from '@playwright/test';

test('TC-SLA-01 · กำหนดเสร็จตามตารางวันที่', async ({ env }) => {
  const rows = [
    { r: 'a', svc: 'SV-01', at: '2026-12-01T09:00:00+07:00', due: '2026-12-04T16:30:00+07:00', text: '4 ธ.ค. 2569 16:30' },
    { r: 'b', svc: 'SV-01', at: '2026-12-01T16:29:00+07:00', due: '2026-12-04T16:30:00+07:00', text: '4 ธ.ค. 2569 16:30' },
    { r: 'c', svc: 'SV-01', at: '2026-12-01T16:30:00+07:00', due: '2026-12-08T16:30:00+07:00', text: '8 ธ.ค. 2569 16:30' },
    { r: 'd', svc: 'SV-01', at: '2026-12-04T10:00:00+07:00', due: '2026-12-11T16:30:00+07:00', text: '11 ธ.ค. 2569 16:30' },
    { r: 'e', svc: 'SV-01', at: '2026-12-05T10:00:00+07:00', due: '2026-12-14T16:30:00+07:00', text: '14 ธ.ค. 2569 16:30' },
    { r: 'f', svc: 'SV-02', at: '2026-12-01T09:00:00+07:00', due: '2026-12-17T16:30:00+07:00', text: '17 ธ.ค. 2569 16:30' },
    { r: 'g', svc: 'SV-03', at: '2026-12-01T09:00:00+07:00', due: '2026-12-24T16:30:00+07:00', text: '24 ธ.ค. 2569 16:30' },
    { r: 'h', svc: 'SV-01', at: '2026-12-29T10:00:00+07:00', due: '2027-01-05T16:30:00+07:00', text: '5 ม.ค. 2570 16:30' },
    { r: 'i', svc: 'SV-01', at: '2026-12-31T23:59:00+07:00', due: '2027-01-07T16:30:00+07:00', text: '7 ม.ค. 2570 16:30' },
  ] as const;
  let first = true;
  for (const row of rows) {
    await test.step(`แถว ${row.r} ${row.svc} ชำระ ${row.at}`, async () => {
      if (!first) await env.reset();
      first = false;
      const p = await newPaid(env, { service: row.svc, area: 100, qty: 1, at: row.at });
      expect(p.caseNo, `แถว ${row.r} เลขคำขอ`).toBe('EG-2569-000031');
      const c = await getCase(p.req, p.caseNo);
      expect.soft(c.dueAt, `แถว ${row.r} dueAt`).toBe(row.due);
      const page = await env.page(p.req);
      await page.goto(`/citizen/cases/${p.caseNo}`);
      await expect.soft(tid(page, 'sla-due'), `แถว ${row.r} data-iso`).toHaveAttribute('data-iso', row.due);
      await expect.soft(tid(page, 'sla-due'), `แถว ${row.r} ข้อความ`).toHaveText(row.text);
    });
  }
});

async function citizenCase(page: Page, caseNo: string) {
  await page.goto(`/citizen/cases/${caseNo}`);
}

async function claimReturn(req: APIRequestContext, caseNo: string) {
  await expectStatus(await claim(req, caseNo), 200, `claim ${caseNo}`);
  const b = await okJson(await ret(req, caseNo, 'xxxxxxxxxx'), 200, `return ${caseNo}`);
  expect(b.status).toBe('NEED_FIX');
}

test('TC-SLA-02 · หยุดนับ SLA ระหว่างรอแก้ไข', async ({ env }) => {
  await test.step('ส่วน 1', async () => {
    const p = await newPaid(env, { at: '2026-12-01T09:00:00+07:00' });
    expect(p.caseNo).toBe('EG-2569-000031');
    expect((await getCase(p.req, p.caseNo)).dueAt).toBe('2026-12-04T16:30:00+07:00');
    await env.clock('2026-12-02T11:00:00+07:00');
    const reg1 = await env.loginS('off.reg1');
    await claimReturn(reg1, p.caseNo);
    const page = await env.page(p.req);
    await citizenCase(page, p.caseNo);
    await expect(tid(page, 'case-status')).toHaveText('รอแก้ไขเอกสาร');
    await expect(tid(page, 'sla-level')).toHaveText('หยุดนับ');
    await expect(tid(page, 'sla-level')).toHaveAttribute('data-level', 'paused');
    await expect(tid(page, 'fix-deadline')).toHaveAttribute('data-iso', '2026-12-09T11:00:00+07:00');
    await env.clock('2026-12-03T10:00:00+07:00');
    await citizenCase(page, p.caseNo);
    await tid(page, 'submit-fix-btn').click();
    await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
    const c = await getCase(p.req, p.caseNo);
    expect(c.dueAt, 'หยุดนับ 1 วันทำการ (พฤ.3)').toBe('2026-12-08T16:30:00+07:00');
    await citizenCase(page, p.caseNo);
    await expect(tid(page, 'sla-due')).toHaveText('8 ธ.ค. 2569 16:30');
    await expect(tid(page, 'sla-level')).toHaveText('ปกติ');
    const op = await env.page(reg1);
    await op.goto(`/officer/cases/${p.caseNo}`);
    await expect(tid(op, 'case-owner')).toHaveText('off.reg1');
  });

  await test.step('ส่วน 2 seed 000017 ส่งแก้ 1 ธ.ค. 09:00', async () => {
    await env.reset();
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(somchai);
    await citizenCase(page, cn(17));
    await expect(tid(page, 'sla-level')).toHaveText('หยุดนับ');
    await expect(tid(page, 'sla-due')).toHaveAttribute('data-iso', '2026-11-27T16:30:00+07:00');
    await tid(page, 'submit-fix-btn').click();
    await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
    const c = await getCase(somchai, cn(17));
    expect(c.dueAt, 'หยุดนับ 2 วันทำการ (30 พ.ย., 1 ธ.ค.)').toBe('2026-12-01T16:30:00+07:00');
    expect(c.slaLevel).toBe('near');
    expect(c.owner).toBe('off.reg1');
    await citizenCase(page, cn(17));
    await expect(tid(page, 'sla-level')).toHaveText('ใกล้ครบกำหนด');
  });

  await test.step('ส่วน 3 ส่งแก้ 000017 ที่ 4 ธ.ค. 10:00', async () => {
    await env.reset();
    await env.clock('2026-12-04T10:00:00+07:00');
    const somchai = await env.loginC(ID.somchai);
    const b = await okJson(await resubmit(somchai, cn(17)), 200, 'resubmit 000017');
    expect(b.status).toBe('IN_REVIEW');
    const c = await getCase(somchai, cn(17));
    expect(c.dueAt, 'หยุดนับ 5 วันทำการ').toBe('2026-12-04T16:30:00+07:00');
    expect(c.slaLevel).toBe('near');
  });

  await test.step('ส่วน 4 ตีกลับและส่งแก้วันเดียวกัน', async () => {
    await env.reset();
    const p = await newPaid(env, { at: '2026-12-01T09:00:00+07:00' });
    await env.clock('2026-12-02T09:00:00+07:00');
    await claimReturn(await env.loginS('off.reg1'), p.caseNo);
    await env.clock('2026-12-02T15:00:00+07:00');
    await expectStatus(await resubmit(p.req, p.caseNo), 200, 'resubmit');
    expect((await getCase(p.req, p.caseNo)).dueAt, 'หยุด 0 วัน').toBe('2026-12-04T16:30:00+07:00');
  });

  await test.step('ส่วน 5 คร่อมสุดสัปดาห์/วันหยุด ส่งแก้หลัง 16:30', async () => {
    await env.reset();
    const p = await newPaid(env, { at: '2026-12-01T09:00:00+07:00' });
    await env.clock('2026-12-04T10:00:00+07:00');
    await claimReturn(await env.loginS('off.reg1'), p.caseNo);
    await env.clock('2026-12-08T17:00:00+07:00');
    await expectStatus(await resubmit(p.req, p.caseNo), 200, 'resubmit 8 ธ.ค. 17:00');
    const c = await getCase(p.req, p.caseNo);
    expect(c.dueAt, 'หยุดนับ 1 วันทำการ (อ.8)').toBe('2026-12-08T16:30:00+07:00');
    expect(c.slaLevel).toBe('overdue');
    const page = await env.page(p.req);
    await citizenCase(page, p.caseNo);
    await expect(tid(page, 'sla-level')).toHaveText('เกินกำหนด');
  });
});

test('TC-SLA-03 · ระดับเตือน ปกติ / ใกล้ครบกำหนด / เกินกำหนด', async ({ env }) => {
  const check = async (req: APIRequestContext, page: Page, url: string, caseNo: string, at: string, level: string) => {
    await env.clock(at);
    await page.goto(url);
    await expect.soft(tid(page, 'sla-level'), `${caseNo} @ ${at}`).toHaveText(LEVEL_TH[level]);
    await expect.soft(tid(page, 'sla-level'), `${caseNo} @ ${at}`).toHaveAttribute('data-level', level);
    expect.soft((await getCase(req, caseNo)).slaLevel, `API slaLevel ${caseNo} @ ${at}`).toBe(level);
  };

  await test.step('ส่วน A คำขอใหม่ กำหนด ศ.4 ธ.ค. 16:30', async () => {
    const p = await newPaid(env, { at: '2026-12-01T09:00:00+07:00' });
    const page = await env.page(p.req);
    const url = `/citizen/cases/${p.caseNo}`;
    for (const [at, lv] of [
      ['2026-12-01T09:00:00+07:00', 'normal'],
      ['2026-12-02T09:00:00+07:00', 'normal'],
      ['2026-12-03T09:00:00+07:00', 'near'],
      ['2026-12-04T16:30:00+07:00', 'near'],
      ['2026-12-04T16:30:01+07:00', 'overdue'],
      ['2026-12-04T16:31:00+07:00', 'overdue'],
      ['2026-12-05T10:00:00+07:00', 'overdue'],
    ]) await check(p.req, page, url, p.caseNo, at, lv);
  });

  await test.step('ส่วน B seed 000016 กำหนด อ.8 ธ.ค.', async () => {
    await env.reset();
    const reg2 = await env.loginS('off.reg2');
    const page = await env.page(reg2);
    const url = `/officer/cases/${cn(16)}`;
    for (const [at, lv] of [
      ['2026-12-03T09:00:00+07:00', 'normal'],
      ['2026-12-04T09:00:00+07:00', 'near'],
      ['2026-12-08T16:30:00+07:00', 'near'],
      ['2026-12-08T16:31:00+07:00', 'overdue'],
    ]) await check(reg2, page, url, cn(16), at, lv);
  });

  await test.step('ส่วน C seed ที่ 09:00', async () => {
    await env.reset();
    const reg1 = await env.loginS('off.reg1');
    const page = await env.page(reg1);
    await page.goto('/officer/queue');
    for (const [n, lv] of [[20, 'overdue'], [22, 'near'], [24, 'near'], [25, 'normal']] as const) {
      const row = rowBy(page, 'queue-row', 'data-case-no', cn(n));
      await expect.soft(tid(row, 'row-sla-level'), `คิว ${cn(n)}`).toHaveText(LEVEL_TH[lv]);
      await expect.soft(row, `คิว ${cn(n)}`).toHaveAttribute('data-sla-level', lv);
    }
    const cp = await env.page(reg1);
    for (const [n, lv] of [[20, 'overdue'], [22, 'near'], [24, 'near'], [25, 'normal'], [17, 'paused']] as const) {
      await cp.goto(`/officer/cases/${cn(n)}`);
      await expect.soft(tid(cp, 'sla-level'), `หน้าเคส ${cn(n)}`).toHaveText(LEVEL_TH[lv]);
      await expect.soft(tid(cp, 'sla-level'), `หน้าเคส ${cn(n)}`).toHaveAttribute('data-level', lv);
    }
    const somying = await env.loginC(ID.somying);
    const yp = await env.page(somying);
    await yp.goto(`/citizen/cases/${cn(1)}`);
    await expect.soft(tid(yp, 'sla-level'), '000001 COMPLETED').toHaveText('ปิดแล้ว');
    await expect.soft(tid(yp, 'sla-level')).toHaveAttribute('data-level', 'closed');
    await check(reg1, cp, `/officer/cases/${cn(22)}`, cn(22), '2026-12-01T16:30:00+07:00', 'near');
    await check(reg1, cp, `/officer/cases/${cn(22)}`, cn(22), '2026-12-01T16:31:00+07:00', 'overdue');
  });
});
