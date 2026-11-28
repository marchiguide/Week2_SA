// AES-256-GCM encryption for secrets stored in notes (passwords, PINs, API keys)
const crypto = require('node:crypto');

const RAW_KEY = process.env.SECRET_KEY || 'change-me-in-docker-compose';
if (!process.env.SECRET_KEY) {
  console.warn('[wms] SECRET_KEY not set — using an insecure default key. Set SECRET_KEY in docker-compose.yml.');
}
const KEY = crypto.createHash('sha256').update(RAW_KEY).digest(); // 32 bytes

function encrypt(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, enc].map((b) => b.toString('base64')).join('.');
}

function decrypt(payload) {
  if (!payload) return '';
  const [iv, tag, enc] = payload.split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt };
