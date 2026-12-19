import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { extractUploadedFile } from '../lib/upload.js';
import { getDb } from '../db/connection.js';
import { getTenant, updateTenant, setTenantOpenWaUuid } from '../services/tenants.service.js';
import { invalidateLicenseCache } from '../guards/license.js';
import { syncCatalog, listCatalog, listCategorias, getCatalogMeta, setPriceVisibility, upsertManualCatalogItem, deleteCatalogItem, setCatalogItemStock, getTenantPriceColumnMeta } from '../services/catalog.service.js';
import { listProformas, getProforma, updateProformaStatus, createManualProformaOrSale, sendExistingProforma, ensureProformaPdf, attachProformaVoucher, listPendingVerificationProformas, renderCatalogPdf, } from '../services/proforma.service.js';
import { listConversations, getConversationMessages, setConversationState, setAllConversationsState, simulateInboundTurn, syncConversationsFromOpenWa, deliverAdminPaymentDecisionToCustomer, } from '../services/conversation.service.js';
import { getSystemStatus, testAiForTenant } from '../services/diagnostics.service.js';
import { getPublicTenantAiConfig, saveTenantAiConfig } from '../services/ai.service.js';
import { listCustomers, saveCustomerFromPanel, updateCustomerFromPanel, deleteCustomer, countCustomers, } from '../services/customers.service.js';
import { listPanelNotifications, countUnreadNotifications, markAllNotificationsRead, createPanelNotification, } from '../services/notify.service.js';
import { listProductDemand, countPendingDemand, setProductDemandStatus, } from '../services/demand.service.js';
import { addDays, attachReservationVoucher, confirmReservationPayment, rejectReservationPayment, updateReservationExtras, listPendingVerificationReservations, createReservation, createRecurringReservations, findMatchingBeautyService, findMatchingHotelPromotion, findMatchingHotelRoomType, findMatchingRestaurantDish, formatBeautyPackageWhatsAppMessage, formatFechaHumana, formatHoraHumana, formatHotelPackageWhatsAppMessage, formatRestaurantPackageWhatsAppMessage, getBusinessMode, getOnboardingPreset, getReservation, getReservationSettings, listAvailableSlots, listReservations, nextAvailableDays, nowInZone, previewRecurringSchedule, renderReservationTicketPdf, reservationStats, sendReservationReminder, updateReservation, } from '../services/reservation.service.js';
import { addMedicalRecordAttachment, addTreatmentPayment, advanceTreatmentSession, createMedicalRecord, createTreatment, deleteMedicalRecord, deleteMedicalRecordAttachment, deleteTreatment, findMedicalRecordByReservation, getCustomerClinicalHistory, getMedicalRecordAttachmentPath, getTreatment, listAllMedicalRecordsForTenant, listAllTreatmentsForTenant, listMedicalRecordAttachments, updateMedicalRecord, updateTreatment, } from '../services/medical.service.js';
import { buildTenantBackupZip, getTenantBackupSummary, listSavedBackupsForTenant, restoreTenantBackup, resolveSavedBackupPathForTenant, saveBackupSnapshot, deleteSavedBackup, } from '../services/backup.service.js';
import { getWhatsAppTransport, isWhatsAppLive, sendTextWithFallback } from '../services/whatsapp.service.js';
import { observeWhatsAppSessionState } from '../services/whatsapp-monitor.service.js';
import { requireTenant, tenantIdOf } from './hooks.js';
import { parseDataSourceConfig, assertDataSourceAllowed, createAdapterFromConfig, mergePreservedSecrets, } from '../adapters/datasource/index.js';
import { assertColumnLimitAllowed, autoDetectMapping, BASE_PLAN_MAX_COLUMNS, countConfiguredColumns, mappedColumns, suggestPriceVisibility, } from '../adapters/datasource/mapping.js';
import { excelAllowedExtensions, accessAllowedExtensions } from '../adapters/datasource/files.js';
import { ExcelAdapter, deriveCategoryFromName } from '../adapters/datasource/excel.adapter.js';
import { logger } from '../lib/logger.js';
function tenantOr404(reply, req) {
    return getTenant(tenantIdOf(req)) ?? null;
}
function maskSecrets(cfg) {
    if (!cfg)
        return null;
    const clone = JSON.parse(JSON.stringify(cfg));
    if (typeof clone.password === 'string' && clone.password)
        clone.password = '***';
    return clone;
}
export function registerPanelRoutes(app) {
    // ── Perfil de negocio ────────────────────────────────────────────────────
    app.get('/api/panel/me', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const meta = getCatalogMeta(tenant.id);
        let loginCount = Number(tenant.login_count ?? 0);
        let firstSessionAuto = false;
        if (loginCount === 0) {
            loginCount = 1;
            firstSessionAuto = true;
            getDb().prepare('UPDATE tenants SET login_count = 1 WHERE id = ?').run(tenant.id);
        }
        let cfg = null;
        try {
            cfg = parseDataSourceConfig(tenant.data_source_config_enc);
        }
        catch { /* vacío */ }
        return {
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            ruc: tenant.ruc,
            phone: tenant.phone,
            email: tenant.email,
            logo_url: tenant.logo_url,
            currency_symbol: tenant.currency_symbol,
            openwa_session_id: tenant.openwa_session_id,
            admin_whatsapp_group_id: tenant.admin_whatsapp_group_id,
            plan: tenant.plan,
            billing_cycle: tenant.billing_cycle,
            status: tenant.status,
            valid_from: tenant.valid_from,
            valid_until: tenant.valid_until,
            login_count: loginCount,
            first_session_auto: firstSessionAuto,
            business_profile: tenant.business_profile,
            enabled_tools: tenant.enabled_tools,
            igv_enabled: tenant.igv_enabled === 1,
            igv_rate: tenant.igv_rate,
            data_source_type: tenant.data_source_type,
            data_source_config: maskSecrets(cfg),
            ai_effective: getPublicTenantAiConfig(tenant.id).effective,
            reservation_stats: reservationStats(tenant),
            customers_count: countCustomers(tenant.id),
            unread_notifications: countUnreadNotifications(tenant.id),
            catalog: { last_sync_at: meta.last_sync_at, items_count: meta.items_count, sync_error: meta.sync_error, price_visibility: meta.price_visibility },
            simulator_enabled: tenant.simulator_enabled === 1,
            ai_test_enabled: tenant.ai_test_enabled === 1,
            onboarding_completed: tenant.business_profile?.onboarding_completed === true,
        };
    });
    // ── Onboarding Inicial ────────────────────────────────────────────────────
    app.get('/api/panel/onboarding/status', { preHandler: requireTenant }, async (req) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return { completed: true }; // fallback
        const bp = tenant.business_profile;
        const modo = bp?.modo_negocio ?? 'ventas';
        const completed = bp?.onboarding_completed === true;
        return { completed, modo };
    });
    app.post('/api/panel/onboarding/complete', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        const tipo = body.tipo ?? 'ventas';
        if (!['hotel', 'medica', 'reunion', 'barber', 'restaurante', 'ventas'].includes(tipo)) {
            return reply.code(400).send({ error: 'Tipo de negocio inválido' });
        }
        const bp = { ...tenant.business_profile };
        let tipoReserva;
        if (tipo !== 'ventas') {
            const verticalMap = {
                hotel: 'hotel_hospedaje',
                medica: 'clinica_medica',
                reunion: 'salon_servicio',
                barber: 'barber_estetica',
                restaurante: 'restaurante',
            };
            tipoReserva = verticalMap[tipo];
            const presets = getOnboardingPreset(tipo, body.nombre_negocio || tenant.name, body.medico_subtipo);
            if (bp.modo_negocio !== 'mixto') {
                bp.modo_negocio = 'reservas';
            }
            bp.reservas = { ...bp.reservas, ...presets };
            const defaultRubroByTipo = {
                hotel: 'Hotelería',
                reunion: 'Reuniones para Evento',
                barber: 'Barber & Centro Estético',
                restaurante: 'Restaurante',
                medica: body.medico_subtipo === 'odontologia'
                    ? 'Consultorio Odontológico'
                    : body.medico_subtipo === 'psicologia'
                        ? 'Consultorio Psicológico'
                        : 'Consultorio General',
            };
            bp.rubro = body.rubro?.trim() || defaultRubroByTipo[tipo];
        }
        else if (body.rubro?.trim()) {
            bp.rubro = body.rubro.trim();
        }
        const trimmedName = body.nombre_negocio?.trim();
        const trimmedRuc = body.ruc?.trim();
        const trimmedPhone = body.telefono_dueno?.trim();
        const trimmedEmail = body.contacto_email?.trim();
        const trimmedDireccion = body.direccion?.trim();
        if (trimmedPhone) {
            bp.contacto_telefono = trimmedPhone;
            const existingNotif = Array.isArray(bp.notificar_telefonos) ? bp.notificar_telefonos : [];
            if (!existingNotif.includes(trimmedPhone)) {
                bp.notificar_telefonos = [...existingNotif, trimmedPhone];
            }
        }
        if (trimmedEmail) {
            bp.contacto_email = trimmedEmail;
        }
        if (trimmedDireccion) {
            bp.direccion = trimmedDireccion;
        }
        bp.onboarding_completed = true;
        updateTenant(tenant.id, {
            ...(trimmedName ? { name: trimmedName } : {}),
            ...(trimmedRuc ? { ruc: trimmedRuc } : {}),
            ...(trimmedPhone && !tenant.phone ? { phone: trimmedPhone } : {}),
            business_profile: bp,
        });
        return { ok: true, ...(tipoReserva ? { tipo_reserva: tipoReserva } : {}) };
    });
    app.put('/api/panel/me', { preHandler: requireTenant }, async (req, reply) => {
        const existing = getTenant(tenantIdOf(req));
        if (!existing)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        const nextPayload = { ...body };
        if (nextPayload.business_profile) {
            // El tipo de ARM lo define el Super Admin; la empresa no puede alterarlo por su cuenta
            nextPayload.business_profile = {
                ...nextPayload.business_profile,
                modo_negocio: existing.business_profile?.modo_negocio ?? 'ventas',
            };
        }
        const tenant = updateTenant(tenantIdOf(req), nextPayload);
        return { ok: true, business_profile: tenant.business_profile, enabled_tools: tenant.enabled_tools };
    });
    // Subida de logo
    app.post('/api/panel/logo', { preHandler: requireTenant }, async (req, reply) => {
        const file = await extractUploadedFile(req);
        if (!file)
            return reply.code(400).send({ error: 'Archivo requerido' });
        const ext = path.extname(file.filename).toLowerCase();
        if (!['.png', '.jpg', '.jpeg', '.svg', '.webp'].includes(ext)) {
            return reply.code(400).send({ error: 'Formato de logo no permitido (png/jpg/svg/webp)' });
        }
        const tenantId = tenantIdOf(req);
        const dir = path.join(config.paths.uploads, tenantId);
        fs.mkdirSync(dir, { recursive: true });
        const name = `logo-${crypto.randomBytes(4).toString('hex')}${ext}`;
        fs.writeFileSync(path.join(dir, name), file.buffer);
        const url = `/files/${tenantId}/${name}`;
        updateTenant(tenantId, { logo_url: url });
        return { ok: true, logo_url: url };
    });
    // ── Sesión WhatsApp (estado + QR vía OpenWA) ─────────────────────────────
    app.get('/api/panel/session', { preHandler: requireTenant }, async (req) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant?.openwa_session_id)
            return { configured: false };
        const status = await getWhatsAppTransport().getSessionStatus(tenant.openwa_session_id);
        const live = isWhatsAppLive();
        const obs = live ? observeWhatsAppSessionState(tenant, status, 'poll') : { justDisconnected: false };
        if (live && status.online && status.phone) {
            const cleanPhone = status.phone.replace(/[^\d]/g, '');
            if (cleanPhone && tenant.phone !== cleanPhone) {
                updateTenant(tenant.id, { phone: cleanPhone });
            }
        }
        return {
            configured: true,
            sessionId: tenant.openwa_session_id,
            ...status,
            mockMode: !live || Boolean(status.mockMode),
            ...(obs.justDisconnected ? { disconnectedRecently: true } : {}),
        };
    });
    app.post('/api/panel/session/start', { preHandler: requireTenant }, async (req) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant?.openwa_session_id)
            return { ok: false, error: 'Sin sessionId configurado' };
        if (!isWhatsAppLive()) {
            return {
                ok: true,
                status: 'NOT_LINKED',
                mockMode: true,
                message: 'OpenWA no está configurado en este servidor (modo local sin gateway). Para vincular un WhatsApp real levanta el servicio OpenWA y configura OPENWA_BASE_URL; mientras tanto puedes probar el bot en el Simulador de Chat.',
                session: {
                    configured: true,
                    sessionId: tenant.openwa_session_id,
                    online: false,
                    state: 'NOT_LINKED',
                    mockMode: true,
                },
            };
        }
        const transport = getWhatsAppTransport();
        const res = await transport.ensureSession(tenant.openwa_session_id);
        if (res.ok && res.uuid) {
            setTenantOpenWaUuid(tenant.id, res.uuid);
            invalidateLicenseCache(tenant.id);
        }
        if (!res.ok)
            return res;
        const status = await transport.getSessionStatus(tenant.openwa_session_id);
        observeWhatsAppSessionState(tenant, status, 'poll');
        const qrDataUri = status.qrDataUri ?? res.qrDataUri;
        return {
            ...res,
            status: status.state ?? res.status,
            mockMode: false,
            ...(qrDataUri ? { qrDataUri } : {}),
            session: {
                configured: true,
                sessionId: tenant.openwa_session_id,
                ...status,
                mockMode: false,
                ...(qrDataUri ? { qrDataUri } : {}),
            },
        };
    });
    // ── Fuente de datos ──────────────────────────────────────────────────────
    app.get('/api/panel/datasource', { preHandler: requireTenant }, async (req) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return null;
        let cfg = null;
        try {
            cfg = parseDataSourceConfig(tenant.data_source_config_enc);
        }
        catch { /* vacío */ }
        return {
            type: tenant.data_source_type,
            config: maskSecrets(cfg),
            plan: tenant.plan,
            allowedTypes: tenant.plan === 'PREMIUM' ? ['mysql', 'excel', 'access', 'postgresql', 'firebase'] : ['mysql', 'excel', 'access'],
            accessSupportedOnPlatform: process.platform === 'win32',
            maxColumns: tenant.plan === 'PREMIUM' ? null : BASE_PLAN_MAX_COLUMNS,
            configuredColumns: countConfiguredColumns(cfg && 'mapping' in cfg ? cfg.mapping : undefined),
        };
    });
    app.put('/api/panel/datasource', { preHandler: requireTenant }, async (req, reply) => {
        const body = (req.body ?? {});
        if (!body.type || !body.config)
            return reply.code(400).send({ error: 'type y config requeridos' });
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        try {
            assertDataSourceAllowed(body.type, tenant.plan);
            const mergedConfig = mergePreservedSecrets(body.config, tenant.data_source_config_enc);
            assertColumnLimitAllowed(tenant.plan, mergedConfig.mapping);
            updateTenant(tenant.id, { data_source_type: body.type, data_source_config: mergedConfig });
            return { ok: true };
        }
        catch (err) {
            return reply.code(400).send({ error: err.message });
        }
    });
    app.post('/api/panel/datasource/test', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        try {
            const type = body.type ?? tenant.data_source_type;
            if (!type)
                return reply.code(400).send({ ok: false, error: 'Tipo de fuente requerido' });
            const rawCfg = body.config
                ? mergePreservedSecrets(body.config, tenant.data_source_config_enc)
                : parseDataSourceConfig(tenant.data_source_config_enc);
            if (!rawCfg)
                return reply.code(400).send({ ok: false, error: 'Falta la configuración de la fuente' });
            const adapter = createAdapterFromConfig(type, rawCfg, tenant.plan);
            return await adapter.testConnection();
        }
        catch (err) {
            return reply.code(400).send({ ok: false, error: err.message });
        }
    });
    app.post('/api/panel/datasource/inspect', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        try {
            const type = body.type ?? tenant.data_source_type;
            if (!type)
                return reply.code(400).send({ ok: false, error: 'Tipo de fuente requerido' });
            const rawCfg = body.config
                ? mergePreservedSecrets(body.config, tenant.data_source_config_enc)
                : parseDataSourceConfig(tenant.data_source_config_enc);
            if (!rawCfg)
                return reply.code(400).send({ ok: false, error: 'Falta la configuración de la fuente' });
            const adapter = createAdapterFromConfig(type, rawCfg, tenant.plan);
            if (!adapter.previewRows) {
                return reply.code(400).send({ ok: false, error: `El conector ${type} no soporta inspección previa` });
            }
            const preview = await adapter.previewRows(5);
            const maxColumns = tenant.plan === 'PREMIUM' ? undefined : BASE_PLAN_MAX_COLUMNS;
            const detectedMapping = preview.headers.length
                ? autoDetectMapping(preview.headers, preview.rows, { maxColumns })
                : null;
            const usedSet = new Set(mappedColumns(detectedMapping));
            const truncatedColumns = maxColumns
                ? preview.headers.filter((h) => h && !usedSet.has(h.trim()))
                : [];
            return {
                ok: true,
                headers: preview.headers,
                preview: preview.rows,
                detectedMapping,
                suggestedVisibility: detectedMapping ? suggestPriceVisibility(Object.keys(detectedMapping.precios || {})) : {},
                maxColumns: maxColumns ?? null,
                truncatedColumns,
            };
        }
        catch (err) {
            return reply.code(400).send({ ok: false, error: err.message });
        }
    });
    // Subida de Excel/CSV/Access: guarda el archivo, autodetecta filas/columnas y sincroniza en 1 clic
    app.post('/api/panel/datasource/upload', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const file = await extractUploadedFile(req);
        if (!file)
            return reply.code(400).send({ error: 'Archivo requerido' });
        const ext = path.extname(file.filename).toLowerCase();
        if (ext === '.xls') {
            return reply.code(400).send({
                error: 'Tu archivo es Excel antiguo (.xls). En Excel elige "Guardar como -> Libro de Excel (.xlsx)" o ".csv" y vuelve a subirlo.',
            });
        }
        const isExcel = excelAllowedExtensions().includes(ext);
        const isAccess = accessAllowedExtensions().includes(ext);
        if (!isExcel && !isAccess) {
            return reply.code(400).send({ error: `Formato no permitido: ${ext}. Usa .xlsx, .csv (Excel) o .accdb/.mdb (Access, solo Windows)` });
        }
        if (isAccess && process.platform !== 'win32') {
            return reply.code(400).send({ error: 'Access solo está soportado en Windows (ADO). En Linux exporta a Excel (.xlsx o .csv).' });
        }
        const dir = path.join(config.paths.uploads, tenant.id);
        fs.mkdirSync(dir, { recursive: true });
        const safeName = `${crypto.randomBytes(4).toString('hex')}-${file.filename.replace(/[^\w.\-]+/g, '_')}`;
        const dest = path.join(dir, safeName);
        fs.writeFileSync(dest, file.buffer);
        const storedPath = `uploads/${tenant.id}/${safeName}`;
        logger.info({ tenantId: tenant.id, file: storedPath }, 'Archivo de catálogo subido');
        const defaultCategoriaField = typeof file.fields.defaultCategoria === 'string' && file.fields.defaultCategoria.trim()
            ? file.fields.defaultCategoria.trim()
            : undefined;
        const autoSync = file.fields.autoSync !== false;
        let headers = [];
        let preview = [];
        let headerRow = 1;
        let effectiveDefaultCategoria = defaultCategoriaField;
        if (isExcel) {
            try {
                const adapter = new ExcelAdapter({
                    file: dest,
                    mapping: { precios: {}, atributos: {} },
                });
                const inspected = await adapter.previewRows(5);
                headers = inspected.headers;
                preview = inspected.rows;
                headerRow = inspected.headerRow;
                effectiveDefaultCategoria =
                    defaultCategoriaField ||
                        deriveCategoryFromName(inspected.sheetName) ||
                        deriveCategoryFromName(inspected.titleHint) ||
                        deriveCategoryFromName(file.filename);
            }
            catch (err) {
                return reply.code(400).send({ error: `Excel/CSV ilegible: ${err.message}` });
            }
        }
        const maxColumns = tenant.plan === 'PREMIUM' ? undefined : BASE_PLAN_MAX_COLUMNS;
        const detected = headers.length ? autoDetectMapping(headers, preview, { maxColumns }) : null;
        const usedSet = new Set(mappedColumns(detected));
        const truncatedColumns = maxColumns ? headers.filter((h) => h && !usedSet.has(h.trim())) : [];
        const suggestedVisibility = detected ? suggestPriceVisibility(Object.keys(detected.precios || {})) : {};
        let autoSynced = false;
        let syncedItems = 0;
        let syncError;
        if (isExcel && autoSync && detected) {
            const dsConfig = {
                type: 'excel',
                file: storedPath,
                headerRow,
                allSheets: true,
                ...(effectiveDefaultCategoria ? { defaultCategoria: effectiveDefaultCategoria } : {}),
                mapping: detected,
            };
            const updatedTenant = updateTenant(tenant.id, {
                data_source_type: 'excel',
                data_source_config: dsConfig,
            });
            const syncRes = await syncCatalog(updatedTenant);
            autoSynced = syncRes.ok;
            syncedItems = syncRes.items;
            syncError = syncRes.error;
        }
        return {
            ok: true,
            storedPath,
            kind: isExcel ? 'excel' : 'access',
            headerRow,
            headers,
            preview,
            detectedMapping: detected,
            defaultCategoria: effectiveDefaultCategoria,
            suggestedVisibility,
            autoSynced,
            syncedItems,
            maxColumns: maxColumns ?? null,
            truncatedColumns,
            ...(syncError ? { syncError } : {}),
        };
    });
    app.post('/api/panel/datasource/sync', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const result = await syncCatalog(tenant);
        return result;
    });
    // ── Catálogo (vista previa del panel) ────────────────────────────────────
    app.get('/api/panel/catalog', { preHandler: requireTenant }, async (req) => {
        const tenantId = tenantIdOf(req);
        const tenant = getTenant(tenantId);
        const q = req.query.q;
        const categoria = req.query.categoria;
        const page = Number(req.query.page ?? '1');
        const { items, total } = listCatalog(tenantId, { q, categoria, page, pageSize: 25 });
        return {
            items,
            total,
            page,
            categorias: listCategorias(tenantId),
            meta: getCatalogMeta(tenantId),
            priceMeta: tenant ? getTenantPriceColumnMeta(tenant) : { venta: { label: 'Precio de venta', tier: 'minoreo' } },
        };
    });
    app.get('/api/panel/catalog/pdf', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const { filePath, filename } = await renderCatalogPdf(tenant);
        const buf = fs.readFileSync(filePath);
        return reply
            .header('Content-Type', 'application/pdf')
            .header('Content-Disposition', `inline; filename="${filename}"`)
            .send(buf);
    });
    app.put('/api/panel/visibility', { preHandler: requireTenant }, async (req, reply) => {
        const body = (req.body ?? {});
        if (!body.visibility || typeof body.visibility !== 'object') {
            return reply.code(400).send({ error: 'visibility requerido (mapa priceKey → public|internal)' });
        }
        setPriceVisibility(tenantIdOf(req), body.visibility);
        return { ok: true };
    });
    app.post('/api/panel/catalog/item', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            sku: z.string().optional(),
            nombre: z.string().min(2),
            categoria: z.string().optional(),
            stock: z.union([z.coerce.number(), z.null()]).optional(),
            precio_venta: z.coerce.number().min(0).optional(),
            precios: z.record(z.coerce.number().min(0)).optional(),
            atributos: z.record(z.string()).optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Nombre y al menos un precio válido son requeridos' });
        const hasPrice = parsed.data.precio_venta !== undefined ||
            Object.values(parsed.data.precios ?? {}).some((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
        if (!hasPrice) {
            return reply.code(400).send({ error: 'Debes indicar al menos un precio válido para el producto' });
        }
        const firstPrice = Object.values(parsed.data.precios ?? {}).find((v) => typeof v === 'number' && Number.isFinite(v)) ?? 0;
        const item = upsertManualCatalogItem(tenantIdOf(req), {
            ...parsed.data,
            sku: parsed.data.sku ?? '',
            precio_venta: parsed.data.precio_venta ?? firstPrice,
        });
        return { ok: true, item };
    });
    app.delete('/api/panel/catalog/item/:sku', { preHandler: requireTenant }, async (req) => {
        deleteCatalogItem(tenantIdOf(req), decodeURIComponent(req.params.sku));
        return { ok: true };
    });
    app.patch('/api/panel/catalog/:sku/stock', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            stock: z.union([z.coerce.number().int().min(0), z.null()]),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Stock inválido' });
        const sku = decodeURIComponent(req.params.sku);
        const item = setCatalogItemStock(tenantIdOf(req), sku, parsed.data.stock);
        if (!item)
            return reply.code(404).send({ error: 'Producto no encontrado' });
        return { ok: true, item };
    });
    // ── Proformas ────────────────────────────────────────────────────────────
    app.get('/api/panel/proformas', { preHandler: requireTenant }, async (req) => {
        return listProformas(tenantIdOf(req));
    });
    app.post('/api/panel/proformas', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            customer_name: z.string().min(3),
            customer_dni: z.string().regex(/^\d{8}$/, 'DNI debe tener 8 dígitos'),
            customer_ruc: z.string().optional().nullable(),
            customer_phone: z.string().optional().nullable(),
            status: z.enum(['ENVIADA', 'CERRADA']).optional(),
            lines: z.array(z.object({ sku: z.string().min(1), cantidad: z.coerce.number().int().min(1).max(999) })).min(1),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Nombre y apellido, DNI (8 dígitos) y al menos 1 producto son requeridos' });
        const res = await createManualProformaOrSale(tenant, parsed.data);
        if (!res.ok)
            return reply.code(400).send({ ok: false, error: res.detail || res.reason });
        return res;
    });
    app.patch('/api/panel/proformas/:id', { preHandler: requireTenant }, async (req, reply) => {
        const { status } = (req.body ?? {});
        const valid = ['ENVIADA', 'ACEPTADA', 'RECHAZADA', 'CERRADA'];
        if (!status || !valid.includes(status))
            return reply.code(400).send({ error: `status debe ser ${valid.join(', ')}` });
        const proforma = updateProformaStatus(tenantIdOf(req), req.params.id, status);
        if (!proforma)
            return reply.code(404).send({ error: 'Proforma no encontrada' });
        return proforma;
    });
    app.get('/api/panel/proformas/:id/pdf', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        const proforma = getProforma(tenantIdOf(req), req.params.id);
        if (!tenant || !proforma) {
            return reply.code(404).send({ error: 'PDF no disponible' });
        }
        const pdfPath = await ensureProformaPdf(tenant, proforma);
        if (!pdfPath || !fs.existsSync(pdfPath)) {
            return reply.code(404).send({ error: 'PDF no disponible' });
        }
        reply.header('Content-Type', 'application/pdf');
        reply.header('Content-Disposition', `inline; filename="${proforma.numero}.pdf"`);
        return reply.send(fs.createReadStream(pdfPath));
    });
    // Envío de la proforma por WhatsApp desde el panel (PDF + empresa + medios de pago)
    app.post('/api/panel/proformas/:id/send', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const proforma = getProforma(tenantIdOf(req), req.params.id);
        if (!proforma)
            return reply.code(404).send({ ok: false, error: 'Proforma no encontrada' });
        const res = await sendExistingProforma(tenant, proforma);
        if (!res.ok)
            return reply.code(400).send({ ok: false, error: res.error });
        return { ok: true, numero: proforma.numero, sent_to: proforma.customer_phone };
    });
    app.post('/api/panel/proformas/:id/voucher', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const id = req.params.id;
        const proforma = getProforma(tenant.id, id);
        if (!proforma)
            return reply.code(404).send({ ok: false, error: 'Proforma no encontrada' });
        const file = await extractUploadedFile(req);
        if (!file)
            return reply.code(400).send({ ok: false, error: 'Falta el archivo del voucher (campo file)' });
        const ext = path.extname(file.filename || '.jpg').toLowerCase();
        if (!/\.(png|jpe?g|webp|pdf)$/.test(ext)) {
            return reply.code(400).send({ ok: false, error: 'Formato inválido: sube JPG, PNG, WEBP o PDF' });
        }
        const buf = file.buffer;
        const refQuery = (req.query ?? {}).ref;
        const mimeType = ext === '.pdf'
            ? 'application/pdf'
            : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                    ? 'image/webp'
                    : 'image/jpeg';
        const updated = attachProformaVoucher(tenant.id, id, buf, ext, {
            paymentRef: refQuery ?? file.filename,
            mimeType,
        });
        createPanelNotification(tenant.id, 'pago', `SUPER ALERTA: Voucher adjunto — ${proforma.numero}`, `Se adjuntó comprobante (${file.filename}) para la proforma ${proforma.numero}.`);
        return { ok: true, proforma: updated };
    });
    app.get('/api/panel/proformas/:id/voucher', { preHandler: requireTenant }, async (req, reply) => {
        const proforma = getProforma(tenantIdOf(req), req.params.id);
        if (!proforma?.voucher_path || !fs.existsSync(proforma.voucher_path)) {
            return reply.code(404).send({ error: 'Voucher no disponible' });
        }
        const ext = path.extname(proforma.voucher_path).toLowerCase();
        const mime = ext === '.pdf'
            ? 'application/pdf'
            : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                    ? 'image/webp'
                    : 'image/jpeg';
        reply.header('Content-Type', mime);
        reply.header('Content-Disposition', `inline; filename="${proforma.numero}-voucher${ext}"`);
        return reply.send(fs.createReadStream(proforma.voucher_path));
    });
    // Confirmar / Aún no llega / Marcar enviado de proforma (admin desde panel)
    app.post('/api/panel/proformas/:id/confirm-payment', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const proforma = getProforma(tenantIdOf(req), req.params.id);
        if (!proforma)
            return reply.code(404).send({ ok: false, error: 'Proforma no encontrada' });
        const { action, note } = (req.body ?? {});
        if (!action || !['confirm', 'not_yet', 'reject', 'shipped'].includes(action)) {
            return reply.code(400).send({ error: 'action debe ser "confirm", "not_yet" o "shipped"' });
        }
        const normalizedAction = action === 'reject' ? 'not_yet' : action;
        const result = await deliverAdminPaymentDecisionToCustomer(tenant, proforma, normalizedAction, note);
        return {
            ok: true,
            proforma: getProforma(tenant.id, proforma.id),
            ...result,
        };
    });
    // ── Conversaciones ───────────────────────────────────────────────────────
    app.get('/api/panel/conversations', { preHandler: requireTenant }, async (req) => {
        return listConversations(tenantIdOf(req));
    });
    app.get('/api/panel/conversations/:id/messages', { preHandler: requireTenant }, async (req) => {
        return getConversationMessages(tenantIdOf(req), req.params.id);
    });
    app.patch('/api/panel/conversations/:id', { preHandler: requireTenant }, async (req) => {
        const { state } = (req.body ?? {});
        if (state !== 'bot' && state !== 'handoff')
            return { error: 'state debe ser bot|handoff' };
        setConversationState(tenantIdOf(req), req.params.id, state);
        return { ok: true };
    });
    app.post('/api/panel/conversations/bulk-state', { preHandler: requireTenant }, async (req, reply) => {
        const { state } = (req.body ?? {});
        if (state !== 'bot' && state !== 'handoff')
            return reply.code(400).send({ error: 'state debe ser bot|handoff' });
        const updated = setAllConversationsState(tenantIdOf(req), state);
        return { ok: true, updated };
    });
    app.post('/api/panel/conversations/simulate', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const body = (req.body ?? {});
        return simulateInboundTurn(tenant, body);
    });
    app.post('/api/panel/conversations/sync-openwa', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        return syncConversationsFromOpenWa(tenant);
    });
    app.get('/api/panel/system-status', { preHandler: requireTenant }, async () => {
        return getSystemStatus();
    });
    // ── IA propia de la empresa (cada empresa puede usar su propia API Key) ──
    app.get('/api/panel/ai-settings', { preHandler: requireTenant }, async (req) => {
        return getPublicTenantAiConfig(tenantIdOf(req));
    });
    app.put('/api/panel/ai-settings', { preHandler: requireTenant }, async (req, reply) => {
        const ProviderPatchSchema = z.object({
            apiKey: z.string().optional(),
            clearApiKey: z.boolean().optional(),
            modelPrimary: z.string().optional(),
            modelFallback: z.string().optional(),
        });
        // Las empresas solo configuran las 3 IAs oficiales (OpenRouter es motor de testeo del Super Admin).
        const BodySchema = z.object({
            mode: z.enum(['platform', 'own']).optional(),
            provider: z.enum(['gemini', 'openai', 'anthropic']).optional(),
            priorityOrder: z.array(z.enum(['gemini', 'openai', 'anthropic'])).optional(),
            providers: z
                .object({
                gemini: ProviderPatchSchema.optional(),
                openai: ProviderPatchSchema.optional(),
                anthropic: ProviderPatchSchema.optional(),
            })
                .optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Configuración de IA inválida' });
        return saveTenantAiConfig(tenantIdOf(req), parsed.data);
    });
    app.post('/api/panel/test-ai', { preHandler: requireTenant }, async (req) => {
        return testAiForTenant(tenantIdOf(req));
    });
    // ── Reservas / Agenda ────────────────────────────────────────────────────
    app.get('/api/panel/reservations', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const q = (req.query ?? {});
        return {
            items: listReservations(tenant.id, { from: q.from, to: q.to, status: q.status }),
            stats: reservationStats(tenant),
            settings: getReservationSettings(tenant),
            mode: getBusinessMode(tenant),
        };
    });
    app.get('/api/panel/reservations/slots', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const q = (req.query ?? {});
        const settings = getReservationSettings(tenant);
        const fecha = q.fecha && /^\d{4}-\d{2}-\d{2}$/.test(q.fecha) ? q.fecha : nowInZone(settings.zona_horaria).date;
        return { fecha, slots: listAvailableSlots(tenant, fecha) };
    });
    app.post('/api/panel/reservations', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            hora: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
            customer_name: z.string().optional().nullable(),
            customer_phone: z.string().optional().nullable(),
            customer_dni: z.string().optional().nullable(),
            customer_address: z.string().optional().nullable(),
            servicio: z.string().optional().nullable(),
            promocion: z.string().optional().nullable(),
            personas: z.coerce.number().int().min(1).max(999).optional().nullable(),
            noches: z.coerce.number().int().min(1).max(90).optional().nullable(),
            fecha_salida: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
            payment_status: z.enum(['NO_REQUIERE', 'PENDIENTE_PAGO', 'COMPROBANTE_RECIBIDO', 'PAGADO']).optional(),
            payment_amount: z.coerce.number().min(0).optional().nullable(),
            payment_ref: z.string().optional().nullable(),
            motivo_consulta: z.string().optional().nullable(),
            extras: z
                .array(z.object({
                nombre: z.string().min(1),
                cantidad: z.coerce.number().int().min(1).max(100).default(1),
                precio: z.coerce.number().min(0),
            }))
                .optional(),
            notas: z.string().optional().nullable(),
            duracion_min: z.coerce.number().int().min(5).max(1440).optional().nullable(),
            status: z.enum(['PENDIENTE', 'CONFIRMADA', 'CANCELADA', 'COMPLETADA', 'NO_ASISTIO']).optional(),
            force: z.boolean().optional(),
            habitacion_unidad: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Datos de reserva inválidos (fecha AAAA-MM-DD, hora HH:MM)' });
        let customerId = null;
        if (parsed.data.customer_name?.trim() || parsed.data.customer_dni?.trim()) {
            const digits = (parsed.data.customer_phone ?? '').replace(/[^\d]/g, '');
            const waId = digits || (parsed.data.customer_dni ? `dni-${parsed.data.customer_dni.replace(/\D/g, '')}` : `manual-${Date.now()}`);
            const cust = saveCustomerFromPanel(tenant.id, {
                name: parsed.data.customer_name?.trim() || 'Paciente',
                phone: digits || null,
                dni_ruc: parsed.data.customer_dni?.trim() || null,
                address: parsed.data.customer_address?.trim() || null,
            });
            customerId = cust.id;
            void waId;
        }
        const res = createReservation(tenant, { ...parsed.data, customer_id: customerId, source: 'panel' });
        if (!res.ok)
            return reply.code(400).send({ ok: false, error: res.message, reason: res.reason });
        return res;
    });
    app.get('/api/panel/reservations/suggest-slots', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const q = (req.query ?? {});
        const cfg = getReservationSettings(tenant);
        const today = nowInZone(cfg.zona_horaria).date;
        let targetDate = today;
        if (q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date)) {
            targetDate = q.date;
        }
        else if (q.inDays !== undefined && q.inDays !== '') {
            const days = Math.max(0, Math.min(180, Math.round(Number(q.inDays) || 0)));
            targetDate = addDays(today, days);
        }
        const slots = listAvailableSlots(tenant, targetDate, { limit: 12 });
        const nearestDays = nextAvailableDays(tenant, targetDate, 3).map((d) => ({
            fecha: d.fecha,
            label: formatFechaHumana(d.fecha),
            slots: d.slots,
        }));
        const targetDateLabel = formatFechaHumana(targetDate);
        let recommendation = '';
        if (slots.length > 0) {
            recommendation = `El ${targetDateLabel} tienes ${slots.length} horario(s) libre(s): ${slots.slice(0, 5).map(formatHoraHumana).join(', ')}.`;
        }
        else if (nearestDays.length > 0) {
            const first = nearestDays[0];
            recommendation = `El ${targetDateLabel} no hay cupos libres (cerrado o completo). La fecha más cercana disponible es ${first.label} (${first.slots.slice(0, 4).map(formatHoraHumana).join(', ')}).`;
        }
        else {
            recommendation = `No hay horarios libres cercanos desde el ${targetDateLabel}.`;
        }
        return { targetDate, targetDateLabel, slots, nearestDays, recommendation };
    });
    app.post('/api/panel/reservations/plan-preview', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            horaPreferida: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
            frequency: z.enum(['dos_veces_mes', 'quincenal', 'mensual', 'semanal']),
            daysOfMonth: z.tuple([z.coerce.number().int().min(1).max(31), z.coerce.number().int().min(1).max(31)]).optional(),
            dayOfMonth: z.coerce.number().int().min(1).max(31).optional(),
            sessionsCount: z.coerce.number().int().min(1).max(24),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Parámetros de programación inválidos' });
        return { proposals: previewRecurringSchedule(tenant, parsed.data) };
    });
    app.post('/api/panel/reservations/plan-create', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            customer_name: z.string().min(3),
            customer_phone: z.string().optional().nullable(),
            customer_dni: z.string().regex(/^\d{8}$/, 'DNI debe tener 8 dígitos'),
            customer_address: z.string().optional().nullable(),
            servicio: z.string().min(2),
            notas: z.string().optional().nullable(),
            sendWhatsAppSummary: z.boolean().optional(),
            items: z.array(z.object({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), hora: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/) })).min(1),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Nombre y apellido, DNI (8 dígitos), servicio y citas válidas son requeridos' });
        return createRecurringReservations(tenant, parsed.data);
    });
    app.post('/api/panel/reservations/:id/remind', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const res = await sendReservationReminder(tenant, req.params.id);
        if (!res.ok)
            return reply.code(404).send(res);
        return res;
    });
    app.post('/api/panel/reservations/send-package', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            phone: z.string().min(6),
            promoName: z.string().optional(),
            roomTypeName: z.string().optional(),
            customerName: z.string().optional(),
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            noches: z.coerce.number().int().min(1).max(60).optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Teléfono WhatsApp válido requerido' });
        const digits = parsed.data.phone.replace(/[^\d]/g, '');
        if (digits.length < 7)
            return reply.code(400).send({ ok: false, error: 'Teléfono WhatsApp inválido' });
        const settings = getReservationSettings(tenant);
        const promo = findMatchingHotelPromotion(settings, parsed.data.promoName);
        let message;
        if (settings.tipo_reserva === 'barber_estetica') {
            const beautyService = findMatchingBeautyService(settings, parsed.data.roomTypeName ?? promo?.tipo_habitacion);
            message = formatBeautyPackageWhatsAppMessage(tenant, {
                settings,
                promo,
                service: beautyService,
                customerName: parsed.data.customerName,
                includePaymentAccounts: true,
            });
        }
        else if (settings.tipo_reserva === 'restaurante') {
            const dish = findMatchingRestaurantDish(settings, parsed.data.roomTypeName ?? promo?.tipo_habitacion);
            message = formatRestaurantPackageWhatsAppMessage(tenant, {
                settings,
                promo,
                dish,
                customerName: parsed.data.customerName,
                includePaymentAccounts: true,
            });
        }
        else {
            const roomType = findMatchingHotelRoomType(settings, parsed.data.roomTypeName ?? promo?.tipo_habitacion);
            message = formatHotelPackageWhatsAppMessage(tenant, {
                settings,
                promo,
                roomType,
                fecha: parsed.data.fecha,
                noches: parsed.data.noches,
                customerName: parsed.data.customerName,
                includePaymentAccounts: true,
            });
        }
        const waMeUrl = `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
        let sentViaWhatsApp = false;
        if (isWhatsAppLive() && tenant.openwa_session_id) {
            const sent = await sendTextWithFallback(tenant.openwa_session_id, `${digits}@c.us`, message, {
                phone: digits,
                wa_id: digits,
            });
            sentViaWhatsApp = sent.ok;
        }
        return { ok: true, sentViaWhatsApp, waMeUrl, message };
    });
    app.post('/api/panel/reservations/:id/confirm-payment', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            amount: z.coerce.number().min(0).optional(),
            payment_ref: z.string().optional(),
            notify_customer: z.boolean().optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Datos de pago inválidos' });
        const res = await confirmReservationPayment(tenant, req.params.id, {
            amount: parsed.data.amount,
            paymentRef: parsed.data.payment_ref,
            notifyCustomer: parsed.data.notify_customer,
        });
        if (!res.ok)
            return reply.code(404).send(res);
        return res;
    });
    app.post('/api/panel/reservations/:id/reject-payment', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({ note: z.string().optional() });
        const parsed = BodySchema.safeParse(req.body ?? {});
        const res = await rejectReservationPayment(tenant, req.params.id, parsed.success ? parsed.data.note : undefined);
        if (!res.ok)
            return reply.code(404).send(res);
        return res;
    });
    app.put('/api/panel/reservations/:id/extras', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            extras: z.array(z.object({
                nombre: z.string().min(1),
                cantidad: z.coerce.number().int().min(1).max(100).default(1),
                precio: z.coerce.number().min(0),
            })),
            recalculate_amount: z.boolean().optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Lista de extras inválida' });
        const updated = updateReservationExtras(tenant, req.params.id, parsed.data.extras, parsed.data.recalculate_amount !== false);
        if (!updated)
            return reply.code(404).send({ ok: false, error: 'Reserva no encontrada' });
        return { ok: true, reservation: updated };
    });
    app.get('/api/panel/reservations/:id/ticket', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const id = req.params.id;
        const reservation = getReservation(tenant.id, id);
        if (!reservation)
            return reply.code(404).send({ error: 'Reserva no encontrada' });
        const file = await renderReservationTicketPdf(tenant, id);
        if (!file || !fs.existsSync(file))
            return reply.code(500).send({ error: 'No se pudo generar el ticket PDF' });
        reply.header('Content-Type', 'application/pdf');
        reply.header('Content-Disposition', `inline; filename="${reservation.codigo}.pdf"`);
        return reply.send(fs.createReadStream(file));
    });
    app.post('/api/panel/reservations/:id/voucher', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const id = req.params.id;
        const reservation = getReservation(tenant.id, id);
        if (!reservation)
            return reply.code(404).send({ error: 'Reserva no encontrada' });
        const file = await extractUploadedFile(req);
        if (!file)
            return reply.code(400).send({ error: 'Falta el archivo del voucher (campo file)' });
        const ext = path.extname(file.filename || '.jpg').toLowerCase();
        if (!/\.(png|jpe?g|webp|pdf)$/.test(ext)) {
            return reply.code(400).send({ error: 'Formato inválido: sube JPG, PNG, WEBP o PDF' });
        }
        const buf = file.buffer;
        const refQuery = (req.query ?? {}).ref;
        const updated = attachReservationVoucher(tenant, id, buf, ext, refQuery ?? file.filename);
        createPanelNotification(tenant.id, 'pago', `Voucher adjunto en ${reservation.codigo}`, `Se adjuntó comprobante (${file.filename}) para la reserva ${reservation.codigo}.`);
        return { ok: true, reservation: updated };
    });
    app.get('/api/panel/reservations/:id/voucher', { preHandler: requireTenant }, async (req, reply) => {
        const reservation = getReservation(tenantIdOf(req), req.params.id);
        if (!reservation?.voucher_path || !fs.existsSync(reservation.voucher_path)) {
            return reply.code(404).send({ error: 'Voucher no disponible' });
        }
        const ext = path.extname(reservation.voucher_path).toLowerCase();
        const mime = ext === '.pdf'
            ? 'application/pdf'
            : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                    ? 'image/webp'
                    : 'image/jpeg';
        reply.header('Content-Type', mime);
        reply.header('Content-Disposition', `inline; filename="${reservation.codigo}-voucher${ext}"`);
        return reply.send(fs.createReadStream(reservation.voucher_path));
    });
    app.patch('/api/panel/reservations/:id', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            status: z.enum(['PENDIENTE', 'CONFIRMADA', 'CANCELADA', 'COMPLETADA', 'NO_ASISTIO']).optional(),
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            hora: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
            customer_name: z.string().optional().nullable(),
            customer_phone: z.string().optional().nullable(),
            servicio: z.string().optional().nullable(),
            promocion: z.string().optional().nullable(),
            personas: z.coerce.number().int().min(1).max(999).optional().nullable(),
            noches: z.coerce.number().int().min(1).max(90).optional().nullable(),
            fecha_salida: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
            payment_status: z.enum(['NO_REQUIERE', 'PENDIENTE_PAGO', 'COMPROBANTE_RECIBIDO', 'PAGADO']).optional(),
            payment_amount: z.coerce.number().min(0).optional().nullable(),
            payment_ref: z.string().optional().nullable(),
            motivo_consulta: z.string().optional().nullable(),
            extras: z
                .array(z.object({
                nombre: z.string().min(1),
                cantidad: z.coerce.number().int().min(1).max(100).default(1),
                precio: z.coerce.number().min(0),
            }))
                .optional(),
            notas: z.string().optional().nullable(),
            force: z.boolean().optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Actualización de reserva inválida' });
        const res = updateReservation(tenant, req.params.id, parsed.data);
        if (!res.ok) {
            return reply.code(res.reason === 'NO_ENCONTRADA' ? 404 : 400).send({ ok: false, error: res.message, reason: res.reason });
        }
        return res;
    });
    // ── Cartera / Banco de Clientes ──────────────────────────────────────────
    app.get('/api/panel/customers', { preHandler: requireTenant }, async (req) => {
        const q = req.query.q;
        return { items: listCustomers(tenantIdOf(req), { q }) };
    });
    app.post('/api/panel/customers', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            name: z.string().min(2),
            phone: z.string().optional().nullable(),
            dni_ruc: z.string().optional().nullable(),
            ruc: z.string().optional().nullable(),
            address: z.string().optional().nullable(),
            email: z.string().optional().nullable(),
            notes: z.string().optional().nullable(),
            alergias: z.string().optional().nullable(),
            antecedentes_medicos: z.string().optional().nullable(),
            fecha_nacimiento: z.string().optional().nullable(),
            grupo_sanguineo: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Nombre del cliente requerido' });
        return { ok: true, customer: saveCustomerFromPanel(tenantIdOf(req), parsed.data) };
    });
    app.patch('/api/panel/customers/:id', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            name: z.string().optional().nullable(),
            phone: z.string().optional().nullable(),
            dni_ruc: z.string().optional().nullable(),
            ruc: z.string().optional().nullable(),
            address: z.string().optional().nullable(),
            email: z.string().optional().nullable(),
            notes: z.string().optional().nullable(),
            alergias: z.string().optional().nullable(),
            antecedentes_medicos: z.string().optional().nullable(),
            fecha_nacimiento: z.string().optional().nullable(),
            grupo_sanguineo: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Datos inválidos' });
        const updated = updateCustomerFromPanel(tenantIdOf(req), req.params.id, parsed.data);
        if (!updated)
            return reply.code(404).send({ error: 'Cliente no encontrado' });
        return { ok: true, customer: updated };
    });
    app.delete('/api/panel/customers/:id', { preHandler: requireTenant }, async (req) => {
        deleteCustomer(tenantIdOf(req), req.params.id);
        return { ok: true };
    });
    // ── Historial Clínico / Médico por paciente ──────────────────────────────
    app.get('/api/panel/customers/:id/medical-history', { preHandler: requireTenant }, async (req, reply) => {
        const data = getCustomerClinicalHistory(tenantIdOf(req), req.params.id);
        if (!data)
            return reply.code(404).send({ error: 'Paciente no encontrado' });
        return data;
    });
    app.post('/api/panel/customers/:id/medical-records', { preHandler: requireTenant }, async (req, reply) => {
        const tenantId = tenantIdOf(req);
        const customerId = req.params.id;
        const BodySchema = z.object({
            reservation_id: z.string().optional().nullable(),
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            especialidad: z.string().optional().nullable(),
            motivo_consulta: z.string().optional().nullable(),
            antecedentes_alergias: z.string().optional().nullable(),
            diagnostico: z.string().optional().nullable(),
            tratamiento: z.string().optional().nullable(),
            receta_medica: z.string().optional().nullable(),
            indicaciones: z.string().optional().nullable(),
            proxima_cita: z.string().optional().nullable(),
            profesional: z.string().optional().nullable(),
            chart_data: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Datos de historia clínica inválidos' });
        const existing = getCustomerClinicalHistory(tenantId, customerId);
        if (!existing)
            return reply.code(404).send({ error: 'Paciente no encontrado' });
        const record = createMedicalRecord(tenantId, { ...parsed.data, customer_id: customerId });
        return { ok: true, record };
    });
    app.patch('/api/panel/medical-records/:recordId', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            especialidad: z.string().optional().nullable(),
            motivo_consulta: z.string().optional().nullable(),
            antecedentes_alergias: z.string().optional().nullable(),
            diagnostico: z.string().optional().nullable(),
            tratamiento: z.string().optional().nullable(),
            receta_medica: z.string().optional().nullable(),
            indicaciones: z.string().optional().nullable(),
            proxima_cita: z.string().optional().nullable(),
            profesional: z.string().optional().nullable(),
            chart_data: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Actualización de historia clínica inválida' });
        const record = updateMedicalRecord(tenantIdOf(req), req.params.recordId, parsed.data);
        if (!record)
            return reply.code(404).send({ error: 'Registro clínico no encontrado' });
        return { ok: true, record };
    });
    app.delete('/api/panel/medical-records/:recordId', { preHandler: requireTenant }, async (req, reply) => {
        const ok = deleteMedicalRecord(tenantIdOf(req), req.params.recordId);
        if (!ok)
            return reply.code(404).send({ error: 'Registro clínico no encontrado' });
        return { ok: true };
    });
    app.get('/api/panel/medical-records', { preHandler: requireTenant }, async (req) => {
        const q = req.query.q;
        return { items: listAllMedicalRecordsForTenant(tenantIdOf(req), q) };
    });
    // ── Programar control / próximas sesiones desde el historial clínico ─────
    app.post('/api/panel/medical-records/:recordId/follow-up', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ ok: false, error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            hora: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
            servicio: z.string().optional().nullable(),
            notas: z.string().optional().nullable(),
            receta_medica: z.string().optional().nullable(),
            indicaciones: z.string().optional().nullable(),
            notify: z.boolean().optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Fecha (AAAA-MM-DD) y hora (HH:MM) válidas son requeridas' });
        const recordId = req.params.recordId;
        const record = getDb()
            .prepare('SELECT * FROM medical_records WHERE tenant_id = ? AND id = ?')
            .get(tenant.id, recordId);
        if (!record)
            return reply.code(404).send({ ok: false, error: 'Registro clínico no encontrado' });
        const history = getCustomerClinicalHistory(tenant.id, record.customer_id);
        if (!history)
            return reply.code(404).send({ ok: false, error: 'Paciente no encontrado' });
        const patient = history.customer;
        const servicioLabel = parsed.data.servicio?.trim() || record.especialidad || 'Control médico';
        const created = createReservation(tenant, {
            fecha: parsed.data.fecha,
            hora: parsed.data.hora,
            customer_name: patient.name,
            customer_phone: patient.phone ?? patient.wa_id,
            customer_dni: patient.dni_ruc,
            customer_address: patient.address,
            customer_id: patient.id,
            servicio: servicioLabel,
            motivo_consulta: record.diagnostico ?? record.motivo_consulta ?? 'Control / revisión',
            notas: parsed.data.notas?.trim() || `Control de ${record.especialidad ?? 'consulta'} del ${record.fecha}`,
            source: 'panel',
            status: 'CONFIRMADA',
        });
        if (!created.ok || !created.reservation) {
            return reply.code(400).send({ ok: false, error: created.message ?? 'No se pudo agendar el control' });
        }
        const r = created.reservation;
        const recetaText = parsed.data.receta_medica?.trim() || record.receta_medica?.trim() || record.tratamiento?.trim() || '';
        const indicacionesText = parsed.data.indicaciones?.trim() || record.indicaciones?.trim() || '';
        const updated = updateMedicalRecord(tenant.id, record.id, {
            proxima_cita: parsed.data.fecha,
            ...(parsed.data.receta_medica !== undefined ? { receta_medica: parsed.data.receta_medica?.trim() || null } : {}),
            ...(parsed.data.indicaciones !== undefined ? { indicaciones: parsed.data.indicaciones?.trim() || null } : {}),
        });
        const msgLines = [
            `Hola ${patient.name ?? 'paciente'}, te escribimos de *${tenant.name}*.`,
            `Tu próxima cita de control (${servicioLabel}) quedó programada para el *${formatFechaHumana(parsed.data.fecha)}* a las *${formatHoraHumana(parsed.data.hora)}* (código *${r.codigo}*).`,
            recetaText ? `\n*Medicina / Receta indicada:*\n${recetaText}` : '',
            indicacionesText ? `\n*Indicaciones:*\n${indicacionesText}` : '',
            '\n¡Te esperamos!',
        ].filter(Boolean);
        const whatsappMessage = msgLines.join('\n');
        let whatsappSent = false;
        const digits = (patient.phone ?? patient.wa_id ?? '').replace(/\D/g, '');
        const waMeUrl = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(whatsappMessage)}` : null;
        if (parsed.data.notify !== false && isWhatsAppLive() && digits && tenant.openwa_session_id) {
            const res = await sendTextWithFallback(tenant.openwa_session_id, `${digits}@c.us`, whatsappMessage, { phone: digits, wa_id: digits }).catch(() => null);
            whatsappSent = Boolean(res?.ok);
        }
        return { ok: true, reservation: r, record: updated, whatsappSent, whatsappMessage, waMeUrl };
    });
    app.post('/api/panel/medical-treatments/:treatmentId/schedule', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ ok: false, error: 'Tenant no encontrado' });
        const BodySchema = z.object({
            startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            horaPreferida: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
            frequency: z.enum(['dos_veces_mes', 'quincenal', 'mensual', 'semanal']),
            daysOfMonth: z.tuple([z.coerce.number().int().min(1).max(31), z.coerce.number().int().min(1).max(31)]).optional(),
            sesiones: z.coerce.number().int().min(1).max(24).optional(),
            notify: z.boolean().optional(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ ok: false, error: 'Fecha, hora y frecuencia válidas son requeridas' });
        const treatment = getTreatment(tenant.id, req.params.treatmentId);
        if (!treatment)
            return reply.code(404).send({ ok: false, error: 'Plan de tratamiento no encontrado' });
        const history = getCustomerClinicalHistory(tenant.id, treatment.customer_id);
        if (!history)
            return reply.code(404).send({ ok: false, error: 'Paciente no encontrado' });
        const patient = history.customer;
        const dni = (patient.dni_ruc ?? '').replace(/\D/g, '');
        if (!/^\d{8}$/.test(dni)) {
            return reply.code(400).send({ ok: false, error: 'El paciente necesita DNI de 8 dígitos para programar las sesiones' });
        }
        const remaining = Math.max(1, Number(treatment.sesiones_totales) - Number(treatment.sesiones_realizadas));
        const sessionsCount = Math.max(1, Math.min(24, parsed.data.sesiones ?? remaining));
        const proposals = previewRecurringSchedule(tenant, {
            startDate: parsed.data.startDate,
            horaPreferida: parsed.data.horaPreferida,
            frequency: parsed.data.frequency,
            daysOfMonth: parsed.data.daysOfMonth,
            sessionsCount,
        });
        const items = proposals.filter((p) => p.status !== 'sin_cupo').map((p) => ({ fecha: p.fecha, hora: p.hora }));
        if (items.length === 0)
            return reply.code(400).send({ ok: false, error: 'No hay cupos libres para esas fechas' });
        const created = await createRecurringReservations(tenant, {
            customer_name: patient.name ?? 'Paciente',
            customer_phone: patient.phone ?? patient.wa_id,
            customer_dni: dni,
            customer_address: patient.address,
            servicio: treatment.nombre,
            notas: `Plan de tratamiento: ${treatment.nombre}${treatment.plan_detalle ? ` — ${treatment.plan_detalle}` : ''}`,
            items,
            sendWhatsAppSummary: parsed.data.notify !== false && isWhatsAppLive(),
        });
        return {
            ok: created.ok,
            created: created.created.length,
            errors: created.errors,
            proposals,
            summarySent: created.summarySent,
        };
    });
    // ── Adjuntos de Historial Clínico ────────────────────────────────────────
    app.post('/api/panel/medical-records/:recordId/attachments', { preHandler: requireTenant }, async (req, reply) => {
        const tenantId = tenantIdOf(req);
        const recordId = req.params.recordId;
        const data = await req.file();
        if (!data)
            return reply.code(400).send({ error: 'No se recibió archivo' });
        const buffer = await data.toBuffer();
        const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'image/tiff'];
        if (!allowedMimes.includes(data.mimetype)) {
            return reply.code(400).send({ error: 'Tipo de archivo no permitido (jpg, png, webp, pdf, tiff)' });
        }
        if (buffer.length > 10 * 1024 * 1024) {
            return reply.code(400).send({ error: 'Archivo demasiado grande (máx 10MB)' });
        }
        // Verificar que el registro existe y pertenece al tenant
        const record = findMedicalRecordByReservation(tenantId, recordId) ||
            getDb().prepare('SELECT * FROM medical_records WHERE tenant_id = ? AND id = ?').get(tenantId, recordId);
        if (!record)
            return reply.code(404).send({ error: 'Registro clínico no encontrado' });
        // En Fastify multipart, los fields están en req.body
        const body = req.body;
        const attachment = addMedicalRecordAttachment(tenantId, {
            medical_record_id: recordId,
            customer_id: record.customer_id,
            filename: data.filename,
            mime_type: data.mimetype,
            size_bytes: buffer.length,
            buffer,
            description: body?.description?.trim() || null,
        });
        return { ok: true, attachment };
    });
    app.get('/api/panel/medical-records/:recordId/attachments', { preHandler: requireTenant }, async (req) => {
        const tenantId = tenantIdOf(req);
        const recordId = req.params.recordId;
        const attachments = listMedicalRecordAttachments(tenantId, recordId);
        return { items: attachments };
    });
    app.get('/api/panel/medical-attachments/:attachmentId', { preHandler: requireTenant }, async (req, reply) => {
        const tenantId = tenantIdOf(req);
        const attachmentId = req.params.attachmentId;
        const filePath = getMedicalRecordAttachmentPath(tenantId, attachmentId);
        if (!filePath)
            return reply.code(404).send({ error: 'Adjunto no encontrado' });
        const stat = fs.statSync(filePath);
        const attachment = getDb()
            .prepare('SELECT * FROM medical_record_attachments WHERE tenant_id = ? AND id = ?')
            .get(tenantId, attachmentId);
        if (!attachment)
            return reply.code(404).send({ error: 'Adjunto no encontrado' });
        reply.header('Content-Type', attachment.mime_type);
        reply.header('Content-Length', String(stat.size));
        reply.header('Content-Disposition', `inline; filename="${attachment.filename}"`);
        return reply.send(fs.createReadStream(filePath));
    });
    app.delete('/api/panel/medical-attachments/:attachmentId', { preHandler: requireTenant }, async (req, reply) => {
        const tenantId = tenantIdOf(req);
        const attachmentId = req.params.attachmentId;
        const ok = deleteMedicalRecordAttachment(tenantId, attachmentId);
        if (!ok)
            return reply.code(404).send({ error: 'Adjunto no encontrado' });
        return { ok: true };
    });
    // ── Planes de Tratamiento ────────────────────────────────────────────────
    app.get('/api/panel/medical-treatments', { preHandler: requireTenant }, async (req) => {
        const q = req.query.q;
        return { items: listAllTreatmentsForTenant(tenantIdOf(req), q) };
    });
    app.post('/api/panel/customers/:id/medical-treatments', { preHandler: requireTenant }, async (req, reply) => {
        const tenantId = tenantIdOf(req);
        const customerId = req.params.id;
        const BodySchema = z.object({
            nombre: z.string().min(1),
            especialidad: z.string().optional().nullable(),
            profesional: z.string().optional().nullable(),
            diagnostico_base: z.string().optional().nullable(),
            plan_detalle: z.string().optional().nullable(),
            sesiones_totales: z.number().int().min(1).optional(),
            sesiones_realizadas: z.number().int().min(0).optional(),
            costo_total: z.number().min(0).optional(),
            monto_abonado: z.number().min(0).optional(),
            estado: z.enum(['EN_CURSO', 'COMPLETADO', 'PAUSADO', 'CANCELADO']).optional(),
            fecha_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            fecha_fin_estimada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
            notas: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Datos del plan de tratamiento inválidos' });
        const existing = getCustomerClinicalHistory(tenantId, customerId);
        if (!existing)
            return reply.code(404).send({ error: 'Paciente no encontrado' });
        const treatment = createTreatment(tenantId, customerId, parsed.data);
        return { ok: true, treatment };
    });
    app.patch('/api/panel/medical-treatments/:treatmentId', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            nombre: z.string().min(1).optional(),
            especialidad: z.string().optional().nullable(),
            profesional: z.string().optional().nullable(),
            diagnostico_base: z.string().optional().nullable(),
            plan_detalle: z.string().optional().nullable(),
            sesiones_totales: z.number().int().min(1).optional(),
            sesiones_realizadas: z.number().int().min(0).optional(),
            costo_total: z.number().min(0).optional(),
            monto_abonado: z.number().min(0).optional(),
            estado: z.enum(['EN_CURSO', 'COMPLETADO', 'PAUSADO', 'CANCELADO']).optional(),
            fecha_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            fecha_fin_estimada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
            notas: z.string().optional().nullable(),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Actualización del plan de tratamiento inválida' });
        const treatment = updateTreatment(tenantIdOf(req), req.params.treatmentId, parsed.data);
        if (!treatment)
            return reply.code(404).send({ error: 'Plan de tratamiento no encontrado' });
        return { ok: true, treatment };
    });
    app.post('/api/panel/medical-treatments/:treatmentId/session', { preHandler: requireTenant }, async (req, reply) => {
        const treatment = advanceTreatmentSession(tenantIdOf(req), req.params.treatmentId);
        if (!treatment)
            return reply.code(404).send({ error: 'Plan de tratamiento no encontrado' });
        return { ok: true, treatment };
    });
    app.post('/api/panel/medical-treatments/:treatmentId/payment', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({ amount: z.number().min(0.01) });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Monto de abono inválido' });
        const treatment = addTreatmentPayment(tenantIdOf(req), req.params.treatmentId, parsed.data.amount);
        if (!treatment)
            return reply.code(404).send({ error: 'Plan de tratamiento no encontrado' });
        return { ok: true, treatment };
    });
    app.delete('/api/panel/medical-treatments/:treatmentId', { preHandler: requireTenant }, async (req, reply) => {
        const ok = deleteTreatment(tenantIdOf(req), req.params.treatmentId);
        if (!ok)
            return reply.code(404).send({ error: 'Plan de tratamiento no encontrado' });
        return { ok: true };
    });
    // ── Backup y Restauración de la Empresa ──────────────────────────────────
    app.get('/api/panel/backup', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const { filename, buffer } = await buildTenantBackupZip(tenant);
        reply.header('Content-Type', 'application/zip');
        reply.header('Content-Disposition', `attachment; filename="${filename}"`);
        return reply.send(buffer);
    });
    app.post('/api/panel/backup/restore', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        try {
            const uploaded = await extractUploadedFile(req);
            if (!uploaded)
                return reply.code(400).send({ error: 'Falta el archivo de backup (.zip o .json)' });
            return restoreTenantBackup(tenant, uploaded.buffer);
        }
        catch (err) {
            return reply.code(400).send({ ok: false, error: err.message });
        }
    });
    // ── Copias de seguridad guardadas en el servidor (solo de esta empresa) ──
    app.get('/api/panel/backups', { preHandler: requireTenant }, async (req) => {
        const tenant = getTenant(tenantIdOf(req));
        return {
            counts: tenant ? getTenantBackupSummary(tenant.id) : null,
            items: tenant ? listSavedBackupsForTenant(tenant.slug) : [],
        };
    });
    app.post('/api/panel/backups', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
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
    app.get('/api/panel/backups/:filename/download', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const { filename } = req.params;
        const filePath = resolveSavedBackupPathForTenant(tenant.slug, filename);
        if (!filePath)
            return reply.code(404).send({ error: 'Backup no encontrado' });
        reply.header('Content-Type', 'application/zip');
        reply.header('Content-Disposition', `attachment; filename="${filename}"`);
        return reply.send(fs.createReadStream(filePath));
    });
    app.delete('/api/panel/backups/:filename', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Tenant no encontrado' });
        const { filename } = req.params;
        if (!resolveSavedBackupPathForTenant(tenant.slug, filename)) {
            return reply.code(404).send({ error: 'Backup no encontrado' });
        }
        return { ok: deleteSavedBackup(filename) };
    });
    // ── Notificaciones del sistema (reservas, pedidos, asesores) ─────────────
    app.get('/api/panel/notifications', { preHandler: requireTenant }, async (req) => {
        const tenantId = tenantIdOf(req);
        return {
            unread: countUnreadNotifications(tenantId),
            items: listPanelNotifications(tenantId),
            pending_vouchers: listPendingVerificationProformas(tenantId),
            pending_reservation_vouchers: listPendingVerificationReservations(tenantId),
        };
    });
    app.post('/api/panel/notifications/read', { preHandler: requireTenant }, async (req) => {
        markAllNotificationsRead(tenantIdOf(req));
        return { ok: true };
    });
    // ── Productos solicitados por clientes (demanda sin stock) ───────────────
    app.get('/api/panel/demand', { preHandler: requireTenant }, async (req) => {
        const tenantId = tenantIdOf(req);
        const status = req.query.status || 'abiertos';
        return {
            items: listProductDemand(tenantId, { status }),
            pending: countPendingDemand(tenantId),
        };
    });
    app.patch('/api/panel/demand', { preHandler: requireTenant }, async (req, reply) => {
        const BodySchema = z.object({
            label_key: z.string().min(1),
            status: z.enum(['pendiente', 'por_comprar', 'guardado', 'descartado']),
        });
        const parsed = BodySchema.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: 'Datos de demanda inválidos' });
        setProductDemandStatus(tenantIdOf(req), parsed.data.label_key, parsed.data.status);
        return { ok: true };
    });
    // ── Reportes y métricas por empresa (Ventas, Reservas, Mixto y Salud) ───
    app.get('/api/panel/reports', { preHandler: requireTenant }, async (req, reply) => {
        const tenant = getTenant(tenantIdOf(req));
        if (!tenant)
            return reply.code(404).send({ error: 'Empresa no encontrada' });
        const tenantId = tenant.id;
        const db = getDb();
        const rawDays = String(req.query.days || '30');
        const isAll = rawDays === 'all';
        const days = isAll ? 3650 : Math.min(365, Math.max(1, Number(rawDays) || 30));
        const now = new Date();
        const fromDate = isAll ? '2020-01-01' : new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
        const fromIso = `${fromDate}T00:00:00.000Z`;
        const toDate = now.toISOString().slice(0, 10);
        const mode = getBusinessMode(tenant);
        const vertical = tenant.business_profile?.reservas?.tipo_reserva ?? (mode === 'ventas' ? 'ventas' : 'general');
        const currency = tenant.currency_symbol || 'S/';
        const num = (v) => Number(v ?? 0) || 0;
        // Overview general (WhatsApp, cartera e IA)
        const customersTotal = num(db.prepare('SELECT COUNT(*) AS c FROM customers WHERE tenant_id = ?').get(tenantId)?.c);
        const customersNewPeriod = num(db
            .prepare('SELECT COUNT(*) AS c FROM customers WHERE tenant_id = ? AND created_at >= ?')
            .get(tenantId, fromIso)?.c);
        const conversationsTotal = num(db.prepare('SELECT COUNT(*) AS c FROM conversations WHERE tenant_id = ?').get(tenantId)?.c);
        const conversationsPeriod = num(db
            .prepare('SELECT COUNT(*) AS c FROM conversations WHERE tenant_id = ? AND created_at >= ?')
            .get(tenantId, fromIso)?.c);
        const msgRow = db
            .prepare(`SELECT
           SUM(CASE WHEN direction = 'in' THEN 1 ELSE 0 END) AS msg_in,
           SUM(CASE WHEN direction = 'out' THEN 1 ELSE 0 END) AS msg_out
         FROM messages WHERE tenant_id = ? AND created_at >= ?`)
            .get(tenantId, fromIso);
        const aiRow = db
            .prepare(`SELECT COALESCE(SUM(requests), 0) AS reqs,
                COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS toks
         FROM ai_usage WHERE tenant_id = ? AND day >= ?`)
            .get(tenantId, fromDate);
        // Ventas / Proformas
        const profRows = db
            .prepare(`SELECT id, numero, customer_id, customer_name, customer_phone, items, total, status, payment_status, created_at
         FROM proformas WHERE tenant_id = ? AND created_at >= ? ORDER BY created_at DESC`)
            .all(tenantId, fromIso);
        let proformasAccepted = 0;
        let proformasPending = 0;
        let proformasRejected = 0;
        let revenueConfirmed = 0;
        let revenueQuoted = 0;
        const prodAgg = new Map();
        const custAgg = new Map();
        const salesDaily = new Map();
        for (const p of profRows) {
            const total = num(p.total);
            revenueQuoted += total;
            const isConfirmed = p.status === 'ACEPTADA' ||
                p.status === 'CERRADA' ||
                p.payment_status === 'PAGADO' ||
                p.payment_status === 'CONFIRMADO';
            if (isConfirmed) {
                proformasAccepted += 1;
                revenueConfirmed += total;
            }
            else if (p.status === 'RECHAZADA') {
                proformasRejected += 1;
            }
            else {
                proformasPending += 1;
            }
            const dayKey = String(p.created_at || '').slice(0, 10);
            if (dayKey) {
                const cur = salesDaily.get(dayKey) ?? { count: 0, amount: 0 };
                cur.count += 1;
                cur.amount += total;
                salesDaily.set(dayKey, cur);
            }
            const custKey = p.customer_id || p.customer_phone || p.customer_name || '';
            if (custKey) {
                const prev = custAgg.get(custKey) ?? {
                    key: custKey,
                    name: p.customer_name || p.customer_phone || 'Cliente',
                    phone: p.customer_phone || '',
                    count: 0,
                    amount: 0,
                };
                prev.count += 1;
                prev.amount += total;
                custAgg.set(custKey, prev);
            }
            try {
                const items = JSON.parse(p.items || '[]');
                if (Array.isArray(items)) {
                    for (const it of items) {
                        const label = String(it.nombre || it.sku || 'Producto').trim();
                        if (!label)
                            continue;
                        const qty = Math.max(0, num(it.cantidad || 1));
                        const amt = num(it.subtotal ?? qty * num(it.precio_unitario));
                        const prev = prodAgg.get(label) ?? { label, qty: 0, amount: 0 };
                        prev.qty += qty;
                        prev.amount += amt;
                        prodAgg.set(label, prev);
                    }
                }
            }
            catch {
                /* ignorar item malformado */
            }
        }
        const catStats = db
            .prepare(`SELECT COUNT(*) AS total,
                SUM(CASE WHEN stock IS NOT NULL AND stock <= 0 THEN 1 ELSE 0 END) AS out_of_stock,
                SUM(CASE WHEN stock IS NOT NULL AND stock > 0 AND stock <= 5 THEN 1 ELSE 0 END) AS low_stock
         FROM catalog_cache WHERE tenant_id = ?`)
            .get(tenantId);
        // Reservas / Citas / Mesas / Habitaciones
        const resRows = db
            .prepare(`SELECT id, codigo, customer_id, customer_name, customer_phone, servicio, habitacion_unidad,
                fecha, status, payment_status, payment_amount
         FROM reservations WHERE tenant_id = ? AND fecha >= ? ORDER BY fecha DESC`)
            .all(tenantId, fromDate);
        let resConfirmed = 0;
        let resCompleted = 0;
        let resPending = 0;
        let resCancelled = 0;
        let resNoShow = 0;
        let resRevenueEstimated = 0;
        let resRevenuePaid = 0;
        const svcAgg = new Map();
        const resDaily = new Map();
        for (const r of resRows) {
            const amt = num(r.payment_amount);
            if (r.status !== 'CANCELADA')
                resRevenueEstimated += amt;
            if (r.payment_status === 'PAGADO')
                resRevenuePaid += amt;
            if (r.status === 'CONFIRMADA')
                resConfirmed += 1;
            else if (r.status === 'COMPLETADA')
                resCompleted += 1;
            else if (r.status === 'CANCELADA')
                resCancelled += 1;
            else if (r.status === 'NO_ASISTIO')
                resNoShow += 1;
            else
                resPending += 1;
            const dayKey = String(r.fecha || '').slice(0, 10);
            if (dayKey) {
                const cur = resDaily.get(dayKey) ?? { count: 0, amount: 0 };
                cur.count += 1;
                cur.amount += amt;
                resDaily.set(dayKey, cur);
            }
            const svcLabel = String(r.servicio || r.habitacion_unidad || 'General').trim();
            const prevSvc = svcAgg.get(svcLabel) ?? { label: svcLabel, count: 0, amount: 0 };
            prevSvc.count += 1;
            prevSvc.amount += amt;
            svcAgg.set(svcLabel, prevSvc);
            const custKey = r.customer_id || r.customer_phone || r.customer_name || '';
            if (custKey) {
                const prev = custAgg.get(custKey) ?? {
                    key: custKey,
                    name: r.customer_name || r.customer_phone || 'Cliente',
                    phone: r.customer_phone || '',
                    count: 0,
                    amount: 0,
                };
                prev.count += 1;
                prev.amount += amt;
                custAgg.set(custKey, prev);
            }
        }
        // Salud / Historiales médicos
        const medRecordsPeriod = num(db
            .prepare('SELECT COUNT(*) AS c FROM medical_records WHERE tenant_id = ? AND fecha >= ?')
            .get(tenantId, fromDate)?.c);
        const treatRow = db
            .prepare(`SELECT
           SUM(CASE WHEN estado = 'EN_CURSO' THEN 1 ELSE 0 END) AS active_count,
           SUM(CASE WHEN estado = 'COMPLETADO' THEN 1 ELSE 0 END) AS completed_count,
           COALESCE(SUM(costo_total), 0) AS total_billed,
           COALESCE(SUM(monto_abonado), 0) AS total_paid
         FROM medical_treatments WHERE tenant_id = ?`)
            .get(tenantId);
        // Serie de los últimos 14 días (siempre ordenada cronológicamente)
        const buildSeries = (map) => {
            const out = [];
            for (let i = 13; i >= 0; i--) {
                const d = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
                const v = map.get(d) ?? { count: 0, amount: 0 };
                out.push({ date: d, count: v.count, amount: Math.round(v.amount * 100) / 100 });
            }
            return out;
        };
        const resTotal = resRows.length;
        const attendedBase = resCompleted + resConfirmed + resNoShow;
        const attendanceRate = attendedBase > 0 ? Math.round(((resCompleted + resConfirmed) / attendedBase) * 100) : 0;
        const conversionRate = profRows.length > 0 ? Math.round((proformasAccepted / profRows.length) * 100) : 0;
        return {
            period: { days: isAll ? 'all' : days, from: fromDate, to: toDate },
            mode,
            vertical,
            currency,
            overview: {
                customersTotal,
                customersNewPeriod,
                conversationsTotal,
                conversationsPeriod,
                messagesInPeriod: num(msgRow?.msg_in),
                messagesOutPeriod: num(msgRow?.msg_out),
                aiRequestsPeriod: num(aiRow?.reqs),
                aiTokensPeriod: num(aiRow?.toks),
            },
            sales: {
                proformasCount: profRows.length,
                proformasAccepted,
                proformasPending,
                proformasRejected,
                revenueConfirmed: Math.round(revenueConfirmed * 100) / 100,
                revenueQuoted: Math.round(revenueQuoted * 100) / 100,
                conversionRate,
                catalogCount: num(catStats?.total),
                lowStockCount: num(catStats?.low_stock),
                outOfStockCount: num(catStats?.out_of_stock),
                pendingDemandCount: countPendingDemand(tenantId),
                topProducts: Array.from(prodAgg.values())
                    .sort((a, b) => b.amount - a.amount || b.qty - a.qty)
                    .slice(0, 8),
                dailySeries: buildSeries(salesDaily),
            },
            reservations: {
                total: resTotal,
                confirmed: resConfirmed,
                completed: resCompleted,
                pending: resPending,
                cancelled: resCancelled,
                noShow: resNoShow,
                attendanceRate,
                revenueEstimated: Math.round(resRevenueEstimated * 100) / 100,
                revenuePaid: Math.round(resRevenuePaid * 100) / 100,
                topServices: Array.from(svcAgg.values())
                    .sort((a, b) => b.count - a.count || b.amount - a.amount)
                    .slice(0, 8),
                dailySeries: buildSeries(resDaily),
                medical: {
                    recordsPeriod: medRecordsPeriod,
                    activeTreatments: num(treatRow?.active_count),
                    completedTreatments: num(treatRow?.completed_count),
                    treatmentTotalBilled: Math.round(num(treatRow?.total_billed) * 100) / 100,
                    treatmentTotalPaid: Math.round(num(treatRow?.total_paid) * 100) / 100,
                },
            },
            topCustomers: Array.from(custAgg.values())
                .sort((a, b) => b.amount - a.amount || b.count - a.count)
                .slice(0, 6),
        };
    });
}
