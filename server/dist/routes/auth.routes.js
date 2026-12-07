import { config } from '../config.js';
import { signSuperToken, signTenantToken } from '../lib/jwt.js';
import { getTenantBySlug, verifyTenantPassword } from '../services/tenants.service.js';
import { verifySuperAdminLogin } from '../services/superadmin-auth.service.js';
import { getDb } from '../db/connection.js';
const LOGIN_WINDOW_MS = 15 * 60_000;
const MAX_FAILED_ATTEMPTS = 5;
const failedAttempts = new Map();
function getClientKey(req, scope) {
    const fwd = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'].split(',')[0].trim() : '';
    return `${scope}:${fwd || req.ip || 'unknown'}`;
}
function isRateLimited(key) {
    if (config.env === 'test')
        return false;
    const entry = failedAttempts.get(key);
    if (!entry)
        return false;
    if (Date.now() > entry.resetAt) {
        failedAttempts.delete(key);
        return false;
    }
    return entry.count >= MAX_FAILED_ATTEMPTS;
}
function recordFailedAttempt(key) {
    if (config.env === 'test')
        return;
    const now = Date.now();
    const entry = failedAttempts.get(key);
    if (!entry || now > entry.resetAt) {
        failedAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    }
    else {
        entry.count += 1;
    }
}
function clearFailedAttempts(key) {
    failedAttempts.delete(key);
}
export function registerAuthRoutes(app) {
    // Login Super Admin
    app.post('/api/auth/super-admin/login', async (req, reply) => {
        const key = getClientKey(req, 'super');
        if (isRateLimited(key)) {
            return reply.code(429).send({ error: 'Demasiados intentos fallidos. Espera 15 minutos.' });
        }
        const { email, password } = (req.body ?? {});
        if (!verifySuperAdminLogin(email, password)) {
            recordFailedAttempt(key);
            return reply.code(401).send({ error: 'Credenciales inválidas' });
        }
        clearFailedAttempts(key);
        return { token: signSuperToken() };
    });
    // Login del panel de cada empresa
    app.post('/api/auth/panel/login', async (req, reply) => {
        const key = getClientKey(req, 'panel');
        if (isRateLimited(key)) {
            return reply.code(429).send({ error: 'Demasiados intentos fallidos. Espera 15 minutos.' });
        }
        const { email, password } = (req.body ?? {});
        if (!email || !password)
            return reply.code(400).send({ error: 'Email y contraseña requeridos' });
        const byEmail = getDb().prepare('SELECT slug FROM tenants WHERE lower(email) = lower(?)').get(email.trim());
        const tenant = getTenantBySlug(email.trim().toLowerCase()) ?? (byEmail ? getTenantBySlug(byEmail.slug) : null);
        if (!tenant || !verifyTenantPassword(tenant, password)) {
            recordFailedAttempt(key);
            return reply.code(401).send({ error: 'Credenciales inválidas' });
        }
        clearFailedAttempts(key);
        const prevLogins = Number(tenant.login_count ?? 0);
        const nextLogins = prevLogins + 1;
        getDb().prepare('UPDATE tenants SET login_count = ? WHERE id = ?').run(nextLogins, tenant.id);
        return {
            token: signTenantToken(tenant.id),
            tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
            firstSession: nextLogins === 1,
        };
    });
}
