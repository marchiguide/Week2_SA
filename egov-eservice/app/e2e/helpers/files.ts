/**
 * ไฟล์ทดสอบอัปโหลดตาม TEST-DATA ข้อ 11 (สร้างในหน่วยความจำ ขนาดตรงไบต์ · magic bytes จริง)
 * พอร์ตจาก make_testfiles.py ใน TEST-DATA ทีละบรรทัด
 */
import * as zlib from 'zlib';

export type FileSpec = { name: string; mimeType: string; buffer: Buffer };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PDF จริงขนาด n ไบต์ (หัว %PDF + เติมช่องว่างแล้วปิดด้วย %%EOF) */
export function pdf(n: number): Buffer {
  const head = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n', 'latin1');
  const tail = Buffer.from('\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'latin1');
  const pad = n - head.length - tail.length;
  if (pad < 0) throw new Error('pdf size too small');
  return Buffer.concat([head, Buffer.alloc(pad, 0x20), tail]);
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** PNG จริง 1x1 + เติม chunk tEXt ให้ครบขนาด */
export function png(n: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(2, 9);
  const base = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0x00, 0xff, 0x00, 0x00]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const pad = n - base.length - 12;
  const text = Buffer.concat([Buffer.from([0x6b, 0x00]), Buffer.alloc(pad - 2, 0x78)]);
  return Buffer.concat([base.subarray(0, base.length - 12), chunk('tEXt', text), base.subarray(base.length - 12)]);
}

/** JPEG จริงแบบย่อ: SOI + APP0 + COM เติมขนาด + EOI */
export function jpg(n: number): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const pad = n - soi.length - app0.length - 2 - 4;
  const len = Buffer.alloc(2);
  len.writeUInt16BE(pad + 2);
  return Buffer.concat([soi, app0, Buffer.from([0xff, 0xfe]), len, Buffer.alloc(pad, 0x78), Buffer.from([0xff, 0xd9])]);
}

const MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', txt: 'text/plain' };
function mimeOf(name: string) {
  return MIME[name.split('.').pop() || ''] || 'application/octet-stream';
}

const cache = new Map<string, Buffer>();
function build(name: string): Buffer {
  if (['ok-id.pdf', 'id-card.pdf', 'map.pdf', 'plan.pdf', 'deed.pdf'].includes(name) || /^multi-\d\.pdf$/.test(name)) return pdf(1024);
  if (name === 'real.jpg' || name === 'plan-as-jpg.jpg') return jpg(1024);
  if (name === 'real.png') return png(1024);
  const m = /^size-(\d+)\.pdf$/.exec(name);
  if (m) return pdf(Number(m[1]));
  if (['fake-text.pdf', 'fake-text.jpg', 'notes.txt'].includes(name)) return Buffer.from('hello', 'latin1');
  if (name === 'exe-as.png') return Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(1022, 0)]);
  throw new Error(`unknown test file ${name}`);
}

/** ไฟล์ทดสอบตามชื่อใน TEST-DATA ข้อ 11 · mimeType ตามนามสกุล (เปลี่ยนได้) */
export function tf(name: string, mimeType?: string): FileSpec {
  if (!cache.has(name)) cache.set(name, build(name));
  return { name, mimeType: mimeType ?? mimeOf(name), buffer: cache.get(name)! };
}
