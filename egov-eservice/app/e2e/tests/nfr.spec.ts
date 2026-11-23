/**
 * หมวด NFR (TEST-PLAN ข้อ 16) · TC-NFR-01 … TC-NFR-04
 */
import * as fs from 'fs';
import * as path from 'path';
import AxeBuilder from '@axe-core/playwright';
import { APIRequestContext, Page, request as pwRequest } from '@playwright/test';
import {
  test,
  expect,
  Env,
  ID,
  OTP,
  T0,
  cn,
  tid,
  pathOf,
  expectPath,
  expectStatus,
  expectApiError,
  okJson,
  claim,
  newPaid,
  uiLoginCitizen,
  fillField,
  STATUS_TH,
  LEVEL_TH,
} from '../helpers/api';
import { tf } from '../helpers/files';

type Who = 'anon' | 'somchai' | 'mana' | 'off.reg1' | 'head1' | 'exec1' | 'audit1' | 'admin1';

/** ล็อกอินตามผู้ใช้ (cache ต่อ TC เพื่อไม่ล็อกอินซ้ำ) */
function logins(env: Env) {
  const cache = new Map<Who, APIRequestContext | undefined>();
  return async (who: Who): Promise<APIRequestContext | undefined> => {
    if (cache.has(who)) return cache.get(who);
    let r: APIRequestContext | undefined;
    if (who === 'anon') r = undefined;
    else if (who === 'somchai') r = await env.loginC(ID.somchai);
    else if (who === 'mana') r = await env.loginC(ID.mana, false);
    else r = await env.loginS(who);
    cache.set(who, r);
    return r;
  };
}

// ------------------------------------------------------------------ TC-NFR-01

const NFR01_PAGES: [Who, string][] = [
  ['anon', '/login'],
  ['somchai', '/citizen'],
  ['somchai', '/citizen/new/SV-03'],
  ['somchai', `/citizen/cases/${cn(13)}`],
  ['off.reg1', '/officer/queue'],
  ['off.reg1', `/officer/cases/${cn(20)}`],
  ['head1', '/head/approvals'],
  ['exec1', '/dashboard'],
  ['audit1', '/audit'],
  ['admin1', '/admin/services'],
  ['anon', '/verify/K7M2Q9XA'],
];
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

test('TC-NFR-01 · Responsive 375 / 768 / 1280', async ({ env }) => {
  const login = logins(env);
  const fails: string[] = [];
  let checks = 0;
  for (const vp of VIEWPORTS) {
    const pages = new Map<Who, Page>();
    for (const [who, url] of NFR01_PAGES) {
      if (!pages.has(who)) pages.set(who, await env.page(await login(who), vp));
      const page = pages.get(who)!;
      const res = await page.goto(url, { waitUntil: 'load' });
      if (res?.status() !== 200 || pathOf(page) !== url) fails.push(`${vp.width}px ${who} ${url}: เปิดหน้าไม่ได้ HTTP ${res?.status()} path=${pathOf(page)}`);
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      checks++;
      if (m.sw > m.iw) fails.push(`${vp.width}px ${who} ${url}: scrollWidth ${m.sw} > innerWidth ${m.iw}`);
    }
  }
  expect(checks, 'จำนวนการตรวจ (11 หน้า × 3 ขนาด)').toBe(33);

  await test.step('งานหลักที่ 375 px', async () => {
    const page = await env.page(undefined, { width: 375, height: 812 });
    await uiLoginCitizen(page, ID.somchai);
    await expectPath(page, '/citizen');
    await tid(page, 'start-service-SV-01').click();
    await expectPath(page, '/citizen/new/SV-01');
    await fillField(tid(page, 'qty-input'), '1');
    await expect(tid(page, 'fee-total')).toHaveText('฿20');
    await tid(page, 'to-upload-btn').click();
    const f = tf('id-card.pdf');
    await tid(page, 'upload-input-id-card').setInputFiles({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
    await expect(page.locator('[data-testid="file-item"][data-doc-key="id-card"]')).toHaveCount(1);
    await expect(tid(page, 'to-payment-btn')).toBeEnabled();
    await tid(page, 'to-payment-btn').click();
    const qr = tid(page, 'create-qr-btn');
    await expect(qr).toBeVisible();
    await qr.scrollIntoViewIfNeeded();
    const box = await qr.boundingBox();
    expect(box, 'create-qr-btn boundingBox').not.toBeNull();
    expect(box!.x, 'create-qr-btn x ≥ 0').toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, 'create-qr-btn x + width ≤ 375').toBeLessThanOrEqual(375);
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    expect(m.sw, `ขั้นชำระเงิน 375px scrollWidth (innerWidth ${m.iw})`).toBeLessThanOrEqual(m.iw);
  });

  expect(fails, `หน้าที่ล้นแนวนอน/เปิดไม่ได้ (${fails.length})`).toEqual([]);
});

// ------------------------------------------------------------------ TC-NFR-02

const NFR02_PAGES: [Who, string][] = [
  ['anon', '/login'],
  ['mana', '/register'],
  ['somchai', '/citizen'],
  ['somchai', '/citizen/new/SV-01'],
  ['somchai', `/citizen/cases/${cn(17)}`],
  ['off.reg1', '/officer/queue'],
  ['off.reg1', `/officer/cases/${cn(20)}`],
  ['head1', '/head/approvals'],
  ['exec1', '/dashboard'],
  ['audit1', '/audit'],
  ['admin1', '/admin/services'],
  ['off.reg1', '/notifications'],
  ['anon', '/verify/K7M2Q9XA'],
];

/** ช่องกรอกที่มองเห็นแต่ไม่มีชื่อที่เข้าถึงได้ */
async function unlabeled(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const els = Array.from(document.querySelectorAll('input, select, textarea')) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
    for (const el of els) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'hidden') continue;
      const st = getComputedStyle(el);
      const visible = el.getClientRects().length > 0 && st.visibility !== 'hidden' && st.display !== 'none';
      if (!visible) continue;
      if (['submit', 'button', 'reset'].includes(type) && (el as HTMLInputElement).value) continue;
      if (type === 'image' && el.getAttribute('alt')) continue;
      const aria = (el.getAttribute('aria-label') || '').trim();
      const lby = (el.getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => (document.getElementById(id)?.textContent || '').trim())
        .join('');
      const lab = Array.from((el as HTMLInputElement).labels || [])
        .map((l) => (l.textContent || '').trim())
        .join('');
      if (!aria && !lby && !lab) out.push(el.getAttribute('data-testid') || el.getAttribute('name') || el.outerHTML.slice(0, 80));
    }
    return out;
  });
}

/** สถานะ/ระดับต้องมีข้อความไทยตรงรหัส (ไม่ใช้สีอย่างเดียว) */
async function statusTexts(page: Page) {
  return page.evaluate(() => {
    const pick = (sel: string, attrs: string[]) =>
      Array.from(document.querySelectorAll(sel)).map((el) => {
        let code = '';
        for (const a of attrs) {
          code = el.getAttribute(a) || el.closest(`[${a}]`)?.getAttribute(a) || '';
          if (code) break;
        }
        const st = getComputedStyle(el);
        return { tid: el.getAttribute('data-testid') || '', code, text: (el.textContent || '').trim(), visible: el.getClientRects().length > 0 && st.visibility !== 'hidden' };
      });
    return [
      ...pick('[data-testid="case-status"], [data-testid="row-status"]', ['data-status']).map((x) => ({ ...x, kind: 'status' as const })),
      ...pick('[data-testid="sla-level"], [data-testid="row-sla-level"]', ['data-level', 'data-sla-level']).map((x) => ({ ...x, kind: 'level' as const })),
    ];
  });
}

async function focusInfo(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { tid: '', ring: false, desc: 'body' };
    const st = getComputedStyle(el);
    const ring = (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) || (st.boxShadow !== 'none' && st.boxShadow !== '');
    return { tid: el.getAttribute('data-testid') || '', ring, desc: el.getAttribute('data-testid') || el.tagName.toLowerCase() };
  });
}

test('TC-NFR-02 · WCAG: axe + คีย์บอร์ด + label + สถานะไม่ใช้สีอย่างเดียว', async ({ env }) => {
  const login = logins(env);
  const axeFails: string[] = [];
  const labelFails: string[] = [];

  await test.step('ส่วน A axe + ส่วน C label', async () => {
    const pages = new Map<Who, Page>();
    for (const [who, url] of NFR02_PAGES) {
      if (!pages.has(who)) pages.set(who, await env.page(await login(who)));
      const page = pages.get(who)!;
      await page.goto(url, { waitUntil: 'load' });
      if (pathOf(page) !== url) axeFails.push(`${who} ${url}: เปิดได้ path=${pathOf(page)} (ไม่ใช่หน้าที่ต้องการ)`);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      for (const v of r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical'))
        axeFails.push(`${url} [${v.impact}] ${v.id} × ${v.nodes.length}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
      for (const u of await unlabeled(page)) labelFails.push(`${url}: ${u}`);
    }
  });

  const keyFails: string[] = [];
  await test.step('ส่วน B คีย์บอร์ดอย่างเดียว', async () => {
    const page = await env.page();
    const tabTo = async (testid: string, max = 60) => {
      for (let i = 0; i <= max; i++) {
        const f = await focusInfo(page);
        if (f.tid === testid) {
          if (!f.ring) keyFails.push(`โฟกัสที่ ${testid} ไม่มี outline/box-shadow ที่มองเห็น`);
          return;
        }
        await page.keyboard.press('Tab');
        const g = await focusInfo(page);
        if (g.desc !== 'body' && !g.ring && g.tid !== testid) keyFails.push(`โฟกัสที่ ${g.desc} (${pathOf(page)}) ไม่มี outline/box-shadow`);
      }
      throw new Error(`กด Tab ${max} ครั้งแล้วยังไม่ถึง ${testid} ที่ ${pathOf(page)}`);
    };
    await page.goto('/login');
    await tabTo('thaid-id-input');
    await page.keyboard.type(ID.somchai);
    await page.keyboard.press('Enter');
    await expect(tid(page, 'otp-step'), 'otp-step หลัง Enter').toBeVisible();
    await tabTo('otp-input');
    await page.keyboard.type(OTP);
    await page.keyboard.press('Enter');
    await expectPath(page, '/citizen', 'หลัง OTP ด้วยคีย์บอร์ด');
    await tabTo('start-service-SV-01');
    await page.keyboard.press('Enter');
    await expectPath(page, '/citizen/new/SV-01', 'Enter ที่ start-service-SV-01');
    await tabTo('qty-input');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('1');
    await expect(tid(page, 'qty-input')).toHaveValue('1');
    await tabTo('to-upload-btn');
    await page.keyboard.press('Enter');
    await expect(tid(page, 'upload-input-id-card'), 'ขั้นแนบเอกสาร').toBeAttached();
    await tabTo('upload-input-id-card');
    const f = tf('id-card.pdf');
    await tid(page, 'upload-input-id-card').setInputFiles({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
    await expect(page.locator('[data-testid="file-item"][data-doc-key="id-card"]')).toHaveCount(1);
    await tabTo('to-payment-btn');
    await page.keyboard.press('Enter');
    await expect(tid(page, 'create-qr-btn'), 'ถึงขั้นชำระเงินด้วยคีย์บอร์ด').toBeVisible();
  });

  const statusFails: string[] = [];
  await test.step('ส่วน D สถานะไม่ใช้สีอย่างเดียว (+ forcedColors)', async () => {
    const targets: [Who, string][] = [
      ['somchai', '/citizen'],
      ['somchai', `/citizen/cases/${cn(17)}`],
      ['off.reg1', '/officer/queue'],
      ['off.reg1', `/officer/cases/${cn(20)}`],
    ];
    let seen = 0;
    for (const forced of [false, true]) {
      for (const [who, url] of targets) {
        const page = await env.page(await login(who));
        if (forced) await page.emulateMedia({ forcedColors: 'active' });
        await page.goto(url, { waitUntil: 'load' });
        for (const s of await statusTexts(page)) {
          seen++;
          const want = s.kind === 'status' ? STATUS_TH[s.code] : LEVEL_TH[s.code];
          const tag = `${forced ? '[forcedColors] ' : ''}${url} ${s.tid}[${s.code}]`;
          if (!want) statusFails.push(`${tag}: รหัสไม่อยู่ในตาราง CONTRACT 4.1/4.2`);
          else if (s.text !== want) statusFails.push(`${tag}: คาดหวังข้อความ "${want}" ได้จริง "${s.text}"`);
          if (!s.visible) statusFails.push(`${tag}: มองไม่เห็น`);
        }
        await page.context().close();
      }
    }
    expect(seen, 'ต้องพบ case-status/row-status/sla-level/row-sla-level อย่างน้อย 1').toBeGreaterThan(0);
  });

  expect(axeFails, `ส่วน A axe serious/critical (${axeFails.length})`).toEqual([]);
  expect(keyFails, `ส่วน B โฟกัสมองไม่เห็น (${keyFails.length})`).toEqual([]);
  expect(labelFails, `ส่วน C ช่องที่ไม่มีชื่อ (${labelFails.length})`).toEqual([]);
  expect(statusFails, `ส่วน D สถานะ/ระดับ (${statusFails.length})`).toEqual([]);
});

// ------------------------------------------------------------------ TC-NFR-03

async function snapshot(env: Env) {
  const clock = await okJson(await (await env.hook()).get('/api/test/clock'), 200, 'GET /api/test/clock');
  const reg1 = await env.loginS('off.reg1');
  const q = await okJson(await reg1.get('/api/officer/queue?filter=all'), 200, 'off.reg1 GET /api/officer/queue');
  const exec = await env.loginS('exec1');
  const dash = await okJson(await exec.get('/api/dashboard?period=2026-12&service=ALL'), 200, 'GET /api/dashboard');
  return {
    clock: clock.now,
    queue: (q.items as any[]).map((i) => ({ caseNo: i.caseNo, dueAt: i.dueAt, status: i.status, owner: i.owner ?? null })),
    dashboard: dash,
  };
}

test('TC-NFR-03 · Health เวลาโหลด และผลซ้ำได้', async ({ env }) => {
  await test.step('health', async () => {
    const anon = await env.anon();
    const res = await anon.get('/api/health');
    await expectStatus(res, 200, 'GET /api/health');
    expect(await res.json(), 'body /api/health ตรงตัว').toEqual({ status: 'ok' });
  });

  await test.step('เวลาโหลด ≤ 3,000 ms (รอบที่ 2)', async () => {
    const login = logins(env);
    const targets: [Who, string][] = [
      ['anon', '/login'],
      ['somchai', '/citizen'],
      ['off.reg1', '/officer/queue'],
      ['exec1', '/dashboard'],
      ['audit1', '/audit'],
    ];
    const times: Record<string, number> = {};
    for (const [who, url] of targets) {
      const page = await env.page(await login(who));
      await page.goto(url, { waitUntil: 'load' }); // อุ่นเครื่อง
      const t = Date.now();
      const res = await page.goto(url, { waitUntil: 'load' });
      times[url] = Date.now() - t;
      expect(res?.status(), `${url} HTTP`).toBe(200);
      expect(pathOf(page), `${url} ต้องเปิดหน้านั้นจริง`).toBe(url);
    }
    for (const [url, ms] of Object.entries(times)) expect(ms, `เวลาโหลด ${url} (ms) ทั้งหมด=${JSON.stringify(times)}`).toBeLessThanOrEqual(3000);
  });

  await test.step('ผลซ้ำได้ S1 = S2', async () => {
    await env.reset();
    const s1 = await snapshot(env);
    expect(s1.clock, 'clock หลัง RESET').toBe(T0);
    await env.clock('2026-12-10T12:00:00+07:00');
    const reg1 = await env.loginS('off.reg1');
    const c = await okJson(await claim(reg1, cn(28)), 200, `off.reg1 claim ${cn(28)}`);
    expect(c.owner).toBe('off.reg1');
    await newPaid(env, { idNo: ID.somchai, service: 'SV-01', qty: 1 });
    await env.reset();
    const s2 = await snapshot(env);
    expect(s2, 'S2 (หลัง RESET ครั้งที่ 2) ต้องเท่ากับ S1 ทุกค่า').toEqual(s1);
    expect(s2.clock).toBe(T0);
  });

  await test.step('นาฬิกาไม่มี offset → 400 INVALID_TIME', async () => {
    await expectApiError(await (await env.hook()).put('/api/test/clock', { data: { now: '2026-12-01 09:00' } }), 400, 'INVALID_TIME', 'PUT /api/test/clock "2026-12-01 09:00"');
    const now = await okJson(await (await env.hook()).get('/api/test/clock'), 200, 'GET /api/test/clock');
    expect(now.now, 'นาฬิกาไม่เปลี่ยนหลังค่าผิด').toBe(T0);
  });

  await test.step('ปิด hook เมื่อไม่ตั้ง TEST_MODE (ถ้ามี NO_TEST_MODE_URL)', async () => {
    const url = process.env.NO_TEST_MODE_URL;
    if (!url) {
      test.info().annotations.push({ type: 'note', description: 'ไม่ได้ตั้ง NO_TEST_MODE_URL · ข้ามข้อ "ปิด hook" (TEST-PLAN: ถ้ารันเว็บได้สองโหมด)' });
      return;
    }
    const r = await pwRequest.newContext({ baseURL: url.replace(/\/+$/, '') });
    try {
      await expectStatus(await r.post('/api/test/reset'), 404, `${url} POST /api/test/reset (ไม่ตั้ง TEST_MODE)`);
      await expectStatus(await r.get('/api/health'), 200, `${url} GET /api/health`);
    } finally {
      await r.dispose();
    }
  });
});

// ------------------------------------------------------------------ TC-NFR-04

function findDbPath(): string {
  if (process.env.DB_PATH) return path.resolve(process.env.DB_PATH);
  for (const p of ['../data/app.db', '../data/egov.db', '../data/db.sqlite', '../data/app.sqlite']) {
    const abs = path.resolve(__dirname, '..', p);
    if (fs.existsSync(abs)) return abs;
  }
  return '';
}

test('TC-NFR-04 · เข้ารหัสข้อมูลส่วนบุคคลที่เก็บ (inspection)', async ({ env }) => {
  await test.step('มานะลงทะเบียน เบอร์ 0845678901', async () => {
    const mana = await env.loginC(ID.mana, false);
    await expectStatus(await mana.post('/api/auth/register', { data: { mobile: '0845678901', email: '', consent: true } }), 201, 'มานะ POST /api/auth/register');
  });

  const db = findDbPath();
  expect(db, 'ต้องตั้ง DB_PATH ให้ชี้ไฟล์ฐานข้อมูลของเว็บ (หรือมีไฟล์ใน app/data)').not.toBe('');
  expect(fs.existsSync(db), `ไฟล์ฐานข้อมูล ${db} ต้องมีอยู่`).toBe(true);
  // ไฟล์หลัก + WAL/journal (SQLite) + log (ถ้าตั้ง LOG_PATH)
  const files = [db, `${db}-wal`, `${db}-journal`, `${db}-shm`, ...(process.env.LOG_PATH ? [process.env.LOG_PATH] : [])].filter((f) => fs.existsSync(f));
  const bufs = files.map((f) => ({ f, b: fs.readFileSync(f) }));

  const VALUES = [
    '1101700123456', '3100600987659', '1909900555015', '5500400111221',
    '0812345678', '0823456789', '0834567890', '0845678901',
    '1-1017-00123-45-6', '3-1006-00987-65-9', '1-9099-00555-01-5', '5-5004-00111-22-1',
  ];
  const count = (b: Buffer, needle: Buffer) => {
    let n = 0;
    for (let i = b.indexOf(needle); i >= 0; i = b.indexOf(needle, i + 1)) n++;
    return n;
  };
  const found: Record<string, number> = {};
  for (const v of VALUES) {
    const ascii = Buffer.from(v, 'utf8');
    const utf16 = Buffer.from(v, 'utf16le');
    found[v] = bufs.reduce((s, { b }) => s + count(b, ascii) + count(b, utf16), 0);
  }
  const zero = Object.fromEntries(VALUES.map((v) => [v, 0]));
  expect(found, `จำนวนครั้งที่พบค่าตรงตัวในไฟล์ ${files.join(', ')} (ต้องเป็น 0 ทุกค่า)`).toEqual(zero);

  await test.step('ตัวควบคุมบวก: สมชายยังถอดรหัสได้', async () => {
    const somchai = await env.loginC(ID.somchai);
    const c = await okJson(await somchai.get(`/api/cases/${cn(5)}`), 200, `สมชาย GET /api/cases/${cn(5)}`);
    expect(c.idNo, 'idNo ที่ถอดรหัสแล้ว').toBe('1101700123456');
  });

  test.info().annotations.push({
    type: 'note',
    description: `ตรวจไฟล์: ${files.join(', ')} · วิธีเข้ารหัสที่ใช้ ให้ผู้ทดสอบบันทึกในรายงาน (เช่น AES-256-GCM) · HTTPS = Q-08 ไม่ทดสอบที่นี่`,
  });
});
