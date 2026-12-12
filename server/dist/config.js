import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
// Carga .env de la raíz del repo y del propio server (si existen)
const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..', '..');
dotenv.config({ path: path.join(rootDir, '.env') });
dotenv.config({ path: path.join(here, '..', '.env'), override: false });
const bool = z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1');
const EnvSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    DEV_MODE: bool.default('false'),
    PORT: z.coerce.number().int().default(3000),
    DATA_DIR: z.string().default('data'),
    SQLITE_PATH: z.string().optional(),
    UPLOAD_DIR: z.string().optional(),
    PROFORMA_DIR: z.string().optional(),
    JWT_SECRET: z.string().default('dev-jwt-secret-cambiar'),
    DATA_ENCRYPTION_KEY: z.string().default('dev-data-encryption-key-cambiar'),
    // OpenWA exige un secreto de webhook de 16-255 caracteres
    WEBHOOK_SECRET: z.string().default('dev-webhook-secret-cambiar'),
    SUPER_ADMIN_EMAIL: z.string().default(''),
    SUPER_ADMIN_PASSWORD: z.string().default(''),
    AI_PROVIDER: z.enum(['openrouter', 'gemini', 'openai', 'anthropic']).default('openrouter'),
    OPENROUTER_API_KEY: z.string().default(''),
    OPENROUTER_MODEL_FREE: z.string().default('openrouter/free'),
    OPENROUTER_MODEL_PAID: z.string().default('openai/gpt-4o-mini'),
    GEMINI_API_KEY: z.string().default(''),
    GEMINI_MODEL_PRIMARY: z.string().default('gemini-2.5-flash'),
    GEMINI_MODEL_FALLBACK: z.string().default('gemini-2.0-flash'),
    OPENAI_API_KEY: z.string().default(''),
    OPENAI_MODEL_PRIMARY: z.string().default('gpt-4o-mini'),
    OPENAI_MODEL_FALLBACK: z.string().default('gpt-4.1-mini'),
    ANTHROPIC_API_KEY: z.string().default(''),
    ANTHROPIC_MODEL_PRIMARY: z.string().default('claude-3-5-haiku-latest'),
    ANTHROPIC_MODEL_FALLBACK: z.string().default('claude-3-7-sonnet-latest'),
    AI_MAX_TURNS_PER_DAY: z.coerce.number().int().default(30),
    // Vacío + DEV_MODE=true => transporte mock de WhatsApp (no requiere OpenWA ni Docker)
    OPENWA_BASE_URL: z.string().default(''),
    OPENWA_API_KEY: z.string().default(''),
    OPENWA_ENGINE: z.string().default('baileys'),
    // URL con la que OpenWA entrega los webhooks a este backend (p. ej. http://sales-bot:8080/api/webhook/openwa)
    WEBHOOK_PUBLIC_URL: z.string().default(''),
    PDF_PROVIDER: z.enum(['auto', 'gotenberg', 'local']).default('auto'),
    GOTENBERG_URL: z.string().default('http://localhost:3004'),
    WEB_ORIGIN: z.string().default('http://localhost:5173'),
});
const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.error('Variables de entorno inválidas:', parsed.error.flatten().fieldErrors);
    process.exit(1);
}
const env = parsed.data;
const dataDir = path.isAbsolute(env.DATA_DIR) ? env.DATA_DIR : path.resolve(rootDir, env.DATA_DIR);
const paths = {
    root: rootDir,
    data: dataDir,
    sqlite: env.SQLITE_PATH ? (path.isAbsolute(env.SQLITE_PATH) ? env.SQLITE_PATH : path.resolve(rootDir, env.SQLITE_PATH)) : path.join(dataDir, 'plataforma.db'),
    uploads: env.UPLOAD_DIR ? path.resolve(rootDir, env.UPLOAD_DIR) : path.join(dataDir, 'uploads'),
    proformas: env.PROFORMA_DIR ? path.resolve(rootDir, env.PROFORMA_DIR) : path.join(dataDir, 'proformas'),
    tickets: path.join(dataDir, 'tickets'),
    vouchers: path.join(dataDir, 'uploads', 'vouchers'),
    medical_attachments: path.join(dataDir, 'uploads', 'medical_attachments'),
    backups: path.join(dataDir, 'backups'),
};
for (const dir of [paths.data, paths.uploads, paths.proformas, paths.tickets, paths.vouchers, paths.medical_attachments, paths.backups]) {
    fs.mkdirSync(dir, { recursive: true });
}
// ── Advertencias de configuración (no detienen el arranque) ────────────────
export const configWarnings = [];
const warn = (msg) => configWarnings.push(msg);
if (env.NODE_ENV === 'production') {
    for (const k of ['JWT_SECRET', 'DATA_ENCRYPTION_KEY', 'WEBHOOK_SECRET']) {
        if (env[k].startsWith('dev-') || env[k].endsWith('-cambiar'))
            warn(`${k} usa un valor de desarrollo: cámbialo en producción.`);
    }
    if (!env.SUPER_ADMIN_EMAIL || !env.SUPER_ADMIN_PASSWORD) {
        warn('SUPER_ADMIN_EMAIL o SUPER_ADMIN_PASSWORD vacíos: configura credenciales privadas en .env o mediante scroll-admin.');
    }
    else if (env.SUPER_ADMIN_PASSWORD.length < 10) {
        warn('SUPER_ADMIN_PASSWORD es corta: usa al menos 10 caracteres en producción.');
    }
    if (env.DEV_MODE)
        warn('DEV_MODE=true en producción expone /api/dev/*: desactívalo.');
}
if (env.WEBHOOK_SECRET.length < 16) {
    warn(`WEBHOOK_SECRET tiene ${env.WEBHOOK_SECRET.length} caracteres; OpenWA exige entre 16 y 255.`);
}
if (env.OPENWA_BASE_URL) {
    if (!env.OPENWA_API_KEY)
        warn('OPENWA_BASE_URL está definida pero falta OPENWA_API_KEY (header X-API-Key).');
    if (!env.WEBHOOK_PUBLIC_URL)
        warn('Falta WEBHOOK_PUBLIC_URL: OpenWA no podrá entregar mensajes a este backend.');
}
else {
    warn('OPENWA_BASE_URL vacía → transporte mock de WhatsApp (solo para desarrollo).');
}
export const config = {
    env: env.NODE_ENV,
    devMode: env.DEV_MODE,
    port: env.PORT,
    paths,
    jwtSecret: env.JWT_SECRET,
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
    webhookSecret: env.WEBHOOK_SECRET,
    superAdmin: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD },
    openrouter: {
        apiKey: env.OPENROUTER_API_KEY,
        modelFree: env.OPENROUTER_MODEL_FREE,
        modelPaid: env.OPENROUTER_MODEL_PAID,
    },
    ai: {
        provider: env.AI_PROVIDER,
        maxTurnsPerDay: env.AI_MAX_TURNS_PER_DAY,
        providers: {
            openrouter: {
                apiKey: env.OPENROUTER_API_KEY,
                modelPrimary: env.OPENROUTER_MODEL_FREE,
                modelFallback: env.OPENROUTER_MODEL_PAID,
            },
            gemini: {
                apiKey: env.GEMINI_API_KEY,
                modelPrimary: env.GEMINI_MODEL_PRIMARY,
                modelFallback: env.GEMINI_MODEL_FALLBACK,
            },
            openai: {
                apiKey: env.OPENAI_API_KEY,
                modelPrimary: env.OPENAI_MODEL_PRIMARY,
                modelFallback: env.OPENAI_MODEL_FALLBACK,
            },
            anthropic: {
                apiKey: env.ANTHROPIC_API_KEY,
                modelPrimary: env.ANTHROPIC_MODEL_PRIMARY,
                modelFallback: env.ANTHROPIC_MODEL_FALLBACK,
            },
        },
    },
    openwa: { baseUrl: env.OPENWA_BASE_URL, apiKey: env.OPENWA_API_KEY, webhookUrl: env.WEBHOOK_PUBLIC_URL, engine: env.OPENWA_ENGINE },
    pdf: { provider: env.PDF_PROVIDER, gotenbergUrl: env.GOTENBERG_URL },
    webOrigin: env.WEB_ORIGIN,
};
