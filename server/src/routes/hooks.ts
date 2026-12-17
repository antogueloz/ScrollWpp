import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyToken, type TenantPayload } from '../lib/jwt.js';
import { getDb } from '../db/connection.js';

function bearerToken(req: FastifyRequest): string | null {
  const auth = req.headers.authorization;
  return auth?.startsWith('Bearer ') ? auth.slice(7) : null;
}

export async function requireSuper(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = bearerToken(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload || payload.scope !== 'super') {
    await reply.code(401).send({ error: 'No autorizado (Super Admin)' });
    return;
  }
}

export async function requireTenant(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = bearerToken(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload || payload.scope !== 'tenant') {
    await reply.code(401).send({ error: 'No autorizado (Panel de empresa)' });
    return;
  }
  const tenantId = (payload as TenantPayload).tenantId;
  const row = getDb().prepare('SELECT status FROM tenants WHERE id = ?').get(tenantId) as { status: string } | undefined;
  if (!row) {
    await reply.code(401).send({ error: 'Sesión inválida o empresa eliminada' });
    return;
  }
  if (row.status === 'SUSPENDIDO') {
    await reply.code(403).send({ error: 'Tu empresa se encuentra suspendida. Contacta al administrador.' });
    return;
  }
  (req as FastifyRequest & { tenantId: string }).tenantId = tenantId;
}

export function tenantIdOf(req: FastifyRequest): string {
  return (req as FastifyRequest & { tenantId?: string }).tenantId ?? '';
}
