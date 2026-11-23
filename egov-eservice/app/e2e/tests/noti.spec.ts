import { APIRequestContext } from '@playwright/test';
import { test, expect, tid, cn, Env, notiItems, okJson, attrList } from '../helpers/api';

type Pair = string; // `${caseNo}|${level}`
const pairs = (items: any[]): Pair[] => items.map((i) => `${i.caseNo}|${i.level}`).sort();
const P = (n: number, lv: 'near' | 'overdue') => `${cn(n)}|${lv}`;

/** ตรวจรายการแจ้งเตือนทั้ง API และหน้า /notifications + bell-count */
async function expectNoti(env: Env, req: APIRequestContext, who: string, expected: Pair[]) {
  const items = await notiItems(req);
  expect(pairs(items), `${who}: GET /api/notifications (caseNo|level)`).toEqual([...expected].sort());
  const page = await env.page(req);
  await page.goto('/notifications');
  await expect(tid(page, 'bell-count'), `${who}: bell-count`).toHaveText(String(expected.length));
  if (expected.length === 0) {
    await expect(tid(page, 'noti-empty')).toHaveText('ไม่มีแจ้งเตือน');
    await expect(tid(page, 'noti-item')).toHaveCount(0);
  } else {
    const cs = await attrList(tid(page, 'noti-item'), 'data-case-no');
    const ls = await attrList(tid(page, 'noti-item'), 'data-level');
    expect(cs.map((c, i) => `${c}|${ls[i]}`).sort(), `${who}: noti-item บนจอ`).toEqual([...expected].sort());
    const texts = await tid(page, 'noti-item').allTextContents();
    for (let i = 0; i < cs.length; i++) {
      const want = `คำขอ ${cs[i]} ${ls[i] === 'near' ? 'ใกล้ครบกำหนด' : 'เกินกำหนด'}`;
      expect(texts[i], `${who}: ข้อความรายการ`).toContain(want);
    }
  }
  await page.context().close();
}

const ping = async (req: APIRequestContext) => okJson(await req.get('/api/me'), 200, 'request ใด ๆ (GET /api/me)');

async function noti01(env: Env) {
  const reg1 = await env.loginS('off.reg1'); // request แรกหลัง RESET ที่ 09:00
  const reg2 = await env.loginS('off.reg2');
  const head = await env.loginS('head1');
  const works = await env.loginS('off.works1');
  await expectNoti(env, reg1, 'off.reg1', [P(24, 'near'), P(22, 'near'), P(20, 'overdue')]);
  await expectNoti(env, reg2, 'off.reg2', [P(24, 'near')]);
  await expectNoti(env, head, 'head1', [P(20, 'overdue')]);
  await expectNoti(env, works, 'off.works1', []);
  await env.clock('2026-12-01T16:31:00+07:00');
  await ping(reg1);
  await expectNoti(env, reg1, 'off.reg1 @16:31', [P(24, 'near'), P(22, 'near'), P(20, 'overdue'), P(22, 'overdue')]);
  await expectNoti(env, head, 'head1 @16:31', [P(20, 'overdue'), P(22, 'overdue')]);
  await expectNoti(env, reg2, 'off.reg2 @16:31', [P(24, 'near')]);
  return { reg1, reg2, head, works };
}

test('TC-NOTI-01 · ผู้รับแจ้งเตือนตามระดับ', async ({ env }) => {
  await noti01(env);
});

test('TC-NOTI-02 · ไม่แจ้งซ้ำ ข้ามระดับ และขั้นรออนุมัติ/รอออกเอกสาร', async ({ env }) => {
  await test.step('ส่วน A ไม่แจ้งซ้ำ', async () => {
    const { reg1, head } = await noti01(env);
    for (const [req, who] of [[reg1, 'off.reg1'], [head, 'head1']] as const) {
      const page = await env.page(req);
      for (let i = 0; i < 3; i++) await page.goto('/notifications');
      for (let i = 0; i < 3; i++) await notiItems(req);
      for (let i = 0; i < 2; i++) await page.goto('/officer/queue');
      void who;
    }
    await expectNoti(env, reg1, 'off.reg1 หลังเปิดซ้ำ', [P(24, 'near'), P(22, 'near'), P(20, 'overdue'), P(22, 'overdue')]);
    await expectNoti(env, head, 'head1 หลังเปิดซ้ำ', [P(20, 'overdue'), P(22, 'overdue')]);
  });

  await test.step('ส่วน B ข้ามระดับ ส.5 ธ.ค. 10:00 (RESET)', async () => {
    await env.reset();
    await env.clock('2026-12-05T10:00:00+07:00');
    const reg1 = await env.loginS('off.reg1');
    const reg2 = await env.loginS('off.reg2');
    const works = await env.loginS('off.works1');
    const head = await env.loginS('head1');
    const ov = (ns: number[]) => ns.map((n) => P(n, 'overdue'));
    await expectNoti(env, reg1, 'off.reg1', ov([20, 22, 23, 24, 28, 29, 30]));
    await expectNoti(env, reg2, 'off.reg2', [...ov([13, 15, 24, 25, 26, 27, 28, 29, 30]), P(16, 'near')]);
    await expectNoti(env, works, 'off.works1', ov([10]));
    await expectNoti(env, head, 'head1', [...ov([10, 13, 14, 15, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30]), P(11, 'near')]);
  });

  await test.step('ส่วน C ขั้นรออนุมัติและรอออกเอกสาร (RESET)', async () => {
    await env.reset();
    await env.clock('2026-12-04T09:00:00+07:00');
    const head = await env.loginS('head1');
    const reg1 = await env.loginS('off.reg1');
    const reg2 = await env.loginS('off.reg2');
    const of = async (req: APIRequestContext, n: number) => pairs((await notiItems(req)).filter((i) => i.caseNo === cn(n)));
    expect(await of(head, 14), 'head1 ของ 000014 @ ศ.4 09:00').toEqual([P(14, 'near')]);
    expect(await of(reg1, 14), 'off.reg1 ไม่มี 000014').toEqual([]);
    expect(await of(reg2, 14), 'off.reg2 ไม่มี 000014').toEqual([]);

    await env.clock('2026-12-04T16:31:00+07:00');
    await ping(head);
    expect(await of(head, 14), 'head1 ของ 000014 @ ศ.4 16:31').toEqual([P(14, 'near'), P(14, 'overdue')].sort());
    expect(await of(reg1, 14)).toEqual([]);
    expect(await of(reg2, 14)).toEqual([]);

    await env.clock('2026-12-08T09:00:00+07:00');
    await ping(head);
    expect(await of(reg1, 19), 'off.reg1 (ผู้ออกเอกสาร) ของ 000019 @ อ.8 09:00').toEqual([P(19, 'near')]);
    expect(await of(reg2, 19), 'off.reg2 ไม่มี 000019').toEqual([]);
    expect(await of(head, 19), 'head1 ไม่มี 000019').toEqual([]);

    await env.clock('2026-12-09T16:31:00+07:00');
    await ping(head);
    expect(await of(reg1, 19), 'off.reg1 ของ 000019 @ พ.9 16:31').toEqual([P(19, 'near'), P(19, 'overdue')].sort());
    expect(await of(head, 19), 'head1 ของ 000019 @ พ.9 16:31').toEqual([P(19, 'overdue')]);
  });
});
