import { test, expect, tid, ID, okJson, expectStatus, expectApiError, fillField, draftWithQr, newPaid, myCases, getCase } from '../helpers/api';
import { tf } from '../helpers/files';

test('TC-PAY-01 · อายุ QR 15:00', async ({ env }) => {
  await test.step('รอบ 1 · 09:00:00 อายุ 5:00 → 200', async () => {
    await env.loginC(ID.somchai);
    const b = await okJson(await env.pay('PP-0001', 500), 200, 'pay PP-0001 ที่อายุ 5:00');
    expect(b.status).toBe('PAID');
    expect(b.caseNo).toBe('EG-2569-000031');
  });
  await test.step('รอบ 2 · RESET 09:09:59 อายุ 14:59 → 200', async () => {
    await env.reset();
    await env.clock('2026-12-01T09:09:59+07:00');
    await env.loginC(ID.somchai);
    const b = await okJson(await env.pay('PP-0001', 500), 200, 'pay PP-0001 ที่อายุ 14:59');
    expect(b.caseNo).toBe('EG-2569-000031');
  });
  await test.step('รอบ 3 · RESET 09:10:00 อายุ 15:00 → 410', async () => {
    await env.reset();
    await env.clock('2026-12-01T09:10:00+07:00');
    const somchai = await env.loginC(ID.somchai);
    await expectApiError(await env.pay('PP-0001', 500), 410, 'QR_EXPIRED', 'pay PP-0001 ที่อายุ 15:00 พอดี', 'QR หมดอายุ กรุณาสร้าง QR ใหม่');
    const p = await okJson(await somchai.get('/api/payments/PP-0001'), 200, 'GET /api/payments/PP-0001');
    expect(p.status).toBe('EXPIRED');
    expect((await myCases(somchai)).length, 'ไม่ออกเลขคำขอ').toBe(10);

    const page = await env.page(somchai);
    await page.goto('/citizen/new/SV-02?draft=DR-0002');
    await expect(tid(page, 'qr-expired-msg')).toHaveText('QR หมดอายุ กรุณาสร้าง QR ใหม่');
    await expect(tid(page, 'payment-status')).toHaveText('QR หมดอายุ');
    await expect(tid(page, 'payment-status')).toHaveAttribute('data-status', 'EXPIRED');
    await expect(tid(page, 'regenerate-qr-btn')).toHaveCount(1);
    await tid(page, 'regenerate-qr-btn').click();
    await expect(tid(page, 'qr-ref')).toHaveText('PP-0002');
    await expect(tid(page, 'qr-expires')).toHaveAttribute('data-iso', '2026-12-01T09:25:00+07:00');
    const b = await okJson(await env.pay('PP-0002', 500), 200, 'pay PP-0002');
    expect(b.caseNo).toBe('EG-2569-000031');
  });
  await test.step('รอบ 4 · RESET 09:10:01 อายุ 15:01 → 410', async () => {
    await env.reset();
    await env.clock('2026-12-01T09:10:01+07:00');
    await env.loginC(ID.somchai);
    await expectApiError(await env.pay('PP-0001', 500), 410, 'QR_EXPIRED', 'pay PP-0001 ที่อายุ 15:01');
  });
});

test('TC-PAY-02 · ยอดเงินและ callback ซ้ำ', async ({ env }) => {
  const somchai = await env.loginC(ID.somchai);
  const d = await draftWithQr(somchai, 'SV-01', { qty: 1 });
  expect(d.ref).toBe('PP-0002');
  expect(d.fee).toBe(20);
  const status = async () => (await okJson(await somchai.get('/api/payments/PP-0002'), 200, 'GET PP-0002')).status;

  await expectApiError(await env.pay('PP-0002', 19), 422, 'AMOUNT_MISMATCH', 'ขาด ฿1', 'ยอดเงินไม่ตรงกับค่าธรรมเนียม');
  expect(await status(), 'หลังยอดขาด').toBe('PENDING');
  expect((await myCases(somchai)).length).toBe(10);
  await expectApiError(await env.pay('PP-0002', 21), 422, 'AMOUNT_MISMATCH', 'เกิน ฿1');
  expect(await status(), 'หลังยอดเกิน').toBe('PENDING');

  const b3 = await okJson(await env.pay('PP-0002', 20), 200, 'ยอดตรง');
  expect(b3.status).toBe('PAID');
  expect(b3.caseNo).toBe('EG-2569-000031');
  expect(b3.receiptNo).toBe('RC-2569-000031');
  expect((await myCases(somchai)).length).toBe(11);

  const b4 = await okJson(await env.pay('PP-0002', 20), 200, 'callback ซ้ำ');
  expect(b4.duplicate).toBe(true);
  expect(b4.caseNo).toBe('EG-2569-000031');
  expect(b4.receiptNo).toBe('RC-2569-000031');
  expect((await myCases(somchai)).length, 'callback ซ้ำไม่เพิ่มคำขอ').toBe(11);

  const p5 = await newPaid(env, { req: somchai, service: 'SV-01', qty: 1 });
  expect(p5.caseNo, 'ไม่มีเลขข้าม').toBe('EG-2569-000032');
  expect(p5.receiptNo).toBe('RC-2569-000032');
});

test('TC-PAY-03 · ชำระพร้อมกัน เลขไม่ซ้ำ', async ({ env }) => {
  const somchai = await env.loginC(ID.somchai);
  const somying = await env.loginC(ID.somying);
  const refs: { who: 'somchai' | 'somying'; ref: string }[] = [];
  for (const [who, req] of [['somchai', somchai], ['somchai', somchai], ['somchai', somchai], ['somying', somying], ['somying', somying], ['somying', somying]] as const) {
    const d = await draftWithQr(req, 'SV-01', { qty: 1 });
    refs.push({ who, ref: d.ref });
  }
  expect(new Set(refs.map((r) => r.ref)), 'ref ที่สร้าง').toEqual(new Set(['PP-0002', 'PP-0003', 'PP-0004', 'PP-0005', 'PP-0006', 'PP-0007']));

  const results = await Promise.all(refs.map((r) => env.pay(r.ref, 20)));
  const bodies: any[] = [];
  for (let i = 0; i < results.length; i++) bodies.push(await okJson(results[i], 200, `pay ${refs[i].ref} พร้อมกัน`));
  const nums = [31, 32, 33, 34, 35, 36].map((n) => String(n).padStart(6, '0'));
  const caseNos = bodies.map((b) => b.caseNo);
  expect(new Set(caseNos).size, `caseNo ต้องไม่ซ้ำ: ${caseNos.join(',')}`).toBe(6);
  expect(new Set(caseNos)).toEqual(new Set(nums.map((n) => `EG-2569-${n}`)));
  expect(new Set(bodies.map((b) => b.receiptNo))).toEqual(new Set(nums.map((n) => `RC-2569-${n}`)));

  const chaiCases = (await myCases(somchai)).map((c) => c.caseNo);
  const yingCases = (await myCases(somying)).map((c) => c.caseNo);
  for (let i = 0; i < refs.length; i++) {
    const list = refs[i].who === 'somchai' ? chaiCases : yingCases;
    expect(list, `${refs[i].who} ต้องเห็น ${caseNos[i]}`).toContain(caseNos[i]);
  }
  expect(chaiCases.length, 'สมชาย 10 + 3').toBe(13);
  expect(yingCases.length, 'สมหญิง 11 + 3').toBe(14);
  const next = await newPaid(env, { req: somchai });
  expect(next.caseNo).toBe('EG-2569-000037');
});

test('TC-PAY-04 · เลขคำขอข้ามปี 2569 → 2570', async ({ env }) => {
  await env.clock('2026-12-31T23:58:00+07:00');
  const somchai = await env.loginC(ID.somchai);
  const page = await env.page(somchai);
  await page.goto('/citizen/new/SV-01');
  await fillField(tid(page, 'qty-input'), '1');
  await tid(page, 'to-upload-btn').click();
  await tid(page, 'upload-input-id-card').setInputFiles(tf('id-card.pdf'));
  await tid(page, 'to-payment-btn').click();
  await tid(page, 'create-qr-btn').click();
  await expect(tid(page, 'qr-ref')).toHaveText('PP-0002');
  const p1 = await okJson(await somchai.get('/api/payments/PP-0002'), 200, 'GET PP-0002 ก่อนจ่าย');
  expect(p1.status).toBe('PENDING');
  expect(p1.caseNo ?? null, 'ยังไม่มีเลขคำขอ').toBeNull();

  await env.clock('2026-12-31T23:59:00+07:00');
  const b2 = await okJson(await env.pay('PP-0002', 20), 200, 'pay 23:59');
  expect(b2.caseNo).toBe('EG-2569-000031');
  expect(b2.receiptNo).toBe('RC-2569-000031');
  await tid(page, 'refresh-payment-btn').click();
  await expect(tid(page, 'receipt-paid-at')).toHaveAttribute('data-iso', '2026-12-31T23:59:00+07:00');

  const p3 = await newPaid(env, { req: somchai, at: '2027-01-01T00:00:00+07:00' });
  expect(p3.caseNo).toBe('EG-2570-000001');
  expect(p3.receiptNo).toBe('RC-2570-000001');
  const p4 = await newPaid(env, { req: somchai });
  expect(p4.caseNo).toBe('EG-2570-000002');
  const c = await getCase(somchai, 'EG-2569-000031');
  expect(c.caseNo, 'เลขเดิมไม่ถูกแก้เป็นปี 2570').toBe('EG-2569-000031');
  void expectStatus;
});
