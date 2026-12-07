import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { checkLicenseBySession } from '../guards/license.js';
import { handleInboundEvent } from '../services/conversation.service.js';
import { getTenantBySlug } from '../services/tenants.service.js';
import { getDb } from '../db/connection.js';

/**
 * Rutas SOLO para desarrollo (DEV_MODE=true): simulan mensajes de WhatsApp
 * sin OpenWA, para probar el flujo completo (guard → conversación → IA →
 * proforma → PDF → notificaciones) de forma local.
 */
export function registerDevRoutes(app: FastifyInstance): void {
  if (!config.devMode) return;

  app.post('/api/dev/inbound', async (req, reply) => {
    const { tenant, from, name, text, isGroup, fromMe } = (req.body ?? {}) as {
      tenant?: string; // slug
      from?: string; // número de WhatsApp del cliente
      name?: string;
      text?: string;
      isGroup?: boolean;
      fromMe?: boolean;
    };
    if (!tenant || !from) return reply.code(400).send({ error: 'tenant (slug) y from (número) requeridos' });

    const t = getTenantBySlug(tenant);
    if (!t) return reply.code(404).send({ error: `Tenant "${tenant}" no encontrado` });

    const waId = from.replace(/[^\d]/g, '');
    const evt = {
      sessionId: t.openwa_session_id ?? `dev-${t.slug}`,
      messageId: `dev-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      chatId: isGroup ? `${waId}@g.us` : `${waId}@c.us`,
      senderWaId: waId,
      senderName: name,
      text: text ?? '',
      isGroup: isGroup ?? false,
      fromMe: fromMe ?? false,
      hasMedia: false,
    };

    const license = checkLicenseBySession(evt.sessionId);
    if (!license.ok) {
      return reply.code(200).send({ accepted: false, reason: license.reason, message: license.message });
    }
    handleInboundEvent(license.tenant!, evt);
    return reply.code(202).send({ accepted: true, tenant: t.slug, license: { status: license.tenant!.status, valid_until: license.tenant!.valid_until } });
  });

  // Inspección rápida de la conversación (entradas y salidas del bot)
  app.get('/api/dev/messages', async (req) => {
    const slug = (req.query as Record<string, string | undefined>).tenant;
    const t = slug ? getTenantBySlug(slug) : null;
    if (!t) return { error: 'tenant requerido (query ?tenant=slug)' };
    const rows = getDb()
      .prepare(
        `SELECT m.direction, m.body, m.created_at FROM messages m
         WHERE m.tenant_id = ? ORDER BY m.created_at DESC LIMIT 30`,
      )
      .all(t.id) as { direction: string; body: string | null; created_at: string }[];
    return { tenant: t.slug, messages: rows.reverse() };
  });
}
