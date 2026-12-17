import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';

// ── Contrato verificado en la spec de OpenWA (docs/06-api-specification.md) ──
//  Base:        {OPENWA_BASE_URL}/api   (puerto por defecto 2785)
//  Auth:        X-API-Key: <clave>
//  Sesiones:    POST /sessions {name} → {id (UUID), status};  :sessionId en rutas = UUID
//  Texto:       POST /sessions/:uuid/messages/send-text {chatId, text ≤ 4096}
//  Documento:   POST /sessions/:uuid/messages/send-document {chatId, base64, mimetype, filename, caption ≤ 1024}
//  Webhooks:    POST /sessions/:uuid/webhooks {url, events, secret (16-255)}

export interface SendResult {
  ok: boolean;
  error?: string;
  messageId?: string;
}

export interface SessionStatus {
  online: boolean;
  /** Estado de OpenWA: created | initializing | qr_ready | authenticating | ready | disconnected | action_required | failed */
  state: string;
  phone?: string;
  pushName?: string;
  connectedAt?: string;
  /** PNG data URL para escanear (solo cuando la sesión espera vinculación). */
  qrDataUri?: string;
  error?: string;
  /** true cuando no hay servidor OpenWA configurado (modo local sin gateway real). */
  mockMode?: boolean;
}

export interface OpenWaChatSummary {
  chatId: string;
  phone?: string;
  name?: string;
  kind?: string;
  lastMessageAt?: string;
}

export interface OpenWaChatMessage {
  id: string;
  waMessageId?: string;
  chatId: string;
  direction: 'in' | 'out';
  type: string;
  body: string;
  timestamp: string;
  chatName?: string;
}

export interface ProvisionResult {
  ok: boolean;
  uuid?: string;
  status?: string;
  created?: boolean;
  qrDataUri?: string;
  error?: string;
}

export interface OpenWaSessionSummary {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
}

export interface WhatsAppTransport {
  /** `sessionName` es el openwa_session_id del tenant (nombre de la sesión en OpenWA). */
  sendText(sessionName: string, chatId: string, text: string): Promise<SendResult>;
  /** Envía un archivo local (PDF de proforma) con caption. */
  sendFile(sessionName: string, chatId: string, filePath: string, caption: string): Promise<SendResult>;
  getSessionStatus(sessionName: string): Promise<SessionStatus>;
  /** Crea la sesión en OpenWA si no existe, registra el webhook y la arranca. */
  ensureSession(sessionName: string): Promise<ProvisionResult>;
  listAllSessions?(): Promise<OpenWaSessionSummary[]>;
  listRecentChats?(sessionName: string, limit?: number): Promise<{ ok: boolean; chats: OpenWaChatSummary[]; error?: string }>;
  listChatMessages?(sessionName: string, chatId: string, limit?: number): Promise<{ ok: boolean; messages: OpenWaChatMessage[]; error?: string }>;
  invalidateUuid?(sessionName: string): void;
}

// Límites de OpenWA
const TEXT_MAX = 4096;
const CAPTION_MAX = 1024;

/** OpenWA solo acepta nombres de sesión de 3-50 letras, números o guiones. */
export function isValidOpenWaSessionName(name: string): boolean {
  return /^[a-zA-Z0-9-]{3,50}$/.test(name);
}

/** Ajusta un texto arbitrario (slug) a un nombre de sesión válido para OpenWA. */
export function toOpenWaSessionName(seed: string): string {
  const base = seed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 46);
  return `wa-${base || 'sesion'}`;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

interface OpenWaReply<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

interface SessionDto {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
  connectedAt?: string | null;
  lastError?: string | null;
  qrCode?: string | null;
}

function unwrapArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.messages)) return obj.messages as T[];
    if (Array.isArray(obj.data)) return obj.data as T[];
    if (Array.isArray(obj.value)) return obj.value as T[];
    if (Array.isArray(obj.items)) return obj.items as T[];
  }
  return [];
}

// ── Transporte OpenWA (producción) ─────────────────────────────────────────
export class OpenWaTransport implements WhatsAppTransport {
  private uuidCache = new Map<string, { uuid: string; at: number }>();

  private async request<T>(method: 'GET' | 'POST', apiPath: string, body?: unknown, timeoutMs = 20_000): Promise<OpenWaReply<T>> {
    if (!config.openwa.apiKey) return { ok: false, status: 0, data: null, error: 'OPENWA_API_KEY no configurada' };
    let res: Response;
    try {
      res = await fetch(`${config.openwa.baseUrl.replace(/\/$/, '')}/api${apiPath}`, {
        method,
        headers: {
          'X-API-Key': config.openwa.apiKey,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, status: 0, data: null, error: `OpenWA inaccesible (${config.openwa.baseUrl}): ${(err as Error).message}` };
    }
    const text = await res.text();
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      // Los errores de OpenWA traen { statusCode, message: string | string[] }
      const raw = (data as { message?: unknown; error?: unknown } | null)?.message ?? (data as { error?: unknown } | null)?.error;
      const message = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' && raw ? raw : `HTTP ${res.status}`;
      return { ok: false, status: res.status, data, error: message };
    }
    return { ok: true, status: res.status, data };
  }

  private rememberUuid(name: string, uuid: string): string {
    this.uuidCache.set(name, { uuid, at: Date.now() });
    return uuid;
  }

  private async fetchSessionByName(name: string): Promise<{ ok: boolean; session?: SessionDto; error?: string }> {
    const r = await this.request<SessionDto[]>('GET', `/sessions?name=${encodeURIComponent(name)}`);
    if (!r.ok) {
      return { ok: false, error: r.error };
    }
    const session = Array.isArray(r.data) ? r.data[0] : undefined;
    if (session?.id) {
      this.rememberUuid(name, session.id);
      return { ok: true, session };
    }
    this.uuidCache.delete(name);
    return { ok: true, session: undefined };
  }

  invalidateUuid(name: string): void {
    this.uuidCache.delete(name);
  }

  /** Las rutas de OpenWA usan el UUID; el nombre se resuelve con GET /sessions?name= */
  private async resolveUuid(name: string): Promise<string | null> {
    const hit = this.uuidCache.get(name);
    if (hit && Date.now() - hit.at < 60_000) return hit.uuid;
    const lookup = await this.fetchSessionByName(name);
    return lookup.session?.id ?? null;
  }

  private async ensureWebhook(sessionUuid: string): Promise<{ ok: boolean; error?: string }> {
    const baseUrl = config.openwa.webhookUrl;
    if (!baseUrl) return { ok: false, error: 'Falta WEBHOOK_PUBLIC_URL (URL con la que OpenWA llama a este backend)' };
    if (config.webhookSecret.length < 16) {
      return { ok: false, error: 'WEBHOOK_SECRET debe tener al menos 16 caracteres (requisito de OpenWA)' };
    }
    const sep = baseUrl.includes('?') ? '&' : '?';
    const url = /([?&])secret=/.test(baseUrl) ? baseUrl : `${baseUrl}${sep}secret=${encodeURIComponent(config.webhookSecret)}`;
    const list = await this.request<Array<{ url: string }>>('GET', `/sessions/${sessionUuid}/webhooks`);
    if (!list.ok) return { ok: false, error: list.error };
    if ((list.data ?? []).some((w) => w.url === url || w.url === baseUrl)) return { ok: true };

    let created = await this.request('POST', `/sessions/${sessionUuid}/webhooks`, {
      url,
      events: ['message.received', 'session.status', 'session.disconnected'],
      secret: config.webhookSecret,
    });
    if (!created.ok && created.status === 400 && !/allow|destination|address|private|ssrf/i.test(created.error ?? '')) {
      created = await this.request('POST', `/sessions/${sessionUuid}/webhooks`, {
        url,
        events: ['message.received'],
        secret: config.webhookSecret,
      });
    }
    if (!created.ok) {
      // OpenWA rechaza (400) destinos privados a menos que el host esté en SSRF_ALLOWED_HOSTS
      const ssrf = created.status === 400 && /allow|destination|address|private|ssrf/i.test(created.error ?? '');
      return {
        ok: false,
        error: ssrf
          ? `OpenWA rechazó la URL del webhook por protección SSRF. Agrega el host "${new URL(url).hostname}" a SSRF_ALLOWED_HOSTS en OpenWA.`
          : created.error,
      };
    }
    logger.info({ url }, 'Webhook registrado en OpenWA');
    return { ok: true };
  }

  async ensureSession(name: string): Promise<ProvisionResult> {
    if (!isValidOpenWaSessionName(name)) {
      return { ok: false, error: `Nombre de sesión "${name}" inválido para OpenWA (3-50 letras, números o guiones)` };
    }
    let uuid = await this.resolveUuid(name);
    let created = false;
    if (!uuid) {
      const r = await this.request<SessionDto>('POST', '/sessions', { name });
      if (r.ok && r.data?.id) {
        uuid = this.rememberUuid(name, r.data.id);
        created = true;
      } else if (r.status === 409) {
        // Ya existía (carrera): re-resolver
        uuid = await this.resolveUuid(name);
      } else {
        return { ok: false, error: r.error };
      }
    }
    if (!uuid) return { ok: false, error: 'No se pudo resolver la sesión en OpenWA' };

    const webhook = await this.ensureWebhook(uuid);
    // 400 = ya estaba iniciada
    const started = await this.request<SessionDto>('POST', `/sessions/${uuid}/start`, undefined, 45_000);
    if (!started.ok && started.status !== 400) {
      return { ok: false, uuid, error: started.error };
    }
    return {
      ok: true,
      uuid,
      status: started.data?.status,
      created,
      ...(started.data?.qrCode ? { qrDataUri: started.data.qrCode } : {}),
      ...(webhook.ok ? {} : { error: webhook.error }),
    };
  }

  async getSessionStatus(name: string): Promise<SessionStatus> {
    // Transforma errores técnicos en mensajes amigables para el usuario
    function transformError(rawError: string | null | undefined): string | undefined {
      if (!rawError) return undefined;
      const lower = rawError.toLowerCase();
      if (lower.includes('conflict') || lower.includes('stream errored')) {
        return 'WhatsApp se desconectó por conflicto (otro dispositivo inició sesión). Pulsa "Conectar / Generar QR" para vincular de nuevo.';
      }
      if (lower.includes('logged out') || lower.includes('cerrad')) {
        return 'La sesión fue cerrada desde WhatsApp. Pulsa "Conectar / Generar QR" para volver a vincular.';
      }
      if (lower.includes('timeout') || lower.includes('timed out')) {
        return 'La conexión con WhatsApp agotó el tiempo de espera. Pulsa "Conectar / Generar QR" para reintentar.';
      }
      if (lower.includes('unauthorized') || lower.includes('no autoriz')) {
        return 'La sesión no está autorizada. Pulsa "Conectar / Generar QR" para generar un nuevo código.';
      }
      // Para otros errores, muestra un mensaje genérico pero útil
      return 'WhatsApp desconectado. Pulsa "Conectar / Generar QR" para vincular de nuevo.';
    }

    const lookup = await this.fetchSessionByName(name);
    if (!lookup.ok) {
      return { online: false, state: 'DESCONECTADO', error: transformError(lookup.error) || 'WhatsApp desconectado. Pulsa "Conectar / Generar QR" para vincular de nuevo.' };
    }
    const session = lookup.session;
    if (!session) {
      return { online: false, state: 'NOT_FOUND', error: 'La sesión aún no está iniciada. Pulsa "Conectar / Generar QR".' };
    }

    const normalizedState = String(session.status || '').toLowerCase();
    const disconnectedStates = new Set([
      'disconnected',
      'logged_out',
      'closed',
      'stopped',
      'failed',
      'error',
      'unpaired',
      'conflict',
      'action_required',
    ]);
    const isDisconnected = disconnectedStates.has(normalizedState);

    const base: SessionStatus = {
      online: normalizedState === 'ready',
      state: session.status,
      phone: session.phone ?? undefined,
      pushName: session.pushName ?? undefined,
      connectedAt: session.connectedAt ?? undefined,
      error:
        transformError(session.lastError) ??
        (isDisconnected
          ? 'La sesión fue cerrada o desvinculada desde WhatsApp en tu celular. Pulsa "Conectar / Generar QR" para vincular nuevamente.'
          : undefined),
    };
    if (normalizedState !== 'ready') {
      if (session.qrCode) {
        return { ...base, qrDataUri: session.qrCode, error: undefined };
      }
      if (!isDisconnected) {
        for (let attempt = 0; attempt < 4; attempt++) {
          const qr = await this.request<{ qrCode: string; status: string }>('GET', `/sessions/${session.id}/qr`);
          if (qr.ok && qr.data?.qrCode) {
            return { ...base, state: qr.data.status ?? base.state, qrDataUri: qr.data.qrCode, error: undefined };
          }
          const st = String(qr.data?.status ?? session.status).toLowerCase();
          if (st === 'ready') {
            return { ...base, online: true, state: 'ready', error: undefined };
          }
          if (disconnectedStates.has(st)) {
            return {
              ...base,
              online: false,
              state: qr.data?.status ?? base.state,
              error:
                base.error ??
                'La sesión fue cerrada o desvinculada desde WhatsApp en tu celular. Pulsa "Conectar / Generar QR" para vincular nuevamente.',
            };
          }
          if (st !== 'initializing' && st !== 'created' && st !== 'starting') break;
          if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 750));
        }
      }
    }
    return base;
  }

  async sendText(name: string, chatId: string, text: string): Promise<SendResult> {
    const uuid = await this.resolveUuid(name);
    if (!uuid) return { ok: false, error: `La sesión "${name}" no existe en OpenWA` };
    const r = await this.request<{ messageId: string }>('POST', `/sessions/${uuid}/messages/send-text`, { chatId, text: clip(text, TEXT_MAX) });
    return r.ok ? { ok: true, messageId: r.data?.messageId } : { ok: false, error: r.error };
  }

  async sendFile(name: string, chatId: string, filePath: string, caption: string): Promise<SendResult> {
    const uuid = await this.resolveUuid(name);
    if (!uuid) return { ok: false, error: `La sesión "${name}" no existe en OpenWA` };
    if (!fs.existsSync(filePath)) return { ok: false, error: `Archivo no encontrado: ${filePath}` };
    const r = await this.request<{ messageId: string }>(
      'POST',
      `/sessions/${uuid}/messages/send-document`,
      {
        chatId,
        base64: fs.readFileSync(filePath).toString('base64'),
        mimetype: 'application/pdf',
        filename: path.basename(filePath),
        caption: clip(caption, CAPTION_MAX),
      },
      60_000,
    );
    return r.ok ? { ok: true, messageId: r.data?.messageId } : { ok: false, error: r.error };
  }

  async listAllSessions(): Promise<OpenWaSessionSummary[]> {
    const r = await this.request<SessionDto[] | { sessions?: SessionDto[]; data?: SessionDto[] }>('GET', '/sessions', undefined, 2500);
    if (!r.ok || !r.data) return [];
    const list = unwrapArray<SessionDto>(r.data);
    return list.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      phone: s.phone ?? null,
      pushName: s.pushName ?? null,
    }));
  }

  async listRecentChats(name: string, limit = 25): Promise<{ ok: boolean; chats: OpenWaChatSummary[]; error?: string }> {
    const uuid = await this.resolveUuid(name);
    if (!uuid) return { ok: false, chats: [], error: `La sesión "${name}" no existe en OpenWA` };
    // Pedimos un lote amplio (100) para que grupos, canales (@newsletter) y estados no consuman el límite antes de filtrar
    const fetchLimit = Math.max(limit * 4, 100);
    const r = await this.request<unknown>('GET', `/sessions/${uuid}/chats?limit=${Math.min(250, fetchLimit)}`);
    if (!r.ok) return { ok: false, chats: [], error: r.error };

    const rawChats = unwrapArray<Record<string, unknown>>(r.data);
    const chats: OpenWaChatSummary[] = [];
    for (const c of rawChats) {
      const chatId = String(c.chatId ?? c.id ?? '').trim();
      if (!chatId) continue;
      if (chatId.endsWith('@newsletter') || chatId.endsWith('@broadcast') || chatId === 'status@broadcast' || chatId.endsWith('@g.us')) {
        continue;
      }
      const kind = typeof c.kind === 'string' ? c.kind : undefined;
      if (kind && kind !== 'individual') continue;
      const phone = typeof c.phone === 'string' && c.phone.trim() ? c.phone.replace(/[^\d]/g, '') : undefined;
      const nameVal = typeof c.name === 'string' && c.name ? c.name : typeof c.pushName === 'string' && c.pushName ? c.pushName : undefined;
      const lastMsg = typeof c.lastMessageAt === 'string' ? c.lastMessageAt : typeof c.updatedAt === 'string' ? c.updatedAt : undefined;
      chats.push({ chatId, phone, name: nameVal, kind, lastMessageAt: lastMsg });
      if (chats.length >= limit) break;
    }
    return { ok: true, chats };
  }

  async listChatMessages(name: string, chatId: string, limit = 20): Promise<{ ok: boolean; messages: OpenWaChatMessage[]; error?: string }> {
    const uuid = await this.resolveUuid(name);
    if (!uuid) return { ok: false, messages: [], error: `La sesión "${name}" no existe en OpenWA` };
    const r = await this.request<unknown>(
      'GET',
      `/sessions/${uuid}/messages?chatId=${encodeURIComponent(chatId)}&limit=${Math.max(1, Math.min(100, limit))}`,
    );
    if (!r.ok) return { ok: false, messages: [], error: r.error };

    const rawMsgs = unwrapArray<Record<string, unknown>>(r.data);
    const messages: OpenWaChatMessage[] = [];
    for (const m of rawMsgs) {
      const type = String(m.type ?? 'unknown').toLowerCase();
      const rawBody = typeof m.body === 'string' ? m.body : typeof m.text === 'string' ? m.text : '';
      const hasMedia = ['image', 'document', 'video', 'audio', 'sticker'].includes(type);
      if (!rawBody.trim() && !hasMedia) continue;
      if (type === 'unknown' && !rawBody.trim()) continue;

      const direction: 'in' | 'out' = m.direction === 'outgoing' || m.fromMe === true ? 'out' : 'in';
      const body = rawBody.trim() ? rawBody : `[${type}]`;
      const timestamp =
        (typeof m.createdAt === 'string' && m.createdAt) ||
        (typeof m.timestamp === 'string' && m.timestamp) ||
        (typeof m.timestamp === 'number' && Number.isFinite(m.timestamp)
          ? new Date(m.timestamp > 1e12 ? m.timestamp : m.timestamp * 1000).toISOString()
          : '') ||
        new Date().toISOString();
      const id = String(m.id ?? m.waMessageId ?? `${timestamp}-${messages.length}`);
      const waMessageId = typeof m.waMessageId === 'string' && m.waMessageId ? m.waMessageId : typeof m.id === 'string' ? m.id : undefined;
      const chatName = typeof m.chatName === 'string' && m.chatName ? m.chatName : undefined;
      messages.push({ id, waMessageId, chatId, direction, type, body, timestamp, chatName });
    }
    return { ok: true, messages };
  }
}

// ── Transporte mock (DESARROLLO sin OpenWA) ────────────────────────────────
const FAKE_QR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><rect width="220" height="220" fill="#fff"/><rect x="16" y="16" width="56" height="56" fill="#111"/><rect x="148" y="16" width="56" height="56" fill="#111"/><rect x="16" y="148" width="56" height="56" fill="#111"/><rect x="84" y="84" width="52" height="52" fill="#2563eb"/><rect x="148" y="148" width="24" height="24" fill="#111"/><rect x="180" y="180" width="24" height="24" fill="#111"/><text x="110" y="215" font-size="11" text-anchor="middle" fill="#666">QR simulado (DEV)</text></svg>';

export class MockTransport implements WhatsAppTransport {
  async sendText(sessionName: string, chatId: string, text: string): Promise<SendResult> {
    logger.info({ mode: 'mock', session: sessionName, chatId, text: clip(text, 200) }, 'WhatsApp (mock) -> texto enviado');
    return { ok: true, messageId: `mock_${Date.now()}` };
  }

  async sendFile(sessionName: string, chatId: string, filePath: string, caption: string): Promise<SendResult> {
    logger.info(
      { mode: 'mock', session: sessionName, chatId, file: path.basename(filePath), caption: clip(caption, 120) },
      'WhatsApp (mock) -> documento enviado',
    );
    return { ok: true, messageId: `mock_${Date.now()}` };
  }

  async getSessionStatus(): Promise<SessionStatus> {
    return { online: false, state: 'NOT_LINKED', mockMode: true };
  }

  async ensureSession(sessionName: string): Promise<ProvisionResult> {
    return { ok: true, uuid: `mock-${sessionName}`, status: 'NOT_LINKED', created: true };
  }

  async listRecentChats(): Promise<{ ok: boolean; chats: OpenWaChatSummary[] }> {
    return { ok: true, chats: [] };
  }

  async listChatMessages(): Promise<{ ok: boolean; messages: OpenWaChatMessage[] }> {
    return { ok: true, messages: [] };
  }

  qrForDev(): string {
    return `data:image/svg+xml;base64,${Buffer.from(FAKE_QR_SVG).toString('base64')}`;
  }
}

// ── Selección del transporte ───────────────────────────────────────────────
const defaultTransport: WhatsAppTransport = config.openwa.baseUrl ? new OpenWaTransport() : new MockTransport();
if (!config.openwa.baseUrl) {
  logger.warn('OPENWA_BASE_URL vacía → usando transporte mock de WhatsApp (solo para desarrollo)');
}

// Permite que la simulación de desarrollo use el mock aunque haya OpenWA configurado,
// sin afectar a los webhooks reales que lleguen en paralelo.
const transportContext = new AsyncLocalStorage<WhatsAppTransport>();

export function getWhatsAppTransport(): WhatsAppTransport {
  return transportContext.getStore() ?? defaultTransport;
}

/** Indica si hay un WhatsApp real conectado (OPENWA_BASE_URL configurada). En mock no se entrega nada. */
export function isWhatsAppLive(): boolean {
  return Boolean(config.openwa.baseUrl);
}

export function runWithTransport<T>(transport: WhatsAppTransport, fn: () => T): T {
  return transportContext.run(transport, fn);
}

export const mockTransport = new MockTransport();

/** Si un chatId @lid falla al enviar, intenta reenviar al @c.us numérico del cliente si está disponible. */
export function resolveLidFallbackChatId(chatId: string, customer?: { phone?: string | null; wa_id?: string | null }): string | null {
  if (!chatId.endsWith('@lid')) return null;
  const lidDigits = chatId.replace(/@.*$/, '').replace(/[^\d]/g, '');
  const candidates = [customer?.phone, customer?.wa_id]
    .map((v) => (v ?? '').replace(/[^\d]/g, ''))
    .filter((d) => d.length >= 9 && d.length <= 15 && d !== lidDigits);
  return candidates[0] ? `${candidates[0]}@c.us` : null;
}

export async function sendTextWithFallback(
  sessionId: string,
  chatId: string,
  text: string,
  customer?: { phone?: string | null; wa_id?: string | null },
): Promise<SendResult> {
  const transport = getWhatsAppTransport();
  const res = await transport.sendText(sessionId, chatId, text);
  if (res.ok) return res;
  const fallbackChatId = resolveLidFallbackChatId(chatId, customer);
  if (!fallbackChatId) return res;
  logger.info({ chatId, fallbackChatId }, 'Reintentando envío de texto WhatsApp usando @c.us');
  return transport.sendText(sessionId, fallbackChatId, text);
}

export async function sendFileWithFallback(
  sessionId: string,
  chatId: string,
  filePath: string,
  caption: string,
  customer?: { phone?: string | null; wa_id?: string | null },
): Promise<SendResult> {
  const transport = getWhatsAppTransport();
  const res = await transport.sendFile(sessionId, chatId, filePath, caption);
  if (res.ok) return res;
  const fallbackChatId = resolveLidFallbackChatId(chatId, customer);
  if (!fallbackChatId) return res;
  logger.info({ chatId, fallbackChatId }, 'Reintentando envío de documento WhatsApp usando @c.us');
  return transport.sendFile(sessionId, fallbackChatId, filePath, caption);
}
