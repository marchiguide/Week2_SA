'use strict';
// unit test ของบล็อก B01: time / pii / bugs / errors · รัน: npm run test:unit
const test = require('node:test');
const assert = require('node:assert/strict');
const time = require('./time');
const pii = require('./pii');
const bugs = require('./bugs');
const { MESSAGES, missingDocsMessage } = require('./errors');

test('toIso แปลงเป็น +07:00 เสมอ', () => {
  assert.equal(time.toIso(time.parseIso('2026-12-01T02:00:00Z')), '2026-12-01T09:00:00+07:00');
  assert.equal(time.toIso('2026-12-04T16:30:00+07:00'), '2026-12-04T16:30:00+07:00');
  assert.equal(time.toIso(time.fromBkk(2026, 12, 31, 23, 59)), '2026-12-31T23:59:00+07:00');
});

test('parseIso เข้ม: ต้องมี offset และวันที่มีจริง', () => {
  assert.equal(time.parseIso('2026-12-01 09:00'), null);
  assert.equal(time.parseIso('2026-12-01T09:00:00'), null);
  assert.equal(time.parseIso('2026-02-30T09:00:00+07:00'), null);
  assert.equal(time.parseIso('not a date'), null);
  assert.ok(time.parseIso('2026-12-01T09:00+07:00'));
  assert.ok(time.parseIso('2026-12-01T09:00:00.123Z'));
});

test('รูปแบบวันที่/เงินบนจอ (CONTRACT §0.2)', () => {
  assert.equal(time.thaiDateTime('2026-12-04T16:30:00+07:00'), '4 ธ.ค. 2569 16:30');
  assert.equal(time.thaiDateTime('2027-01-07T09:05:00+07:00'), '7 ม.ค. 2570 09:05');
  assert.equal(time.thaiDate('2027-02-02'), '2 ก.พ. 2570');
  assert.equal(time.money(1010), '฿1,010');
  assert.equal(time.money(20), '฿20');
  assert.equal(time.money(100000), '฿100,000');
  assert.equal(time.buddhistYear('2026-12-31T23:59:00+07:00'), 2569);
  assert.equal(time.buddhistYear('2027-01-01T00:00:00+07:00'), 2570);
});

test('bkkParts / addDays / dayOfWeek', () => {
  assert.equal(time.bkkParts('2026-12-01T09:00:00+07:00').dow, 2); // อังคาร
  assert.equal(time.dayOfWeek('2026-12-07'), 1); // จันทร์
  assert.equal(time.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(time.bkkDate('2026-11-30T17:00:00Z'), '2026-12-01');
});

test('BR-01 checksum เลขบัตร', () => {
  for (const ok of ['1101700123456', '3100600987659', '5500400111221', '1909900555015']) assert.ok(pii.isValidThaiId(ok), ok);
  for (const bad of ['1101700123457', '110170012345', '11017001234567', 'abcdefghijklm', '']) assert.ok(!pii.isValidThaiId(bad), bad);
});

test('PII: เข้ารหัส/ถอด · ปิดบัง', () => {
  const enc = pii.encrypt('1101700123456');
  assert.ok(!enc.includes('1101700123456'));
  assert.equal(pii.decrypt(enc), '1101700123456');
  assert.equal(pii.blindIndex('1101700123456'), pii.blindIndex('1101700123456'));
  assert.equal(pii.formatId('1101700123456'), '1-1017-00123-45-6');
  assert.equal(pii.maskId('3100600987659'), 'X-XXXX-XXXXX-65-9');
  assert.equal(pii.maskName('สมชาย ใจดี'), 'สมชาย ใ***');
  assert.equal(pii.maskName('สมชาย'), 'สมชาย ***');
});

test('BUG_MODE parser', () => {
  assert.deepEqual(bugs.parse('B03,B07'), ['B03', 'B07']);
  assert.deepEqual(bugs.parse(' b1 , B12,,X99 '), ['B01', 'B12']);
  assert.deepEqual(bugs.parse(''), []);
  assert.throws(() => bugs.bug('B99'));
});

test('ข้อความ error ใช้ en dash U+2013', () => {
  assert.ok(MESSAGES.INVALID_QTY.includes('1–5'));
  assert.ok(MESSAGES.INVALID_AREA.includes('1–500'));
  assert.equal(missingDocsMessage(['แบบแปลน', 'โฉนด']), 'ยังขาดเอกสาร: แบบแปลน, โฉนด');
});
