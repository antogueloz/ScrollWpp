import { verifyToken } from '../lib/jwt.js';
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
    req.tenantId = payload.tenantId;
}
export function tenantIdOf(req) {
    return req.tenantId ?? '';
}
