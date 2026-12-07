import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.SIMULATE_PORT || '3099';
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
const ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || 'admin@scroll.com';
const ADMIN_PASS = process.env.SUPER_ADMIN_PASSWORD || 'admin123';
const PANEL_EMAIL = process.env.PANEL_EMAIL || 'empresa@scroll.com';
const PANEL_PASS = process.env.PANEL_PASSWORD || 'scroll123';

async function waitForHealth(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      /* esperando arranque */
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`El servidor no respondió en ${url}/api/health`);
}

async function reqJson(url, init = {}) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function run() {
  let child = null;
  if (!process.env.BASE_URL) {
    child = spawn(process.execPath, ['server/dist/index.js'], {
      cwd: rootDir,
      env: { ...process.env, NODE_ENV: 'development', DEV_MODE: 'true', PORT, OPENWA_BASE_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
    child.stderr.on('data', (d) => process.stderr.write(`[server-err] ${d}`));
  }

  try {
    const health = await waitForHealth(BASE);
    assert.equal(health.ok, true, 'Healthcheck debe responder ok=true');
    console.log('[1/6] Healthcheck OK:', health);

    const spaRes = await fetch(`${BASE}/panel`);
    assert.equal(spaRes.status, 200, '/panel debe responder 200');
    assert.match(spaRes.headers.get('content-type') || '', /text\/html/);
    const html = await spaRes.text();
    const assetMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
    if (assetMatch) {
      const jsRes = await fetch(`${BASE}${assetMatch[1]}`);
      assert.equal(jsRes.status, 200, 'Asset JS debe responder 200');
      assert.match(jsRes.headers.get('content-type') || '', /javascript/);
    }
    console.log('[2/6] SPA y assets estáticos OK');

    // Login Super Admin
    const saLogin = await reqJson(`${BASE}/api/auth/super-admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASS }),
    });
    assert.equal(saLogin.ok, true, 'Login Super Admin (admin@scroll.com) debe funcionar');
    const saToken = saLogin.data.token;

    const sysStatus = await reqJson(`${BASE}/api/super-admin/system-status`, {
      headers: { Authorization: `Bearer ${saToken}` },
    });
    assert.equal(sysStatus.ok, true);
    assert.equal(sysStatus.data.api.ok, true);

    const tenants = await reqJson(`${BASE}/api/super-admin/tenants`, {
      headers: { Authorization: `Bearer ${saToken}` },
    });
    const scroll = tenants.data.find((t) => t.slug === 'scroll');
    assert.ok(scroll, 'Debe existir la empresa inicial "scroll"');
    if (scroll.status !== 'ACTIVO') {
      await reqJson(`${BASE}/api/super-admin/tenants/${scroll.id}/activate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${saToken}` },
      });
    }
    console.log('[3/6] Login Super Admin y system-status OK');

    // Login Panel Empresa
    const panelLogin = await reqJson(`${BASE}/api/auth/panel/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: PANEL_EMAIL, password: PANEL_PASS }),
    });
    assert.equal(panelLogin.ok, true, 'Login Panel Empresa (empresa@scroll.com) debe funcionar');
    const panelToken = panelLogin.data.token;

    // Simulación de consulta y pedido con proforma PDF
    const simConsulta = await reqJson(`${BASE}/api/panel/conversations/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${panelToken}` },
      body: JSON.stringify({ from: '51999111222', name: 'Cliente E2E', text: 'Hola, tienen pantalla Samsung A15?' }),
    });
    assert.equal(simConsulta.data.accepted, true);
    assert.match(simConsulta.data.reply, /60\.00/);
    assert.doesNotMatch(simConsulta.data.reply, /40\.42/);

    const simPedido = await reqJson(`${BASE}/api/panel/conversations/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${panelToken}` },
      body: JSON.stringify({ from: '51999111222', name: 'Cliente E2E', text: 'Quiero 2 pantallas Samsung A15' }),
    });
    assert.equal(simPedido.data.accepted, true);
    assert.match(simPedido.data.reply, /PROF-/);

    const proformas = await reqJson(`${BASE}/api/panel/proformas`, {
      headers: { Authorization: `Bearer ${panelToken}` },
    });
    assert.ok(proformas.data.length > 0, 'Debe existir al menos una proforma');
    const pdfRes = await fetch(`${BASE}/api/panel/proformas/${proformas.data[0].id}/pdf`, {
      headers: { Authorization: `Bearer ${panelToken}` },
    });
    assert.equal(pdfRes.status, 200, 'Descarga de PDF debe responder 200');
    const pdfHead = Buffer.from(await pdfRes.arrayBuffer()).subarray(0, 5).toString('utf8');
    assert.equal(pdfHead, '%PDF-', 'El archivo descargado debe tener cabecera %PDF-');
    console.log('[4/6] Simulador de consulta, pedido y PDF %PDF- OK');

    // Probar bloqueo por licencia suspendida
    await reqJson(`${BASE}/api/super-admin/tenants/${scroll.id}/suspend`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
    });
    const blocked = await reqJson(`${BASE}/api/panel/conversations/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${panelToken}` },
      body: JSON.stringify({ from: '51999111222', text: 'Siguen atendiendo?' }),
    });
    assert.equal(blocked.data.accepted, false);
    assert.equal(blocked.data.reason, 'SUSPENDIDO');
    console.log('[5/6] Guard de licencia suspendida OK');

    // Reactivar empresa inicial
    await reqJson(`${BASE}/api/super-admin/tenants/${scroll.id}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
    });
    console.log('[6/6] Simulación E2E completada exitosamente.');
  } finally {
    if (child) child.kill();
  }
}

run().catch((err) => {
  console.error('Fallo en simulate-chat:', err);
  process.exit(1);
});
