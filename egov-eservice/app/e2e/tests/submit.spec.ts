import {
  test, expect, tid, rowBy, ID, cn, okJson, expectStatus, expectApiError, fillField, expectPath, expectAttrOrder,
  createDraftOk, uploadFile, createQr, claim, getCase, myCases, queueItems, dashboard,
} from '../helpers/api';
import { tf } from '../helpers/files';

const QUEUE_ORDER = [20, 22, 24, 23, 25, 26, 13, 15, 27, 28, 29, 30, 16, 18, 19, 12, 21].map(cn);

test('TC-SUBMIT-01 · ยื่นคำขอ SV-01 ครบวงจร', async ({ env }) => {
  const somchai = await env.loginC(ID.somchai);
  const page = await env.page(somchai);
  await page.goto('/citizen');
  await tid(page, 'start-service-SV-01').click();
  await expectPath(page, '/citizen/new/SV-01');
  await expect(tid(page, 'wizard-step')).toHaveText('1/3 กรอกข้อมูล');
  await fillField(tid(page, 'qty-input'), '2');
  await expect(tid(page, 'fee-total')).toHaveText('฿40');
  await tid(page, 'to-upload-btn').click();

  await expect(tid(page, 'wizard-step')).toHaveText('2/3 แนบเอกสาร');
  await expect(tid(page, 'to-payment-btn'), 'ยังไม่แนบบัตร ต้อง disabled').toBeDisabled();
  await tid(page, 'upload-input-id-card').setInputFiles(tf('id-card.pdf'));
  await expect(tid(page, 'file-item')).toHaveCount(1);
  await expect(tid(page, 'file-item')).toHaveAttribute('data-doc-key', 'id-card');
  await expect(tid(page, 'to-payment-btn')).toBeEnabled();
  await tid(page, 'to-payment-btn').click();

  await expect(tid(page, 'wizard-step')).toHaveText('3/3 ชำระเงิน');
  await expect(tid(page, 'payment-amount')).toHaveText('฿40');
  await tid(page, 'create-qr-btn').click();
  await expect(tid(page, 'qr-ref')).toHaveText('PP-0002');
  await expect(tid(page, 'qr-expires')).toHaveAttribute('data-iso', '2026-12-01T09:15:00+07:00');
  await expect(tid(page, 'payment-status')).toHaveText('รอชำระ');

  const pb = await okJson(await env.pay('PP-0002', 40), 200, 'pay PP-0002 ฿40');
  expect(pb).toEqual({ status: 'PAID', caseNo: 'EG-2569-000031', receiptNo: 'RC-2569-000031', duplicate: false });
  await tid(page, 'refresh-payment-btn').click();
  await expect(tid(page, 'payment-status')).toHaveText('ชำระแล้ว');
  await expect(tid(page, 'payment-status')).toHaveAttribute('data-status', 'PAID');
  await expect(tid(page, 'submitted-case-no')).toHaveText('EG-2569-000031');
  await expect(tid(page, 'receipt-no')).toHaveText('RC-2569-000031');
  await expect(tid(page, 'receipt-amount')).toHaveText('฿40');
  await expect(tid(page, 'receipt-paid-at')).toHaveAttribute('data-iso', '2026-12-01T09:00:00+07:00');

  await tid(page, 'go-case-btn').click();
  await expectPath(page, '/citizen/cases/EG-2569-000031');
  await expect(tid(page, 'case-status')).toHaveText('ส่งคำขอแล้ว');
  await expect(tid(page, 'case-status')).toHaveAttribute('data-status', 'SUBMITTED');
  await expect(tid(page, 'case-fee')).toHaveText('฿40');
  await expect(tid(page, 'sla-due')).toHaveText('4 ธ.ค. 2569 16:30');
  await expect(tid(page, 'sla-due')).toHaveAttribute('data-iso', '2026-12-04T16:30:00+07:00');
  await expect(tid(page, 'sla-level')).toHaveText('ปกติ');
  await expect(tid(page, 'cancel-case-btn')).toHaveCount(1);
  await expect(tid(page, 'case-step'), 'SV-01 ไม่มี case-step').toHaveCount(0);

  const reg1 = await env.loginS('off.reg1');
  const op = await env.page(reg1);
  await op.goto('/officer/queue');
  const row = rowBy(op, 'queue-row', 'data-case-no', 'EG-2569-000031');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-owner', '');
  await expect(tid(row, 'row-owner')).toHaveText('');
  await expect(tid(row, 'claim-btn')).toHaveCount(1);
  const expected = [...QUEUE_ORDER];
  expected.splice(expected.indexOf(cn(30)) + 1, 0, 'EG-2569-000031');
  await expectAttrOrder(tid(op, 'queue-row'), 'data-case-no', expected, 'คิว: …000031 อยู่ท้ายกลุ่ม 4 ธ.ค. หลัง …000030');
});

test('TC-SUBMIT-02 · เอกสารบังคับครบก่อนชำระ', async ({ env }) => {
  const somchai = await env.loginC(ID.somchai);
  const page = await env.page(somchai);
  await test.step('SV-02', async () => {
    await page.goto('/citizen/new/SV-02');
    await tid(page, 'to-upload-btn').click();
    await tid(page, 'upload-input-id-card').setInputFiles(tf('id-card.pdf'));
    await expect(tid(page, 'file-item')).toHaveCount(1);
    await expect(tid(page, 'to-payment-btn')).toBeDisabled();
    await expect(tid(page, 'missing-docs')).toHaveText('ยังขาดเอกสาร: แผนที่ตั้ง');
    await tid(page, 'upload-input-map').setInputFiles(tf('map.pdf'));
    await expect(tid(page, 'file-item')).toHaveCount(2);
    await expect(tid(page, 'to-payment-btn')).toBeEnabled();
    await expect(tid(page, 'missing-docs'), 'ภาพสถานที่ไม่บังคับ → ไม่ render').toHaveCount(0);
    await tid(rowBy(page, 'file-item', 'data-doc-key', 'map'), 'file-remove-btn').click();
    await expect(tid(page, 'file-item')).toHaveCount(1);
    await expect(tid(page, 'to-payment-btn')).toBeDisabled();
    await expect(tid(page, 'missing-docs')).toHaveText('ยังขาดเอกสาร: แผนที่ตั้ง');
  });
  await test.step('SV-03 พื้นที่ 100', async () => {
    await page.goto('/citizen/new/SV-03');
    await fillField(tid(page, 'area-input'), '100');
    await tid(page, 'to-upload-btn').click();
    await tid(page, 'upload-input-id-card').setInputFiles(tf('id-card.pdf'));
    await expect(tid(page, 'file-item')).toHaveCount(1);
    await expect(tid(page, 'to-payment-btn')).toBeDisabled();
    await expect(tid(page, 'missing-docs')).toHaveText('ยังขาดเอกสาร: แบบแปลน, โฉนด');
    await tid(page, 'upload-input-deed').setInputFiles(tf('deed.pdf'));
    await expect(tid(page, 'file-item')).toHaveCount(2);
    await expect(tid(page, 'to-payment-btn')).toBeDisabled();
    await expect(tid(page, 'missing-docs')).toHaveText('ยังขาดเอกสาร: แบบแปลน');
    await tid(page, 'upload-input-plan').setInputFiles(tf('plan-as-jpg.jpg'));
    await expect(tid(page, 'upload-error')).toHaveText('แบบแปลนต้องเป็นไฟล์ PDF เท่านั้น');
    await expect(tid(page, 'file-item'), 'ไฟล์ที่ถูกปฏิเสธไม่เพิ่ม').toHaveCount(2);
    await expect(tid(page, 'to-payment-btn')).toBeDisabled();
    await expect(tid(page, 'missing-docs')).toHaveText('ยังขาดเอกสาร: แบบแปลน');
    await tid(page, 'upload-input-plan').setInputFiles(tf('plan.pdf'));
    await expect(tid(page, 'file-item')).toHaveCount(3);
    await expect(tid(page, 'to-payment-btn')).toBeEnabled();
    await expect(tid(page, 'missing-docs')).toHaveCount(0);
  });
  await test.step('API: ขาดแบบแปลน → 409 MISSING_DOCS · ครบ → 201', async () => {
    const d = await createDraftOk(somchai, 'SV-03', { area: 100 });
    await expectStatus(await uploadFile(somchai, d.draftId, 'id-card', tf('id-card.pdf')), 201, 'upload id-card');
    await expectStatus(await uploadFile(somchai, d.draftId, 'deed', tf('deed.pdf')), 201, 'upload deed');
    const b = await expectApiError(await somchai.post(`/api/drafts/${d.draftId}/payment`), 409, 'MISSING_DOCS', 'payment ขาดแบบแปลน');
    expect(b.missing).toEqual(['แบบแปลน']);
    await expectStatus(await uploadFile(somchai, d.draftId, 'plan', tf('plan.pdf')), 201, 'upload plan');
    await createQr(somchai, d.draftId);
  });
});

test('TC-SUBMIT-03 · ร่าง การลบร่าง และการยกเลิก', async ({ env }) => {
  await test.step('ส่วน A ร่าง', async () => {
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(somchai);
    await page.goto('/citizen');
    await expect(tid(page, 'my-case-row')).toHaveCount(10);
    await expect(tid(page, 'my-draft-row')).toHaveCount(2);
    await expect(rowBy(page, 'my-draft-row', 'data-draft-id', 'DR-0001')).toHaveAttribute('data-status', 'DRAFT');
    await expect(rowBy(page, 'my-draft-row', 'data-draft-id', 'DR-0002')).toHaveAttribute('data-status', 'PENDING_PAYMENT');
    for (const t of await tid(page, 'my-draft-row').allTextContents()) expect(t, 'แถวร่างห้ามมี EG-').not.toContain('EG-');
    await tid(rowBy(page, 'my-draft-row', 'data-draft-id', 'DR-0001'), 'open-draft-btn').click();
    await expect(tid(page, 'qty-input')).toHaveValue('2');
    await expect(tid(page, 'fee-total')).toHaveText('฿40');
    await page.goto('/citizen/new/SV-01');
    await fillField(tid(page, 'qty-input'), '3');
    await tid(page, 'save-draft-btn').click();
    await expect(tid(page, 'draft-id')).toHaveText('DR-0003');
    await page.goto('/citizen');
    await expect(tid(page, 'my-case-row')).toHaveCount(10);
    expect((await myCases(somchai)).length, 'GET /api/cases items').toBe(10);
    const drafts = await okJson(await somchai.get('/api/drafts'), 200, 'GET /api/drafts');
    expect(drafts.items.length, 'GET /api/drafts items').toBe(3);
  });

  await test.step('ส่วน B ยกเลิก (RESET)', async () => {
    await env.reset();
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(somchai);
    await page.goto(`/citizen/cases/${cn(30)}`);
    await expect(tid(page, 'cancel-case-btn')).toHaveCount(1);
    await tid(page, 'cancel-case-btn').click();
    await expect(tid(page, 'cancel-confirm-text')).toHaveText('ค่าธรรมเนียมที่ชำระแล้วไม่คืน');
    await tid(page, 'confirm-cancel-btn').click();
    await expect(tid(page, 'case-status')).toHaveText('ยกเลิก');
    await expect(tid(page, 'case-status')).toHaveAttribute('data-status', 'CANCELLED');
    await expect(tid(page, 'no-refund-note')).toHaveText('ค่าธรรมเนียมที่ชำระแล้วไม่คืน');
    await expect(tid(page, 'cancel-case-btn')).toHaveCount(0);
    const op = await env.page(await env.loginS('off.reg1'));
    await op.goto('/officer/queue');
    await expect(tid(op, 'queue-row')).toHaveCount(16);
    await expect(rowBy(op, 'queue-row', 'data-case-no', cn(30))).toHaveCount(0);
    const ep = await env.page(await env.loginS('exec1'));
    await ep.goto('/dashboard');
    await expect(tid(ep, 'kpi-backlog')).toHaveText('20');
    await expect(tid(ep, 'kpi-received')).toHaveText('3');
  });

  await test.step('ส่วน C ยกเลิกไม่ได้เมื่อมีผู้รับ (RESET)', async () => {
    await env.reset();
    const reg1 = await env.loginS('off.reg1');
    await expectStatus(await claim(reg1, cn(30)), 200, 'off.reg1 claim 000030');
    const somchai = await env.loginC(ID.somchai);
    const page = await env.page(somchai);
    await page.goto(`/citizen/cases/${cn(30)}`);
    await expect(tid(page, 'case-status')).toHaveText('กำลังตรวจสอบ');
    await expect(tid(page, 'cancel-case-btn')).toHaveCount(0);
    await expectApiError(await somchai.post(`/api/cases/${cn(30)}/cancel`), 409, 'CANNOT_CANCEL', 'cancel 000030', 'ยกเลิกไม่ได้ คำขอมีเจ้าหน้าที่รับเรื่องแล้ว');
    await expectApiError(await somchai.post(`/api/cases/${cn(13)}/cancel`), 409, 'CANNOT_CANCEL', 'cancel 000013 (IN_REVIEW)');
  });

  await test.step('ส่วน E ลบร่าง (RESET)', async () => {
    await env.reset();
    const somchai = await env.loginC(ID.somchai);
    await expectStatus(await somchai.delete('/api/drafts/DR-0001'), 204, 'DELETE DR-0001');
    await expectStatus(await somchai.get('/api/drafts/DR-0001'), 404, 'GET DR-0001 หลังลบ');
    const page = await env.page(somchai);
    await page.goto('/citizen');
    await expect(tid(page, 'my-draft-row')).toHaveCount(1);
    await expect(tid(page, 'my-draft-row')).toHaveAttribute('data-draft-id', 'DR-0002');
    await expectStatus(await somchai.delete('/api/drafts/DR-0002'), 204, 'DELETE DR-0002 (PENDING_PAYMENT)');
    await expectStatus(await somchai.get('/api/payments/PP-0001'), 404, 'GET /api/payments/PP-0001 หลังลบร่าง');
    await expectStatus(await env.pay('PP-0001', 500), 404, 'pay PP-0001 หลังลบร่าง');
    expect((await myCases(somchai)).length, 'ไม่เกิดเลขคำขอ').toBe(10);
  });

  await test.step('ส่วน F ยกเลิกชนกับรับเรื่อง (RESET)', async () => {
    await env.reset();
    const somchai = await env.loginC(ID.somchai);
    const reg1 = await env.loginS('off.reg1');
    const [c, k] = await Promise.all([somchai.post(`/api/cases/${cn(30)}/cancel`), claim(reg1, cn(30))]);
    const cs = c.status();
    const ks = k.status();
    expect(cs === 200 && ks === 200, `ห้าม 200 ทั้งสองฝั่ง (cancel=${cs}, claim=${ks})`).toBe(false);
    expect([cs, ks].filter((s) => s === 200).length, `ต้องสำเร็จฝั่งเดียว (cancel=${cs}, claim=${ks})`).toBe(1);
    const cas = await getCase(reg1, cn(30));
    const mine = await queueItems(reg1, 'mine');
    if (cs === 200) {
      await expectApiError(k, 409, 'INVALID_STATE', 'claim แพ้');
      expect(cas.status).toBe('CANCELLED');
      expect(cas.owner ?? null, 'ยกเลิกชนะ → ไม่มีผู้ถือ').toBeFalsy();
      expect(mine.length, 'off.reg1 งานในมือ').toBe(3);
    } else {
      await expectApiError(c, 409, 'CANNOT_CANCEL', 'cancel แพ้');
      expect(cas.status).toBe('IN_REVIEW');
      expect(cas.owner).toBe('off.reg1');
      expect(mine.length, 'off.reg1 งานในมือ').toBe(4);
    }
  });
  void dashboard;
});
