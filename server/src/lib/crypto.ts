import crypto from 'node:crypto';
import { config } from '../config.js';

// AES-256-GCM para cifrar data_source_config (credenciales de DB / rutas de archivo)
function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

export function encryptJson(value: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(config.dataEncryptionKey), iv);
  const plaintext = Buffer.from(JSON.stringify(value ?? null), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptJson<T = unknown>(payload: string): T {
  if (!payload) throw new Error('Valor cifrado vacío');
  const [prefix, ivB64, tagB64, ctB64] = payload.split(':');
  if (prefix !== 'enc1' || !ivB64 || !tagB64 || !ctB64) {
    throw new Error('Formato de valor cifrado inválido');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(config.dataEncryptionKey), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}

// Genera passwords legibles para el panel del tenant (sin caracteres ambiguos)
export function generatePassword(length = 10): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return out;
}

export function randomId(prefix = ''): string {
  const id = crypto.randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}
