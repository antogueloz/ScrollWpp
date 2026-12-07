import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { decryptJson, encryptJson } from '../lib/crypto.js';

const SETTING_KEY = 'super_admin_credentials';

interface StoredSuperAdminCreds {
  email: string;
  passwordHash: string;
  updatedAt: string;
}

function timingSafeStrEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function readStoredSuperAdmin(): StoredSuperAdminCreds | null {
  try {
    const row = getDb()
      .prepare('SELECT value_enc FROM platform_settings WHERE key = ?')
      .get(SETTING_KEY) as { value_enc: string } | undefined;
    if (!row?.value_enc) return null;
    const parsed = decryptJson<StoredSuperAdminCreds>(row.value_enc);
    if (!parsed?.email || !parsed?.passwordHash) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getEffectiveSuperAdminEmail(): string | null {
  const stored = readStoredSuperAdmin();
  if (stored?.email) return stored.email;
  const envEmail = config.superAdmin.email.trim();
  return envEmail || null;
}

export function verifySuperAdminLogin(emailInput?: string, passwordInput?: string): boolean {
  const email = (emailInput ?? '').trim().toLowerCase();
  const password = passwordInput ?? '';
  if (!email || !password) return false;

  const stored = readStoredSuperAdmin();
  if (stored) {
    if (email !== stored.email.trim().toLowerCase()) return false;
    return bcrypt.compareSync(password, stored.passwordHash);
  }

  const envEmail = config.superAdmin.email.trim().toLowerCase();
  const envPass = config.superAdmin.password;
  if (!envEmail || !envPass) return false;
  return timingSafeStrEqual(email, envEmail) && timingSafeStrEqual(password, envPass);
}

export function saveSuperAdminCredentials(newEmail: string, newPassword: string): { email: string; updatedAt: string } {
  const cleanEmail = newEmail.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Correo inválido');
  }
  if (!newPassword || newPassword.length < 8) {
    throw new Error('La contraseña debe tener al menos 8 caracteres');
  }
  const passwordHash = bcrypt.hashSync(newPassword, 10);
  const updatedAt = new Date().toISOString();
  const enc = encryptJson({ email: cleanEmail, passwordHash, updatedAt });
  getDb()
    .prepare(
      `INSERT INTO platform_settings (key, value_enc, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, updated_at = excluded.updated_at`,
    )
    .run(SETTING_KEY, enc, updatedAt);
  return { email: cleanEmail, updatedAt };
}
