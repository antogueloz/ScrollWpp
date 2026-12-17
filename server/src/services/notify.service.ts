import { logger } from '../lib/logger.js';
import { sendTextWithFallback } from './whatsapp.service.js';
import { getDb } from '../db/connection.js';
import { randomId } from '../lib/crypto.js';
import type { PanelNotificationRow, Tenant } from '../types.js';

export type NotificationKind = 'reserva' | 'pedido' | 'pago' | 'asesor' | 'demanda' | 'whatsapp';

/** Guarda una alerta interna visible en el panel web del negocio (odontólogo, secretaria, vendedor). */
export function createPanelNotification(
  tenantId: string,
  kind: NotificationKind,
  title: string,
  body: string,
): PanelNotificationRow {
  const row: PanelNotificationRow = {
    id: randomId('ntf'),
    tenant_id: tenantId,
    kind,
    title,
    body,
    is_read: 0,
    created_at: new Date().toISOString(),
  };
  getDb()
    .prepare('INSERT INTO panel_notifications (id, tenant_id, kind, title, body, is_read, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(row.id, row.tenant_id, row.kind, row.title, row.body, row.is_read, row.created_at);
  return row;
}

export function listPanelNotifications(tenantId: string, limit = 40): PanelNotificationRow[] {
  return getDb()
    .prepare('SELECT * FROM panel_notifications WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(tenantId, limit) as PanelNotificationRow[];
}

export function countUnreadNotifications(tenantId: string): number {
  return Number(
    (getDb().prepare('SELECT COUNT(*) as c FROM panel_notifications WHERE tenant_id = ? AND is_read = 0').get(tenantId) as { c: number }).c,
  );
}

export function markAllNotificationsRead(tenantId: string): void {
  getDb().prepare('UPDATE panel_notifications SET is_read = 1 WHERE tenant_id = ? AND is_read = 0').run(tenantId);
}

/** Guarda un mensaje de sistema en la conversación (observabilidad en panel). */
export function storeSystemMessage(tenantId: string, conversationId: string, body: string, payload?: Record<string, unknown>): void {
  getDb()
    .prepare('INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(
      randomId('msg'),
      tenantId,
      conversationId,
      'system',
      'system',
      body,
      payload ? JSON.stringify(payload) : null,
      new Date().toISOString(),
    );
}

/**
 * Notifica al sistema web (campana del panel) y por WhatsApp al grupo del dueño
 * y/o teléfonos configurados (ej. odontólogo, médico, secretaria).
 */
export async function notifyAdminGroup(
  tenant: Tenant,
  text: string,
  conversationId?: string,
  meta?: { kind?: NotificationKind; title?: string },
): Promise<void> {
  const kind: NotificationKind = meta?.kind ?? 'asesor';
  const title =
    meta?.title ??
    (kind === 'reserva'
      ? 'Aviso de reserva'
      : kind === 'pedido'
        ? 'Nueva proforma / pedido'
        : kind === 'pago'
          ? 'Comprobante de pago recibido'
          : 'Atención de asesor solicitada');

  createPanelNotification(tenant.id, kind, title, text);

  const targets = new Set<string>();
  if (tenant.admin_whatsapp_group_id?.trim()) targets.add(tenant.admin_whatsapp_group_id.trim());
  for (const rawPhone of tenant.business_profile?.notificar_telefonos ?? []) {
    const clean = String(rawPhone ?? '').trim();
    if (!clean) continue;
    if (clean.includes('@')) {
      targets.add(clean);
    } else {
      const digits = clean.replace(/[^\d]/g, '');
      if (digits.length >= 7) targets.add(`${digits}@c.us`);
    }
  }

  if (targets.size === 0 || !tenant.openwa_session_id) {
    logger.info({ tenantId: tenant.id, title, text: text.slice(0, 160) }, 'Alerta registrada en el sistema');
    return;
  }

  for (const chatId of targets) {
    const digits = chatId.endsWith('@g.us') ? undefined : chatId.replace(/@.*$/, '');
    const res = await sendTextWithFallback(
      tenant.openwa_session_id,
      chatId,
      `[${title}] ${text}`,
      digits ? { phone: digits, wa_id: digits } : undefined,
    );
    if (!res.ok) {
      logger.error({ tenantId: tenant.id, chatId, err: res.error }, 'No se pudo enviar alerta por WhatsApp');
    }
  }
}
