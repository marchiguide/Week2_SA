import { Page } from '@playwright/test';
import {
  test, expect, tid, rowBy, ID, cn, T0, okJson, expectStatus, expectApiError, expectAttrOrder, expectPath, attrList,
  claim, ret, forward, approve, reject, issue, getCase, resubmit, dashboard, workloadOf, submitReason, pdfText, Env,
} from '../helpers/api';

async function verifySigner(env: Env, code: string, signer: string) {
  const vp = await env.page();
  await vp.goto(`/verify/${code}`);
  await expect(tid(vp, 'verify-result')).toHaveText('เอกสารถูกต้อง');
  await expect(tid(vp, 'verify-signer')).toHaveText(signer);
}

async function status(page: Page, th: string, code: string) {
  await expect(tid(page, 'case-status')).toHaveText(th);
  await expect(tid(page, 'case-status')).toHaveAttribute('data-status', code);
}

test('TC-WORKFLOW-01 · SV-01 อนุมัติ + ออกเอกสาร', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const page = await env.page(reg2);
  await page.goto(`/officer/cases/${cn(25)}`);
  await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
  await expect(tid(page, 'approve-btn')).toHaveCount(1);
  await expect(tid(page, 'return-btn')).toHaveCount(1);
  await expect(tid(page, 'reject-btn')).toHaveCount(1);
  await expect(tid(page, 'forward-btn'), 'SV-01 ไม่มีส่งต่อ').toHaveCount(0);
  await expect(tid(page, 'issue-btn')).toHaveCount(0);
  await expect(tid(page, 'case-fee')).toHaveText('฿60');

  const reg1 = await env.loginS('off.reg1');
  await expectApiError(await approve(reg1, cn(26)), 403, 'FORBIDDEN', 'ขั้น 2 off.reg1 อนุมัติ 000026 ที่ไม่ได้ถือ');

  await tid(page, 'approve-btn').click();
  await status(page, 'อนุมัติ', 'APPROVED');
  await expect(tid(page, 'issue-btn')).toHaveCount(1);
  await expect(tid(page, 'approve-btn')).toHaveCount(0);
  await tid(page, 'issue-btn').click();
  await status(page, 'เสร็จสิ้น', 'COMPLETED');
  await expect(tid(page, 'doc-no')).toHaveText('DOC-2569-000002');
  await expect(tid(page, 'verify-code')).toHaveText(/^[A-Z0-9]{8}$/);
  await expect(tid(page, 'closed-at')).toHaveAttribute('data-iso', T0);
  await expect(tid(page, 'sla-level')).toHaveText('ปิดแล้ว');

  const somying = await env.loginC(ID.somying);
  const cp = await env.page(somying);
  await cp.goto(`/citizen/cases/${cn(25)}`);
  await expect(tid(cp, 'case-status')).toHaveText('เสร็จสิ้น');
  await expect(tid(cp, 'download-doc-btn')).toHaveCount(1);
  const href = (await tid(cp, 'download-doc-btn').getAttribute('href')) || '/api/documents/DOC-2569-000002/pdf';
  const res = await cp.request.get(href);
  await expectStatus(res, 200, `ดาวน์โหลด ${href}`);
  expect(res.headers()['content-type']).toContain('application/pdf');
  expect(res.headers()['content-disposition']).toContain('DOC-2569-000002.pdf');
  expect(pdfText(await res.body()), 'PDF มีบรรทัด ASCII').toContain('docNo=DOC-2569-000002 caseNo=EG-2569-000025');

  const exec = await env.loginS('exec1');
  const d = await dashboard(exec, '2026-12', 'ALL');
  expect({ closed: d.closed, onTime: d.onTime, received: d.received, backlog: d.backlog }).toEqual({ closed: 1, onTime: 1, received: 3, backlog: 20 });
});

test('TC-WORKFLOW-02 · SV-02 ผ่านหัวหน้า', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const page = await env.page(reg2);
  await page.goto(`/officer/cases/${cn(13)}`);
  await expect(tid(page, 'approve-btn')).toHaveCount(0);
  await expect(tid(page, 'forward-btn')).toHaveCount(1);
  await expect(tid(page, 'forward-btn')).toHaveText('ผ่าน/ส่งต่อ');
  await expect(tid(page, 'forward-target'), 'ไม่มีช่องเลือกปลายทาง').toHaveCount(0);
  await tid(page, 'forward-btn').click();
  await status(page, 'รออนุมัติ', 'PENDING_APPROVAL');
  await expect(await workloadOf(page)).toHaveText('8');
  await expect(rowBy(page, 'queue-row', 'data-case-no', cn(13))).toHaveCount(0);

  const head = await env.loginS('head1');
  const hp = await env.page(head);
  await hp.goto('/head/approvals');
  await expectAttrOrder(tid(hp, 'approval-row'), 'data-case-no', [13, 14, 11].map(cn), 'approval-row');
  await tid(rowBy(hp, 'approval-row', 'data-case-no', cn(13)), 'approval-open').click();
  await expectPath(hp, `/officer/cases/${cn(13)}`);
  await expect(tid(hp, 'approve-btn')).toHaveCount(1);
  await expect(tid(hp, 'reject-btn')).toHaveCount(1);
  await expect(tid(hp, 'issue-btn')).toHaveCount(0);
  await tid(hp, 'approve-btn').click();
  await status(hp, 'อนุมัติ', 'APPROVED');
  await expect(tid(hp, 'issue-btn'), 'หัวหน้าไม่มี issue-btn (A-27)').toHaveCount(0);

  const reg1 = await env.loginS('off.reg1');
  const p1 = await env.page(reg1);
  await p1.goto(`/officer/cases/${cn(13)}`);
  await expect(tid(p1, 'issue-btn')).toHaveCount(0);
  await expectApiError(await issue(reg1, cn(13)), 403, 'FORBIDDEN', 'off.reg1 issue 000013');

  await page.goto(`/officer/cases/${cn(13)}`);
  await tid(page, 'issue-btn').click();
  await expect(tid(page, 'case-status')).toHaveText('เสร็จสิ้น');
  await expect(tid(page, 'doc-no')).toHaveText('DOC-2569-000002');
  await verifySigner(env, (await tid(page, 'verify-code').textContent())!.trim(), 'หัวหน้าฝ่าย');

  await test.step('ขั้น 8 RESET · off.reg1 ออกเอกสาร 000019', async () => {
    await env.reset();
    const r1 = await env.loginS('off.reg1');
    const pp = await env.page(r1);
    await pp.goto(`/officer/cases/${cn(19)}`);
    await tid(pp, 'issue-btn').click();
    await status(pp, 'เสร็จสิ้น', 'COMPLETED');
    await expect(tid(pp, 'doc-no')).toHaveText('DOC-2569-000002');
    await verifySigner(env, (await tid(pp, 'verify-code').textContent())!.trim(), 'หัวหน้าฝ่าย');
  });
});

test('TC-WORKFLOW-03 · SV-03 สามขั้นตอน', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const page = await env.page(reg2);
  const url = `/officer/cases/${cn(12)}`;
  await page.goto(url);
  await expect(tid(page, 'case-step')).toHaveText('ขั้นตอน 1/3 · ฝ่ายทะเบียน');
  await expect(tid(page, 'case-fee')).toHaveText('฿1,010');
  await expect(tid(page, 'forward-btn')).toHaveCount(1);
  await tid(page, 'forward-btn').click();
  await expect(tid(page, 'case-step')).toHaveText('ขั้นตอน 2/3 · ฝ่ายโยธา');
  await status(page, 'กำลังตรวจสอบ', 'IN_REVIEW');
  await expect(tid(page, 'case-owner')).toHaveText('ยังไม่มีผู้รับ');
  await expect(await workloadOf(page)).toHaveText('8');
  await expect(rowBy(page, 'queue-row', 'data-case-no', cn(12))).toHaveCount(0);
  await expect(tid(page, 'queue-row')).toHaveCount(16);

  const works = await env.loginS('off.works1');
  const wp = await env.page(works);
  await wp.goto('/officer/queue');
  await expectAttrOrder(tid(wp, 'queue-row'), 'data-case-no', [cn(10), cn(12)], 'คิวโยธา');
  await expect(tid(wp, 'claim-btn')).toHaveCount(2);

  const reg1 = await env.loginS('off.reg1');
  await expectApiError(await claim(reg1, cn(12)), 403, 'FORBIDDEN', 'off.reg1 claim ข้ามแผนก');

  await tid(rowBy(wp, 'queue-row', 'data-case-no', cn(12)), 'claim-btn').click();
  await expect.poll(async () => (await getCase(works, cn(12))).owner).toBe('off.works1');
  await wp.goto(url);
  await expect(tid(wp, 'case-owner')).toHaveText('off.works1');
  await tid(wp, 'forward-btn').click();
  await status(wp, 'รออนุมัติ', 'PENDING_APPROVAL');
  await expect(tid(wp, 'case-step')).toHaveText('ขั้นตอน 3/3 · หัวหน้าฝ่าย');

  const head = await env.loginS('head1');
  const hp = await env.page(head);
  await hp.goto('/head/approvals');
  await expect(tid(hp, 'approval-row')).toHaveCount(3);
  await tid(rowBy(hp, 'approval-row', 'data-case-no', cn(12)), 'approval-open').click();
  await tid(hp, 'approve-btn').click();
  await status(hp, 'อนุมัติ', 'APPROVED');

  await wp.goto(url);
  await expect(tid(wp, 'issue-btn'), 'off.works1 ไม่ใช่ผู้ออกเอกสาร').toHaveCount(0);
  await page.goto(url);
  await expect(tid(page, 'issue-btn')).toHaveCount(1);
  await tid(page, 'issue-btn').click();
  await expect(tid(page, 'case-status')).toHaveText('เสร็จสิ้น');
  await verifySigner(env, (await tid(page, 'verify-code').textContent())!.trim(), 'หัวหน้าฝ่าย');
});

test('TC-WORKFLOW-04 · ตีกลับสูงสุด 2 ครั้ง และผลหลังครบ', async ({ env }) => {
  await test.step('ส่วน A SV-01 000020', async () => {
    const reg1 = await env.loginS('off.reg1');
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(reg1);
    const url = `/officer/cases/${cn(20)}`;
    await page.goto(url);
    await expect(tid(page, 'return-count')).toHaveText('0');
    await submitReason(page, 'return-btn', 'return-reason', 'return-submit', 'xxxxxxxxxx');
    await expect(tid(page, 'case-status')).toHaveText('รอแก้ไขเอกสาร');
    await expect(tid(page, 'return-count')).toHaveText('1');
    const cp = await env.page(somchai);
    await cp.goto(`/citizen/cases/${cn(20)}`);
    await tid(cp, 'submit-fix-btn').click();
    await expect(tid(cp, 'case-status')).toHaveText('กำลังตรวจสอบ');
    expect((await getCase(reg1, cn(20))).owner, 'ผู้ถือเดิม').toBe('off.reg1');
    await page.goto(url);
    await submitReason(page, 'return-btn', 'return-reason', 'return-submit', 'xxxxxxxxxx');
    await expect(tid(page, 'case-status')).toHaveText('รอแก้ไขเอกสาร');
    await expect(tid(page, 'return-count')).toHaveText('2');
    await expectStatus(await resubmit(somchai, cn(20)), 200, 'ส่งแก้ครั้งที่ 2');
    await page.goto(url);
    await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
    await expect(tid(page, 'return-btn'), 'ครบ 2 ครั้ง → ไม่ render').toHaveCount(0);
    await expectApiError(await ret(reg1, cn(20), 'xxxxxxxxxx'), 409, 'RETURN_LIMIT', 'ตีกลับครั้งที่ 3', 'ตีกลับได้สูงสุด 2 ครั้ง');
    const c = await getCase(reg1, cn(20));
    expect(c.status).toBe('IN_REVIEW');
    expect(c.returnCount).toBe(2);
    await page.goto(url);
    await expect(tid(page, 'return-count')).toHaveText('2');
    await expect(tid(page, 'approve-btn')).toHaveCount(1);
    await expect(tid(page, 'reject-btn')).toHaveCount(1);
  });

  await test.step('ส่วน B seed 000023 (RESET)', async () => {
    await env.reset();
    const reg1 = await env.loginS('off.reg1');
    const page = await env.page(reg1);
    await page.goto(`/officer/cases/${cn(23)}`);
    await expect(tid(page, 'return-count')).toHaveText('2');
    await expect(tid(page, 'return-btn')).toHaveCount(0);
    await expectApiError(await ret(reg1, cn(23), 'xxxxxxxxxx'), 409, 'RETURN_LIMIT', 'return 000023');
    expect((await getCase(reg1, cn(23))).status).toBe('IN_REVIEW');
    await expect(tid(page, 'approve-btn')).toHaveCount(1);
    await expect(tid(page, 'reject-btn')).toHaveCount(1);
  });

  await test.step('ส่วน C SV-02 000013 (RESET)', async () => {
    await env.reset();
    const reg2 = await env.loginS('off.reg2');
    const somchai = await env.loginC(ID.somchai);
    for (let i = 1; i <= 2; i++) {
      await expectStatus(await ret(reg2, cn(13), 'xxxxxxxxxx'), 200, `ตีกลับครั้งที่ ${i}`);
      await expectStatus(await resubmit(somchai, cn(13)), 200, `ส่งแก้ครั้งที่ ${i}`);
    }
    const page = await env.page(reg2);
    await page.goto(`/officer/cases/${cn(13)}`);
    await expect(tid(page, 'return-btn')).toHaveCount(0);
    await expect(tid(page, 'approve-btn')).toHaveCount(0);
    await expect(tid(page, 'reject-btn'), 'เจ้าหน้าที่ SV-02 ไม่มีปุ่มไม่อนุมัติ').toHaveCount(0);
    await expect(tid(page, 'forward-btn')).toHaveCount(1);
    await expectApiError(await reject(reg2, cn(13), 'xxxxxxxxxx'), 403, 'FORBIDDEN', 'off.reg2 reject SV-02');
    await tid(page, 'forward-note').fill('ส่งต่อให้หัวหน้าพิจารณา');
    await tid(page, 'forward-btn').click();
    await expect(tid(page, 'case-status')).toHaveText('รออนุมัติ');

    const ap = await env.page(await env.loginS('audit1'));
    await ap.goto('/audit');
    await tid(ap, 'audit-filter-event').selectOption('FORWARD');
    await tid(ap, 'audit-apply-btn').click();
    await expect(tid(rowBy(ap, 'audit-row', 'data-case-no', cn(13)), 'audit-detail')).toContainText('ส่งต่อให้หัวหน้าพิจารณา');

    const hp = await env.page(await env.loginS('head1'));
    await hp.goto(`/officer/cases/${cn(13)}`);
    await expect(tid(hp, 'reject-btn')).toHaveCount(1);
    await expect(tid(hp, 'approve-btn')).toHaveCount(1);
  });
});

test('TC-WORKFLOW-05 · เหตุผล ≥ 10 ตัวอักษร (ตีกลับ / ไม่อนุมัติ)', async ({ env }) => {
  const SHORT = 'กรุณากรอกเหตุผลอย่างน้อย 10 ตัวอักษร';
  const NINE = 'xxxxxxxxx';
  const SPACES = ' '.repeat(10);
  const TEN = 'xxxxxxxxxx';

  await test.step('ส่วน A ตีกลับ 000020', async () => {
    const reg1 = await env.loginS('off.reg1');
    const page = await env.page(reg1);
    await page.goto(`/officer/cases/${cn(20)}`);
    for (const r of [NINE, SPACES]) {
      await submitReason(page, 'return-btn', 'return-reason', 'return-submit', r);
      await expect(tid(page, 'return-reason-error'), `เหตุผล "${r}"`).toHaveText(SHORT);
      await expectApiError(await ret(reg1, cn(20), r), 400, 'REASON_TOO_SHORT', `API return "${r}"`, SHORT);
      await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
    }
    await submitReason(page, 'return-btn', 'return-reason', 'return-submit', TEN);
    await expect(tid(page, 'case-status')).toHaveText('รอแก้ไขเอกสาร');
    const cp = await env.page(await env.loginC(ID.somchai));
    await cp.goto(`/citizen/cases/${cn(20)}`);
    await expect(tid(cp, 'return-reason-display')).toHaveText(TEN);
  });

  await test.step('ส่วน B ไม่อนุมัติ SV-01 000026 (RESET)', async () => {
    await env.reset();
    const reg2 = await env.loginS('off.reg2');
    const page = await env.page(reg2);
    await page.goto(`/officer/cases/${cn(26)}`);
    await submitReason(page, 'reject-btn', 'reject-reason', 'reject-submit', NINE);
    await expect(tid(page, 'reject-reason-error')).toHaveText(SHORT);
    await expectApiError(await reject(reg2, cn(26), NINE), 400, 'REASON_TOO_SHORT', 'API reject 9 ตัว');
    await submitReason(page, 'reject-btn', 'reject-reason', 'reject-submit', TEN);
    await status(page, 'ไม่อนุมัติ', 'REJECTED');
    await expect(tid(page, 'closed-at')).toHaveAttribute('data-iso', T0);
    await expect(tid(page, 'sla-level')).toHaveText('ปิดแล้ว');
    const cp = await env.page(await env.loginC(ID.somchai));
    await cp.goto(`/citizen/cases/${cn(26)}`);
    await expect(tid(cp, 'no-refund-note')).toHaveText('ค่าธรรมเนียมที่ชำระแล้วไม่คืน');
    const d = await dashboard(await env.loginS('exec1'), '2026-12', 'ALL');
    expect({ closed: d.closed, onTime: d.onTime }, 'REJECTED นับเป็นปิดงานและทัน').toEqual({ closed: 1, onTime: 1 });
  });

  await test.step('ส่วน C หัวหน้าไม่อนุมัติ 000011 (RESET)', async () => {
    await env.reset();
    const head = await env.loginS('head1');
    const page = await env.page(head);
    await page.goto(`/officer/cases/${cn(11)}`);
    await submitReason(page, 'reject-btn', 'reject-reason', 'reject-submit', NINE);
    await expect(tid(page, 'reject-reason-error')).toHaveText(SHORT);
    await expectApiError(await reject(head, cn(11), NINE), 400, 'REASON_TOO_SHORT', 'head reject 9 ตัว');
    const b = await okJson(await reject(head, cn(11), TEN), 200, 'head reject 10 ตัว');
    expect(b.status).toBe('REJECTED');
  });
});

test('TC-WORKFLOW-06 · เวลาแก้ไข 168 ชั่วโมง', async ({ env }) => {
  await test.step('หน้าตั้งต้น', async () => {
    const page = await env.page(await env.loginC(ID.somchai));
    await page.goto(`/citizen/cases/${cn(17)}`);
    await expect(tid(page, 'case-status')).toHaveText('รอแก้ไขเอกสาร');
    await expect(tid(page, 'return-reason-display')).toHaveText('ชื่อในเอกสารไม่ตรงกับบัตร กรุณาแก้ไข');
    await expect(tid(page, 'fix-deadline')).toHaveText('4 ธ.ค. 2569 14:00');
    await expect(tid(page, 'fix-deadline')).toHaveAttribute('data-iso', '2026-12-04T14:00:00+07:00');
    await expect(tid(page, 'submit-fix-btn')).toHaveCount(1);
  });
  await test.step('รอบ A 167:59', async () => {
    await env.reset();
    await env.clock('2026-12-04T13:59:00+07:00');
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(somchai);
    await page.goto(`/citizen/cases/${cn(17)}`);
    await expect(tid(page, 'submit-fix-btn')).toBeEnabled();
    const b = await okJson(await resubmit(somchai, cn(17)), 200, 'resubmit ที่ 167:59');
    expect(b.status).toBe('IN_REVIEW');
    await page.reload();
    await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
  });
  await test.step('รอบ B 168:00', async () => {
    await env.reset();
    await env.clock('2026-12-04T14:00:00+07:00');
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(somchai);
    await page.goto(`/citizen/cases/${cn(17)}`);
    await status(page, 'ยกเลิก', 'CANCELLED');
    await expect(tid(page, 'submit-fix-btn')).toHaveCount(0);
    await expect(tid(page, 'no-refund-note')).toHaveText('ค่าธรรมเนียมที่ชำระแล้วไม่คืน');
    const r = await resubmit(somchai, cn(17));
    await expectStatus(r, 409, 'resubmit หลังพ้นเส้นตาย');
    expect(['FIX_WINDOW_EXPIRED', 'INVALID_STATE']).toContain((await r.json()).code);
    const isos = await attrList(tid(page, 'timeline-item'), 'data-iso');
    expect(isos, 'timeline มีเวลายกเลิก').toContain('2026-12-04T14:00:00+07:00');
    const d = await dashboard(await env.loginS('exec1'), '2026-12', 'ALL');
    expect(d.backlog).toBe(20);
  });
  void forward;
});
