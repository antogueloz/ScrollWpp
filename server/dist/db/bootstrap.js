import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDb } from './connection.js';
import { createTenant, getTenantBySlug, listTenants, updateTenant, } from '../services/tenants.service.js';
import { syncCatalog } from '../services/catalog.service.js';
import { autoDetectMapping } from '../adapters/datasource/mapping.js';
import { generateSampleCatalog } from './sample-catalog.js';
import { logger } from '../lib/logger.js';
export const INITIAL_COMPANY = {
    name: process.env.DEMO_COMPANY_NAME || 'Empresa Demo S.A.C.',
    slug: process.env.DEMO_COMPANY_SLUG || 'empresa-demo',
    email: process.env.DEMO_COMPANY_EMAIL || 'demo@empresa.local',
    password: process.env.DEMO_COMPANY_PASSWORD || `Demo_${Date.now().toString(36)}`,
    ruc: '20609876543',
    sessionId: 'wa-empresa-demo',
};
/**
 * Elimina registros de prueba antiguos y asegura que la empresa inicial
 * "Importadora Scroll S.A.C." (slug: scroll) esté activa y lista para usar.
 */
export async function seedScrollCompany(opts = {}) {
    const db = getDb();
    if (opts.cleanResidual) {
        db.prepare(`DELETE FROM tenants WHERE slug IN ('demo', 'tienda-test', 'empresa-vencida', 'empresa-activa')`).run();
    }
    const bundledSample = path.join(config.paths.root, 'samples', 'catalogo-demo.xlsx');
    const sampleFile = fs.existsSync(bundledSample)
        ? bundledSample
        : await generateSampleCatalog(path.join(config.paths.data, 'catalogo-demo.xlsx'));
    let tenant = getTenantBySlug(INITIAL_COMPANY.slug);
    const businessProfile = {
        rubro: 'Importadora de repuestos y accesorios para celulares',
        tono: 'cercano, directo y profesional',
        horarios: 'Lun-Vie 9:00-18:00, Sáb 9:00-13:00',
        direccion: 'Av. Importadores 123, Lima',
        politicas_envio: 'Envíos a todo el Perú por Olva/Shalom. Gratis en compras mayores a S/ 150. Lima 24-48h, provincias 2-4 días.',
        cuentas_pago: [
            { tipo: 'Yape', titular: INITIAL_COMPANY.name, numero: '987 654 321' },
            { tipo: 'Plin', titular: INITIAL_COMPANY.name, numero: '987 654 321' },
            { tipo: 'BCP', titular: INITIAL_COMPANY.name, numero: '194-2-34567890' },
        ],
        notas_adicionales: 'Proforma válida por 7 días. Precios sujetos a cambios sin previo aviso.',
        vigencia_proforma_dias: 7,
        modo_negocio: 'ventas',
        onboarding_completed: true,
    };
    const validUntil = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    if (!tenant) {
        const created = createTenant({
            name: INITIAL_COMPANY.name,
            slug: INITIAL_COMPANY.slug,
            ruc: INITIAL_COMPANY.ruc,
            phone: null,
            email: INITIAL_COMPANY.email,
            currency_symbol: 'S/',
            openwa_session_id: INITIAL_COMPANY.sessionId,
            plan: 'BASE',
            billing_cycle: 'MENSUAL',
            status: 'ACTIVO',
            valid_until: validUntil,
            business_profile: businessProfile,
            enabled_tools: { enviar_comprobante_pago: true },
            igv_enabled: false,
            panel_password: INITIAL_COMPANY.password,
        });
        tenant = created.tenant;
    }
    else {
        tenant = updateTenant(tenant.id, {
            status: 'ACTIVO',
            valid_until: validUntil,
            email: INITIAL_COMPANY.email,
            panel_password: INITIAL_COMPANY.password,
        });
    }
    const tenantDir = path.join(config.paths.uploads, tenant.id);
    fs.mkdirSync(tenantDir, { recursive: true });
    const destFile = path.join(tenantDir, 'catalogo-demo.xlsx');
    fs.copyFileSync(sampleFile, destFile);
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    tenant = updateTenant(tenant.id, {
        data_source_type: 'excel',
        data_source_config: { type: 'excel', file: `uploads/${tenant.id}/catalogo-demo.xlsx`, headerRow: 1, mapping },
    });
    await syncCatalog(tenant);
    logger.info({ slug: tenant.slug, email: tenant.email }, 'Empresa inicial lista');
}
export async function ensureInitialCompanyIfEmpty() {
    if (config.env === 'test')
        return;
    if (process.env.SEED_DEMO_COMPANY !== 'true')
        return;
    if (listTenants().length === 0) {
        await seedScrollCompany();
    }
}
