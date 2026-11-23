import {
  test, expect, tid, cn, T0, okJson, expectStatus, expectApiError, claim, ret, forward, approve, issue, reject, unmask,
  auditApi, auditUi, auditRows, downloadBy,
} from '../helpers/api';

test('TC-AUDIT-01 · เหตุการณ์และฟิลด์ใน Audit', async ({ env }) => {
  // ล็อกอินครั้งเดียวต่อบัญชี (STAFF_LOGIN ต้องเป็น 6)
  const reg2 = await env.loginS('off.reg2');
  await expectStatus(await claim(reg2, cn(28)), 200, '1 claim 000028');
  const reg1 = await env.loginS('off.reg1');
  await expectStatus(await ret(reg1, cn(20), 'xxxxxxxxxx'), 200, '2 return 000020');
  await expectStatus(await forward(reg2, cn(13)), 200, '3 forward 000013');
  const head = await env.loginS('head1');
  await expectStatus(await approve(head, cn(13)), 200, '4 head approve 000013');
  await expectStatus(await approve(reg2, cn(25)), 200, '5 approve 000025');
  const iss = await okJson(await issue(reg2, cn(25)), 200, '5 issue 000025');
  expect(iss.docNo).toBe('DOC-2569-000002');
  await expectStatus(await reject(reg2, cn(26), 'xxxxxxxxxx'), 200, '5 reject 000026');
  await expectStatus(await unmask(reg2, cn(25), 'ตรวจสอบตัวตนซ้ำ'), 200, '5 unmask 000025');
  const exec = await env.loginS('exec1');
  await expectStatus(await exec.get('/api/dashboard/export?format=xlsx&period=2026-12&service=ALL'), 200, '6 export xlsx');
  const admin = await env.loginS('admin1');
  await expectStatus(await admin.put('/api/admin/services/SV-01', { data: { fee: 25, sla: 3 } }), 200, '7 admin SV-01 fee 25');
  const audit = await env.loginS('audit1');
  const page = await env.page(audit);
  await page.goto('/audit');
  await expect(tid(page, 'audit-count')).toHaveText('16');

  // ลำดับที่ทำ (เก่า → ใหม่) · บนจอเรียงใหม่ → เก่า เวลาเท่ากันเรียง id มาก → น้อย
  const done: [string, string, string, string, string, string][] = [
    ['STAFF_LOGIN', 'off.reg2', 'officer', '', '–', ''],
    ['CLAIM', 'off.reg2', 'officer', cn(28), 'SUBMITTED → IN_REVIEW', ''],
    ['STAFF_LOGIN', 'off.reg1', 'officer', '', '–', ''],
    ['RETURN', 'off.reg1', 'officer', cn(20), 'IN_REVIEW → NEED_FIX', 'xxxxxxxxxx'],
    ['FORWARD', 'off.reg2', 'officer', cn(13), 'IN_REVIEW → PENDING_APPROVAL', ''],
    ['STAFF_LOGIN', 'head1', 'head', '', '–', ''],
    ['APPROVE', 'head1', 'head', cn(13), 'PENDING_APPROVAL → APPROVED', ''],
    ['APPROVE', 'off.reg2', 'officer', cn(25), 'IN_REVIEW → APPROVED', ''],
    ['ISSUE', 'off.reg2', 'officer', cn(25), 'APPROVED → COMPLETED', 'DOC-2569-000002'],
    ['REJECT', 'off.reg2', 'officer', cn(26), 'IN_REVIEW → REJECTED', 'xxxxxxxxxx'],
    ['UNMASK', 'off.reg2', 'officer', cn(25), '–', 'ตรวจสอบตัวตนซ้ำ'],
    ['STAFF_LOGIN', 'exec1', 'executive', '', '–', ''],
    ['EXPORT', 'exec1', 'executive', '', '–', 'xlsx 2026-12'],
    ['STAFF_LOGIN', 'admin1', 'admin', '', '–', ''],
    ['ADMIN_CHANGE', 'admin1', 'admin', '', '–', 'SV-01 fee 20 → 25'],
    ['STAFF_LOGIN', 'audit1', 'auditor', '', '–', ''],
  ];
  const expected = [...done].reverse();
  const rows = await auditRows(page);
  expect(rows.map((r) => `${r.event}|${r.actor}`), 'ลำดับแถว ใหม่ → เก่า').toEqual(expected.map((e) => `${e[0]}|${e[1]}`));
  const ids = rows.map((r) => Number(r.id));
  if (ids.every((n) => Number.isFinite(n))) expect(ids, 'data-id มาก → น้อย').toEqual([...ids].sort((a, b) => b - a));
  rows.forEach((r, i) => {
    const [ev, actor, role, caseNo, tr, detail] = expected[i];
    const at = `แถว ${i + 1} ${ev} ${actor}`;
    expect.soft(r.role, `${at} audit-role`).toBe(role);
    expect.soft(r.caseNo, `${at} data-case-no`).toBe(caseNo);
    expect.soft(r.transition, `${at} audit-transition`).toBe(tr);
    if (detail) expect.soft(r.detail, `${at} audit-detail`).toContain(detail);
    expect.soft(r.iso, `${at} audit-time data-iso`).toBe(T0);
  });
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.event] = (counts[r.event] ?? 0) + 1;
  expect(counts).toEqual({ STAFF_LOGIN: 6, CLAIM: 1, RETURN: 1, FORWARD: 1, APPROVE: 2, ISSUE: 1, REJECT: 1, UNMASK: 1, EXPORT: 1, ADMIN_CHANGE: 1 });

  await test.step('กรอง', async () => {
    await auditUi(page, { actor: 'off.reg2' });
    await expect(tid(page, 'audit-count')).toHaveText('7');
    expect((await auditRows(page)).map((r) => r.event).sort()).toEqual(['APPROVE', 'CLAIM', 'FORWARD', 'ISSUE', 'REJECT', 'STAFF_LOGIN', 'UNMASK']);
    await auditUi(page, { event: 'APPROVE' });
    await expect(tid(page, 'audit-count')).toHaveText('2');
    expect((await auditRows(page)).map((r) => r.actor)).toEqual(['off.reg2', 'head1']);
    await auditUi(page, { actor: 'off.reg2', event: 'APPROVE' });
    await expect(tid(page, 'audit-count')).toHaveText('1');
    const api = await auditApi(audit, { actor: 'off.reg2' });
    expect(api.count).toBe(7);
  });

  await test.step('CSV', async () => {
    await auditUi(page, {});
    await expect(tid(page, 'audit-count')).toHaveText('16');
    const { buf } = await downloadBy(page, tid(page, 'audit-export-csv-btn'));
    const lines = buf.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.length > 0);
    expect(lines[0], 'หัว CSV').toBe('time,username,role,event,caseNo,fromStatus,toStatus,detail');
    expect(lines.length - 1, 'จำนวนแถวข้อมูลเท่าหน้าจอ').toBe(16);
    await page.goto('/audit');
    await expect(tid(page, 'audit-count'), 'เพิ่ม EXPORT ของ audit1').toHaveText('17');
    const ex = await auditApi(audit, { event: 'EXPORT', actor: 'audit1' });
    expect(ex.items.length).toBe(1);
    expect(String(ex.items[0].detail)).toContain('audit-csv');
  });
});

test('TC-AUDIT-02 · Audit แก้/ลบไม่ได้ (405)', async ({ env }) => {
  const audit = await env.loginS('audit1');
  const before = await auditApi(audit);
  expect(before.items.length, 'STAFF_LOGIN ของ audit1').toBe(1);
  const id = before.items[0].id;
  const admin = await env.loginS('admin1');
  for (const [who, req] of [['admin1', admin], ['audit1', audit]] as const) {
    const calls: [string, () => Promise<any>][] = [
      [`PUT /api/audit/${id}`, () => req.put(`/api/audit/${id}`, { data: { detail: 'x' } })],
      [`PATCH /api/audit/${id}`, () => req.patch(`/api/audit/${id}`, { data: { detail: 'x' } })],
      [`DELETE /api/audit/${id}`, () => req.delete(`/api/audit/${id}`)],
      ['PUT /api/audit', () => req.put('/api/audit', { data: {} })],
      ['DELETE /api/audit', () => req.delete('/api/audit')],
      ['DELETE /api/audit/999999', () => req.delete('/api/audit/999999')],
    ];
    for (const [label, fn] of calls) await expectApiError(await fn(), 405, 'METHOD_NOT_ALLOWED', `${who} ${label}`);
  }
  const after = await auditApi(audit);
  for (const b of before.items) {
    expect(after.items.find((a) => a.id === b.id), `แถวเดิม id=${b.id} ต้องไม่ถูกแก้/หาย`).toEqual(b);
  }
  const added = after.items.filter((a) => !before.items.some((b) => b.id === a.id));
  expect(added.map((a) => `${a.event}|${a.username}`), 'เพิ่มได้เฉพาะ STAFF_LOGIN ของ admin1').toEqual(['STAFF_LOGIN|admin1']);
  const page = await env.page(audit);
  await page.goto('/audit');
  await expect(tid(page, 'audit-row').first()).toBeVisible();
  await expect(tid(page, 'audit-edit-btn')).toHaveCount(0);
  await expect(tid(page, 'audit-delete-btn')).toHaveCount(0);
  await expectStatus(await admin.get('/api/audit'), 403, 'admin1 GET /api/audit');
});

test('TC-AUDIT-03 · กรองช่วงวันที่ตามเวลาไทย', async ({ env }) => {
  const L = [
    { k: 'L1', at: '2026-11-30T23:59:59+07:00', u: 'off.reg1' },
    { k: 'L2', at: '2026-12-01T00:00:00+07:00', u: 'off.reg2' },
    { k: 'L3', at: '2026-12-01T23:59:59+07:00', u: 'off.works1' },
    { k: 'L4', at: '2026-12-02T00:00:00+07:00', u: 'off.reg1' },
    { k: 'L5', at: '2026-12-02T09:00:00+07:00', u: 'audit1' },
  ];
  let audit: any;
  for (const l of L) {
    await env.clock(l.at);
    const r = await env.loginS(l.u);
    if (l.u === 'audit1') audit = r;
  }
  const page = await env.page(audit);
  const cases: { from: string; to: string; actor?: string; want: string[] }[] = [
    { from: '2026-12-01', to: '2026-12-01', want: ['L2', 'L3'] },
    { from: '2026-11-30', to: '2026-11-30', want: ['L1'] },
    { from: '2026-11-30', to: '2026-12-01', want: ['L1', 'L2', 'L3'] },
    { from: '2026-12-02', to: '', want: ['L4', 'L5'] },
    { from: '', to: '2026-11-30', want: ['L1'] },
    { from: '2026-12-01', to: '2026-12-02', want: ['L2', 'L3', 'L4', 'L5'] },
    { from: '2026-12-01', to: '2026-12-01', actor: 'off.reg2', want: ['L2'] },
  ];
  const key = (iso: string, u: string) => L.find((l) => l.at === iso && l.u === u)?.k ?? `?${u}@${iso}`;
  for (const c of cases) {
    const label = `from=${c.from || '(ว่าง)'} to=${c.to || '(ว่าง)'}${c.actor ? ' actor=' + c.actor : ''}`;
    await test.step(label, async () => {
      await auditUi(page, { from: c.from, to: c.to, actor: c.actor });
      await expect.soft(tid(page, 'audit-count'), `${label} audit-count`).toHaveText(String(c.want.length));
      const got = (await auditRows(page)).map((r) => key(r.iso, r.actor)).sort();
      expect.soft(got, `${label} แถวบนจอ`).toEqual([...c.want].sort());
      const q: Record<string, string> = { from: c.from, to: c.to };
      if (c.actor) q.actor = c.actor;
      const api = await auditApi(audit, q);
      expect.soft(api.count, `${label} API count`).toBe(c.want.length);
      expect.soft(api.items.map((i: any) => key(i.time, i.username)).sort(), `${label} API แถว`).toEqual([...c.want].sort());
    });
  }
});
