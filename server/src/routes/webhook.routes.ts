import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { getDb } from '../db/connection.js';
import { checkLicenseBySession } from '../guards/license.js';
import { handleInboundEvent } from '../services/conversation.service.js';
import { getTenantBySession } from '../services/tenants.service.js';
import { observeWhatsAppSessionState } from '../services/whatsapp-monitor.service.js';
import { randomId } from '../lib/crypto.js';
import type { InboundEvent } from '../types.js';

function timingSafeMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function verifyWebhookAuth(
  headers: Record<string, string | string[] | undefined>,
  querySecret: string | undefined,
  rawBody: string | undefined,
  secret: string,
): boolean {
  if (!secret) return false;
  const headerSecret = typeof headers['x-webhook-secret'] === 'string' ? headers['x-webhook-secret'] : undefined;
  const candidate = headerSecret ?? querySecret;
  if (candidate && timingSafeMatch(candidate, secret)) return true;

  const sigHeader =
    (typeof headers['x-webhook-signature'] === 'string' ? headers['x-webhook-signature'] : undefined) ??
    (typeof headers['x-openwa-signature'] === 'string' ? headers['x-openwa-signature'] : undefined) ??
    (typeof headers['x-hub-signature-256'] === 'string' ? headers['x-hub-signature-256'] : undefined);
  if (sigHeader && rawBody !== undefined) {
    const expectedHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    const cleanSig = sigHeader.replace(/^sha256=/i, '').trim().toLowerCase();
    if (timingSafeMatch(cleanSig, expectedHex)) return true;
  }
  return false;
}

/**
 * Normaliza el payload del webhook de OpenWA a InboundEvent.
 * OpenWA envía variantes según el evento/engine; cubrimos las formas comunes
 * ({event:'message', data:{...}}, {messages:[...]}, array plano).
 */
export function normalizeOpenWaEvents(body: unknown): InboundEvent[] {
  const out: InboundEvent[] = [];
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);
  const bool = (v: unknown): boolean => v === true || v === 'true' || v === 1;

  const push = (sessionId: unknown, m: Record<string, unknown>) => {
    const chatId = str(m.chatId) || str(m.chat_id) || str(m.remoteJid) || str(m.from) || '';
    if (!sessionId || !chatId) return;
    if (chatId.endsWith('@newsletter') || chatId.endsWith('@broadcast') || chatId === 'status@broadcast') return;

    const fromMe = bool(m.fromMe) || bool(m.from_me) || bool(m.self) || str(m.direction) === 'outgoing';
    if (fromMe) return;

    const text =
      str(m.text) ??
      str(m.body) ??
      (typeof (m.message as Record<string, unknown>)?.conversation === 'string' ? String((m.message as Record<string, unknown>).conversation) : null) ??
      str(((m.message as Record<string, unknown>)?.extendedTextMessage as Record<string, unknown> | undefined)?.text) ??
      '';
    const msgType = (str(m.type) || '').toLowerCase();
    const hasMedia =
      bool(m.hasMedia) ||
      bool(m.has_media) ||
      Boolean(str(m.mediaPath)) ||
      Boolean(str(m.base64) ?? str(m.mediaBase64)) ||
      ['image', 'document', 'video', 'audio', 'sticker'].includes(msgType);
    if (!text && !hasMedia) return;

    const mediaObj = (m.media ?? m.mediaData) as Record<string, unknown> | undefined;
    const mediaBase64 = str(m.base64) ?? str(m.mediaBase64) ?? str(mediaObj?.data) ?? undefined;
    const mediaMimeType = str(m.mimetype) ?? str(m.mediaMimeType) ?? str(mediaObj?.mimetype) ?? (hasMedia ? 'image/jpeg' : undefined);

    const isGroup = chatId.endsWith('@g.us') || bool(m.isGroup) || bool(m.is_group);
    const sender =
      str(m.phone) ||
      str(m.sender) ||
      str(m.senderWaId) ||
      (isGroup ? str(m.participant) || str(m.author) : null) ||
      chatId.replace(/@.*$/, '');
    out.push({
      sessionId: String(sessionId),
      messageId:
        str(m.waMessageId) ||
        str(m.id) ||
        str(m.messageId) ||
        str((m.key as Record<string, unknown>)?.id) ||
        randomId('evt'),
      chatId,
      senderWaId: sender.replace(/@.*$/, ''),
      senderName: str(m.pushName) || str(m.pushname) || str(m.notifyName) || (!isGroup ? str(m.chatName) : null) || undefined,
      text: text ?? '',
      isGroup,
      fromMe: false,
      hasMedia,
      ...(mediaBase64 ? { mediaBase64 } : {}),
      ...(mediaMimeType ? { mediaMimeType } : {}),
    });
  };

  const sessions: { sessionId: unknown; msg: Record<string, unknown> }[] = [];
  const b = body as Record<string, unknown>;

  if (Array.isArray(body)) {
    for (const item of body as Record<string, unknown>[]) {
      sessions.push({ sessionId: str(item.sessionId) ?? str(item.session), msg: item });
    }
  } else if (Array.isArray(b?.messages)) {
    const sessionId = str(b.sessionId) ?? str(b.session);
    for (const m of b.messages as Record<string, unknown>[]) sessions.push({ sessionId, msg: m });
  } else if (b && typeof b === 'object') {
    const data = (b.data ?? b.payload ?? b.message ?? b) as Record<string, unknown>;
    const sessionId = str(b.sessionId) ?? str(b.session) ?? str(data.sessionId) ?? str(data.session);
    if (Array.isArray(data.messages)) {
      for (const m of data.messages as Record<string, unknown>[]) sessions.push({ sessionId, msg: m });
    } else {
      sessions.push({ sessionId, msg: data });
    }
  }

  for (const { sessionId, msg } of sessions) {
    if (!msg || typeof msg !== 'object') continue;
    // Solo eventos de mensaje recibido (nunca usar msg.type porque en OpenWA es 'text'|'image'|'unknown')
    const eventType = str(msg.event) ?? str(b && (body as Record<string, unknown>).event);
    if (eventType && !/message|recv|received|incoming/i.test(eventType)) continue;
    push(sessionId, msg);
  }
  return out;
}

export interface OpenWaSessionStatusWebhookEvent {
  sessionId: string;
  status: string;
  online: boolean;
  reason?: string;
}

/**
 * Extrae eventos de cambio de estado / desconexión enviados por OpenWA por webhook
 * (ej. `session.disconnected`, `session.status`, `session.logged_out`, `connection.update`).
 */
export function extractOpenWaSessionStatusEvents(body: unknown): OpenWaSessionStatusWebhookEvent[] {
  const out: OpenWaSessionStatusWebhookEvent[] = [];
  if (!body || typeof body !== 'object') return out;

  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const items = Array.isArray(body) ? (body as Record<string, unknown>[]) : [body as Record<string, unknown>];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const data = ((item.data ?? item.payload ?? item) as Record<string, unknown>) ?? {};
    const eventName = (str(item.event) ?? str(data.event) ?? '').toLowerCase();
    const sessionId =
      str(item.sessionId) ??
      str(item.session) ??
      str(data.sessionId) ??
      str(data.session) ??
      str(data.name) ??
      str(data.id);
    if (!sessionId) continue;

    const rawStatus = (str(data.status) ?? str(item.status) ?? str(data.state) ?? str(item.state) ?? '').toLowerCase();
    const isStatusEvent =
      /disconnect|logout|logged_out|unpair|close|status|connection|state/.test(eventName) ||
      (/ready|disconnected|logged_out|closed|unpaired|conflict|action_required|failed/.test(rawStatus) &&
        !str(data.text) &&
        !str(data.body));

    if (!isStatusEvent) continue;

    const reason = str(data.reason) ?? str(data.lastError) ?? str(data.error) ?? str(item.reason) ?? str(item.error);
    const derivedStatus =
      rawStatus ||
      (/logout|logged_out/.test(eventName)
        ? 'logged_out'
        : /unpair/.test(eventName)
          ? 'unpaired'
          : /close/.test(eventName)
            ? 'closed'
            : /disconnect/.test(eventName)
              ? 'disconnected'
              : 'unknown');

    const online =
      derivedStatus === 'ready' ||
      derivedStatus === 'connected' ||
      derivedStatus === 'open' ||
      data.online === true;

    out.push({
      sessionId,
      status: online ? 'ready' : derivedStatus,
      online,
      ...(reason ? { reason } : {}),
    });
  }

  return out;
}

export function registerWebhookRoutes(app: FastifyInstance): void {
  app.register(async (scoped) => {
    scoped.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
      const raw = typeof body === 'string' ? body : '';
      (req as FastifyRequest & { rawBody?: string }).rawBody = raw;
      if (!raw.trim()) return done(null, {});
      try {
        done(null, JSON.parse(raw));
      } catch (err) {
        done(err as Error);
      }
    });

    scoped.post('/api/webhook/openwa', async (req, reply) => {
      const querySecret = (req.query as Record<string, string | undefined>).secret;
      const rawBody = (req as FastifyRequest & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
      if (!verifyWebhookAuth(req.headers, querySecret, rawBody, config.webhookSecret)) {
        logger.warn('Webhook rechazado por secreto/firma inválida');
        return reply.code(401).send({ error: 'Secreto de webhook inválido' });
      }

      const statusEvents = extractOpenWaSessionStatusEvents(req.body);
      for (const st of statusEvents) {
        const tenant = getTenantBySession(st.sessionId);
        if (tenant) {
          observeWhatsAppSessionState(
            tenant,
            { online: st.online, state: st.status, error: st.reason },
            'webhook',
          );
        }
      }

      const events = normalizeOpenWaEvents(req.body);
      const results: { sessionId: string; ok: boolean; reason?: string }[] = [];
      const db = getDb();

      for (const evt of events) {
        // GUARD DE LICENCIA EN TIEMPO REAL (SPEC §3.3): sin licencia vigente no se
        // procesa ni se consumen tokens de IA.
        const license = checkLicenseBySession(evt.sessionId);
        if (!license.ok) {
          results.push({ sessionId: evt.sessionId, ok: false, reason: license.reason });
          if (evt.messageId) logger.info({ reason: license.reason, sessionId: evt.sessionId }, 'Mensaje ignorado por guard de licencia');
          continue;
        }
        // Deduplicación persistente ante reintentos de OpenWA
        const inserted = db
          .prepare('INSERT OR IGNORE INTO webhook_events (idempotency_key, session_id, created_at) VALUES (?, ?, ?)')
          .run(`${evt.sessionId}:${evt.messageId}`, evt.sessionId, new Date().toISOString());
        if (Number(inserted.changes) === 0) {
          results.push({ sessionId: evt.sessionId, ok: true, reason: 'DUPLICATE' });
          continue;
        }
        handleInboundEvent(license.tenant!, evt);
        results.push({ sessionId: evt.sessionId, ok: true });
      }

      // Siempre 200 para que OpenWA no reintente indefinidamente
      return { ok: true, processed: results.length, results };
    });
  });
}
