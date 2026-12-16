// Encryption at rest for sensitive JSON (payout bank / UPI details). AES-256-GCM.
// Stored form: "v1:<iv>:<tag>:<ciphertext>" (base64url). Key = SHA-256 of DATA_ENCRYPTION_KEY.
import crypto from 'node:crypto';
import { env } from '../config/env.js';

const key = crypto.createHash('sha256').update(env.dataEncryptionKey).digest();

export function encryptJson(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join(':');
}

// Keyed fingerprint of a phone number, so a banned number can stay blocked after the number
// itself is deleted. Changing DATA_ENCRYPTION_KEY stops old fingerprints from matching.
const phoneKey = crypto.createHmac('sha256', env.dataEncryptionKey).update('reserved-phone-v1').digest();
export const phoneFingerprint = (dialCode, phone) => crypto.createHmac('sha256', phoneKey).update(`${dialCode}:${phone}`).digest('hex');

// For the admin panel. Throws if the key is wrong or the value was changed.
export function decryptJson(stored) {
  const [version, iv, tag, data] = String(stored).split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Not an encrypted value');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}
