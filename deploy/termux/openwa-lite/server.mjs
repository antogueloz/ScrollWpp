import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';

const PORT = Number(process.env.OPENWA_PORT || process.env.PORT || 2785);
const HOST = process.env.HOST || '127.0.0.1';
const API_KEY = process.env.OPENWA_API_KEY || process.env.API_MASTER_KEY || '';
const DATA_DIR = path.resolve(process.env.OPENWA_DATA_DIR || './data');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const baileysLogger = pino({ level: 'silent' });

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'auth'), { recursive: true });

process.on('uncaughtException', (err) => {
  logger.error({ err: err?.message }, 'uncaughtException en openwa-lite');
});
process.on('unhandledRejection', (reason) => {
  logger.error({ err: String(reason) }, 'unhandledRejection en openwa-lite');
});

function migrateLegacyDataDir() {
  if (fs.existsSync(SESSIONS_FILE)) return;
  const candidates = [
    process.env.LEGACY_OPENWA_DATA_DIR,
    path.resolve('./data/openwa'),
    path.resolve('./data'),
  ].filter(Boolean);
  for (const rawDir of candidates) {
    const candidate = path.resolve(rawDir);
    if (candidate === DATA_DIR) continue;
    const legacySessions = path.join(candidate, 'sessions.json');
    if (!fs.existsSync(legacySessions)) continue;
    try {
      fs.copyFileSync(legacySessions, SESSIONS_FILE);
      const legacyAuth = path.join(candidate, 'auth');
      if (fs.existsSync(legacyAuth)) {
        fs.cpSync(legacyAuth, path.join(DATA_DIR, 'auth'), { recursive: true, force: false });
      }
      logger.info({ from: candidate, to: DATA_DIR }, 'Sesiones OpenWA migradas al directorio persistente');
      return;
    } catch (err) {
      logger.warn({ err: err?.message, from: candidate }, 'No se pudo migrar sesiones OpenWA previas');
    }
  }
}

migrateLegacyDataDir();

/** @type {Map<string, any>} */
const sessions = new Map();
/** @type {Map<string, any>} */
const sockets = new Map();
/** @type {Map<string, Promise<any>>} */
const startingPromises = new Map();

let cachedWaVersion = null;
let cachedWaVersionAt = 0;

async function getCachedWaVersion() {
  if (cachedWaVersion && Date.now() - cachedWaVersionAt < 6 * 3600 * 1000) {
    return cachedWaVersion;
  }
  try {
    const res = await Promise.race([
      fetchLatestBaileysVersion(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500)),
    ]);
    if (res?.version) {
      cachedWaVersion = res.version;
      cachedWaVersionAt = Date.now();
      return cachedWaVersion;
    }
  } catch {
    /* usar versión por defecto de Baileys si falla o tarda demasiado */
  }
  return cachedWaVersion ?? undefined;
}

function loadPersistedSessions() {
  if (!fs.existsSync(SESSIONS_FILE)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    if (Array.isArray(raw)) {
      for (const s of raw) {
        if (!s?.id || !s?.name) continue;
        sessions.set(s.id, {
          id: s.id,
          name: s.name,
          status: 'disconnected',
          phone: s.phone ?? null,
          pushName: s.pushName ?? null,
          connectedAt: s.connectedAt ?? null,
          lastError: null,
          qrCode: null,
          webhooks: Array.isArray(s.webhooks) ? s.webhooks : [],
          chats: new Map(),
          messages: new Map(),
          autoStart: Boolean(s.autoStart),
        });
      }
    }
  } catch (err) {
    logger.warn({ err }, 'No se pudo leer sessions.json');
  }
}

function savePersistedSessions() {
  const list = [...sessions.values()].map((s) => ({
    id: s.id,
    name: s.name,
    phone: s.phone,
    pushName: s.pushName,
    connectedAt: s.connectedAt,
    webhooks: s.webhooks,
    autoStart: s.autoStart,
  }));
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(list, null, 2));
}

function findByName(name) {
  for (const s of sessions.values()) {
    if (s.name === name) return s;
  }
  return null;
}

function toWaJid(chatId) {
  if (chatId.endsWith('@c.us')) return chatId.replace(/@c\.us$/, '@s.whatsapp.net');
  return chatId;
}

function toPublicChatId(jid) {
  if (jid.endsWith('@s.whatsapp.net')) return jid.replace(/@s\.whatsapp\.net$/, '@c.us');
  return jid;
}

function recordLocalMessage(sess, chatId, item) {
  const arr = sess.messages.get(chatId) || [];
  arr.push(item);
  if (arr.length > 100) arr.splice(0, arr.length - 100);
  sess.messages.set(chatId, arr);

  const phone = chatId.endsWith('@g.us') || chatId.endsWith('@lid') ? undefined : chatId.replace(/@.*$/, '');
  sess.chats.set(chatId, {
    chatId,
    phone,
    name: item.chatName || phone || chatId,
    kind: chatId.endsWith('@g.us') ? 'group' : 'individual',
    lastMessageAt: item.timestamp,
  });
}

async function dispatchWebhooks(sess, payload) {
  for (const wh of sess.webhooks) {
    if (!wh?.url) continue;
    try {
      const bodyStr = JSON.stringify(payload);
      const headers = { 'Content-Type': 'application/json' };
      if (wh.secret) {
        headers['x-webhook-secret'] = wh.secret;
        headers['x-webhook-signature'] = crypto.createHmac('sha256', wh.secret).update(bodyStr).digest('hex');
      }
      await fetch(wh.url, {
        method: 'POST',
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      logger.warn({ err: err.message, url: wh.url }, 'Error enviando webhook');
    }
  }
}

async function startBaileysSession(sess) {
  if (sockets.has(sess.id)) {
    if (sess.status === 'ready' || (sess.status === 'qr_ready' && sess.qrCode)) {
      return sess;
    }
    if (sess.status === 'initializing' && Date.now() - (sess.initStartedAt || 0) < 20_000) {
      return sess;
    }
    try {
      sockets.get(sess.id)?.end?.();
    } catch {
      /* ignorar */
    }
    sockets.delete(sess.id);
  }

  const inflight = startingPromises.get(sess.id);
  if (inflight) return inflight;

  const job = (async () => {
    sess.status = 'initializing';
    sess.initStartedAt = Date.now();
    sess.lastError = null;
    sess.autoStart = true;
    savePersistedSessions();

    const authDir = path.join(DATA_DIR, 'auth', sess.name);
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const version = await getCachedWaVersion();

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: baileysLogger,
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    sockets.set(sess.id, sock);

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        try {
          sess.qrCode = await QRCode.toDataURL(qr);
          sess.status = 'qr_ready';
          sess.lastError = null;
        } catch (err) {
          sess.lastError = err.message;
        }
      }
      if (connection === 'open') {
        sess.status = 'ready';
        sess.qrCode = null;
        sess.lastError = null;
        sess.connectedAt = new Date().toISOString();
        const meId = sock.user?.id || '';
        sess.phone = meId.split(':')[0].split('@')[0] || sess.phone;
        sess.pushName = sock.user?.name || sess.pushName;
        savePersistedSessions();
        logger.info({ session: sess.name, phone: sess.phone }, 'WhatsApp conectado');
      }
      if (connection === 'close') {
        sockets.delete(sess.id);
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        if (loggedOut) {
          sess.qrCode = null;
          sess.status = 'disconnected';
          sess.lastError = lastDisconnect?.error?.message || null;
          sess.autoStart = false;
          fs.rmSync(authDir, { recursive: true, force: true });
          savePersistedSessions();
          logger.warn({ session: sess.name }, 'Sesión cerrada desde WhatsApp; requiere nuevo QR');
        } else if (sess.autoStart) {
          const isWaitingFirstQr = !sess.connectedAt;
          if (!isWaitingFirstQr) {
            sess.qrCode = null;
          }
          sess.status = isWaitingFirstQr ? (sess.qrCode ? 'qr_ready' : 'initializing') : 'disconnected';
          sess.lastError = isWaitingFirstQr ? null : lastDisconnect?.error?.message || null;
          setTimeout(
            () => {
              startBaileysSession(sess).catch((e) => logger.warn({ err: e.message }, 'Error reconectando sesión'));
            },
            isWaitingFirstQr ? 1200 : 4000,
          );
        } else {
          sess.qrCode = null;
          sess.status = 'disconnected';
          sess.lastError = lastDisconnect?.error?.message || null;
        }
      }
    });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;
      const remoteJid = msg.key.remoteJid || '';
      if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) continue;

      const inner = msg.message.ephemeralMessage?.message || msg.message.viewOnceMessage?.message || msg.message;
      const text =
        inner.conversation ||
        inner.extendedTextMessage?.text ||
        inner.imageMessage?.caption ||
        inner.documentMessage?.caption ||
        '';
      const imgMsg = inner.imageMessage;
      const docMsg = inner.documentMessage;
      const hasMedia = Boolean(imgMsg || docMsg);
      const mimetype = imgMsg?.mimetype || docMsg?.mimetype || undefined;

      let base64;
      if (hasMedia) {
        try {
          const buf = await downloadMediaMessage(msg, 'buffer', {});
          if (Buffer.isBuffer(buf)) base64 = buf.toString('base64');
        } catch (err) {
          logger.warn({ err: err.message }, 'No se pudo descargar media entrante');
        }
      }

      const publicChatId = toPublicChatId(remoteJid);
      const phone = remoteJid.endsWith('@s.whatsapp.net') ? remoteJid.replace(/@.*$/, '') : undefined;
      const timestamp = msg.messageTimestamp
        ? new Date(Number(msg.messageTimestamp) * 1000).toISOString()
        : new Date().toISOString();

      recordLocalMessage(sess, publicChatId, {
        id: msg.key.id || crypto.randomUUID(),
        waMessageId: msg.key.id,
        chatId: publicChatId,
        direction: 'in',
        type: imgMsg ? 'image' : docMsg ? 'document' : 'text',
        body: text,
        timestamp,
        chatName: msg.pushName || undefined,
      });

      await dispatchWebhooks(sess, {
        event: 'message.received',
        sessionId: sess.id,
        data: {
          sessionId: sess.id,
          id: msg.key.id,
          waMessageId: msg.key.id,
          chatId: publicChatId,
          phone,
          sender: (msg.key.participant || remoteJid).replace(/@.*$/, ''),
          pushName: msg.pushName || undefined,
          fromMe: false,
          type: imgMsg ? 'image' : docMsg ? 'document' : 'text',
          text,
          body: text,
          hasMedia,
          ...(base64 ? { base64 } : {}),
          ...(mimetype ? { mimetype } : {}),
        },
      });
    }
    });

    return sess;
  })().finally(() => {
    startingPromises.delete(sess.id);
  });

  startingPromises.set(sess.id, job);
  return job;
}

async function waitForQrOrReady(sess, timeoutMs = 8500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (sess.status === 'ready' || Boolean(sess.qrCode)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 35 * 1024 * 1024) {
        reject(new Error('Body demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function publicSessionDto(s) {
  return {
    id: s.id,
    name: s.name,
    status: s.status,
    phone: s.phone,
    pushName: s.pushName,
    connectedAt: s.connectedAt,
    lastError: s.lastError,
    ...(s.status !== 'ready' && s.qrCode ? { qrCode: s.qrCode } : {}),
  };
}

loadPersistedSessions();

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    if (u.pathname === '/health') {
      return sendJson(res, 200, { ok: true, sessions: sessions.size });
    }

    if (API_KEY) {
      const provided = req.headers['x-api-key'];
      if (provided !== API_KEY) return sendJson(res, 401, { error: 'Unauthorized' });
    }

    // GET /api/sessions(?name=...)
    if (req.method === 'GET' && u.pathname === '/api/sessions') {
      const nameFilter = u.searchParams.get('name');
      const list = [...sessions.values()]
        .filter((s) => !nameFilter || s.name === nameFilter)
        .map(publicSessionDto);
      return sendJson(res, 200, list);
    }

    // POST /api/sessions
    if (req.method === 'POST' && u.pathname === '/api/sessions') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!/^[a-zA-Z0-9-]{3,50}$/.test(name)) {
        return sendJson(res, 400, { message: 'Nombre de sesión inválido' });
      }
      const existing = findByName(name);
      if (existing) return sendJson(res, 409, { message: 'Sesión ya existe', id: existing.id });
      const sess = {
        id: crypto.randomUUID(),
        name,
        status: 'created',
        phone: null,
        pushName: null,
        connectedAt: null,
        lastError: null,
        qrCode: null,
        webhooks: [],
        chats: new Map(),
        messages: new Map(),
        autoStart: false,
      };
      sessions.set(sess.id, sess);
      savePersistedSessions();
      return sendJson(res, 201, publicSessionDto(sess));
    }

    const match = u.pathname.match(/^\/api\/sessions\/([^/]+)(\/.*)?$/);
    if (!match) return sendJson(res, 404, { message: 'Not found' });
    const sess = sessions.get(match[1]);
    if (!sess) return sendJson(res, 404, { message: 'Session not found' });
    const sub = match[2] || '';

    if (req.method === 'POST' && sub === '/start') {
      if (sess.status === 'ready') return sendJson(res, 200, publicSessionDto(sess));
      await startBaileysSession(sess);
      await waitForQrOrReady(sess, 8500);
      return sendJson(res, 200, publicSessionDto(sess));
    }

    if (req.method === 'GET' && sub === '/qr') {
      if ((sess.status === 'created' || (sess.status === 'disconnected' && sess.autoStart)) && !sockets.has(sess.id)) {
        await startBaileysSession(sess);
        await waitForQrOrReady(sess, 5000);
      }
      return sendJson(res, 200, { qrCode: sess.qrCode || '', status: sess.status });
    }

    if (req.method === 'GET' && sub === '/webhooks') {
      return sendJson(res, 200, sess.webhooks);
    }

    if (req.method === 'POST' && sub === '/webhooks') {
      const body = await readJsonBody(req);
      const url = String(body.url || '').trim();
      if (!url) return sendJson(res, 400, { message: 'url requerida' });
      if (!sess.webhooks.some((w) => w.url === url)) {
        sess.webhooks.push({ url, events: body.events || ['message.received'], secret: body.secret || '' });
        savePersistedSessions();
      }
      return sendJson(res, 201, { ok: true });
    }

    if (req.method === 'POST' && sub === '/messages/send-text') {
      const sock = sockets.get(sess.id);
      if (!sock || sess.status !== 'ready') return sendJson(res, 400, { message: 'Sesión no conectada' });
      const body = await readJsonBody(req);
      const chatId = String(body.chatId || '');
      const text = String(body.text || '');
      const sent = await sock.sendMessage(toWaJid(chatId), { text });
      const msgId = sent?.key?.id || crypto.randomUUID();
      recordLocalMessage(sess, chatId, {
        id: msgId,
        waMessageId: msgId,
        chatId,
        direction: 'out',
        type: 'text',
        body: text,
        timestamp: new Date().toISOString(),
      });
      return sendJson(res, 200, { messageId: msgId });
    }

    if (req.method === 'POST' && sub === '/messages/send-document') {
      const sock = sockets.get(sess.id);
      if (!sock || sess.status !== 'ready') return sendJson(res, 400, { message: 'Sesión no conectada' });
      const body = await readJsonBody(req);
      const chatId = String(body.chatId || '');
      const buf = Buffer.from(String(body.base64 || ''), 'base64');
      const sent = await sock.sendMessage(toWaJid(chatId), {
        document: buf,
        mimetype: String(body.mimetype || 'application/pdf'),
        fileName: String(body.filename || 'documento.pdf'),
        caption: body.caption ? String(body.caption) : undefined,
      });
      const msgId = sent?.key?.id || crypto.randomUUID();
      recordLocalMessage(sess, chatId, {
        id: msgId,
        waMessageId: msgId,
        chatId,
        direction: 'out',
        type: 'document',
        body: body.caption ? String(body.caption) : String(body.filename || 'documento.pdf'),
        timestamp: new Date().toISOString(),
      });
      return sendJson(res, 200, { messageId: msgId });
    }

    if (req.method === 'GET' && sub === '/chats') {
      const limit = Math.max(1, Math.min(250, Number(u.searchParams.get('limit') || 50)));
      const list = [...sess.chats.values()]
        .sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')))
        .slice(0, limit);
      return sendJson(res, 200, list);
    }

    if (req.method === 'GET' && sub === '/messages') {
      const chatId = u.searchParams.get('chatId') || '';
      const limit = Math.max(1, Math.min(100, Number(u.searchParams.get('limit') || 20)));
      const list = (sess.messages.get(chatId) || []).slice(-limit);
      return sendJson(res, 200, list);
    }

    return sendJson(res, 404, { message: 'Not found' });
  } catch (err) {
    logger.error({ err: err.message }, 'Error en openwa-lite');
    return sendJson(res, 500, { message: err.message || 'Internal error' });
  }
});

server.listen(PORT, HOST, () => {
  logger.info({ host: HOST, port: PORT }, 'openwa-lite iniciado');
  for (const sess of sessions.values()) {
    if (sess.autoStart) {
      startBaileysSession(sess).catch((err) => logger.warn({ err: err.message, session: sess.name }, 'Error auto-iniciando sesión'));
    }
  }
});
