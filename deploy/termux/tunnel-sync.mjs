import { spawn } from 'node:child_process';

const PORT = process.env.PORT || '8085';
const BRIDGE_URL = process.env.DREAMHOST_BRIDGE_URL || 'https://scrollwpp.acochoba.com/_bridge/register';
const BRIDGE_SECRET = process.env.BRIDGE_SECRET || '';
const MANUAL_TUNNEL_URL = (process.env.MANUAL_TUNNEL_URL || '').trim();

let activeUrl = '';

async function registerUrl(url) {
  if (!url || !BRIDGE_SECRET) return;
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
        return;
      }
      const txt = await res.text();
      console.warn(`[bridge] Error HTTP ${res.status}: ${txt}`);
    } catch (err) {
      console.warn(`[bridge] Intento ${attempt}/5 falló (${err.message})`);
    }
    await new Promise((r) => setTimeout(r, attempt * 3000));
  }
}

if (MANUAL_TUNNEL_URL) {
  activeUrl = MANUAL_TUNNEL_URL;
  await registerUrl(activeUrl);
  setInterval(() => registerUrl(activeUrl), 120_000);
} else {
  console.log(`[bridge] Abriendo túnel sin cuenta hacia http://127.0.0.1:${PORT} ...`);
  const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const handleChunk = (chunk) => {
    const text = chunk.toString('utf8');
    process.stdout.write(text);
    const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (m && m[0] !== activeUrl) {
      activeUrl = m[0];
      registerUrl(activeUrl);
    }
  };

  child.stdout.on('data', handleChunk);
  child.stderr.on('data', handleChunk);
  child.on('exit', (code) => {
    console.error(`[bridge] cloudflared terminó (code=${code}), PM2 lo reiniciará...`);
    process.exit(code || 1);
  });

  setInterval(() => {
    if (activeUrl) registerUrl(activeUrl);
  }, 120_000).unref();
}
