import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../server/dist/db/index.js';
import { runSchema } from '../../server/dist/db/schema.js';
import { getEffectiveSuperAdminEmail, saveSuperAdminCredentials } from '../../server/dist/services/superadmin-auth.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const envPath = path.join(rootDir, '.env');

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

const env = parseEnv(envPath);
for (const [k, v] of Object.entries(env)) {
  if (!process.env[k]) process.env[k] = v;
}

const dbPath = path.isAbsolute(env.SQLITE_PATH || '')
  ? env.SQLITE_PATH
  : path.resolve(rootDir, env.SQLITE_PATH || 'data/plataforma.db');

const newEmail = process.argv[2];
const newPass = process.argv[3];

const db = openDatabase(dbPath);
runSchema(db);

if (!newEmail || !newPass) {
  const activeEmail = getEffectiveSuperAdminEmail() || env.SUPER_ADMIN_EMAIL || '(sin configurar)';
  console.log('=== Credenciales actuales de Super Admin (privadas en este dispositivo) ===');
  console.log(`Correo:     ${activeEmail}`);
  console.log(`Contraseña: ${env.SUPER_ADMIN_PASSWORD || '(guardada cifrada en BD)'}`);
  console.log('');
  console.log('Para cambiarlas desde Termux ejecuta:');
  console.log('  scroll-admin nuevo_correo@tudominio.com NuevaClaveSegura123');
  db.close();
  process.exit(0);
}

const saved = saveSuperAdminCredentials(newEmail, newPass);
upsertEnvKeys(envPath, {
  SUPER_ADMIN_EMAIL: saved.email,
  SUPER_ADMIN_PASSWORD: newPass,
});
db.close();

try {
  execSync('pm2 restart armscroll-bot --update-env', { stdio: 'ignore' });
} catch {
  /* ignorar si aún no arranca */
}
console.log(`[OK] Credenciales de Super Admin actualizadas para: ${saved.email}`);
