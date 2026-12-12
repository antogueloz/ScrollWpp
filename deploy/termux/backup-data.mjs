import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

function parseEnv(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const env = { ...parseEnv(path.join(rootDir, '.env')), ...process.env };
const configuredPath = env.SQLITE_PATH || 'data/plataforma.db';
const dbPath = path.isAbsolute(configuredPath)
  ? configuredPath
  : path.resolve(rootDir, configuredPath.replace(/^\.\//, ''));

if (!fs.existsSync(dbPath)) {
  console.log('[backup] Todavía no existe la base de datos; no hay nada que respaldar.');
  process.exit(0);
}

const backupsDir = path.join(rootDir, 'data', 'backups', 'pre-update');
fs.mkdirSync(backupsDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 23).replace(/[:T]/g, '-');
const outPath = path.join(backupsDir, `plataforma-pre-update-${stamp}.db`);
const tempPath = `${outPath}.tmp-${process.pid}-${Date.now()}`;

let DatabaseSync;
let backup;
try {
  ({ DatabaseSync, backup } = await import('node:sqlite'));
} catch (err) {
  console.error(`[backup] Node.js no incluye node:sqlite: ${err.message}`);
  process.exit(1);
}

const source = new DatabaseSync(dbPath);
try {
  if (typeof backup === 'function') {
    // Copia consistente, incluyendo cualquier cambio pendiente del WAL.
    await backup(source, tempPath);
  } else {
    // Compatibilidad con versiones anteriores de node:sqlite.
    const escaped = tempPath.replace(/'/g, "''");
    source.exec(`VACUUM INTO '${escaped}'`);
  }

  const stat = fs.statSync(tempPath);
  if (!stat.isFile() || stat.size < 100) {
    throw new Error('El archivo de respaldo quedó vacío o incompleto');
  }

  const check = new DatabaseSync(tempPath, { readOnly: true });
  try {
    const integrity = check.prepare('PRAGMA integrity_check').get()?.integrity_check;
    if (integrity !== 'ok') throw new Error(`integrity_check devolvió: ${integrity}`);
  } finally {
    check.close();
  }

  // Renombrado atómico: DreamHost/Termux nunca ven un backup a medio escribir.
  fs.renameSync(tempPath, outPath);

  // Conserva los últimos cinco respaldos automáticos.
  const oldBackups = fs
    .readdirSync(backupsDir)
    .filter((name) => /^plataforma-pre-update-.*\.db$/.test(name))
    .sort()
    .reverse();
  for (const name of oldBackups.slice(5)) {
    fs.rmSync(path.join(backupsDir, name), { force: true });
  }

  console.log(`[backup] Base respaldada correctamente: ${outPath} (${stat.size} bytes).`);
} catch (err) {
  fs.rmSync(tempPath, { force: true });
  fs.rmSync(outPath, { force: true });
  throw err;
} finally {
  source.close();
}
