import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { buildTenantBackupZipById, clearTenantOperationalData, createPlatformSqliteBackupFile, deleteSavedBackup, getTenantBackupSummary, listSavedBackups, restorePlatformSqliteBackupBuffer, resolveSavedBackupPath, saveBackupSnapshot, } from '../services/backup.service.js';
import { listTenants, getTenant, createTenant, updateTenant, deleteTenant, renewTenant, setTenantStatus, resetPanelPassword, suggestTenantLoginEmail, slugify, syncTenantsPhoneFromOpenWa, } from '../services/tenants.service.js';
import { generatePassword } from '../lib/crypto.js';
import { daysLeftOf, invalidateLicenseCache, runDailyLicenseSweep } from '../guards/license.js';
import { parseDataSourceConfig, assertDataSourceAllowed, mergePreservedSecrets } from '../adapters/datasource/index.js';
import { requireSuper } from './hooks.js';
import { extractUploadedFile } from '../lib/upload.js';
import { getDb } from '../db/connection.js';
import { logger } from '../lib/logger.js';
import { clearAllLoginRateLimits } from './auth.routes.js';
import { getSystemStatus, testOpenRouterConnection, testAiForTenant } from '../services/diagnostics.service.js';
import { getPublicAiSettings, saveAiSettings, getPublicTenantAiConfig, saveTenantAiConfig, TENANT_AI_PROVIDERS, } from '../services/ai.service.js';
import { getBusinessMode, reservationStats } from '../services/reservation.service.js';
import { getEffectiveSuperAdminEmail, saveSuperAdminCredentials, verifySuperAdminLogin, } from '../services/superadmin-auth.service.js';
import { simulateInboundTurn } from '../services/conversation.service.js';
const TenantBodySchema = z.object({
    // Obligatorios
    name: z.string().min(2),
    email: z.string().email(),
    panel_password: z.string().min(4).optional(),
    valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    plan: z.enum(['BASE', 'PREMIUM']).default('BASE'),
    billing_cycle: z.enum(['PRUEBA', 'MENSUAL', 'TRIMESTRAL', 'ANUAL', 'PERSONALIZADO']).default('PRUEBA'),
    currency_usd: z.boolean().default(false), // false = S/, true = $
    // Opcionales (el cliente puede completarlos después)
    slug: z.string().optional(),
    ruc: z.string().optional().nullable(),
    phone: z.string().optional().nullable(),
    logo_url: z.string().optional().nullable(),
    openwa_session_id: z.string().optional().nullable(),
    admin_whatsapp_group_id: z.string().optional().nullable(),
    status: z.enum(['ACTIVO', 'PRUEBA', 'VENCIDO', 'SUSPENDIDO']).default('PRUEBA'),
    business_profile: z.record(z.unknown()).optional(),
    data_source_type: z.enum(['mysql', 'excel', 'access', 'postgresql', 'firebase']).optional().nullable(),
    data_source_config: z.unknown().optional(),
    enabled_tools: z.record(z.boolean()).optional(),
    igv_enabled: z.boolean().optional(),
    igv_rate: z.number().optional(),
});
function maskConfig(cfg) {
    if (!cfg)
        return null;
    const clone = JSON.parse(JSON.stringify(cfg));
    if (typeof clone.password === 'string' && clone.password)
        clone.password = '***';
    return clone;
}
function publicTenant(tenant, liveWa) {
    let cfg = null;
    try {
        cfg = parseDataSourceConfig(tenant.data_source_config_enc);
    }
    catch {
        /* config no legible */
    }
    const resolvedPhone = liveWa?.phone || tenant.phone;
    return {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        ruc: tenant.ruc,
        phone: resolvedPhone,
        email: tenant.email,
        logo_url: tenant.logo_url,
        currency_symbol: tenant.currency_symbol,
        openwa_session_id: tenant.openwa_session_id,
        admin_whatsapp_group_id: tenant.admin_whatsapp_group_id,
        whatsapp_online: liveWa?.online ?? false,
        whatsapp_state: liveWa?.state ?? null,
        plan: tenant.plan,
        billing_cycle: tenant.billing_cycle,
        status: tenant.status,
        valid_from: tenant.valid_from,
        valid_until: tenant.valid_until,
        days_left: daysLeftOf(tenant),
        business_profile: tenant.business_profile,
        data_source_type: tenant.data_source_type,
        data_source_config: maskConfig(cfg),
        enabled_tools: tenant.enabled_tools,
        igv_enabled: tenant.igv_enabled === 1,
        igv_rate: tenant.igv_rate,
        ai_effective: getPublicTenantAiConfig(tenant.id).effective,
        reservation_stats: reservationStats(tenant),
        created_at: tenant.created_at,
        updated_at: tenant.updated_at,
    };
}
export function registerSuperAdminRoutes(app) {
    app.get('/api/super-admin/tenants', { preHandler: requireSuper }, async () => {
        const liveWa = await syncTenantsPhoneFromOpenWa();
        return listTenants().map((t) => publicTenant(t, liveWa.get(t.id)));
    });
    app.get('/api/super-admin/suggest-credentials', { preHandler: requireSuper }, async (req) => {
        const name = String(req.query.name ?? '').trim() || 'empresa';
        return {
            email: suggestTenantLoginEmail(name),
            password: generatePassword(),
            slug: slugify(name),
        };
    });
    app.get('/api/super-admin/reports', { preHandler: requireSuper }, async () => {
        const liveWa = await syncTenantsPhoneFromOpenWa();
        const tenants = listTenants();
        const db = getDb();
        const since30d = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
        const companies = tenants.map((t) => {
            const wa = liveWa.get(t.id);
            const aiCfg = getPublicTenantAiConfig(t.id);
            const ai30 = db
                .prepare(`SELECT COALESCE(SUM(requests), 0) AS reqs, COALESCE(SUM(prompt_tokens), 0) AS pt, COALESCE(SUM(completion_tokens), 0) AS ct
           FROM ai_usage WHERE tenant_id = ? AND day >= ?`)
                .get(t.id, since30d);
            const catalogItems = db.prepare('SELECT COUNT(*) AS c FROM catalog_cache WHERE tenant_id = ?').get(t.id).c;
            const conversations = db.prepare('SELECT COUNT(*) AS c FROM conversations WHERE tenant_id = ?').get(t.id).c;
            const msgIn = db.prepare("SELECT COUNT(*) AS c FROM messages WHERE tenant_id = ? AND direction = 'in'").get(t.id).c;
            const msgOut = db.prepare("SELECT COUNT(*) AS c FROM messages WHERE tenant_id = ? AND direction = 'out'").get(t.id).c;
            const prof = db
                .prepare('SELECT COUNT(*) AS c, COALESCE(SUM(total), 0) AS amt FROM proformas WHERE tenant_id = ?')
                .get(t.id);
            const resAll = db.prepare('SELECT COUNT(*) AS c FROM reservations WHERE tenant_id = ?').get(t.id).c;
            const resActive = db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE tenant_id = ? AND status IN ('PENDIENTE','CONFIRMADA')").get(t.id).c;
            const customersCount = db.prepare('SELECT COUNT(*) AS c FROM customers WHERE tenant_id = ?').get(t.id).c;
            const lastAct = db.prepare('SELECT MAX(COALESCE(last_inbound_at, last_outbound_at)) AS dt FROM conversations WHERE tenant_id = ?').get(t.id).dt;
            const activeProviders = TENANT_AI_PROVIDERS.filter((p) => aiCfg.providers[p].hasApiKey);
            const exhaustedProviders = activeProviders.filter((p) => aiCfg.providers[p].status === 'exhausted');
            return {
                id: t.id,
                name: t.name,
                slug: t.slug,
                email: t.email,
                phone: wa?.phone || t.phone,
                ruc: t.ruc,
                status: t.status,
                plan: t.plan,
                billing_cycle: t.billing_cycle,
                valid_from: t.valid_from,
                valid_until: t.valid_until,
                days_left: daysLeftOf(t),
                rubro: t.business_profile?.rubro ?? null,
                modo_negocio: getBusinessMode(t),
                whatsapp: {
                    online: wa?.online ?? false,
                    state: wa?.state ?? (t.phone ? 'linked' : 'unlinked'),
                    phone: wa?.phone || t.phone,
                },
                ai: {
                    configuredCount: aiCfg.configuredCount,
                    activeProviders,
                    exhaustedProviders,
                    allExhausted: aiCfg.allExhausted,
                    effectiveLabel: aiCfg.effective.configured ? aiCfg.effective.providerLabel : 'Sin API',
                    requests30d: ai30.reqs,
                    promptTokens30d: ai30.pt,
                    completionTokens30d: ai30.ct,
                    totalTokens30d: ai30.pt + ai30.ct,
                },
                usage: {
                    catalogItems,
                    conversations,
                    messagesIn: msgIn,
                    messagesOut: msgOut,
                    proformasCount: prof.c,
                    proformasTotal: prof.amt,
                    reservationsCount: resAll,
                    reservationsActive: resActive,
                    customersCount,
                    lastActivityAt: lastAct,
                },
            };
        });
        const totals = companies.reduce((acc, c) => {
            acc.totalTenants += 1;
            if (c.status === 'ACTIVO' || c.status === 'PRUEBA')
                acc.activeTenants += 1;
            if (c.whatsapp.online || c.whatsapp.phone)
                acc.whatsappConnected += 1;
            acc.totalConversations += c.usage.conversations;
            acc.totalMessages += c.usage.messagesIn + c.usage.messagesOut;
            acc.totalProformas += c.usage.proformasCount;
            acc.totalReservations += c.usage.reservationsCount;
            acc.totalCustomers += c.usage.customersCount;
            acc.aiRequests30d += c.ai.requests30d;
            acc.aiTokens30d += c.ai.totalTokens30d;
            if (c.ai.configuredCount > 0)
                acc.tenantsWithOwnAi += 1;
            if (c.ai.allExhausted)
                acc.tenantsAiExhausted += 1;
            return acc;
        }, {
            totalTenants: 0,
            activeTenants: 0,
            whatsappConnected: 0,
            totalConversations: 0,
            totalMessages: 0,
            totalProformas: 0,
            totalReservations: 0,
            totalCustomers: 0,
            aiRequests30d: 0,
            aiTokens30d: 0,
            tenantsWithOwnAi: 0,
            tenantsAiExhausted: 0,
        });
        return { generatedAt: new Date().toISOString(), totals, companies };
    });
    app.post('/api/super-admin/tenants', { preHandler: requireSuper }, async (req, reply) => {
        const parsed = TenantBodySchema.safeParse(req.body);
        if (!parsed.success)
            return reply.code(400).send({ error: 'Datos inválidos', detail: parsed.error.flatten().fieldErrors });
        try {
            const input = parsed.data;
            if (input.data_source_type)
                assertDataSourceAllowed(input.data_source_type, input.plan ?? 'BASE');
            const { tenant, panelPassword } = createTenant(input);
            invalidateLicenseCache(tenant.id);
            return { tenant: publicTenant(tenant), panelPassword };
        }
        catch (err) {
            return reply.code(400).send({ error: err.message });
        }
    });
    app.get('/api/super-admin/tenants/:id', { preHandler: requireSuper }, async (req, reply) => {
        const tenant = getTenant(req.params.id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        return publicTenant(tenant);
    });
    app.put('/api/super-admin/tenants/:id', { preHandler: requireSuper }, async (req, reply) => {
        const parsed = TenantBodySchema.partial().safeParse(req.body);
        if (!parsed.success)
            return reply.code(400).send({ error: 'Datos inválidos', detail: parsed.error.flatten().fieldErrors });
        try {
            const id = req.params.id;
            const existing = getTenant(id);
            if (!existing)
                return reply.code(404).send({ error: 'Tenant no encontrado' });
            const input = parsed.data;
            if (input.data_source_config !== undefined) {
                input.data_source_config = mergePreservedSecrets(input.data_source_config, existing.data_source_config_enc);
            }
            const tenant = updateTenant(id, input);
            invalidateLicenseCache(tenant.id);
            return publicTenant(tenant);
        }
        catch (err) {
            return reply.code(400).send({ error: err.message });
        }
    });
    app.delete('/api/super-admin/tenants/:id', { preHandler: requireSuper }, async (req) => {
        const id = req.params.id;
        deleteTenant(id);
        invalidateLicenseCache();
        return { ok: true };
    });
    // ── Operaciones de licencia (SPEC §3.2) ────────────────────────────────
    app.post('/api/super-admin/tenants/:id/renew', { preHandler: requireSuper }, async (req, reply) => {
        const { days, until, fromToday } = (req.body ?? {});
        try {
            const tenant = renewTenant(req.params.id, { days, until, fromToday });
            invalidateLicenseCache(tenant.id);
            return publicTenant(tenant);
        }
        catch (err) {
            return reply.code(400).send({ error: err.message });
        }
    });
    app.post('/api/super-admin/tenants/:id/suspend', { preHandler: requireSuper }, async (req) => {
        const tenant = setTenantStatus(req.params.id, 'SUSPENDIDO');
        invalidateLicenseCache(tenant.id);
        return publicTenant(tenant);
    });
    app.post('/api/super-admin/tenants/:id/activate', { preHandler: requireSuper }, async (req) => {
        const tenant = setTenantStatus(req.params.id, 'ACTIVO');
        invalidateLicenseCache(tenant.id);
        return publicTenant(tenant);
    });
    app.post('/api/super-admin/tenants/:id/clear-data', { preHandler: requireSuper }, async (req, reply) => {
        const { id } = req.params;
        try {
            const result = await clearTenantOperationalData(id);
            invalidateLicenseCache(id);
            logger.info({ tenantId: id, safetyBackup: result.safetyBackup, cleared: result.cleared }, 'Datos operativos de empresa vaciados desde Super Admin');
            return {
                ...result,
                message: `Datos operativos de "${result.tenantName}" vaciados correctamente. Copia de seguridad previa guardada: ${result.safetyBackup}.`,
            };
        }
        catch (err) {
            return reply.code(400).send({ ok: false, error: err.message });
        }
    });
    app.post('/api/super-admin/tenants/:id/reset-password', { preHandler: requireSuper }, async (req) => {
        return { password: resetPanelPassword(req.params.id) };
    });
    // Enviar credenciales al dueño (WhatsApp y/o email)
    app.post('/api/super-admin/tenants/:id/send-credentials', { preHandler: requireSuper }, async (req, reply) => {
        const tenant = getTenant(req.params.id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        const via = body.via ?? ['whatsapp'];
        const password = body.password;
        const contactPhone = tenant.business_profile?.contacto_telefono?.trim();
        const contactEmail = tenant.business_profile?.contacto_email?.trim();
        const originCandidate = typeof body.origin === 'string' && /^https?:\/\/[^/\s]+$/i.test(body.origin.trim())
            ? body.origin.trim()
            : typeof req.headers.origin === 'string' && /^https?:\/\/[^/\s]+$/i.test(req.headers.origin.trim())
                ? req.headers.origin.trim()
                : (process.env.WEB_ORIGIN || 'http://localhost:5173').trim();
        const baseOrigin = originCandidate.replace(/\/+$/, '');
        const userParam = (tenant.slug || tenant.email || '').trim();
        const directUrl = `${baseOrigin}/panel/login?u=${encodeURIComponent(userParam)}`;
        const msg = body.custom_message ||
            [
                `*Accesos a ARM Scroll — ${tenant.name}*`,
                '',
                '1) Ingresa con este enlace (tu usuario ya viene cargado):',
                directUrl,
                '',
                '2) Copia y pega tu contraseña:',
                password || '(la que configuraste)',
                '',
                `Identificador: ${tenant.slug}`,
                `Licencia: ${tenant.valid_from || 'Activa'} -> ${tenant.valid_until || 'Sin vencimiento'}`,
                `Plan: ${tenant.plan} (${tenant.billing_cycle})`,
            ].join('\n');
        let whatsappSent = false;
        let emailSent = false;
        // Enviar por WhatsApp si hay teléfono
        if (via.includes('whatsapp') && contactPhone && tenant.openwa_session_id) {
            try {
                const digits = contactPhone.replace(/[^\d]/g, '');
                if (digits.length >= 7) {
                    const { sendTextWithFallback } = await import('../services/whatsapp.service.js');
                    const res = await sendTextWithFallback(tenant.openwa_session_id, `${digits}@c.us`, msg, { phone: digits, wa_id: digits });
                    whatsappSent = res.ok;
                }
            }
            catch (e) {
                console.warn('Error enviando credenciales por WhatsApp:', e);
            }
        }
        // Enviar por email (simulado - en producción usarías nodemailer o similar)
        if (via.includes('email') && contactEmail) {
            try {
                // TODO: Implementar envío real de email
                // Por ahora solo log
                console.log(`📧 Email de credenciales a ${contactEmail}:`, msg);
                emailSent = true; // Simulado
            }
            catch (e) {
                console.warn('Error enviando credenciales por email:', e);
            }
        }
        return { ok: true, whatsappSent, emailSent, directUrl, message: msg };
    });
    // Consumo de IA por día/modelo (verifica que tenants vencidos no consuman tokens)
    app.get('/api/super-admin/tenants/:id/usage', { preHandler: requireSuper }, async (req) => {
        const id = req.params.id;
        return getDb().prepare('SELECT day, model, requests, prompt_tokens, completion_tokens FROM ai_usage WHERE tenant_id = ? ORDER BY day DESC LIMIT 60').all(id);
    });
    app.post('/api/super-admin/license-sweep', { preHandler: requireSuper }, async () => {
        return { changed: runDailyLicenseSweep() };
    });
    app.get('/api/super-admin/system-status', { preHandler: requireSuper }, async () => {
        return getSystemStatus();
    });
    app.get('/api/super-admin/ai-settings', { preHandler: requireSuper }, async () => {
        return getPublicAiSettings();
    });
    app.put('/api/super-admin/ai-settings', { preHandler: requireSuper }, async (req, reply) => {
        const ProviderPatchSchema = z.object({
            apiKey: z.string().optional(),
            clearApiKey: z.boolean().optional(),
            modelPrimary: z.string().optional(),
            modelFallback: z.string().optional(),
        });
        const BodySchema = z.object({
            activeProvider: z.enum(['openrouter', 'gemini', 'openai', 'anthropic']).optional(),
            maxTurnsPerDay: z.coerce.number().int().min(1).max(500).optional(),
            providers: z
                .object({
                openrouter: ProviderPatchSchema.optional(),
                gemini: ProviderPatchSchema.optional(),
                openai: ProviderPatchSchema.optional(),
                anthropic: ProviderPatchSchema.optional(),
            })
                .optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Configuración de IA inválida' });
        return saveAiSettings(parsed.data);
    });
    app.post('/api/super-admin/test-ai', { preHandler: requireSuper }, async (req) => {
        const body = (req.body ?? {});
        return testOpenRouterConnection(body.provider);
    });
    app.post('/api/super-admin/tenants/:id/simulate', { preHandler: requireSuper }, async (req, reply) => {
        const tenant = getTenant(req.params.id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        return simulateInboundTurn(tenant, body);
    });
    app.get('/api/super-admin/tenants/:id/ai-settings', { preHandler: requireSuper }, async (req, reply) => {
        const id = req.params.id;
        if (!getTenant(id))
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        return getPublicTenantAiConfig(id);
    });
    app.put('/api/super-admin/tenants/:id/ai-settings', { preHandler: requireSuper }, async (req, reply) => {
        const id = req.params.id;
        if (!getTenant(id))
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const ProviderPatchSchema = z.object({
            apiKey: z.string().optional(),
            clearApiKey: z.boolean().optional(),
            modelPrimary: z.string().optional(),
            modelFallback: z.string().optional(),
        });
        const BodySchema = z.object({
            mode: z.enum(['platform', 'own']).optional(),
            provider: z.enum(['openrouter', 'gemini', 'openai', 'anthropic']).optional(),
            providers: z
                .object({
                openrouter: ProviderPatchSchema.optional(),
                gemini: ProviderPatchSchema.optional(),
                openai: ProviderPatchSchema.optional(),
                anthropic: ProviderPatchSchema.optional(),
            })
                .optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Configuración de IA inválida' });
        return saveTenantAiConfig(id, parsed.data);
    });
    app.post('/api/super-admin/tenants/:id/test-ai', { preHandler: requireSuper }, async (req, reply) => {
        const id = req.params.id;
        if (!getTenant(id))
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        return testAiForTenant(id);
    });
    // ── Controles de Super Admin para IA de prueba y Simulador ────────────────
    app.put('/api/super-admin/tenants/:id/ai-test', { preHandler: requireSuper }, async (req, reply) => {
        const id = req.params.id;
        const tenant = getTenant(id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            enabled: z.boolean(),
            expiresInDays: z.number().int().min(1).max(365).optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'enabled (boolean) y expiresInDays (opcional) requeridos' });
        const { enabled, expiresInDays } = parsed.data;
        const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * 86400000).toISOString() : null;
        getDb().prepare('UPDATE tenants SET ai_test_enabled = ?, ai_test_expires_at = ?, updated_at = ? WHERE id = ?')
            .run(enabled ? 1 : 0, expiresAt, new Date().toISOString(), id);
        invalidateLicenseCache(id);
        return { ok: true, enabled, expiresAt };
    });
    app.put('/api/super-admin/tenants/:id/simulator', { preHandler: requireSuper }, async (req, reply) => {
        const id = req.params.id;
        const tenant = getTenant(id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({ enabled: z.boolean() });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'enabled (boolean) requerido' });
        const { enabled } = parsed.data;
        getDb().prepare('UPDATE tenants SET simulator_enabled = ?, updated_at = ? WHERE id = ?')
            .run(enabled ? 1 : 0, new Date().toISOString(), id);
        invalidateLicenseCache(id);
        return { ok: true, enabled };
    });
    // ── Backups globales y por empresa (Super Admin) ─────────────────────────
    app.get('/api/super-admin/backup', { preHandler: requireSuper }, async (_req, reply) => {
        const filePath = createPlatformSqliteBackupFile();
        const filename = path.basename(filePath);
        reply.header('Content-Type', 'application/octet-stream');
        reply.header('Content-Disposition', `attachment; filename="${filename}"`);
        return reply.send(fs.createReadStream(filePath));
    });
    app.post('/api/super-admin/backup/restore', { preHandler: requireSuper }, async (req, reply) => {
        try {
            const uploaded = await extractUploadedFile(req);
            if (!uploaded)
                return reply.code(400).send({ error: 'Falta el archivo de respaldo (.zip o .db)' });
            const rawMode = req.query.mode;
            const mode = rawMode === 'replace' ? 'replace' : 'merge';
            const result = await restorePlatformSqliteBackupBuffer(uploaded.buffer, { mode });
            invalidateLicenseCache();
            clearAllLoginRateLimits();
            logger.info({
                filename: uploaded.filename,
                mode: result.mode,
                format: result.format,
                tenantsCount: result.tenantsCount,
                addedTenants: result.addedTenants,
                preservedTenants: result.preservedTenants,
                preRestoreBackup: result.preRestoreBackup,
                restoredFiles: result.restoredFiles,
            }, 'Backup global restaurado desde Super Admin');
            const summary = result.mode === 'merge'
                ? `Fusión segura completada (${result.format.toUpperCase()}): ${result.preservedTenants} empresa(s) actual(es) conservada(s), ${result.addedTenants} empresa(s) agregada(s), total ${result.tenantsCount} empresa(s)`
                : `Backup global (${result.format.toUpperCase()}) restaurado completamente: ${result.tenantsCount} empresa(s)`;
            return {
                ...result,
                message: `${summary}${result.restoredFiles > 0 ? ` y ${result.restoredFiles} archivo(s)` : ''}.${result.preRestoreBackup ? ` Respaldo previo guardado: ${result.preRestoreBackup}.` : ''}`,
            };
        }
        catch (err) {
            return reply.code(400).send({ ok: false, error: err.message });
        }
    });
    app.post('/api/super-admin/backups/:filename/restore', { preHandler: requireSuper }, async (req, reply) => {
        const { filename } = req.params;
        const filePath = resolveSavedBackupPath(filename);
        if (!filePath)
            return reply.code(404).send({ ok: false, error: 'Backup no encontrado' });
        if (!filename.startsWith('backup-global-')) {
            return reply.code(400).send({
                ok: false,
                error: 'Este archivo es un respaldo individual de empresa. Restáuralo desde el panel de esa empresa.',
            });
        }
        try {
            const rawMode = req.query.mode;
            const mode = rawMode === 'replace' ? 'replace' : 'merge';
            const result = await restorePlatformSqliteBackupBuffer(fs.readFileSync(filePath), { mode });
            invalidateLicenseCache();
            clearAllLoginRateLimits();
            logger.info({
                filename,
                mode: result.mode,
                format: result.format,
                tenantsCount: result.tenantsCount,
                addedTenants: result.addedTenants,
                preservedTenants: result.preservedTenants,
                preRestoreBackup: result.preRestoreBackup,
                restoredFiles: result.restoredFiles,
            }, 'Backup global guardado restaurado desde Super Admin');
            const summary = result.mode === 'merge'
                ? `Fusión segura desde ${filename} completada: ${result.preservedTenants} empresa(s) actual(es) conservada(s), ${result.addedTenants} empresa(s) agregada(s), total ${result.tenantsCount} empresa(s)`
                : `Copia global ${filename} restaurada completamente: ${result.tenantsCount} empresa(s)`;
            return {
                ...result,
                message: `${summary}${result.restoredFiles > 0 ? ` y ${result.restoredFiles} archivo(s)` : ''}.${result.preRestoreBackup ? ` Respaldo previo guardado: ${result.preRestoreBackup}.` : ''}`,
            };
        }
        catch (err) {
            return reply.code(400).send({ ok: false, error: err.message });
        }
    });
    app.get('/api/super-admin/tenants/:id/backup', { preHandler: requireSuper }, async (req, reply) => {
        const backup = await buildTenantBackupZipById(req.params.id);
        if (!backup)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        reply.header('Content-Type', 'application/zip');
        reply.header('Content-Disposition', `attachment; filename="${backup.filename}"`);
        return reply.send(backup.buffer);
    });
    // ── Copias de seguridad guardadas en el servidor ─────────────────────────
    app.get('/api/super-admin/backups', { preHandler: requireSuper }, async () => {
        return {
            items: listSavedBackups().map((b) => ({
                ...b,
                slug: b.filename.startsWith('backup-global-')
                    ? null
                    : (b.filename.match(/^backup-([a-z0-9-]+)-/)?.[1] ?? null),
            })),
        };
    });
    app.post('/api/super-admin/backups', { preHandler: requireSuper }, async (_req, reply) => {
        try {
            const info = await saveBackupSnapshot({ scope: 'global' });
            return { ok: true, backup: info };
        }
        catch (err) {
            return reply.code(500).send({ ok: false, error: err.message });
        }
    });
    app.post('/api/super-admin/backups/tenant/:id', { preHandler: requireSuper }, async (req, reply) => {
        const tenant = getTenant(req.params.id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        try {
            const info = await saveBackupSnapshot({ scope: 'tenant', tenant });
            return { ok: true, backup: info };
        }
        catch (err) {
            return reply.code(500).send({ ok: false, error: err.message });
        }
    });
    app.get('/api/super-admin/backups/:filename/download', { preHandler: requireSuper }, async (req, reply) => {
        const { filename } = req.params;
        const filePath = resolveSavedBackupPath(filename);
        if (!filePath)
            return reply.code(404).send({ error: 'Backup no encontrado' });
        reply.header('Content-Type', 'application/zip');
        reply.header('Content-Disposition', `attachment; filename="${filename}"`);
        return reply.send(fs.createReadStream(filePath));
    });
    app.delete('/api/super-admin/backups/:filename', { preHandler: requireSuper }, async (req, reply) => {
        const { filename } = req.params;
        if (!resolveSavedBackupPath(filename))
            return reply.code(404).send({ error: 'Backup no encontrado' });
        return { ok: deleteSavedBackup(filename) };
    });
    app.get('/api/super-admin/tenants/:id/backup-summary', { preHandler: requireSuper }, async (req, reply) => {
        const tenant = getTenant(req.params.id);
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        return { counts: getTenantBackupSummary(tenant.id) };
    });
    app.get('/api/super-admin/account', { preHandler: requireSuper }, async () => {
        return { email: getEffectiveSuperAdminEmail() ?? '' };
    });
    app.put('/api/super-admin/account', { preHandler: requireSuper }, async (req, reply) => {
        const BodySchema = z.object({
            current_password: z.string().min(1),
            new_email: z.string().email(),
            new_password: z.string().min(8),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
            return reply.code(400).send({ error: 'Datos inválidos: ingresa un correo válido y una contraseña de al menos 8 caracteres.' });
        }
        const currentEmail = getEffectiveSuperAdminEmail() ?? '';
        if (!verifySuperAdminLogin(currentEmail, parsed.data.current_password)) {
            return reply.code(401).send({ error: 'La contraseña actual no es correcta.' });
        }
        const updated = saveSuperAdminCredentials(parsed.data.new_email, parsed.data.new_password);
        return { ok: true, email: updated.email, updatedAt: updated.updatedAt };
    });
}
