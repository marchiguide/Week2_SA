import { Page } from '@playwright/test';
import { test, expect, tid, rowBy, ID, okJson, expectStatus, expectApiError, fillField, createDraftOk, uploadFile } from '../helpers/api';
import { tf } from '../helpers/files';

async function toUploadStep(page: Page) {
  await page.goto('/citizen/new/SV-01');
  await fillField(tid(page, 'qty-input'), '1');
  await tid(page, 'to-upload-btn').click();
  await expect(tid(page, 'wizard-step')).toHaveText('2/3 แนบเอกสาร');
}

async function removeAll(page: Page) {
  while ((await tid(page, 'file-item').count()) > 0) {
    const n = await tid(page, 'file-item').count();
    await tid(tid(page, 'file-item').first(), 'file-remove-btn').click();
    await expect(tid(page, 'file-item')).toHaveCount(n - 1);
  }
}

/** นับไฟล์ในร่างจาก GET /api/drafts/:id (หา array ของวัตถุที่มี fileId ทุกชั้น) */
function countFiles(o: any): number {
  if (Array.isArray(o)) {
    if (o.length && o.every((x) => x && typeof x === 'object' && 'fileId' in x)) return o.length;
    return o.reduce((s, x) => s + countFiles(x), 0);
  }
  if (o && typeof o === 'object') return Object.values(o).reduce((s: number, v) => s + countFiles(v), 0);
  return 0;
}

test('TC-UPLOAD-01 · ขนาดและจำนวนไฟล์', async ({ env }) => {
  const somchai = await env.loginC(ID.somchai);
  const page = await env.page(somchai);
  await toUploadStep(page);

  await test.step('ขนาด (UI)', async () => {
    for (const n of [5242879, 5242880]) {
      await tid(page, 'upload-input-id-card').setInputFiles(tf(`size-${n}.pdf`));
      await expect(tid(page, 'file-item'), `size-${n}.pdf ต้องรับ`).toHaveCount(1);
      await expect(tid(page, 'upload-error'), `size-${n}.pdf ไม่มี upload-error`).toBeHidden();
      await removeAll(page);
    }
    await tid(page, 'upload-input-id-card').setInputFiles(tf('size-5242881.pdf'));
    await expect(tid(page, 'upload-error')).toHaveText('ไฟล์ใหญ่เกิน 5 MB');
    await expect(tid(page, 'file-item')).toHaveCount(0);
  });
  await test.step('ขนาด (API)', async () => {
    const d = await createDraftOk(somchai, 'SV-01', { qty: 1 });
    await expectStatus(await uploadFile(somchai, d.draftId, 'id-card', tf('size-5242879.pdf')), 201, 'size-5242879.pdf');
    const ok = await okJson(await uploadFile(somchai, d.draftId, 'extra', tf('size-5242880.pdf')), 201, 'size-5242880.pdf (ขอบ ≤ 5 MB)');
    expect(ok.size, 'size ที่เก็บ').toBe(5242880);
    await expectApiError(await uploadFile(somchai, d.draftId, 'extra', tf('size-5242881.pdf')), 400, 'FILE_TOO_LARGE', 'size-5242881.pdf (ไม่ใช่ 413)', 'ไฟล์ใหญ่เกิน 5 MB');
  });
  await test.step('จำนวน (UI)', async () => {
    await tid(page, 'upload-input-id-card').setInputFiles(tf('id-card.pdf'));
    await expect(tid(page, 'file-item')).toHaveCount(1);
    await tid(page, 'upload-input-extra').setInputFiles([1, 2, 3, 4].map((i) => tf(`multi-${i}.pdf`)));
    await expect(tid(page, 'file-item'), 'รวม 5 ไฟล์').toHaveCount(5);
    await tid(page, 'upload-input-extra').setInputFiles(tf('multi-5.pdf'));
    await expect(tid(page, 'upload-error')).toHaveText('แนบได้สูงสุด 5 ไฟล์ต่อคำขอ');
    await expect(tid(page, 'file-item'), 'ยัง 5').toHaveCount(5);
    await tid(rowBy(page, 'file-item', 'data-name', 'multi-1.pdf'), 'file-remove-btn').click();
    await expect(tid(page, 'file-item')).toHaveCount(4);
    await tid(page, 'upload-input-extra').setInputFiles(tf('multi-5.pdf'));
    await expect(tid(page, 'file-item'), 'ลบ 1 แล้วแนบ multi-5 → 5').toHaveCount(5);
    await expect(rowBy(page, 'file-item', 'data-name', 'multi-5.pdf')).toHaveCount(1);
  });
  await test.step('จำนวน (API)', async () => {
    const d = await createDraftOk(somchai, 'SV-01', { qty: 1 });
    await expectStatus(await uploadFile(somchai, d.draftId, 'id-card', tf('id-card.pdf')), 201, 'id-card.pdf');
    for (const i of [1, 2, 3, 4]) await expectStatus(await uploadFile(somchai, d.draftId, 'extra', tf(`multi-${i}.pdf`)), 201, `multi-${i}.pdf`);
    await expectApiError(await uploadFile(somchai, d.draftId, 'extra', tf('multi-5.pdf')), 400, 'FILE_COUNT', 'ไฟล์ที่ 6', 'แนบได้สูงสุด 5 ไฟล์ต่อคำขอ');
  });
});

test('TC-UPLOAD-02 · ชนิดไฟล์จากเนื้อไฟล์', async ({ env }) => {
  const somchai = await env.loginC(ID.somchai);
  const page = await env.page(somchai);
  await toUploadStep(page);
  const TYPE_ERR = 'รองรับเฉพาะไฟล์ PDF, JPG, PNG';
  const accepted = ['ok-id.pdf', 'real.jpg', 'real.png'];
  const rejected = [
    tf('fake-text.pdf', 'application/octet-stream'),
    tf('fake-text.jpg'),
    tf('exe-as.png'),
    tf('notes.txt'),
    tf('fake-text.pdf', 'application/pdf'), // ไม่เชื่อ Content-Type (A-49)
  ];
  await test.step('UI', async () => {
    for (const n of accepted) {
      await tid(page, 'upload-input-id-card').setInputFiles(tf(n));
      await expect(tid(page, 'file-item'), `${n} ต้องรับ`).toHaveCount(1);
      await removeAll(page);
    }
    for (const f of rejected) {
      await tid(page, 'upload-input-id-card').setInputFiles(f);
      await expect(tid(page, 'upload-error'), `${f.name} (${f.mimeType})`).toHaveText(TYPE_ERR);
      await expect(tid(page, 'file-item'), `${f.name} ไม่ถูกเก็บ`).toHaveCount(0);
    }
  });
  await test.step('API', async () => {
    const d = await createDraftOk(somchai, 'SV-01', { qty: 1 });
    const keys = ['id-card', 'extra', 'extra'];
    for (let i = 0; i < accepted.length; i++) {
      await expectStatus(await uploadFile(somchai, d.draftId, keys[i], tf(accepted[i])), 201, `${accepted[i]} ต้องรับ`);
    }
    const before = countFiles(await okJson(await somchai.get(`/api/drafts/${d.draftId}`), 200, 'GET draft ก่อน'));
    expect(before, 'ไฟล์ที่รับแล้ว 3').toBe(3);
    for (const f of rejected) {
      await expectApiError(await uploadFile(somchai, d.draftId, 'extra', f), 400, 'FILE_TYPE', `${f.name} (${f.mimeType})`, TYPE_ERR);
    }
    const after = countFiles(await okJson(await somchai.get(`/api/drafts/${d.draftId}`), 200, 'GET draft หลัง'));
    expect(after, 'ไฟล์ที่ปฏิเสธไม่ถูกเก็บ: จำนวนไม่เพิ่ม').toBe(before);
  });
});
