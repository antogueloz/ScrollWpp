const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '../..');

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    out[key] = val;
  }
  return out;
}

const env = parseEnvFile(path.join(rootDir, '.env'));
const openwaDataDir = path.resolve(rootDir, env.OPENWA_DATA_DIR || 'data/openwa');
const legacyOpenwaDataDir = path.join(rootDir, 'deploy/termux/openwa-lite/data/openwa');

module.exports = {
  apps: [
    {
      name: 'armscroll-openwa',
      cwd: path.join(rootDir, 'deploy/termux/openwa-lite'),
      script: 'server.mjs',
      env: {
        ...env,
        PORT: env.OPENWA_PORT || '2785',
        OPENWA_DATA_DIR: openwaDataDir,
        LEGACY_OPENWA_DATA_DIR: legacyOpenwaDataDir,
      },
      max_memory_restart: '550M',
      restart_delay: 3000,
    },
    {
      name: 'armscroll-bot',
      cwd: rootDir,
      script: 'server/dist/index.js',
      env,
      max_memory_restart: '550M',
      restart_delay: 3000,
    },
    {
      name: 'armscroll-bridge',
      cwd: path.join(rootDir, 'deploy/termux'),
      script: 'tunnel-sync.mjs',
      env,
      max_memory_restart: '200M',
      restart_delay: 5000,
    },
  ],
};
