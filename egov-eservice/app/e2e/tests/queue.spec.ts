import { Page } from '@playwright/test';
import {
  test, expect, tid, rowBy, ID, cn, okJson, expectStatus, expectApiError, expectAttrOrder, attrList, textList,
  claim, approve, ret, getCase, queueItems, auditApi, workloadOf, submitReason,
} from '../helpers/api';

const ORDER_REG = [20, 22, 24, 23, 25, 26, 13, 15, 27, 28, 29, 30, 16, 18, 19, 12, 21].map(cn);
const ORDER_HEAD = [20, 22, 24, 10, 23, 25, 26, 13, 15, 27, 28, 29, 30, 16, 18, 19, 12, 21].map(cn);

async function setFilter(page: Page, v: string) {
  await tid(page, 'queue-filter').selectOption(v);
}

test('TC-QUEUE-01 · ลำดับคิวและขอบเขตแผนก', async ({ env }) => {
  const reg1 = await env.loginS('off.reg1');
  const page = await env.page(reg1);
  await page.goto('/officer/queue');
  await expect(tid(page, 'queue-filter')).toHaveValue('all');
  await expect(tid(page, 'queue-row')).toHaveCount(17);
  await expectAttrOrder(tid(page, 'queue-row'), 'data-case-no', ORDER_REG, 'off.reg1 all');
  expect((await queueItems(reg1, 'all')).map((i) => i.caseNo), 'API ลำดับคิว').toEqual(ORDER_REG);
  const levels = await textList(tid(page, 'row-sla-level'));
  expect(levels.slice(0, 3), '3 แถวแรก row-sla-level').toEqual(['เกินกำหนด', 'ใกล้ครบกำหนด', 'ใกล้ครบกำหนด']);
  for (const m of await textList(tid(page, 'row-id-masked'))) expect(m).toMatch(/^X-XXXX-XXXXX-\d{2}-\d$/);
  await expect(tid(page, 'claim-btn'), 'claim-btn 4 ปุ่ม').toHaveCount(4);
  for (const n of [24, 28, 29, 30]) await expect(tid(rowBy(page, 'queue-row', 'data-case-no', cn(n)), 'claim-btn')).toHaveCount(1);
  for (const n of [19, 20, 25]) await expect(tid(rowBy(page, 'queue-row', 'data-case-no', cn(n)), 'claim-btn'), `แถว ${cn(n)} ไม่มี claim-btn`).toHaveCount(0);

  await setFilter(page, 'unclaimed');
  await expectAttrOrder(tid(page, 'queue-row'), 'data-case-no', [24, 28, 29, 30].map(cn), 'unclaimed');
  await setFilter(page, 'mine');
  await expectAttrOrder(tid(page, 'queue-row'), 'data-case-no', [20, 22, 23].map(cn), 'mine off.reg1');
  await expect(tid(page, 'workload-count')).toHaveText('3');

  const p2 = await env.page(await env.loginS('off.reg2'));
  await p2.goto('/officer/queue');
  await setFilter(p2, 'mine');
  await expectAttrOrder(tid(p2, 'queue-row'), 'data-case-no', [25, 26, 13, 15, 27, 16, 18, 12, 21].map(cn), 'mine off.reg2');
  await expect(tid(p2, 'workload-count')).toHaveText('9');

  const pw = await env.page(await env.loginS('off.works1'));
  await pw.goto('/officer/queue');
  await expectAttrOrder(tid(pw, 'queue-row'), 'data-case-no', [cn(10)], 'off.works1');

  const ph = await env.page(await env.loginS('head1'));
  await ph.goto('/officer/queue');
  await expectAttrOrder(tid(ph, 'queue-row'), 'data-case-no', ORDER_HEAD, 'head1 (ทะเบียน 17 + โยธา 1)');
  await expect(tid(ph, 'claim-btn'), 'หัวหน้าไม่มี claim-btn').toHaveCount(0);
  const all = await attrList(tid(ph, 'queue-row'), 'data-case-no');
  for (const n of [17, 11, 14, 1, 9]) expect(all, `${cn(n)} ต้องไม่อยู่ในคิว`).not.toContain(cn(n));
});

test('TC-QUEUE-02 · รับเรื่องซ้อน (พร้อมกันและต่อกัน)', async ({ env }) => {
  const claimRows = async (caseNo: string) => {
    const audit = await env.loginS('audit1');
    const a = await auditApi(audit, { event: 'CLAIM' });
    return a.items.filter((i) => i.caseNo === caseNo).length;
  };

  await test.step('ส่วน 1 พร้อมกัน (UI)', async () => {
    const reg1 = await env.loginS('off.reg1');
    const reg2 = await env.loginS('off.reg2');
    const pa = await env.page(reg1);
    const pb = await env.page(reg2);
    await pa.goto('/officer/queue');
    await pb.goto('/officer/queue');
    const ba = tid(rowBy(pa, 'queue-row', 'data-case-no', cn(28)), 'claim-btn');
    const bb = tid(rowBy(pb, 'queue-row', 'data-case-no', cn(28)), 'claim-btn');
    await expect(ba).toBeVisible();
    await expect(bb).toBeVisible();
    // รอ response จริงของทั้งสองหน้า แล้วตรวจ HTTP ก่อน (ล้มเป็น "ค่าต่าง" ไม่ใช่ "หา action-error ไม่เจอ" · BUGS §3 ข้อ 4)
    const isClaim = (r: { url(): string; request(): { method(): string } }) =>
      r.request().method() === 'POST' && r.url().endsWith(`/api/officer/cases/${cn(28)}/claim`);
    const [ra, rb] = await Promise.all([
      pa.waitForResponse(isClaim),
      pb.waitForResponse(isClaim),
      ba.click(),
      bb.click(),
    ]);
    const uiStatuses = [ra.status(), rb.status()].sort();
    expect(uiStatuses, `claim พร้อมกัน 2 หน้า: ต้อง 200 หนึ่งครั้ง + 409 หนึ่งครั้ง (ได้จริง ${uiStatuses.join(',')})`).toEqual([200, 409]);
    const c = await getCase(reg1, cn(28));
    expect(['off.reg1', 'off.reg2'], `owner=${c.owner}`).toContain(c.owner);
    expect(c.status).toBe('IN_REVIEW');
    const [winPage, losePage] = c.owner === 'off.reg1' ? [pa, pb] : [pb, pa];
    await expect(tid(losePage, 'action-error')).toHaveText('มีเจ้าหน้าที่รับเรื่องนี้แล้ว');
    await winPage.goto('/officer/queue');
    await expect(rowBy(winPage, 'queue-row', 'data-case-no', cn(28))).toHaveAttribute('data-owner', c.owner);
    expect(await claimRows(cn(28)), 'Audit CLAIM ของ 000028').toBe(1);
  });

  await test.step('ส่วน 2 พร้อมกัน 10 ครั้ง (API · RESET)', async () => {
    await env.reset();
    const reg1 = await env.loginS('off.reg1');
    const reg2 = await env.loginS('off.reg2');
    const calls = Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? reg1 : reg2));
    const res = await Promise.all(calls.map((r) => claim(r, cn(29))));
    const statuses = res.map((r) => r.status());
    expect(statuses.filter((s) => s === 200).length, `ต้อง 200 ครั้งเดียว: ${statuses.join(',')}`).toBe(1);
    expect(statuses.filter((s) => s === 409).length, `ที่เหลือ 409: ${statuses.join(',')}`).toBe(9);
    for (const r of res) if (r.status() === 409) expect((await r.json()).code).toBe('ALREADY_CLAIMED');
    const winner = (await res[statuses.indexOf(200)].json()).owner;
    const c = await getCase(reg1, cn(29));
    expect(c.owner, 'owner = ผู้ชนะคนเดียว').toBe(winner);
    expect(await claimRows(cn(29)), 'Audit CLAIM ของ 000029').toBe(1);
  });

  await test.step('ส่วน 3 ต่อกัน (RESET)', async () => {
    await env.reset();
    const reg1 = await env.loginS('off.reg1');
    const reg2 = await env.loginS('off.reg2');
    const b = await okJson(await claim(reg1, cn(29)), 200, 'off.reg1 claim 000029');
    expect(b.owner).toBe('off.reg1');
    await expectApiError(await claim(reg2, cn(29)), 409, 'ALREADY_CLAIMED', 'off.reg2 claim ต่อ', 'มีเจ้าหน้าที่รับเรื่องนี้แล้ว');
    expect((await getCase(reg1, cn(29))).owner, 'owner ยังเป็น off.reg1').toBe('off.reg1');
    const p2 = await env.page(reg2);
    await expect(await workloadOf(p2)).toHaveText('9');
    await expectApiError(await claim(reg1, cn(29)), 409, 'ALREADY_CLAIMED', 'off.reg1 claim ซ้ำเอง');
    expect(await claimRows(cn(29)), 'Audit CLAIM ของ 000029').toBe(1);
  });
});

test('TC-QUEUE-03 · งานในมือสูงสุด 10', async ({ env }) => {
  const LIMIT = 'รับงานได้สูงสุด 10 เรื่อง';
  let reg2 = await env.loginS('off.reg2');
  let page = await env.page(reg2);
  await expect(await workloadOf(page), 'ขั้น 1').toHaveText('9');
  await tid(rowBy(page, 'queue-row', 'data-case-no', cn(28)), 'claim-btn').click();
  await expect(await workloadOf(page), 'ขั้น 2 รับครั้งที่ 10').toHaveText('10');
  await tid(rowBy(page, 'queue-row', 'data-case-no', cn(29)), 'claim-btn').click();
  await expect(tid(page, 'action-error'), 'ขั้น 3 รับครั้งที่ 11').toHaveText(LIMIT);
  await expectApiError(await claim(reg2, cn(29)), 409, 'WORKLOAD_LIMIT', 'ขั้น 3 API', LIMIT);
  const c29 = await getCase(reg2, cn(29));
  expect(c29.status).toBe('SUBMITTED');
  expect(c29.owner ?? null, '000029 ยังไม่มีผู้รับ').toBeFalsy();
  await expect(await workloadOf(page)).toHaveText('10');

  await page.goto(`/officer/cases/${cn(25)}`);
  await tid(page, 'approve-btn').click();
  await expect(tid(page, 'case-status')).toHaveText('อนุมัติ');
  await expect(await workloadOf(page), 'ขั้น 4 APPROVED ไม่นับ').toHaveText('9');
  await tid(rowBy(page, 'queue-row', 'data-case-no', cn(29)), 'claim-btn').click();
  await expect(await workloadOf(page), 'ขั้น 5').toHaveText('10');
  const reg1 = await env.loginS('off.reg1');
  await expectStatus(await claim(reg1, cn(30)), 200, 'ขั้น 6 off.reg1 claim 000030');

  await env.reset();
  reg2 = await env.loginS('off.reg2');
  page = await env.page(reg2);
  await page.goto(`/officer/cases/${cn(25)}`);
  await submitReason(page, 'return-btn', 'return-reason', 'return-submit', 'xxxxxxxxxx');
  await expect(tid(page, 'case-status'), 'ขั้น 7').toHaveText('รอแก้ไขเอกสาร');
  await expect(await workloadOf(page), 'ขั้น 7 NEED_FIX ไม่นับ').toHaveText('8');
  await expectStatus(await claim(reg2, cn(28)), 200, 'ขั้น 8 claim 000028');
  await expectStatus(await claim(reg2, cn(29)), 200, 'ขั้น 8 claim 000029');
  await expect(await workloadOf(page), 'ขั้น 8').toHaveText('10');

  const somying = await env.loginC(ID.somying);
  const cp = await env.page(somying);
  await cp.goto(`/citizen/cases/${cn(25)}`);
  await tid(cp, 'submit-fix-btn').click();
  await expect(tid(cp, 'case-status'), 'ขั้น 9').toHaveText('กำลังตรวจสอบ');
  await expect(tid(cp, 'action-error')).toBeHidden();
  expect((await getCase(reg2, cn(25))).owner, 'ผู้ถือยัง off.reg2').toBe('off.reg2');
  await expect(await workloadOf(page), 'ขั้น 9 ส่งแก้คืนผู้ถือเดิมแม้เกิน 10').toHaveText('11');
  await expectApiError(await claim(reg2, cn(30)), 409, 'WORKLOAD_LIMIT', 'ขั้น 10', LIMIT);
  await expect(await workloadOf(page)).toHaveText('11');
  void approve; void ret;
});
