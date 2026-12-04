// Encrypts secrets at rest (e.g. Gmail refresh tokens) with AES-256-GCM.
// The key is derived from JWT_SECRET, so changing JWT_SECRET means users
// have to reconnect Gmail.
import crypto from 'node:crypto';
import { config } from '../config.ts';

const key = crypto.createHash('sha256').update(`${config.jwtSecret}:token-encryption`).digest();

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload: string): string {
  const [iv, tag, data] = String(payload).split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
