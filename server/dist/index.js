import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { registerBinaryUploadParsers } from './lib/upload.js';
import { getDb } from './db/connection.js';
import { closeDatabase, getEngine } from './db/index.js';
import { ensureInitialCompanyIfEmpty } from './db/bootstrap.js';
import { startLicenseCron } from './guards/license.js';
import { runAppointmentReminderSweep } from './services/reservation.service.js';
import { runWhatsAppHealthCheck } from './services/whatsapp-monitor.service.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerSuperAdminRoutes } from './routes/superadmin.routes.js';
import { registerPanelRoutes } from './routes/panel.routes.js';
import { registerWebhookRoutes } from './routes/webhook.routes.js';
import { registerDevRoutes } from './routes/dev.routes.js';
async function main() {
    const app = Fastify({ logger: false, bodyLimit: 150 * 1024 * 1024 });
    const allowedOrigins = new Set(config.webOrigin
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean));
    await app.register(cors, {
        origin: (origin, cb) => {
            if (!origin)
                return cb(null, true);
            if (allowedOrigins.has(origin) ||
                /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
                /^https?:\/\/[a-z0-9.-]+\.kiri\.(local|localhost)(:\d+)?$/i.test(origin) ||
                /^https:\/\/[a-z0-9.-]+\.acochoba\.com(:\d+)?$/i.test(origin)) {
                return cb(null, true);
            }
            if (config.env !== 'production' || config.devMode) {
                return cb(null, true);
            }
            return cb(null, false);
        },
    });
    await app.register(multipart, { limits: { fileSize: 150 * 1024 * 1024 } });
    registerBinaryUploadParsers(app);
    app.addHook('onSend', async (req, reply, payload) => {
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('X-Frame-Options', 'SAMEORIGIN');
        reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
        reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        const pathname = req.url.split('?')[0] || '/';
        if (pathname.startsWith('/assets/')) {
            if (!reply.getHeader('cache-control')) {
                reply.header('Cache-Control', 'public, max-age=31536000, immutable');
            }
            return payload;
        }
        const ct = String(reply.getHeader('content-type') ?? '');
        if (pathname.startsWith('/api/') || pathname === '/api' || ct.includes('text/html')) {
            reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
            reply.header('Pragma', 'no-cache');
            reply.header('Expires', '0');
        }
        return payload;
    });
    // Solo logos públicos por tenant (no exponer Excel, vouchers ni adjuntos médicos)
    const LOGO_MIME = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
    };
    app.get('/files/:tenantId/:filename', async (req, reply) => {
        const { tenantId, filename } = req.params;
        if (!/^[a-zA-Z0-9_-]{3,80}$/.test(tenantId) ||
            !/^logo-[a-zA-Z0-9._-]+\.(png|jpe?g|webp|svg)$/i.test(filename)) {
            return reply.code(404).send({ error: 'Archivo no encontrado' });
        }
        const uploadsRoot = path.resolve(config.paths.uploads);
        const targetPath = path.resolve(uploadsRoot, tenantId, filename);
        if (!targetPath.startsWith(uploadsRoot + path.sep) || !fs.existsSync(targetPath)) {
            return reply.code(404).send({ error: 'Archivo no encontrado' });
        }
        const ext = path.extname(filename).toLowerCase();
        const mime = LOGO_MIME[ext] ?? 'application/octet-stream';
        reply.header('Cache-Control', 'public, max-age=86400');
        if (ext === '.svg') {
            reply.header('Content-Security-Policy', 'sandbox');
        }
        return reply.type(mime).send(fs.createReadStream(targetPath));
    });
    getDb(); // abre SQLite y ejecuta el esquema
    await ensureInitialCompanyIfEmpty();
    registerAuthRoutes(app);
    registerSuperAdminRoutes(app);
    registerPanelRoutes(app);
    registerWebhookRoutes(app);
    registerDevRoutes(app);
    app.get('/api/health', async () => {
        let version = '1.0.0';
        try {
            const vPath = path.resolve(config.paths.root, 'VERSION');
            if (fs.existsSync(vPath))
                version = fs.readFileSync(vPath, 'utf8').trim() || version;
        }
        catch {
            /* ignorar */
        }
        return { ok: true, version, devMode: config.devMode, env: config.env };
    });
    const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#2563eb"/><path d="M9 11.5C9 10.12 10.12 9 11.5 9h9C21.88 9 23 10.12 23 11.5v6c0 1.38-1.12 2.5-2.5 2.5H15l-4.5 3.5V20H11.5C10.12 20 9 18.88 9 17.5v-6Z" fill="#ffffff"/></svg>';
    app.get('/favicon.svg', async (_req, reply) => reply.header('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(FAVICON_SVG));
    app.get('/favicon.ico', async (_req, reply) => reply.header('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(FAVICON_SVG));
    // SPA del panel (web/dist) si ya fue construida
    const webDist = path.resolve(config.paths.root, 'web', 'dist');
    if (fs.existsSync(path.join(webDist, 'index.html'))) {
        await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: false, decorateReply: false });
        app.setNotFoundHandler(async (req, reply) => {
            const pathname = req.url.split('?')[0] || '/';
            if (req.method === 'GET' &&
                !pathname.startsWith('/api/') &&
                pathname !== '/api' &&
                !pathname.startsWith('/files/') &&
                !pathname.startsWith('/assets/')) {
                return reply
                    .header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
                    .type('text/html; charset=utf-8')
                    .send(fs.readFileSync(path.join(webDist, 'index.html')));
            }
            reply.code(404).send({ error: 'No encontrado' });
        });
        logger.info({ webDist }, 'SPA del panel servida desde web/dist');
    }
    await app.listen({ port: config.port, host: '0.0.0.0' });
    logger.info({ port: config.port, devMode: config.devMode, engine: getEngine() || 'sqlite' }, 'sales-bot iniciado');
    startLicenseCron();
    setInterval(() => {
        runWhatsAppHealthCheck().catch((err) => logger.warn({ err }, 'Error en monitor de conexión WhatsApp'));
    }, 15_000).unref();
    setTimeout(() => {
        runAppointmentReminderSweep().catch((err) => logger.warn({ err }, 'Error en barrido inicial de recordatorios'));
    }, 30_000).unref();
    setInterval(() => {
        runAppointmentReminderSweep().catch((err) => logger.warn({ err }, 'Error en recordatorio automático de citas'));
    }, 5 * 60_000).unref();
    const shutdown = async () => {
        logger.info('Apagando…');
        await app.close().catch(() => undefined);
        closeDatabase();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
main().catch((err) => {
    logger.error({ err }, 'Fallo al iniciar el servidor');
    process.exit(1);
});
