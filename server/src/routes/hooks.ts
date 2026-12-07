import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyToken, type TenantPayload } from '../lib/jwt.js';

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
  (req as FastifyRequest & { tenantId: string }).tenantId = (payload as TenantPayload).tenantId;
}

export function tenantIdOf(req: FastifyRequest): string {
  return (req as FastifyRequest & { tenantId?: string }).tenantId ?? '';
}
