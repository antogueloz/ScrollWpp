import { verifyToken } from '../lib/jwt.js';
import { getDb } from '../db/connection.js';
function bearerToken(req) {
    const auth = req.headers.authorization;
    return auth?.startsWith('Bearer ') ? auth.slice(7) : null;
}
export async function requireSuper(req, reply) {
    const token = bearerToken(req);
    const payload = token ? verifyToken(token) : null;
    if (!payload || payload.scope !== 'super') {
        await reply.code(401).send({ error: 'No autorizado (Super Admin)' });
        return;
    }
}
export async function requireTenant(req, reply) {
    const token = bearerToken(req);
    const payload = token ? verifyToken(token) : null;
    if (!payload || payload.scope !== 'tenant') {
        await reply.code(401).send({ error: 'No autorizado (Panel de empresa)' });
        return;
    }
    const tenantId = payload.tenantId;
    const row = getDb().prepare('SELECT status FROM tenants WHERE id = ?').get(tenantId);
    if (!row) {
        await reply.code(401).send({ error: 'Sesión inválida o empresa eliminada' });
        return;
    }
    if (row.status === 'SUSPENDIDO') {
        await reply.code(403).send({ error: 'Tu empresa se encuentra suspendida. Contacta al administrador.' });
        return;
    }
    req.tenantId = tenantId;
}
export function tenantIdOf(req) {
    return req.tenantId ?? '';
}
