import {
  test, expect, tid, rowBy, ID, cn, T0, textList, expectStatus, expectApiError, unmask, auditUi, auditRows, submitReason,
} from '../helpers/api';

const MASK_RE = /^X-XXXX-XXXXX-\d{2}-\d$/;

test('TC-PDPA-01 · ปิดบังเลขบัตรบนจอ', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const page = await env.page(reg2);
  await page.goto('/officer/queue');
  const masks = await textList(tid(page, 'row-id-masked'));
  expect(masks.length, 'มีแถวคิว').toBeGreaterThan(0);
  for (const m of masks) expect(m).toMatch(MASK_RE);
  await expect(tid(rowBy(page, 'queue-row', 'data-case-no', cn(25)), 'row-id-masked')).toHaveText('X-XXXX-XXXXX-65-9');
  await expect(tid(rowBy(page, 'queue-row', 'data-case-no', cn(26)), 'row-id-masked')).toHaveText('X-XXXX-XXXXX-45-6');

  await page.goto(`/officer/cases/${cn(25)}`);
  await expect(tid(page, 'applicant-id')).toHaveText('X-XXXX-XXXXX-65-9');
  const html = await page.content();
  expect(html.includes('3100600987659'), 'HTML ห้ามมีเลขเต็ม 13 หลัก').toBe(false);
  expect(html.includes('3-1006-00987-65-9'), 'HTML ห้ามมีเลขเต็มแบบขีด').toBe(false);

  const hp = await env.page(await env.loginS('head1'));
  await hp.goto(`/officer/cases/${cn(25)}`);
  await expect(tid(hp, 'applicant-id')).toHaveText('X-XXXX-XXXXX-65-9');

  const yp = await env.page(await env.loginC(ID.somying));
  await yp.goto(`/citizen/cases/${cn(25)}`);
  await expect(tid(yp, 'case-id-full')).toHaveText('3-1006-00987-65-9');
  const cp = await env.page(await env.loginC(ID.somchai));
  await cp.goto(`/citizen/cases/${cn(20)}`);
  await expect(tid(cp, 'case-id-full')).toHaveText('1-1017-00123-45-6');
});

function findKey(o: any, key: string, path = '$'): string | null {
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      const r = findKey(o[i], key, `${path}[${i}]`);
      if (r) return r;
    }
  } else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (k === key) return `${path}.${k}`;
      const r = findKey(v, key, `${path}.${k}`);
      if (r) return r;
    }
  }
  return null;
}

test('TC-PDPA-02 · API (JSON) ไม่ส่งเลขบัตรเต็ม', async ({ env }) => {
  const urls = [
    '/api/officer/queue?filter=all',
    `/api/cases/${cn(25)}`,
    `/api/cases/${cn(26)}`,
    `/api/cases/${cn(20)}`,
    '/api/notifications',
    `/api/cases/${cn(25)}/files`,
  ];
  for (const user of ['off.reg1', 'head1']) {
    await test.step(user, async () => {
      const req = await env.loginS(user);
      for (const u of urls) {
        const res = await req.get(u);
        await expectStatus(res, 200, `${user} GET ${u}`);
        expect(res.headers()['content-type'] ?? '', `${user} ${u} content-type`).toContain('application/json');
        const body = await res.json();
        const s = JSON.stringify(body);
        expect(s.match(/\d{13}/)?.[0] ?? null, `${user} ${u}: ห้ามพบ \\d{13}`).toBeNull();
        expect(s.match(/\d-\d{4}-\d{5}-\d{2}-\d/)?.[0] ?? null, `${user} ${u}: ห้ามพบรูปแบบ d-dddd-ddddd-dd-d`).toBeNull();
        expect(findKey(body, 'idNo'), `${user} ${u}: ห้ามมี key idNo`).toBeNull();
        for (const id of [ID.somying, ID.somchai, ID.piti]) expect(s.includes(id), `${user} ${u}: ห้ามพบ ${id}`).toBe(false);
        const masks: string[] = [];
        if (Array.isArray(body.items)) for (const it of body.items) if ('idMasked' in it) masks.push(it.idMasked);
        if ('idMasked' in body) masks.push(body.idMasked);
        if (u.startsWith('/api/officer/queue')) expect(masks.length, 'คิวต้องมี idMasked ทุกแถว').toBe(body.items.length);
        if (/^\/api\/cases\/EG-\d{4}-\d{6}$/.test(u)) expect(masks.length, `${u} ต้องมี idMasked`).toBe(1);
        for (const m of masks) expect(m, `${user} ${u} idMasked`).toMatch(MASK_RE);
      }
    });
  }
});

test('TC-PDPA-03 · แสดงเลขเต็มต้องมีเหตุผลและบันทึก Audit', async ({ env }) => {
  const reg2 = await env.loginS('off.reg2');
  const page = await env.page(reg2);
  await page.goto(`/officer/cases/${cn(25)}`);
  for (const r of ['', '   ']) {
    await submitReason(page, 'show-full-id-btn', 'unmask-reason', 'unmask-submit', r);
    await expect(tid(page, 'unmask-error'), `เหตุผล "${r}"`).toHaveText('กรุณากรอกเหตุผล');
    await expect(tid(page, 'full-id')).toHaveCount(0);
    await expectApiError(await unmask(reg2, cn(25), r), 400, 'REASON_REQUIRED', `API unmask "${r}"`, 'กรุณากรอกเหตุผล');
  }
  await submitReason(page, 'show-full-id-btn', 'unmask-reason', 'unmask-submit', 'ตรวจสอบตัวตนซ้ำ');
  await expect(tid(page, 'full-id')).toHaveText('3-1006-00987-65-9');
  await page.reload();
  await expect(tid(page, 'applicant-id')).toHaveText('X-XXXX-XXXXX-65-9');
  await expect(tid(page, 'full-id')).toHaveCount(0);

  const ap = await env.page(await env.loginS('audit1'));
  await auditUi(ap, { event: 'UNMASK' });
  await expect(tid(ap, 'audit-count')).toHaveText('1');
  const rows = await auditRows(ap);
  expect(rows.length).toBe(1);
  expect(rows[0].actor).toBe('off.reg2');
  expect(rows[0].role).toBe('officer');
  expect(rows[0].event).toBe('UNMASK');
  expect(rows[0].iso).toBe(T0);
  await expect(tid(ap, 'audit-case-no')).toHaveText(cn(25));
  await expect(tid(ap, 'audit-event')).toHaveText('UNMASK');
  await expect(tid(ap, 'audit-detail')).toContainText('ตรวจสอบตัวตนซ้ำ');

  for (const [who, req] of [
    ['exec1', await env.loginS('exec1')],
    ['audit1', await env.loginS('audit1')],
    ['สมหญิง', await env.loginC(ID.somying)],
  ] as const) {
    await expectStatus(await unmask(req, cn(25), 'x'), 403, `${who} unmask`);
  }
});
