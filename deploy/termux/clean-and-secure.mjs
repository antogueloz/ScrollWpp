import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../server/dist/db/index.js';
import { runSchema } from '../../server/dist/db/schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const envPath = path.join(rootDir, '.env');
const dataDir = path.join(rootDir, 'data');
const dbPath = path.join(dataDir, 'plataforma.db');
const cleanFlagPath = path.join(dataDir, '.clean_zero_v110');

function parseEnv(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    out[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return out;
}

function upsertEnvKeys(filePath, updates) {
  let lines = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8').split(/\r?\n/) : [];
  const seen = new Set();
  lines = lines.map((line) => {
    const eq = line.indexOf('=');
    if (eq > 0 && !line.trim().startsWith('#')) {
      const k = line.slice(0, eq).trim();
      if (Object.prototype.hasOwnProperty.call(updates, k)) {
        seen.add(k);
        return `${k}=${updates[k]}`;
      }
    }
    return line;
  });
  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) lines.push(`${k}=${v}`);
  }
  fs.writeFileSync(filePath, lines.join('\n').replace(/\n+$/, '\n'), { mode: 0o600 });
}

function randomStrongPass(len = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#%';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

fs.mkdirSync(dataDir, { recursive: true });

// 1) Eliminar empresa demo autogenerada una sola vez (dejar 0 empresas)
let cleanupCompleted = true;
if (!fs.existsSync(cleanFlagPath) && fs.existsSync(dbPath)) {
  try {
    const db = openDatabase(dbPath);
    runSchema(db);
    const demos = db
      .prepare(`SELECT id, slug FROM tenants WHERE slug IN ('scroll', 'demo', 'empresa-demo') AND ruc = '20609876543'`)
      .all();
    for (const t of demos) {
      db.prepare('DELETE FROM tenants WHERE id = ?').run(t.id);
      fs.rmSync(path.join(dataDir, 'uploads', String(t.id)), { recursive: true, force: true });
      fs.rmSync(path.join(dataDir, 'proformas', String(t.id)), { recursive: true, force: true });
    }
    db.close();
    if (demos.length > 0) {
      console.log(`[seguridad] Se limpió la empresa demo inicial (${demos.length}). Plataforma en 0 empresas.`);
    }
  } catch (err) {
    cleanupCompleted = false;
    console.warn(`[seguridad] Aviso limpiando empresa demo: ${err.message}`);
  }
}
// Si la limpieza falló, no se marca como terminada: se reintentará después.
if (cleanupCompleted) fs.writeFileSync(cleanFlagPath, new Date().toISOString());

// 2) Asegurar credenciales privadas y fuertes de Super Admin en .env local
const env = parseEnv(envPath);
const curEmail = (env.SUPER_ADMIN_EMAIL || '').trim();
const curPass = (env.SUPER_ADMIN_PASSWORD || '').trim();
const needsRotation =
  !curEmail ||
  !curPass ||
  curEmail.startsWith('__') ||
  curPass.startsWith('__') ||
  curEmail.endsWith('@scroll.com') ||
  curPass.length < 10;

if (needsRotation) {
  const newEmail = `root-${crypto.randomBytes(3).toString('hex')}@acochoba.com`;
  const newPass = randomStrongPass(16);
  upsertEnvKeys(envPath, {
    SUPER_ADMIN_EMAIL: newEmail,
    SUPER_ADMIN_PASSWORD: newPass,
  });

  if (fs.existsSync(dbPath)) {
    try {
      const db = openDatabase(dbPath);
      runSchema(db);
      db.prepare(`DELETE FROM platform_settings WHERE key = 'super_admin_credentials'`).run();
      db.close();
    } catch {
      /* ignorar */
    }
  }

  console.log('');
  console.log('==============================================================');
  console.log('  NUEVAS CREDENCIALES PRIVADAS DE SUPER ADMIN (SOLO EN TU A21s)');
  console.log(`  Correo:     ${newEmail}`);
  console.log(`  Contraseña: ${newPass}`);
  console.log('  Puedes verlas o cambiarlas en cualquier momento con: scroll-admin');
  console.log('==============================================================');
  console.log('');
}
