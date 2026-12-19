// Encryption at rest for personal fields (mobile numbers): AES-256-GCM with a random
// 96-bit IV per value and an authentication tag. Ciphertext format: "v1:<iv>:<tag>:<data>"
// (base64). The key comes from DATA_ENCRYPTION_KEY (32 bytes as 64 hex chars or base64).
// Production refuses to start without it; development generates one in DATA_DIR.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, isProduction } from '../db/index.js';

let key = null;

function parseKey(raw) {
  const s = String(raw).trim();
  const buf = /^[0-9a-f]{64}$/i.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64');
  if (buf.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64).');
  return buf;
}

export function encryptionKey() {
  if (key) return key;
  if (process.env.DATA_ENCRYPTION_KEY) return (key = parseKey(process.env.DATA_ENCRYPTION_KEY));
  if (isProduction()) throw new Error('DATA_ENCRYPTION_KEY must be set in production (32 random bytes, e.g. `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`).');
  const file = path.join(DATA_DIR, '.data-encryption-key');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    console.warn(`[crypto] DATA_ENCRYPTION_KEY not set; generated a development key in ${file}. Set DATA_ENCRYPTION_KEY for deployment.`);
  }
  return (key = parseKey(fs.readFileSync(file, 'utf8')));
}

export function encryptField(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decryptField(value) {
  if (!value) return null;
  const [v, iv, tag, data] = String(value).split(':');
  if (v !== 'v1') throw new Error('Unknown encrypted field format');
  const d = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

export const _resetForTests = () => { key = null; };
