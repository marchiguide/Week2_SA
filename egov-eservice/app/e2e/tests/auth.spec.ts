import { test, expect, tid, ID, OTP, PW, okJson, expectStatus, expectApiError, uiLoginCitizen, uiLoginStaff, expectPath, pathOf } from '../helpers/api';
import { Page } from '@playwright/test';

const INVALID_ID = 'เลขบัตรประชาชนไม่ถูกต้อง';
const OTP_WRONG = 'รหัส OTP ไม่ถูกต้อง';
const LOCK_MSG = 'ผิดเกินกำหนด เลขบัตรนี้ถูกล็อก 15 นาที';

test('TC-AUTH-01 · เลขบัตร 13 หลัก + checksum', async ({ env }) => {
  const page = await env.page();
  const api = await env.anon();
  const bad = ['110170012345', '11017001234567', ID.badChecksum, '11017001234ab'];
  for (const v of bad) {
    await test.step(`ค่าไม่ถูกต้อง ${v}`, async () => {
      await page.goto('/login');
      const tab = tid(page, 'login-tab-citizen');
      if (await tab.count()) await tab.click();
      const input = tid(page, 'thaid-id-input');
      await input.fill('');
      await input.pressSequentially(v);
      await expect(input, `ช่องเลขบัตรต้องรับครบ ${v.length} ตัว (ไม่จำกัด maxlength A-45)`).toHaveValue(v);
      await tid(page, 'thaid-submit').click();
      await expect(tid(page, 'thaid-error')).toHaveText(INVALID_ID);
      await expect(tid(page, 'otp-step'), 'otp-step ต้องไม่แสดง').toBeHidden();
      await expectApiError(await api.post('/api/auth/thaid/start', { data: { idNo: v } }), 400, 'INVALID_ID', `thaid/start ${v}`);
    });
  }
  for (const v of [ID.somchai, ID.somying, ID.piti, ID.mana]) {
    await test.step(`ค่าถูกต้อง ${v}`, async () => {
      await page.goto('/login');
      const tab = tid(page, 'login-tab-citizen');
      if (await tab.count()) await tab.click();
      await tid(page, 'thaid-id-input').fill(v);
      await expect(tid(page, 'thaid-submit')).toHaveText('เข้าสู่ระบบด้วย ThaiD (จำลอง)');
      await tid(page, 'thaid-submit').click();
      await expect(tid(page, 'otp-step')).toBeVisible();
      await expect(tid(page, 'thaid-error')).toBeHidden();
      const b = await okJson(await api.post('/api/auth/thaid/start', { data: { idNo: v } }), 200, `thaid/start ${v}`);
      expect(b.status).toBe('OTP_SENT');
    });
  }
});

/** UI: เริ่มด้วยเลขบัตร แล้วกรอก OTP (ถ้าถูกล็อกตั้งแต่ขั้นเลขบัตรก็คืน) */
async function uiStart(page: Page, idNo: string) {
  await page.goto('/login');
  const tab = tid(page, 'login-tab-citizen');
  if (await tab.count()) await tab.click();
  await tid(page, 'thaid-id-input').fill(idNo);
  await tid(page, 'thaid-submit').click();
  await expect(tid(page, 'otp-step').or(tid(page, 'lock-message')).first()).toBeVisible();
}
async function uiOtp(page: Page, otp: string) {
  if (await tid(page, 'otp-input').isVisible()) {
    await tid(page, 'otp-input').fill(otp);
    await tid(page, 'otp-submit').click();
  }
}

test('TC-AUTH-02 · OTP ผิด 3 ครั้งล็อก 15 นาที', async ({ env }) => {
  const piti = ID.piti;
  await test.step('API ขั้น 1–8', async () => {
    const a = await env.anon();
    await expectStatus(await a.post('/api/auth/thaid/start', { data: { idNo: piti } }), 200, 'start ปิติ');
    const v = (otp: string) => a.post('/api/auth/thaid/verify', { data: { idNo: piti, otp } });
    let b = await expectApiError(await v('000000'), 401, 'OTP_INVALID', 'ขั้น 1 OTP ผิดครั้งที่ 1', OTP_WRONG);
    expect(b.attemptsLeft, 'ขั้น 1 attemptsLeft').toBe(2);
    b = await expectApiError(await v('000000'), 401, 'OTP_INVALID', 'ขั้น 2 OTP ผิดครั้งที่ 2');
    expect(b.attemptsLeft, 'ขั้น 2 attemptsLeft').toBe(1);
    b = await expectApiError(await v('000000'), 423, 'LOCKED', 'ขั้น 3 OTP ผิดครั้งที่ 3', LOCK_MSG);
    expect(new Date(b.lockedUntil).getTime(), `ขั้น 3 lockedUntil=${b.lockedUntil} คาดหวัง 09:15:00+07:00`).toBe(
      new Date('2026-12-01T09:15:00+07:00').getTime(),
    );
    await expectApiError(await v(OTP), 423, 'LOCKED', 'ขั้น 4 OTP ถูกขณะล็อก');
    await test.step('ขั้น 5 สมชายล็อกอินได้ระหว่างที่ปิติถูกล็อก', async () => {
      await env.loginC(ID.somchai);
    });
    await env.clock('2026-12-01T09:14:59+07:00');
    const a6 = await env.anon();
    const s6 = await a6.post('/api/auth/thaid/start', { data: { idNo: piti } });
    if (s6.status() === 200) {
      await expectApiError(await a6.post('/api/auth/thaid/verify', { data: { idNo: piti, otp: OTP } }), 423, 'LOCKED', 'ขั้น 6 ที่ 09:14:59');
    } else {
      await expectApiError(s6, 423, 'LOCKED', 'ขั้น 6 ที่ 09:14:59 (start)');
    }
    await env.clock('2026-12-01T09:15:00+07:00');
    const a7 = await env.anon();
    await expectStatus(await a7.post('/api/auth/thaid/start', { data: { idNo: piti } }), 200, 'ขั้น 7 start หลังปลดล็อก');
    b = await expectApiError(await a7.post('/api/auth/thaid/verify', { data: { idNo: piti, otp: '000000' } }), 401, 'OTP_INVALID', 'ขั้น 7 ปลดล็อกแล้ว');
    expect(b.attemptsLeft, 'ขั้น 7 ตัวนับเริ่มใหม่').toBe(2);
    const ok = await okJson(await a7.post('/api/auth/thaid/verify', { data: { idNo: piti, otp: OTP } }), 200, 'ขั้น 8 OTP ถูก');
    expect(ok.registered).toBe(true);
  });

  await test.step('UI ขั้น 1–4 และ 6–8 (RESET)', async () => {
    await env.reset();
    const page = await env.page();
    await uiStart(page, piti);
    await uiOtp(page, '000000');
    await expect(tid(page, 'otp-error')).toHaveText(OTP_WRONG);
    await expect(tid(page, 'otp-attempts-left')).toHaveText('เหลือ 2 ครั้ง');
    await uiOtp(page, '000000');
    await expect(tid(page, 'otp-attempts-left')).toHaveText('เหลือ 1 ครั้ง');
    await uiOtp(page, '000000');
    await expect(tid(page, 'lock-message')).toHaveText(LOCK_MSG);
    await expect(tid(page, 'lock-until')).toHaveAttribute('data-iso', '2026-12-01T09:15:00+07:00');
    await uiStart(page, piti);
    await uiOtp(page, OTP);
    await expect(tid(page, 'lock-message'), 'ขั้น 4 ยังล็อกแม้ OTP ถูก').toHaveText(LOCK_MSG);
    await env.clock('2026-12-01T09:14:59+07:00');
    await uiStart(page, piti);
    await uiOtp(page, OTP);
    await expect(tid(page, 'lock-message'), 'ขั้น 6 ที่ 14:59 ยังล็อก').toHaveText(LOCK_MSG);
    await env.clock('2026-12-01T09:15:00+07:00');
    await uiStart(page, piti);
    await uiOtp(page, '000000');
    await expect(tid(page, 'otp-attempts-left'), 'ขั้น 7 ตัวนับเริ่มใหม่').toHaveText('เหลือ 2 ครั้ง');
    await uiOtp(page, OTP);
    await expectPath(page, '/citizen', 'ขั้น 8 ล็อกอินสำเร็จ');
  });

  await test.step('ขั้น 9 RESET · ผิด 2 → ถูก → ออก → ผิด 2 ไม่ล็อก', async () => {
    await env.reset();
    const a = await env.anon();
    await expectStatus(await a.post('/api/auth/thaid/start', { data: { idNo: piti } }), 200, 'start');
    const v = (otp: string) => a.post('/api/auth/thaid/verify', { data: { idNo: piti, otp } });
    await expectApiError(await v('000000'), 401, 'OTP_INVALID', 'รอบแรกผิดครั้งที่ 1');
    await expectApiError(await v('000000'), 401, 'OTP_INVALID', 'รอบแรกผิดครั้งที่ 2');
    await expectStatus(await v(OTP), 200, 'OTP ถูก');
    await expectStatus(await a.post('/api/auth/logout'), 204, 'logout');
    await expectStatus(await a.post('/api/auth/thaid/start', { data: { idNo: piti } }), 200, 'start รอบใหม่');
    let b = await expectApiError(await v('000000'), 401, 'OTP_INVALID', 'รอบใหม่ผิดครั้งที่ 1');
    expect(b.attemptsLeft).toBe(2);
    b = await expectApiError(await v('000000'), 401, 'OTP_INVALID', 'รอบใหม่ผิดครั้งที่ 2 ต้องยังไม่ล็อก');
    expect(b.attemptsLeft, 'รอบใหม่ครั้งที่ 2 เหลือ 1').toBe(1);
  });
});

test('TC-AUTH-03 · ลงทะเบียนครั้งแรก', async ({ env }) => {
  const page = await env.page();
  await uiLoginCitizen(page, ID.mana);
  await expectPath(page, '/register', 'มานะยังไม่ลงทะเบียน');
  const name = tid(page, 'reg-name');
  await expect(name).toHaveValue('มานะ ตั้งใจ');
  await expect(name, 'reg-name readOnly').toHaveJSProperty('readOnly', true);
  await name.focus();
  await page.keyboard.type('x');
  await expect(name, 'พิมพ์แล้วค่าไม่เปลี่ยน').toHaveValue('มานะ ตั้งใจ');

  const MOBILE_ERR = 'เบอร์มือถือต้องเป็นตัวเลข 10 หลักขึ้นต้นด้วย 0';
  for (const m of ['081234567', '08123456789', '1812345678', '08123abcde']) {
    await test.step(`เบอร์ ${m}`, async () => {
      await tid(page, 'reg-mobile').fill(m);
      await tid(page, 'reg-consent').check();
      await tid(page, 'reg-submit').click();
      await expect(tid(page, 'reg-error-mobile')).toHaveText(MOBILE_ERR);
      await expectPath(page, '/register');
    });
  }
  await test.step('ไม่ติ๊กยินยอม', async () => {
    await tid(page, 'reg-mobile').fill('0845678901');
    await tid(page, 'reg-consent').uncheck();
    await tid(page, 'reg-submit').click();
    await expect(tid(page, 'reg-error-consent')).toHaveText('กรุณายินยอมการประมวลผลข้อมูลส่วนบุคคล (PDPA)');
    await expectPath(page, '/register');
  });
  await test.step('ลงทะเบียนสำเร็จ', async () => {
    await tid(page, 'reg-mobile').fill('0845678901');
    await tid(page, 'reg-email').fill('');
    await tid(page, 'reg-consent').check();
    await tid(page, 'reg-submit').click();
    await expectPath(page, '/citizen');
    await expect(tid(page, 'citizen-welcome')).toHaveText('สวัสดี มานะ ตั้งใจ');
  });
  await test.step('ออกแล้วเข้าใหม่ไม่ผ่าน /register', async () => {
    await tid(page, 'logout-btn').click();
    await expectPath(page, '/login');
    await uiLoginCitizen(page, ID.mana);
    await expectPath(page, '/citizen');
  });
  await test.step('ขั้น 8 RESET · API register', async () => {
    await env.reset();
    const a = await env.loginC(ID.mana, false);
    await expectApiError(await a.post('/api/auth/register', { data: { mobile: '081234567', email: '', consent: true } }), 400, 'INVALID_MOBILE', 'register 9 หลัก');
    await expectApiError(await a.post('/api/auth/register', { data: { mobile: '0845678901', email: '', consent: false } }), 400, 'CONSENT_REQUIRED', 'register consent:false');
  });
});

test('TC-AUTH-04 · เจ้าหน้าที่ SSO จำลองและหน้าตั้งต้นตามบทบาท', async ({ env }) => {
  const rows = [
    { u: 'off.reg1', path: '/officer/queue', name: 'เจ้าหน้าที่ทะเบียน 1', role: 'เจ้าหน้าที่', code: 'officer', dept: 'registry' },
    { u: 'off.reg2', path: '/officer/queue', name: 'เจ้าหน้าที่ทะเบียน 2', role: 'เจ้าหน้าที่', code: 'officer', dept: 'registry' },
    { u: 'off.works1', path: '/officer/queue', name: 'เจ้าหน้าที่โยธา 1', role: 'เจ้าหน้าที่', code: 'officer', dept: 'works' },
    { u: 'head1', path: '/head/approvals', name: 'หัวหน้าฝ่าย', role: 'หัวหน้าฝ่าย', code: 'head' },
    { u: 'exec1', path: '/dashboard', name: 'ผู้บริหาร', role: 'ผู้บริหาร', code: 'executive' },
    { u: 'audit1', path: '/audit', name: 'ผู้ตรวจสอบภายใน', role: 'ผู้ตรวจสอบภายใน', code: 'auditor' },
    { u: 'admin1', path: '/admin/services', name: 'ผู้ดูแลระบบ', role: 'ผู้ดูแลระบบ', code: 'admin' },
  ];
  const page = await env.page();
  for (const r of rows) {
    await test.step(r.u, async () => {
      await page.goto('/login');
      await tid(page, 'login-tab-staff').click();
      await expect(tid(page, 'staff-submit')).toHaveText('เข้าสู่ระบบเจ้าหน้าที่ (SSO ภาครัฐ จำลอง)');
      await uiLoginStaff(page, r.u);
      await expectPath(page, r.path, `${r.u} หน้าตั้งต้น`);
      await expect(tid(page, 'user-name')).toHaveText(r.name);
      await expect(tid(page, 'user-role')).toHaveText(r.role);
      await expect(tid(page, 'user-role')).toHaveAttribute('data-role', r.code);
      if (r.dept) await expect(tid(page, 'user-role')).toHaveAttribute('data-dept', r.dept);
      await tid(page, 'logout-btn').click();
      await expectPath(page, '/login', `${r.u} logout`);
    });
  }
  await test.step('หลังออกจากระบบเปิด /officer/queue → /login', async () => {
    await page.goto('/officer/queue');
    await expectPath(page, '/login');
  });
  const api = await env.anon();
  for (const [u, p] of [['off.reg1', 'wrong'], ['nobody', PW], [ID.somchai, PW]]) {
    await test.step(`ผิด: ${u} / ${p}`, async () => {
      await uiLoginStaff(page, u, p);
      await expect(tid(page, 'staff-error')).toHaveText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
      expect(pathOf(page)).toBe('/login');
      await expectApiError(
        await api.post('/api/auth/staff/login', { data: { username: u, password: p } }),
        401,
        'INVALID_CREDENTIALS',
        `staff/login ${u}`,
        'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
      );
    });
  }
  void OTP;
});
