import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

function parseEnvFile(filePath) {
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

const env = { ...parseEnvFile(path.join(rootDir, '.env')), ...process.env };
const bridgeRegisterUrl = env.DREAMHOST_BRIDGE_URL || 'https://scrollwpp.acochoba.com/_bridge/register';
const syncUrl = bridgeRegisterUrl.replace(/\/_bridge\/register\/?$/, '/_bridge/sync-web');
const secret = env.BRIDGE_SECRET || '';

if (!secret || secret === '__BRIDGE_SECRET__') {
  console.warn('[sync-web] BRIDGE_SECRET no configurado en .env; omitiendo sincronización con DreamHost.');
  process.exit(0);
}

const webDist = path.join(rootDir, 'web/dist');
const indexHtml = path.join(webDist, 'index.html');
if (!fs.existsSync(indexHtml)) {
  console.warn('[sync-web] No existe web/dist/index.html; omitiendo.');
  process.exit(0);
}

const files = {
  'index.html': fs.readFileSync(indexHtml).toString('base64'),
};

const assetsDir = path.join(webDist, 'assets');
if (fs.existsSync(assetsDir)) {
  for (const name of fs.readdirSync(assetsDir)) {
    const full = path.join(assetsDir, name);
    if (fs.statSync(full).isFile()) {
      files[`assets/${name}`] = fs.readFileSync(full).toString('base64');
    }
  }
}

const versionFile = path.join(rootDir, 'VERSION');
const version = fs.existsSync(versionFile) ? fs.readFileSync(versionFile, 'utf8').trim() : '1.0.0';

try {
  const res = await fetch(syncUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Bridge-Secret': secret,
    },
    body: JSON.stringify({ version, files }),
    signal: AbortSignal.timeout(30_000),
  });
  const txt = await res.text();
  if (!res.ok) {
    console.warn(`[sync-web] Error HTTP ${res.status} al sincronizar frontend en DreamHost: ${txt}`);
    process.exit(0);
  }
  console.log(`[sync-web] Frontend v${version} sincronizado en DreamHost (${Object.keys(files).length} archivos).`);
} catch (err) {
  console.warn(`[sync-web] No se pudo conectar con DreamHost (${err.message}); podrás reintentar con: scroll-update --force-web`);
}
