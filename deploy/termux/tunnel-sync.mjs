import { spawn } from 'node:child_process';

const PORT = process.env.PORT || '8085';
const BRIDGE_URL = process.env.DREAMHOST_BRIDGE_URL || 'https://scrollwpp.acochoba.com/_bridge/register';
const BRIDGE_SECRET = process.env.BRIDGE_SECRET || '';
const MANUAL_TUNNEL_URL = (process.env.MANUAL_TUNNEL_URL || '').trim();
const TERMUX_PREFIX = process.env.PREFIX || '/data/data/com.termux/files/usr';
const CLOUDFLARED_BIN = process.env.CLOUDFLARED_BIN || `${TERMUX_PREFIX}/bin/cloudflared`;

let activeUrl = '';
let cloudflared = null;
let shuttingDown = false;
let registrationInFlight = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  const child = cloudflared;
  if (!child || child.exitCode !== null) {
    process.exit(0);
  }

  child.kill('SIGTERM');
  const forceKill = setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  }, 3000);
  child.once('exit', () => {
    clearTimeout(forceKill);
    process.exit(0);
  });
}

// PM2 reinicia este proceso para obtener una URL nueva. Cerrar explícitamente
// cloudflared evita que quede un túnel huérfano sirviendo una URL caducada.
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

async function registerUrl(url) {
  if (!url || !BRIDGE_SECRET) return false;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(BRIDGE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Secret': BRIDGE_SECRET,
        },
        body: JSON.stringify({ tunnel_url: url }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        console.log(`[bridge] Enlazado correctamente: ${BRIDGE_URL} -> ${url}`);
        return true;
      }
      const txt = await res.text();
      console.warn(`[bridge] Error HTTP ${res.status}: ${txt}`);
    } catch (err) {
      console.warn(`[bridge] Intento ${attempt}/5 falló (${err.message})`);
    }
    await new Promise((r) => setTimeout(r, attempt * 3000));
  }
  return false;
}

function scheduleRegistration(url) {
  if (!url || registrationInFlight) return;
  registrationInFlight = true;
  registerUrl(url)
    .catch((err) => console.warn(`[bridge] Error registrando URL: ${err.message}`))
    .finally(() => {
      registrationInFlight = false;
    });
}

if (!BRIDGE_SECRET) {
  console.error('[bridge] Falta BRIDGE_SECRET en .env; no se puede registrar el túnel en DreamHost.');
  process.exit(1);
}

if (MANUAL_TUNNEL_URL) {
  activeUrl = MANUAL_TUNNEL_URL;
  await registerUrl(activeUrl);
  setInterval(() => scheduleRegistration(activeUrl), 120_000);
} else {
  console.log(`[bridge] Abriendo túnel sin cuenta hacia http://127.0.0.1:${PORT} ...`);
  cloudflared = spawn(CLOUDFLARED_BIN, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  cloudflared.on('error', (err) => {
    console.error(`[bridge] No se pudo iniciar cloudflared: ${err.message}`);
    process.exit(1);
  });

  let outputBuffer = '';
  const handleChunk = (chunk) => {
    const text = chunk.toString('utf8');
    process.stdout.write(text);

    // Conserva un búfer pequeño para no perder una URL partida entre chunks.
    outputBuffer = (outputBuffer + text).slice(-16384);
    const matches = outputBuffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    const detectedUrl = matches?.[matches.length - 1];
    if (detectedUrl && detectedUrl !== activeUrl) {
      activeUrl = detectedUrl;
      scheduleRegistration(activeUrl);
    }
  };

  cloudflared.stdout.on('data', handleChunk);
  cloudflared.stderr.on('data', handleChunk);
  cloudflared.on('exit', (code) => {
    if (shuttingDown) {
      process.exit(0);
    }
    console.error(`[bridge] cloudflared terminó (code=${code}), PM2 lo reiniciará...`);
    process.exit(code || 1);
  });

  setInterval(() => {
    if (activeUrl) scheduleRegistration(activeUrl);
  }, 120_000).unref();
}
