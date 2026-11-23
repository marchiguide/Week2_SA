import { APIRequestContext } from '@playwright/test';
import {
  test, expect, tid, ID, cn, T0, BASE_URL, okJson, expectStatus, expectApiError, approve, issue, pdfText, Env,
} from '../helpers/api';

async function approveIssue(req: APIRequestContext, caseNo: string, doApprove = true) {
  if (doApprove) await expectStatus(await approve(req, caseNo), 200, `approve ${caseNo}`);
  const b = await okJson(await issue(req, caseNo), 200, `issue ${caseNo}`);
  expect(b.verifyCode, 'verifyCode').toMatch(/^[A-Z0-9]{8}$/);
  return b as { docNo: string; verifyCode: string; status: string };
}

async function verifyAt(env: Env, code: string, at: string, result: 'VALID' | 'EXPIRED' | 'TAMPERED', expiresIso?: string) {
  await env.clock(at);
  const page = await env.page();
  const res = await page.goto(`/verify/${code}`);
  expect.soft(res?.status(), `/verify/${code} @ ${at} HTTP`).toBe(200);
  const th = { VALID: 'เอกสารถูกต้อง', EXPIRED: 'เอกสารหมดอายุ', TAMPERED: 'ลายเซ็นไม่ถูกต้อง' }[result];
  await expect.soft(tid(page, 'verify-result'), `${code} @ ${at}`).toHaveText(th);
  await expect.soft(tid(page, 'verify-result'), `${code} @ ${at}`).toHaveAttribute('data-result', result);
  if (expiresIso) await expect.soft(tid(page, 'verify-expires'), `${code} @ ${at} verify-expires`).toHaveAttribute('data-iso', expiresIso);
  await page.context().close();
}

test('TC-DOC-01 · ออกเอกสารและข้อมูลในเอกสาร', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const b = await approveIssue(reg2, cn(25));
  expect(b.docNo).toBe('DOC-2569-000002');
  expect(b.status).toBe('COMPLETED');
  const code = b.verifyCode;

  const somying = await env.loginC(ID.somying);
  const res = await somying.get('/api/documents/DOC-2569-000002/pdf');
  await expectStatus(res, 200, 'สมหญิง GET pdf');
  expect(res.headers()['content-type']).toContain('application/pdf');
  expect(res.headers()['content-disposition']).toContain('DOC-2569-000002.pdf');
  expect(pdfText(await res.body()), 'บรรทัด ASCII ใน PDF').toContain(
    `docNo=DOC-2569-000002 caseNo=EG-2569-000025 verify=${code} validUntil=2027-02-28`,
  );

  const vp = await env.page();
  await vp.goto(`/verify/${code}`);
  await expect(tid(vp, 'verify-result')).toHaveText('เอกสารถูกต้อง');
  await expect(tid(vp, 'verify-result')).toHaveAttribute('data-result', 'VALID');
  await expect(tid(vp, 'verify-doc-no')).toHaveText('DOC-2569-000002');
  await expect(tid(vp, 'verify-applicant')).toHaveText('สมหญิง ร***');
  await expect(tid(vp, 'verify-service')).toHaveText('SV-01 ขอหนังสือรับรอง');
  await expect(tid(vp, 'verify-issued')).toHaveAttribute('data-iso', T0);
  await expect(tid(vp, 'verify-expires')).toHaveAttribute('data-iso', '2027-02-28');
  await expect(tid(vp, 'verify-signer')).toHaveText('เจ้าหน้าที่ทะเบียน 2');

  const cp = await env.page(reg2);
  await cp.goto(`/officer/cases/${cn(25)}`);
  await expect(tid(cp, 'doc-qr')).toHaveAttribute('data-url', `${BASE_URL}/verify/${code}`);

  const v = await okJson(await (await env.anon()).get(`/api/verify/${code}`), 200, 'GET /api/verify');
  expect(v.result).toBe('VALID');
  expect(v.validUntil).toBe('2027-02-28');
  expect(v.issuedAt).toBe(T0);

  const somchai = await env.loginC(ID.somchai);
  await expectStatus(await somchai.get('/api/documents/DOC-2569-000002/pdf'), 404, 'สมชาย (ไม่ใช่ผู้ยื่น) GET pdf');
  await expectApiError(await issue(reg2, cn(25)), 409, 'INVALID_STATE', 'issue ซ้ำ');
  const reg1 = await env.loginS('off.reg1');
  const next = await approveIssue(reg1, cn(19), false);
  expect(next.docNo, 'issue ซ้ำไม่กินเลข → เอกสารถัดไป').toBe('DOC-2569-000003');
});

test('TC-DOC-02 · ตรวจเอกสาร /verify', async ({ env }) => {
  const page = await env.page();
  const r1 = await page.goto('/verify/K7M2Q9XA');
  expect(r1?.status(), '/verify/K7M2Q9XA HTTP').toBe(200);
  expect(new URL(page.url()).pathname, 'ไม่ redirect ไป /login').toBe('/verify/K7M2Q9XA');
  await expect(tid(page, 'verify-result')).toHaveText('เอกสารถูกต้อง');
  await expect(tid(page, 'verify-result')).toHaveAttribute('data-result', 'VALID');
  await expect(tid(page, 'verify-doc-no')).toHaveText('DOC-2569-000001');
  await expect(tid(page, 'verify-applicant')).toHaveText('สมชาย ใ***');
  await expect(tid(page, 'verify-service')).toHaveText('SV-01 ขอหนังสือรับรอง');
  await expect(tid(page, 'verify-issued')).toHaveAttribute('data-iso', '2026-11-05T10:00:00+07:00');
  await expect(tid(page, 'verify-expires')).toHaveAttribute('data-iso', '2027-02-02');
  await expect(tid(page, 'verify-signer')).toHaveText('เจ้าหน้าที่ทะเบียน 1');
  const html = await page.content();
  expect(html.includes('ใจดี'), 'หน้า verify ห้ามมีนามสกุลเต็ม').toBe(false);
  expect(html.includes(ID.somchai), 'หน้า verify ห้ามมีเลขบัตร').toBe(false);

  const r2 = await page.goto('/verify/ZZZZZZZZ');
  expect(r2?.status(), '/verify/ZZZZZZZZ HTTP').toBe(404);
  await expect(tid(page, 'verify-result')).toHaveText('ไม่พบเอกสาร');
  await expect(tid(page, 'verify-result')).toHaveAttribute('data-result', 'NOT_FOUND');
  await expect(tid(page, 'verify-applicant')).toHaveCount(0);
  await expect(tid(page, 'verify-doc-no')).toHaveCount(0);

  const anon = await env.anon();
  const v = await okJson(await anon.get('/api/verify/K7M2Q9XA'), 200, 'GET /api/verify/K7M2Q9XA');
  expect(v.result).toBe('VALID');
  expect(v.applicantMasked).toBe('สมชาย ใ***');
  const nf = await anon.get('/api/verify/ZZZZZZZZ');
  await expectStatus(nf, 404, 'GET /api/verify/ZZZZZZZZ');
  expect(await nf.json()).toEqual({ result: 'NOT_FOUND' });
});

test('TC-DOC-03 · เอกสารหมดอายุและลายเซ็นไม่ตรง', async ({ env }) => {
  await test.step('ส่วน A SV-01 90 วัน', async () => {
    const c1 = (await approveIssue(await env.loginS('off.reg2'), cn(25))).verifyCode;
    await verifyAt(env, c1, '2027-02-28T23:59:00+07:00', 'VALID', '2027-02-28');
    await verifyAt(env, c1, '2027-03-01T00:00:00+07:00', 'EXPIRED', '2027-02-28');
  });
  await test.step('ส่วน B SV-02 1 ปี (RESET)', async () => {
    await env.reset();
    const c2 = (await approveIssue(await env.loginS('off.reg1'), cn(19), false)).verifyCode;
    await verifyAt(env, c2, '2027-11-30T23:59:00+07:00', 'VALID', '2027-11-30');
    await verifyAt(env, c2, '2027-12-01T00:00:00+07:00', 'EXPIRED');
  });
  await test.step('ส่วน C seed K7M2Q9XA (RESET)', async () => {
    await env.reset();
    await verifyAt(env, 'K7M2Q9XA', '2027-02-02T23:59:00+07:00', 'VALID', '2027-02-02');
    await verifyAt(env, 'K7M2Q9XA', '2027-02-03T00:00:00+07:00', 'EXPIRED');
  });
  await test.step('ส่วน E ออก 29 ก.พ. 2571 (RESET)', async () => {
    await env.reset();
    await env.clock('2028-02-29T10:00:00+07:00');
    const d1 = await approveIssue(await env.loginS('off.reg2'), cn(25));
    const d2 = await approveIssue(await env.loginS('off.reg1'), cn(19), false);
    expect(d1.docNo).toBe('DOC-2571-000001');
    expect(d2.docNo).toBe('DOC-2571-000002');
    await verifyAt(env, d1.verifyCode, '2028-05-28T23:59:00+07:00', 'VALID', '2028-05-28');
    await verifyAt(env, d1.verifyCode, '2028-05-29T00:00:00+07:00', 'EXPIRED');
    await verifyAt(env, d2.verifyCode, '2029-02-27T23:59:00+07:00', 'VALID', '2029-02-27');
    await verifyAt(env, d2.verifyCode, '2029-02-28T00:00:00+07:00', 'EXPIRED');
  });
  await test.step('ส่วน D ลายเซ็นไม่ตรง (RESET)', async () => {
    await env.reset();
    const t = await okJson(await (await env.hook()).post('/api/test/documents/DOC-2569-000001/tamper'), 200, 'tamper');
    expect(t).toEqual({ ok: true });
    for (const at of [T0, '2027-03-01T00:00:00+07:00']) {
      await env.clock(at);
      const page = await env.page();
      await page.goto('/verify/K7M2Q9XA');
      await expect(tid(page, 'verify-result'), `@ ${at}`).toHaveText('ลายเซ็นไม่ถูกต้อง');
      await expect(tid(page, 'verify-result')).toHaveAttribute('data-result', 'TAMPERED');
      await expect(tid(page, 'verify-doc-no')).toHaveCount(0);
      await expect(tid(page, 'verify-applicant')).toHaveCount(0);
    }
  });
});
