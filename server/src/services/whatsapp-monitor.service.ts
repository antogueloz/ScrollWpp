import { logger } from '../lib/logger.js';
import type { Tenant } from '../types.js';
import { createPanelNotification } from './notify.service.js';
import { listTenants } from './tenants.service.js';
import { getWhatsAppTransport, isWhatsAppLive } from './whatsapp.service.js';

interface TrackedSessionState {
  online: boolean;
  state: string;
  phone?: string;
  disconnectedAt?: string;
  notifiedAt?: number;
}

const sessionStates = new Map<string, TrackedSessionState>();

const EXPLICIT_DISCONNECT_STATES = new Set([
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

const DEDUPE_MS = 30 * 60_000;

export function resetWhatsAppMonitorState(): void {
  sessionStates.clear();
}

export function getTrackedWhatsAppState(tenantId: string): TrackedSessionState | undefined {
  return sessionStates.get(tenantId);
}

/**
 * Detecta transiciones online -> offline (o desconexión explícita reportada por webhook/monitor)
 * y genera una alerta inmediata en `panel_notifications` sin duplicar notificaciones repetidas.
 */
export function observeWhatsAppSessionState(
  tenant: Tenant,
  status: { online: boolean; state?: string; phone?: string; error?: string; mockMode?: boolean },
  source: 'webhook' | 'poll' | 'monitor',
): { justDisconnected: boolean } {
  if (status.mockMode) return { justDisconnected: false };

  const prev = sessionStates.get(tenant.id);
  const rawState = String(status.state ?? (status.online ? 'ready' : 'disconnected')).trim();
  const normalizedState = rawState.toLowerCase();

  if (status.online) {
    sessionStates.set(tenant.id, {
      online: true,
      state: rawState || 'ready',
      phone: status.phone ?? prev?.phone,
    });
    return { justDisconnected: false };
  }

  const isExplicitDisconnect = EXPLICIT_DISCONNECT_STATES.has(normalizedState);
  const wasLinkedBeforeRestart = Boolean(!prev && tenant.openwa_uuid && tenant.phone);
  const transitionedToOffline =
    Boolean(prev?.online) ||
    (source === 'webhook' && isExplicitDisconnect && !prev?.notifiedAt) ||
    (wasLinkedBeforeRestart && isExplicitDisconnect && (source !== 'poll' || Boolean(status.error)));

  const now = Date.now();
  const alreadyNotifiedRecently = Boolean(prev?.notifiedAt && now - prev.notifiedAt < DEDUPE_MS && !prev.online);

  if (transitionedToOffline && !alreadyNotifiedRecently) {
    if (tenant.openwa_session_id) {
      getWhatsAppTransport().invalidateUuid?.(tenant.openwa_session_id);
    }

    const phoneLabel = tenant.phone ? ` (+${tenant.phone})` : '';
    const detail = status.error ? ` Detalle: ${status.error}` : '';
    createPanelNotification(
      tenant.id,
      'whatsapp',
      'WhatsApp desconectado',
      `Tu sesión de WhatsApp (${tenant.openwa_session_id || 'sin sesión'}${phoneLabel}) fue cerrada o desvinculada desde el celular. Vuelve a escanear el código QR en "Resumen y WhatsApp" para reanudar la atención y los recordatorios automáticos.${detail}`,
    );

    logger.warn(
      { tenantId: tenant.id, sessionId: tenant.openwa_session_id, state: rawState, source },
      'Desconexión de WhatsApp detectada y notificada al panel',
    );

    sessionStates.set(tenant.id, {
      online: false,
      state: rawState || 'disconnected',
      phone: status.phone ?? prev?.phone,
      disconnectedAt: new Date(now).toISOString(),
      notifiedAt: now,
    });
    return { justDisconnected: true };
  }

  sessionStates.set(tenant.id, {
    online: false,
    state: rawState || prev?.state || 'disconnected',
    phone: status.phone ?? prev?.phone,
    disconnectedAt: prev?.disconnectedAt,
    notifiedAt: prev?.notifiedAt,
  });
  return { justDisconnected: false };
}

/**
 * Revisa periódicamente el estado real de las sesiones en OpenWA para detectar
 * cierres desde WhatsApp en el celular incluso si el panel web no está abierto.
 */
export async function runWhatsAppHealthCheck(): Promise<number> {
  if (!isWhatsAppLive()) return 0;
  const transport = getWhatsAppTransport();
  if (!transport.listAllSessions) return 0;

  let sessions;
  try {
    sessions = await transport.listAllSessions();
  } catch (err) {
    logger.warn({ err }, 'Error consultando sesiones en OpenWA');
    return 0;
  }

  const byName = new Map(sessions.map((s) => [s.name, s]));
  const tenants = listTenants().filter((t) => (t.status === 'ACTIVO' || t.status === 'PRUEBA') && t.openwa_session_id);
  let disconnectedCount = 0;

  for (const tenant of tenants) {
    const s = byName.get(tenant.openwa_session_id!);
    if (s) {
      const res = observeWhatsAppSessionState(
        tenant,
        {
          online: String(s.status).toLowerCase() === 'ready',
          state: s.status,
          phone: s.phone ?? undefined,
        },
        'monitor',
      );
      if (res.justDisconnected) disconnectedCount++;
    } else if (sessionStates.get(tenant.id)?.online) {
      const res = observeWhatsAppSessionState(
        tenant,
        {
          online: false,
          state: 'disconnected',
          error: 'La sesión ya no figura activa en OpenWA.',
        },
        'monitor',
      );
      if (res.justDisconnected) disconnectedCount++;
    }
  }

  return disconnectedCount;
}
