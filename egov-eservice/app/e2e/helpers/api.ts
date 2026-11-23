/**
 * สูตรกลางของ TEST-PLAN ข้อ 0: RESET · CLOCK · LOGIN_C · LOGIN_S · NEW_PAID
 * - fixture `env` เรียก RESET ก่อนทุก TC เสมอ (ทุก TC เริ่มด้วย POST /api/test/reset)
 * - env.reset() ปิด request/browser context เก่าทั้งหมด → หลัง RESET ต้องล็อกอินใหม่เสมอ (CONTRACT 0.9)
 * - ทุก assert บอก "คาดหวัง" กับ "ค่าจริง" (expect ของ Playwright แสดง Expected/Received + ข้อความกำกับ)
 */
import {
  test as base,
  expect,
  request as pwRequest,
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Locator,
  Page,
} from '@playwright/test';
import * as fs from 'fs';
import * as zlib from 'zlib';
import { FileSpec, tf } from './files';

export { expect };
export const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const T0 = '2026-12-01T09:00:00+07:00';
export const PW = 'Test@1234';
export const OTP = '123456';

export const ID = {
  somchai: '1101700123456',
  somying: '3100600987659',
  mana: '5500400111221',
  piti: '1909900555015',
  badChecksum: '1101700123457',
} as const;

export type Svc = 'SV-01' | 'SV-02' | 'SV-03';

/** เลขคำขอปี 2569 จากลำดับ เช่น cn(25) = EG-2569-000025 */
export const cn = (n: number) => `EG-2569-${String(n).padStart(6, '0')}`;
/** เงินรูปแบบจอ ฿1,010 */
export const baht = (n: number) => `฿${n.toLocaleString('en-US')}`;

export const STATUS_TH: Record<string, string> = {
  DRAFT: 'ร่าง',
  PENDING_PAYMENT: 'รอชำระเงิน',
  SUBMITTED: 'ส่งคำขอแล้ว',
  IN_REVIEW: 'กำลังตรวจสอบ',
  NEED_FIX: 'รอแก้ไขเอกสาร',
  PENDING_APPROVAL: 'รออนุมัติ',
  APPROVED: 'อนุมัติ',
  COMPLETED: 'เสร็จสิ้น',
  REJECTED: 'ไม่อนุมัติ',
  CANCELLED: 'ยกเลิก',
};
export const LEVEL_TH: Record<string, string> = {
  normal: 'ปกติ',
  near: 'ใกล้ครบกำหนด',
  overdue: 'เกินกำหนด',
  paused: 'หยุดนับ',
  closed: 'ปิดแล้ว',
};

/** เอกสารบังคับตาม CONTRACT 4.3 / TEST-DATA 11 */
export const REQUIRED_DOCS: Record<Svc, { docKey: string; file: string }[]> = {
  'SV-01': [{ docKey: 'id-card', file: 'id-card.pdf' }],
  'SV-02': [
    { docKey: 'id-card', file: 'id-card.pdf' },
    { docKey: 'map', file: 'map.pdf' },
  ],
  'SV-03': [
    { docKey: 'id-card', file: 'id-card.pdf' },
    { docKey: 'plan', file: 'plan.pdf' },
    { docKey: 'deed', file: 'deed.pdf' },
  ],
};

// ---------------------------------------------------------------- assert helpers

async function bodySnippet(res: APIResponse) {
  try {
    return (await res.text()).slice(0, 400);
  } catch {
    return '<no body>';
  }
}

/** ตรวจ HTTP status ตรงตัว · ถ้าไม่ตรงแสดงค่าคาดหวัง ค่าจริง และ body */
export async function expectStatus(res: APIResponse, status: number, label: string) {
  const actual = res.status();
  if (actual !== status) {
    const body = await bodySnippet(res);
    expect(actual, `${label}: คาดหวัง HTTP ${status} ได้จริง ${actual} · body=${body}`).toBe(status);
  }
}

/** ตรวจ error ตาม CONTRACT 5: HTTP + code (+ message ตรงตัว) แล้วคืน body */
export async function expectApiError(res: APIResponse, status: number, code: string, label: string, message?: string) {
  await expectStatus(res, status, label);
  const b = await res.json().catch(() => ({}) as any);
  expect(b.code, `${label}: code คาดหวัง ${code}`).toBe(code);
  if (message !== undefined) expect(b.message, `${label}: message คาดหวัง "${message}"`).toBe(message);
  return b;
}

/** ตรวจ status แล้วคืน JSON */
export async function okJson(res: APIResponse, status: number, label: string): Promise<any> {
  await expectStatus(res, status, label);
  return res.json();
}

// ---------------------------------------------------------------- Env (fixture)

export class Env {
  private reqs: APIRequestContext[] = [];
  private ctxs: BrowserContext[] = [];
  private hookCtx: APIRequestContext | null = null;
  /** videoDir: ตั้งเมื่อ PW_VIDEO_DIR มีค่าเท่านั้น (ใช้ทำ GIF ในรายงาน ไม่กระทบผลทดสอบ) */
  constructor(public browser: Browser, private videoDir?: string) {}

  async dispose() {
    for (const c of this.ctxs.splice(0)) await c.close().catch(() => {});
    for (const r of this.reqs.splice(0)) await r.dispose().catch(() => {});
    this.hookCtx = null;
  }

  /** RESET: POST /api/test/reset → 200 now = 2026-12-01T09:00:00+07:00 · ทิ้ง cookie/context เดิมทั้งหมด */
  async reset() {
    await this.dispose();
    const r = await pwRequest.newContext({ baseURL: BASE_URL });
    try {
      const res = await r.post('/api/test/reset');
      const b = await okJson(res, 200, 'RESET POST /api/test/reset');
      expect(b.ok, 'RESET ok').toBe(true);
      expect(b.now, 'RESET now').toBe(T0);
    } finally {
      await r.dispose();
    }
  }

  /** request context ใหม่ที่ไม่มี cookie */
  async anon(): Promise<APIRequestContext> {
    const r = await pwRequest.newContext({ baseURL: BASE_URL });
    this.reqs.push(r);
    return r;
  }

  /** context สำหรับ /api/test/* (ไม่ล็อกอิน) */
  async hook(): Promise<APIRequestContext> {
    if (!this.hookCtx) this.hookCtx = await this.anon();
    return this.hookCtx;
  }

  /** CLOCK(t): PUT /api/test/clock (นาฬิกาแช่แข็ง) */
  async clock(now: string) {
    const res = await (await this.hook()).put('/api/test/clock', { data: { now } });
    const b = await okJson(res, 200, `CLOCK(${now})`);
    expect(new Date(b.now).getTime(), `CLOCK ตอบ now=${b.now} คาดหวัง ${now}`).toBe(new Date(now).getTime());
  }

  /** POST /api/test/payments/<ref>/pay */
  async pay(ref: string, amount: number): Promise<APIResponse> {
    return (await this.hook()).post(`/api/test/payments/${ref}/pay`, { data: { amount } });
  }

  /** LOGIN_C: thaid/start + thaid/verify OTP 123456 → request context ที่มี cookie */
  async loginC(idNo: string, expectRegistered = true): Promise<APIRequestContext> {
    const r = await this.anon();
    const s = await r.post('/api/auth/thaid/start', { data: { idNo } });
    const sb = await okJson(s, 200, `LOGIN_C ${idNo} thaid/start`);
    expect(sb.status, 'thaid/start status').toBe('OTP_SENT');
    const v = await r.post('/api/auth/thaid/verify', { data: { idNo, otp: OTP } });
    const vb = await okJson(v, 200, `LOGIN_C ${idNo} thaid/verify`);
    expect(vb.registered, `LOGIN_C ${idNo} registered`).toBe(expectRegistered);
    return r;
  }

  /** LOGIN_S: POST /api/auth/staff/login รหัสผ่าน Test@1234 */
  async loginS(username: string): Promise<APIRequestContext> {
    const r = await this.anon();
    const res = await r.post('/api/auth/staff/login', { data: { username, password: PW } });
    await expectStatus(res, 200, `LOGIN_S ${username}`);
    return r;
  }

  /** browser page ที่ใช้ cookie ของ request context (หรือไม่ล็อกอินถ้าไม่ส่ง) */
  async page(req?: APIRequestContext, viewport?: { width: number; height: number }): Promise<Page> {
    const storageState = req ? await req.storageState() : undefined;
    const ctx = await this.browser.newContext({
      baseURL: BASE_URL,
      storageState,
      locale: 'th-TH',
      timezoneId: 'Asia/Bangkok',
      acceptDownloads: true,
      viewport: viewport ?? { width: 1280, height: 800 },
      ...(this.videoDir ? { recordVideo: { dir: this.videoDir, size: viewport ?? { width: 1280, height: 800 } } } : {}),
    });
    this.ctxs.push(ctx);
    return ctx.newPage();
  }
}

export const test = base.extend<{ env: Env }>({
  env: async ({ browser }, use, testInfo) => {
    const vd = process.env.PW_VIDEO_DIR;
    const env = new Env(browser, vd ? `${vd}/${testInfo.title.split(' ')[0]}` : undefined);
    await env.reset(); // ทุก TC เริ่มด้วย RESET
    await use(env);
    await env.dispose();
  },
});

// ---------------------------------------------------------------- citizen API

export async function createDraft(req: APIRequestContext, service: Svc, opts: { qty?: number; area?: number } = {}) {
  const data: any = { serviceId: service };
  if (service === 'SV-01') data.qty = opts.qty ?? 1;
  if (service === 'SV-03') data.areaSqm = opts.area ?? 100;
  return req.post('/api/drafts', { data });
}

export async function createDraftOk(req: APIRequestContext, service: Svc, opts: { qty?: number; area?: number } = {}) {
  const b = await okJson(await createDraft(req, service, opts), 201, `POST /api/drafts ${service}`);
  expect(b.draftId, 'draftId').toMatch(/^DR-\d{4}$/);
  return b as { draftId: string; fee: number };
}

export async function uploadFile(req: APIRequestContext, draftId: string, docKey: string, f: FileSpec) {
  return req.post(`/api/drafts/${draftId}/files`, {
    multipart: { file: { name: f.name, mimeType: f.mimeType, buffer: f.buffer }, docKey },
  });
}

export async function uploadRequired(req: APIRequestContext, draftId: string, service: Svc) {
  for (const d of REQUIRED_DOCS[service]) {
    await expectStatus(await uploadFile(req, draftId, d.docKey, tf(d.file)), 201, `upload ${d.file} → ${draftId}`);
  }
}

export async function createQr(req: APIRequestContext, draftId: string) {
  const b = await okJson(await req.post(`/api/drafts/${draftId}/payment`), 201, `POST /api/drafts/${draftId}/payment`);
  return b as { ref: string; amount: number; qrCreatedAt: string; qrExpiresAt: string };
}

/** ร่าง + ไฟล์บังคับ + QR (ยังไม่ชำระ) */
export async function draftWithQr(req: APIRequestContext, service: Svc, opts: { qty?: number; area?: number } = {}) {
  const d = await createDraftOk(req, service, opts);
  await uploadRequired(req, d.draftId, service);
  const q = await createQr(req, d.draftId);
  return { draftId: d.draftId, fee: d.fee, ref: q.ref, amount: q.amount, qrExpiresAt: q.qrExpiresAt };
}

/**
 * NEW_PAID(ผู้ยื่น, บริการ, เวลา, ตัวเลือก): CLOCK → LOGIN_C → drafts → files → payment → pay → caseNo
 */
export async function newPaid(
  env: Env,
  o: { req?: APIRequestContext; idNo?: string; service?: Svc; qty?: number; area?: number; at?: string } = {},
) {
  if (o.at) await env.clock(o.at);
  const req = o.req ?? (await env.loginC(o.idNo ?? ID.somchai));
  const service = o.service ?? 'SV-01';
  const d = await draftWithQr(req, service, { qty: o.qty, area: o.area });
  const pb = await okJson(await env.pay(d.ref, d.fee), 200, `pay ${d.ref} amount ${d.fee}`);
  expect(pb.status, `pay ${d.ref} status`).toBe('PAID');
  const p = await okJson(await req.get(`/api/payments/${d.ref}`), 200, `GET /api/payments/${d.ref}`);
  expect(p.caseNo, `GET /api/payments/${d.ref} caseNo`).toBe(pb.caseNo);
  return { req, caseNo: pb.caseNo as string, receiptNo: pb.receiptNo as string, ref: d.ref, fee: d.fee, draftId: d.draftId };
}

export async function getCase(req: APIRequestContext, caseNo: string): Promise<any> {
  return okJson(await req.get(`/api/cases/${caseNo}`), 200, `GET /api/cases/${caseNo}`);
}

export async function myCases(req: APIRequestContext): Promise<any[]> {
  const b = await okJson(await req.get('/api/cases'), 200, 'GET /api/cases');
  return b.items;
}

export async function resubmit(req: APIRequestContext, caseNo: string) {
  return req.post(`/api/cases/${caseNo}/resubmit`);
}

// ---------------------------------------------------------------- officer / head API

export const claim = (r: APIRequestContext, c: string) => r.post(`/api/officer/cases/${c}/claim`);
export const ret = (r: APIRequestContext, c: string, reason: string) => r.post(`/api/officer/cases/${c}/return`, { data: { reason } });
export const forward = (r: APIRequestContext, c: string, note?: string) =>
  r.post(`/api/officer/cases/${c}/forward`, { data: note === undefined ? {} : { note } });
export const approve = (r: APIRequestContext, c: string) => r.post(`/api/cases/${c}/approve`);
export const reject = (r: APIRequestContext, c: string, reason: string) => r.post(`/api/cases/${c}/reject`, { data: { reason } });
export const issue = (r: APIRequestContext, c: string) => r.post(`/api/officer/cases/${c}/issue`);
export const unmask = (r: APIRequestContext, c: string, reason: string) => r.post(`/api/officer/cases/${c}/unmask`, { data: { reason } });

export async function queueItems(req: APIRequestContext, filter = 'all'): Promise<any[]> {
  const b = await okJson(await req.get(`/api/officer/queue?filter=${filter}`), 200, `GET /api/officer/queue?filter=${filter}`);
  return b.items;
}

export async function notiItems(req: APIRequestContext): Promise<any[]> {
  const b = await okJson(await req.get('/api/notifications'), 200, 'GET /api/notifications');
  return b.items;
}

export async function dashboard(req: APIRequestContext, period = '2026-12', service = 'ALL'): Promise<any> {
  return okJson(await req.get(`/api/dashboard?period=${period}&service=${service}`), 200, `GET /api/dashboard ${period} ${service}`);
}

export async function auditApi(req: APIRequestContext, q: Record<string, string> = {}): Promise<{ count: number; items: any[] }> {
  const qs = new URLSearchParams(q).toString();
  return okJson(await req.get(`/api/audit${qs ? '?' + qs : ''}`), 200, `GET /api/audit?${qs}`);
}

// ---------------------------------------------------------------- UI helpers

export const tid = (p: Page | Locator, id: string) => p.getByTestId(id);

/** แถวที่กรองด้วยแอตทริบิวต์ data-* (CONTRACT 0.1) */
export const rowBy = (p: Page | Locator, testid: string, attr: string, value: string) =>
  p.locator(`[data-testid="${testid}"][${attr}="${value}"]`);

export async function attrList(loc: Locator, attr: string): Promise<string[]> {
  return loc.evaluateAll((els, a) => els.map((e) => e.getAttribute(a as string) ?? ''), attr);
}

export async function textList(loc: Locator): Promise<string[]> {
  return loc.evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()));
}

/** รอจนลำดับ data-* ของแถวตรงที่คาดหวัง */
export async function expectAttrOrder(loc: Locator, attr: string, expected: string[], label: string) {
  await expect.poll(() => attrList(loc, attr), { message: `${label}: ลำดับ ${attr}`, timeout: 10_000 }).toEqual(expected);
}

export function pathOf(page: Page) {
  return new URL(page.url()).pathname;
}

export async function expectPath(page: Page, path: string, label = 'URL') {
  await expect.poll(() => pathOf(page), { message: `${label}: pathname คาดหวัง ${path}` }).toBe(path);
}

/** ล็อกอินประชาชนผ่านหน้า /login */
export async function uiLoginCitizen(page: Page, idNo: string) {
  await page.goto('/login');
  const tab = tid(page, 'login-tab-citizen');
  if (await tab.count()) await tab.click();
  await tid(page, 'thaid-id-input').fill(idNo);
  await tid(page, 'thaid-submit').click();
  await expect(tid(page, 'otp-step'), 'otp-step ต้องแสดงหลังเลขบัตรผ่าน').toBeVisible();
  await tid(page, 'otp-input').fill(OTP);
  await tid(page, 'otp-submit').click();
  await expect.poll(() => pathOf(page), { message: 'หลังยืนยัน OTP ต้องออกจาก /login' }).not.toBe('/login');
}

/** ล็อกอินเจ้าหน้าที่ผ่านแท็บเจ้าหน้าที่ */
export async function uiLoginStaff(page: Page, username: string, password = PW) {
  await page.goto('/login');
  await tid(page, 'login-tab-staff').click();
  await tid(page, 'staff-username').fill(username);
  await tid(page, 'staff-password').fill(password);
  await tid(page, 'staff-submit').click();
}

/** กรอกค่าในช่องแล้วยิง change (รองรับทั้งหน้าที่คำนวณตอน input และ change) */
export async function fillField(loc: Locator, value: string) {
  await loc.fill(value);
  await loc.dispatchEvent('change');
}

/** เปิดกล่องเหตุผล (ถ้ายังไม่เปิด) แล้วกรอก + ยืนยัน */
export async function submitReason(page: Page, btn: string, input: string, submit: string, reason: string) {
  if (!(await tid(page, input).isVisible())) await tid(page, btn).click();
  await tid(page, input).fill(reason);
  await tid(page, submit).click();
}

export async function workloadOf(page: Page) {
  await page.goto('/officer/queue');
  return tid(page, 'workload-count');
}

/** คลิกแล้วรับไฟล์ดาวน์โหลด */
export async function downloadBy(page: Page, target: Locator): Promise<{ buf: Buffer; name: string }> {
  const [d] = await Promise.all([page.waitForEvent('download'), target.click()]);
  const p = await d.path();
  return { buf: fs.readFileSync(p!), name: d.suggestedFilename() };
}

/** /audit: กรองบนจอ แล้วคืนแถว */
export async function auditUi(page: Page, f: { actor?: string; event?: string; from?: string; to?: string } = {}) {
  await page.goto('/audit');
  await tid(page, 'audit-filter-actor').fill(f.actor ?? '');
  await tid(page, 'audit-filter-event').selectOption(f.event ?? '');
  await tid(page, 'audit-filter-from').fill(f.from ?? '');
  await tid(page, 'audit-filter-to').fill(f.to ?? '');
  await tid(page, 'audit-apply-btn').click();
  await page.waitForLoadState('load');
}

export type AuditRow = { id: string; event: string; actor: string; caseNo: string; role: string; transition: string; detail: string; iso: string };
export async function auditRows(page: Page): Promise<AuditRow[]> {
  return tid(page, 'audit-row').evaluateAll((els) =>
    els.map((e) => {
      const q = (t: string) => e.querySelector(`[data-testid="${t}"]`);
      return {
        id: e.getAttribute('data-id') ?? '',
        event: e.getAttribute('data-event') ?? '',
        actor: e.getAttribute('data-actor') ?? '',
        caseNo: e.getAttribute('data-case-no') ?? '',
        role: (q('audit-role')?.textContent ?? '').trim(),
        transition: (q('audit-transition')?.textContent ?? '').trim(),
        detail: (q('audit-detail')?.textContent ?? '').trim(),
        iso: q('audit-time')?.getAttribute('data-iso') ?? '',
      };
    }),
  );
}

// ---------------------------------------------------------------- file oracles

function decodeLiteral(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, g: string) => {
    const map: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
    return map[g] ?? String.fromCharCode(parseInt(g, 8));
  });
}

function decodeHex(h: string): string {
  const clean = h.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i < clean.length; i += 2) out += String.fromCharCode(parseInt(clean.substr(i, 2).padEnd(2, '0'), 16));
  return out;
}

/** ข้อความที่เครื่องอ่านได้จาก PDF: ไบต์ดิบ + stream ที่ inflate แล้ว + ตัวดำเนินการ Tj/TJ */
export function pdfText(buf: Buffer): string {
  const raw = buf.toString('latin1');
  const parts: string[] = [raw];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const data = buf.subarray(start, end);
    for (const cut of [0, 1, 2]) {
      try {
        parts.push(zlib.inflateSync(data.subarray(0, data.length - cut)).toString('latin1'));
        break;
      } catch {
        /* not deflate */
      }
    }
  }
  const all = parts.join('\n');
  const lines: string[] = [];
  const tj = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|(<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\))\s*(?:Tj|'|")/g;
  while ((m = tj.exec(all))) {
    if (m[1] !== undefined) {
      const seg = m[1].match(/<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\)/g) || [];
      lines.push(seg.map((x) => (x.startsWith('<') ? decodeHex(x.slice(1, -1)) : decodeLiteral(x.slice(1, -1)))).join(''));
    } else {
      const x = m[2];
      lines.push(x.startsWith('<') ? decodeHex(x.slice(1, -1)) : decodeLiteral(x.slice(1, -1)));
    }
  }
  return all + '\n' + lines.join('\n');
}

/** เซลล์ข้อความทั้งหมดของชีตแรก xlsx */
export async function xlsxFirstSheet(buf: Buffer): Promise<string[][]> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: true }, (row: any, n: number) => {
    const vals: string[] = [];
    for (let c = 1; c <= Math.max(row.cellCount, 2); c++) vals.push(String(row.getCell(c).text ?? '').trim());
    rows[n - 1] = vals;
  });
  return rows.map((r) => r ?? []);
}

/** ตรวจว่าไม่มีข้อมูลส่วนบุคคล (BR-24): เลข 13 หลัก · เบอร์ 0xxxxxxxxx · ชื่อผู้ยื่น seed */
export function expectNoPii(text: string, label: string) {
  expect(text.match(/\d{13}/)?.[0] ?? null, `${label}: ห้ามพบเลข 13 หลัก`).toBeNull();
  expect(text.match(/0\d{9}/)?.[0] ?? null, `${label}: ห้ามพบเบอร์โทร 0\\d{9}`).toBeNull();
  for (const n of ['สมชาย', 'สมหญิง', 'ปิติ', 'มานะ']) expect(text.includes(n), `${label}: ห้ามพบชื่อ ${n}`).toBe(false);
}
