import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { signSuperToken, signTenantToken } from '../lib/jwt.js';
import { getTenantBySlug, verifyTenantPassword } from '../services/tenants.service.js';
import { getDb } from '../db/connection.js';

export function registerAuthRoutes(app: FastifyInstance): void {
  // Login Super Admin (SPEC §3.1)
  app.post('/api/auth/super-admin/login', async (req, reply) => {
    const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
    if (email?.trim().toLowerCase() !== config.superAdmin.email.toLowerCase() || password !== config.superAdmin.password) {
      return reply.code(401).send({ error: 'Credenciales inválidas' });
    }
    return { token: signSuperToken() };
  });

  // Login del panel de cada empresa
  app.post('/api/auth/panel/login', async (req, reply) => {
    const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
    if (!email || !password) return reply.code(400).send({ error: 'Email y contraseña requeridos' });

    const byEmail = getDb().prepare('SELECT slug FROM tenants WHERE lower(email) = lower(?)').get(email.trim()) as { slug: string } | undefined;
    const tenant = getTenantBySlug(email.trim().toLowerCase()) ?? (byEmail ? getTenantBySlug(byEmail.slug) : null);
    if (!tenant || !verifyTenantPassword(tenant, password)) {
      return reply.code(401).send({ error: 'Credenciales inválidas' });
    }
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
