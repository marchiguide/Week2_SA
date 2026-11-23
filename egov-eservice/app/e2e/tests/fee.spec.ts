import { test, expect, tid, ID, baht, okJson, expectApiError, fillField, createDraft } from '../helpers/api';

test('TC-FEE-01 · ค่าธรรมเนียม SV-01 / SV-02 / SV-03', async ({ env }) => {
  const req = await env.loginC(ID.somchai);
  const page = await env.page(req);
  const AREA_ERR = 'กรุณาระบุพื้นที่ 1–500 ตร.ม.';
  const AREA_BIG = 'พื้นที่เกิน 500 ตร.ม. กรุณายื่นที่สำนักงาน';

  // SV-03: ผลคาดหวังคิดจากสูตร BR-05: 1–100 = 1,000 · 101–500 = 1,000 + 10 × (พื้นที่ − 100)
  const sv03 = (a: number) => (a <= 100 ? 1000 : 1000 + 10 * (a - 100));
  const areaRows: { a: number; err?: string; code?: string }[] = [
    { a: 0, err: AREA_ERR, code: 'INVALID_AREA' },
    { a: -1, err: AREA_ERR, code: 'INVALID_AREA' },
    { a: 1 }, { a: 100 }, { a: 101 }, { a: 102 }, { a: 250 }, { a: 300 }, { a: 499 }, { a: 500 },
    { a: 501, err: AREA_BIG, code: 'AREA_TOO_LARGE' },
  ];
  await page.goto('/citizen/new/SV-03');
  for (const r of areaRows) {
    await test.step(`SV-03 พื้นที่ ${r.a}`, async () => {
      await fillField(tid(page, 'area-input'), String(r.a));
      if (r.err) {
        await expect.soft(tid(page, 'fee-total'), `พื้นที่ ${r.a}`).toHaveText('–');
        await expect.soft(tid(page, 'fee-error'), `พื้นที่ ${r.a}`).toHaveText(r.err);
        await expect.soft(tid(page, 'to-upload-btn'), `พื้นที่ ${r.a} ต้อง disabled`).toBeDisabled();
        await expectApiError(await createDraft(req, 'SV-03', { area: r.a }), 400, r.code!, `POST /api/drafts SV-03 area ${r.a}`, r.err);
      } else {
        const fee = sv03(r.a);
        await expect.soft(tid(page, 'fee-total'), `พื้นที่ ${r.a} คาดหวัง ${baht(fee)}`).toHaveText(baht(fee));
        await expect.soft(tid(page, 'fee-error'), `พื้นที่ ${r.a} ต้องไม่มี fee-error`).toBeHidden();
        await expect.soft(tid(page, 'to-upload-btn'), `พื้นที่ ${r.a} ต้องกดได้`).toBeEnabled();
        const b = await okJson(await createDraft(req, 'SV-03', { area: r.a }), 201, `POST /api/drafts SV-03 area ${r.a}`);
        expect.soft(b.fee, `API fee พื้นที่ ${r.a}`).toBe(fee);
      }
    });
  }

  // SV-01: ฿20 ต่อฉบับ 1–5 ฉบับ
  const QTY_ERR = 'จำนวนฉบับต้อง 1–5 ฉบับ';
  await page.goto('/citizen/new/SV-01');
  await expect(tid(page, 'qty-input'), 'qty ค่าตั้งต้น 1 (A-56)').toHaveValue('1');
  for (const q of [0, 1, 2, 3, 4, 5, 6]) {
    await test.step(`SV-01 จำนวน ${q}`, async () => {
      await fillField(tid(page, 'qty-input'), String(q));
      if (q < 1 || q > 5) {
        await expect.soft(tid(page, 'fee-error'), `qty ${q}`).toHaveText(QTY_ERR);
        await expect.soft(tid(page, 'fee-total'), `qty ${q}`).toHaveText('–');
        await expect.soft(tid(page, 'to-upload-btn'), `qty ${q} ต้อง disabled`).toBeDisabled();
        await expectApiError(await createDraft(req, 'SV-01', { qty: q }), 400, 'INVALID_QTY', `POST /api/drafts SV-01 qty ${q}`, QTY_ERR);
      } else {
        await expect.soft(tid(page, 'fee-total'), `qty ${q} คาดหวัง ${baht(20 * q)}`).toHaveText(baht(20 * q));
        await expect.soft(tid(page, 'fee-error'), `qty ${q}`).toBeHidden();
        const b = await okJson(await createDraft(req, 'SV-01', { qty: q }), 201, `POST /api/drafts SV-01 qty ${q}`);
        expect.soft(b.fee, `API fee qty ${q}`).toBe(20 * q);
      }
    });
  }

  await test.step('SV-02 คงที่ ฿500', async () => {
    await page.goto('/citizen/new/SV-02');
    await expect(tid(page, 'fee-total')).toHaveText('฿500');
    await expect(tid(page, 'qty-input'), 'SV-02 ไม่มีช่องจำนวน').toHaveCount(0);
    await expect(tid(page, 'area-input'), 'SV-02 ไม่มีช่องพื้นที่').toHaveCount(0);
    const b = await okJson(await createDraft(req, 'SV-02'), 201, 'POST /api/drafts SV-02');
    expect(b.fee).toBe(500);
  });
});
