import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const tmpDir = process.env.DATA_DIR!;

import { getDb } from '../src/db/connection.js';
import { closeDatabase } from '../src/db/index.js';
import { runSchema } from '../src/db/schema.js';
import { encryptJson, decryptJson } from '../src/lib/crypto.js';
import { assertDataSourceAllowed, mergePreservedSecrets } from '../src/adapters/datasource/index.js';
import { DataSourceError } from '../src/adapters/datasource/types.js';
import { autoDetectMapping, detectColumnTypes, suggestPriceVisibility, BASE_PLAN_MAX_COLUMNS, countConfiguredColumns } from '../src/adapters/datasource/mapping.js';
import { createTenant, getTenant, updateTenant, deleteTenant, suggestTenantLoginEmail, verifyTenantPassword } from '../src/services/tenants.service.js';
import { checkLicenseBySession, invalidateLicenseCache } from '../src/guards/license.js';
import { syncCatalog, toPublicItem, pickSellingPrice, upsertManualCatalogItem, getCatalogItem, setCatalogItemStock, listCatalog } from '../src/services/catalog.service.js';
import { verifyWebhookAuth, normalizeOpenWaEvents, extractOpenWaSessionStatusEvents } from '../src/routes/webhook.routes.js';
import {
  saveAiSettings,
  getPublicAiSettings,
  saveTenantAiConfig,
  getPublicTenantAiConfig,
  resolveAiForTenant,
  chat,
  resetTenantProviderHealth,
  stripAiThinking,
} from '../src/services/ai.service.js';
import {
  listReservations,
  getReservationSettings,
  confirmReservationPayment,
  attachReservationVoucher,
  renderReservationTicketPdf,
  createReservation,
  nowInZone,
  previewRecurringSchedule,
  createRecurringReservations,
  sendReservationReminder,
  runAppointmentReminderSweep,
  formatHotelPackageWhatsAppMessage,
  formatBeautyOfferForAi,
  formatBeautyPackageWhatsAppMessage,
  getOnboardingPreset,
  resolveReservationVertical,
  estimateReservationAmount,
  listPendingVerificationReservations,
  updateReservationExtras,
  rejectReservationPayment,
  parseReservationExtras,
} from '../src/services/reservation.service.js';
import { observeWhatsAppSessionState, resetWhatsAppMonitorState } from '../src/services/whatsapp-monitor.service.js';
import { createMedicalRecord, getCustomerClinicalHistory, listAllMedicalRecordsForTenant } from '../src/services/medical.service.js';
import {
  exportTenantBackup,
  restoreTenantBackup,
  createPlatformSqliteBackupFile,
  buildPlatformBackupZip,
  buildTenantBackupZip,
  restorePlatformSqliteBackupBuffer,
  clearTenantOperationalData,
} from '../src/services/backup.service.js';
import { mockTransport, runWithTransport } from '../src/services/whatsapp.service.js';
import { listCustomers, saveCustomerFromPanel } from '../src/services/customers.service.js';
import { listPanelNotifications } from '../src/services/notify.service.js';
import { renderCatalogHtml, renderProformaHtml } from '../src/adapters/pdf/template.js';
import { renderCatalogPdf } from '../src/services/proforma.service.js';
import {
  getEffectiveSuperAdminEmail,
  saveSuperAdminCredentials,
  verifySuperAdminLogin,
} from '../src/services/superadmin-auth.service.js';
import { listProductDemand, setProductDemandStatus, countPendingDemand } from '../src/services/demand.service.js';
import { simulateInboundTurn, resetAiExhaustedWarningsForTest, deliverAdminPaymentDecisionToCustomer, businessSystemPrompt } from '../src/services/conversation.service.js';
import { listProformas, updateProformaStatus, getProforma, listPendingVerificationProformas } from '../src/services/proforma.service.js';
import { generateSampleCatalog } from '../src/db/sample-catalog.js';

describe('Plataforma Multi-Tenant Fase 1', () => {
  beforeAll(() => {
    getDb();
  });

  afterAll(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('cifra data_source_config con AES-256-GCM y preserva password enmascarada', () => {
    const original = { type: 'mysql', host: '127.0.0.1', user: 'bot', password: 'super-secret-password', database: 'erp', table: 'productos', mapping: { precios: {}, atributos: {} } };
    const enc = encryptJson(original);
    expect(enc.startsWith('enc1:')).toBe(true);
    expect(enc).not.toContain('super-secret-password');
    expect(decryptJson<typeof original>(enc).password).toBe('super-secret-password');

    const merged = mergePreservedSecrets({ ...original, password: '***', host: '10.0.0.5' }, enc) as typeof original;
    expect(merged.password).toBe('super-secret-password');
    expect(merged.host).toBe('10.0.0.5');
  });

  it('bloquea PostgreSQL y Firebase para Plan BASE y los permite en Plan PREMIUM', () => {
    expect(() => assertDataSourceAllowed('mysql', 'BASE')).not.toThrow();
    expect(() => assertDataSourceAllowed('excel', 'BASE')).not.toThrow();
    expect(() => assertDataSourceAllowed('access', 'BASE')).not.toThrow();
    expect(() => assertDataSourceAllowed('postgresql', 'BASE')).toThrow(DataSourceError);
    expect(() => assertDataSourceAllowed('firebase', 'BASE')).toThrow(DataSourceError);
    expect(() => assertDataSourceAllowed('postgresql', 'PREMIUM')).not.toThrow();
    expect(() => assertDataSourceAllowed('firebase', 'PREMIUM')).not.toThrow();
  });

  it('autodetecta solo precio de venta (ignora P_DIST) y filtra claves internas si existen', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'P_DIST', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    expect(Object.keys(mapping.precios)).toEqual(['venta']);
    const visibility = suggestPriceVisibility(['venta', 'dist']);

    expect(visibility.venta).toBe('public');
    expect(visibility.dist).toBe('internal');

    const { tenant } = createTenant({
      name: 'Tienda Test',
      slug: 'tienda-test',
      openwa_session_id: 'wa-tienda-test',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });

    const sync = await syncCatalog(tenant);
    expect(sync.ok).toBe(true);
    expect(sync.items).toBeGreaterThan(10);

    const rawItem = {
      sku: 'PAN-SAM-A15',
      nombre: 'Pantalla Samsung A15',
      categoria: 'Pantallas',
      stock: 24,
      precios: { venta: 60.0, dist: 40.42 },
      atributos: { marca: 'Samsung' },
    };
    const pub = toPublicItem(tenant.id, rawItem);
    expect(pub.precios.venta).toBe(60.0);
    expect(pub.precios.dist).toBeUndefined();

    const picked = pickSellingPrice(tenant.id, rawItem);
    expect(picked).toEqual({ key: 'venta', value: 60.0 });
  });

  it('guard de licencia en tiempo real marca VENCIDO y bloquea SUSPENDIDO', () => {
    const yesterday = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

    const { tenant: tVencido } = createTenant({
      name: 'Empresa Vencida',
      slug: 'empresa-vencida',
      openwa_session_id: 'wa-vencida',
      status: 'ACTIVO',
      valid_until: yesterday,
    });
    invalidateLicenseCache(tVencido.id);
    const checkExpired = checkLicenseBySession('wa-vencida');
    expect(checkExpired.ok).toBe(false);
    expect(checkExpired.reason).toBe('VENCIDO');
    expect(getTenant(tVencido.id)?.status).toBe('VENCIDO');

    const { tenant: tActiva } = createTenant({
      name: 'Empresa Activa',
      slug: 'empresa-activa',
      openwa_session_id: 'wa-activa',
      status: 'ACTIVO',
      valid_until: tomorrow,
    });
    invalidateLicenseCache(tActiva.id);
    expect(checkLicenseBySession('wa-activa').ok).toBe(true);

    updateTenant(tActiva.id, { status: 'SUSPENDIDO' });
    invalidateLicenseCache(tActiva.id);
    const checkSuspended = checkLicenseBySession('wa-activa');
    expect(checkSuspended.ok).toBe(false);
    expect(checkSuspended.reason).toBe('SUSPENDIDO');
  });

  it('migra esquema antiguo sin columna openwa_uuid sin lanzar SqliteError', () => {
    const legacyDb = getDb();
    // Verificar que runSchema es idempotente sobre la BD actual
    const features = runSchema(legacyDb);
    expect(typeof features.fts5).toBe('boolean');
  });

  it('valida autenticación de webhook OpenWA por secreto y firma HMAC-SHA256', () => {
    const secret = 'test-webhook-secret-16-chars';
    const body = JSON.stringify({ event: 'message.received', sessionId: 'abc' });
    const sig = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');

    expect(verifyWebhookAuth({ 'x-webhook-secret': secret }, undefined, body, secret)).toBe(true);
    expect(verifyWebhookAuth({}, secret, body, secret)).toBe(true);
    expect(verifyWebhookAuth({ 'x-webhook-signature': `sha256=${sig}` }, undefined, body, secret)).toBe(true);
    expect(verifyWebhookAuth({ 'x-webhook-signature': 'sha256=deadbeef' }, undefined, body, secret)).toBe(false);
  });

  it('simula consulta y pedido generando proforma PDF válida sin exponer precio interno', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-sim.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Scroll Test S.A.C.',
      slug: 'scroll-sim-test',
      openwa_session_id: 'wa-scroll-sim',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    await syncCatalog(tenant);

    const inquiry = await simulateInboundTurn(tenant, {
      from: '51988000111',
      text: 'Hola, tienen pantalla Samsung A15?',
    });
    expect(inquiry.accepted).toBe(true);
    expect(inquiry.reply).toContain('60.00');
    expect(inquiry.reply).not.toContain('40.42');

    const order = await simulateInboundTurn(tenant, {
      from: '51988000111',
      text: 'Quiero 2 pantallas Samsung A15',
    });
    expect(order.accepted).toBe(true);
    expect(order.reply).toContain('Conforme');

    const confirmOrder = await simulateInboundTurn(tenant, {
      from: '51988000111',
      text: 'Conforme',
    });
    expect(confirmOrder.accepted).toBe(true);
    expect(confirmOrder.reply).toContain('DNI');

    const withData = await simulateInboundTurn(tenant, {
      from: '51988000111',
      text: 'Soy Carlos Mendoza, DNI 41234567',
    });
    expect(withData.accepted).toBe(true);
    expect(withData.reply).toContain('PROF-');

    const proformas = listProformas(tenant.id);
    expect(proformas.length).toBe(1);
    expect(proformas[0].total).toBe(120);
    expect(proformas[0].pdf_path).toBeTruthy();
    const pdfBytes = fs.readFileSync(proformas[0].pdf_path!);
    expect(pdfBytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    updateTenant(tenant.id, { status: 'SUSPENDIDO' });
    invalidateLicenseCache(tenant.id);
    const blocked = await simulateInboundTurn(getTenant(tenant.id)!, {
      from: '51988000111',
      text: 'Siguen ahi?',
    });
    expect(blocked.accepted).toBe(false);
    expect(blocked.reason).toBe('SUSPENDIDO');
  });

  it('normaliza payload real de OpenWA (message.received con data.type=text) y valida x-openwa-signature', () => {
    const events = normalizeOpenWaEvents({
      event: 'message.received',
      sessionId: 'uuid-1',
      data: {
        id: '1',
        waMessageId: 'BAE5',
        chatId: '42425686974526@lid',
        body: 'Hola precio Samsung A15',
        type: 'text',
        direction: 'incoming',
        chatName: 'Mike',
      },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      sessionId: 'uuid-1',
      messageId: 'BAE5',
      chatId: '42425686974526@lid',
      senderName: 'Mike',
      text: 'Hola precio Samsung A15',
      hasMedia: false,
      fromMe: false,
    });

    // Ignora canales @newsletter y mensajes salientes propios
    expect(
      normalizeOpenWaEvents({
        event: 'message.received',
        sessionId: 'uuid-1',
        data: { id: '2', chatId: '120363414420215202@newsletter', body: 'Canal', type: 'text', direction: 'incoming' },
      }),
    ).toHaveLength(0);

    expect(
      normalizeOpenWaEvents({
        event: 'message.received',
        sessionId: 'uuid-1',
        data: { id: '3', chatId: '51999111222@c.us', body: 'Yo mismo', type: 'text', direction: 'outgoing' },
      }),
    ).toHaveLength(0);

    const rawBody = JSON.stringify({ ok: true });
    const secret = 'openwa-secret-key-min-16';
    const sig = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    expect(verifyWebhookAuth({ 'x-openwa-signature': `sha256=${sig}` }, undefined, rawBody, secret)).toBe(true);
  });

  it('guarda y enmascara API keys cifradas para OpenRouter, Gemini, OpenAI y Anthropic', () => {
    saveAiSettings({
      activeProvider: 'openrouter',
      maxTurnsPerDay: 40,
      providers: {
        openrouter: { apiKey: 'sk-or-v1-test-secret-1234', modelPrimary: 'google/gemini-2.0-flash-001' },
        gemini: { apiKey: 'AIzaSyTestGeminiKey9999' },
      },
    });
    const pub1 = getPublicAiSettings();
    expect(pub1.activeProvider).toBe('openrouter');
    expect(pub1.maxTurnsPerDay).toBe(40);
    expect(pub1.providers.openrouter.hasApiKey).toBe(true);
    expect(pub1.providers.openrouter.maskedKey).toBe('sk-or-...1234');
    expect(pub1.providers.gemini.hasApiKey).toBe(true);
    expect(pub1.providers.gemini.maskedKey).toBe('AIzaSy...9999');

    // Cambiar a Gemini sin perder la key de OpenRouter
    saveAiSettings({ activeProvider: 'gemini' });
    const pub2 = getPublicAiSettings();
    expect(pub2.activeProvider).toBe('gemini');
    expect(pub2.providers.openrouter.hasApiKey).toBe(true);
    expect(pub2.providers.openrouter.maskedKey).toBe('sk-or-...1234');
  });

  it('aisla IA propia por empresa (Empresa 1 OpenAI vs Empresa 2 Claude)', () => {
    const { tenant: emp1 } = createTenant({
      name: 'Empresa Uno',
      slug: 'emp-uno-ai',
      openwa_session_id: 'wa-emp-uno-ai',
      status: 'ACTIVO',
    });
    const { tenant: emp2 } = createTenant({
      name: 'Empresa Dos',
      slug: 'emp-dos-ai',
      openwa_session_id: 'wa-emp-dos-ai',
      status: 'ACTIVO',
    });

    saveTenantAiConfig(emp1.id, {
      mode: 'own',
      provider: 'openai',
      providers: { openai: { apiKey: 'sk-proj-empresa-uno-1111', modelPrimary: 'gpt-4o-mini' } },
    });
    saveTenantAiConfig(emp2.id, {
      mode: 'own',
      provider: 'anthropic',
      providers: { anthropic: { apiKey: 'sk-ant-empresa-dos-2222', modelPrimary: 'claude-3-5-haiku-latest' } },
    });

    const pub1 = getPublicTenantAiConfig(emp1.id);
    const pub2 = getPublicTenantAiConfig(emp2.id);
    expect(pub1.effective).toMatchObject({ source: 'empresa', provider: 'openai', configured: true });
    expect(pub1.providers.openai.maskedKey).toBe('sk-pro...1111');
    expect(pub2.effective).toMatchObject({ source: 'empresa', provider: 'anthropic', configured: true });
    expect(pub2.providers.anthropic.maskedKey).toBe('sk-ant...2222');

    expect(resolveAiForTenant(emp1.id).provider).toBe('openai');
    expect(resolveAiForTenant(emp2.id).provider).toBe('anthropic');
  });

  it('gestiona reservas en modo reservas/mixto: disponibilidad, cupo lleno, flujo en 2 turnos y cancelación', async () => {
    const { tenant } = createTenant({
      name: 'Clínica Dental Demo',
      slug: 'clinica-demo',
      openwa_session_id: 'wa-clinica-demo',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      business_profile: {
        modo_negocio: 'reservas',
        reservas: {
          etiqueta: 'Cita',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '09:00',
          hora_fin: '18:00',
          duracion_min: 60,
          capacidad: 1,
          anticipacion_min_horas: 0,
          servicios: ['Limpieza dental', 'Evaluación'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    // 1) Consulta disponibilidad
    const disp = await simulateInboundTurn(tenant, {
      from: '51977111222',
      name: 'Lucia',
      text: 'Que horarios tienen disponibles mañana?',
    });
    expect(disp.accepted).toBe(true);
    expect(disp.reply).toContain('horarios disponibles');

    // 2) Reserva en 2 turnos (usa contexto guardado de "mañana")
    const confirm = await simulateInboundTurn(tenant, {
      from: '51977111222',
      name: 'Lucia',
      text: 'A las 10:00 am limpieza dental, soy Lucia Torres, DNI 44556677',
    });
    expect(confirm.accepted).toBe(true);
    expect(confirm.reply).toContain('RES-0001');

    // 3) Otro cliente intenta el mismo horario -> cupo lleno y sugiere alternativa
    const collision = await simulateInboundTurn(tenant, {
      from: '51977333444',
      name: 'Marco',
      text: 'Quiero reservar mañana a las 10:00 am',
    });
    expect(collision.accepted).toBe(true);
    expect(collision.reply).toContain('completo');
    expect(collision.reply).toContain('tenemos libre');

    // 4) Cancelación por código
    const cancel = await simulateInboundTurn(tenant, {
      from: '51977111222',
      name: 'Lucia',
      text: 'cancelar RES-0001',
    });
    expect(cancel.accepted).toBe(true);
    expect(cancel.reply).toContain('Cancelé');

    const rows = listReservations(tenant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('CANCELADA');
    expect(rows[0].servicio).toBe('Limpieza dental');
    expect(getReservationSettings(tenant).etiqueta).toBe('Cita');
    expect(nowInZone('America/Lima').date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('flujo consultivo odontológico: sugiere fecha más libre, registra paciente en cartera y notifica', async () => {
    const { tenant } = createTenant({
      name: 'Consultorio Dental Sonrisa',
      slug: 'dental-sonrisa',
      openwa_session_id: 'wa-dental-sonrisa',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      business_profile: {
        modo_negocio: 'reservas',
        notificar_telefonos: ['51988777666'],
        reservas: {
          etiqueta: 'Cita',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '09:00',
          hora_fin: '18:00',
          duracion_min: 60,
          capacidad: 1,
          anticipacion_min_horas: 0,
          servicios: ['Evaluación odontológica', 'Limpieza dental'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    const ask = await simulateInboundTurn(tenant, {
      from: '51966123456',
      name: '51966123456',
      text: 'Hola, quiero una cita con el odontologo, que fecha tienen mas libre?',
    });
    expect(ask.accepted).toBe(true);
    expect(ask.reply).toContain('Fecha más próxima');
    expect(ask.reply).toContain('Deseas');

    const accept = await simulateInboundTurn(tenant, {
      from: '51966123456',
      name: '51966123456',
      text: 'Si, registrame, soy Juan Perez, DNI 45892314, Av. Arequipa 520',
    });
    expect(accept.accepted).toBe(true);
    expect(accept.reply).toContain('RES-0001');
    expect(accept.reply).toContain('cartera');

    const customers = listCustomers(tenant.id);
    expect(customers).toHaveLength(1);
    expect(customers[0].name).toBe('Juan Perez');
    expect(customers[0].reservations_count).toBe(1);

    const alerts = listPanelNotifications(tenant.id);
    expect(alerts.some((a) => a.kind === 'reserva' && a.body.includes('RES-0001'))).toBe(true);
  });

  it('ventas asertivas: calcula cuenta multi-producto y cierra con proforma PDF al confirmar', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-ventas.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Tienda Ventas Pro',
      slug: 'tienda-ventas-pro',
      openwa_session_id: 'wa-tienda-ventas-pro',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 2 * 60.00 (Pantalla Samsung A15) + 1 * 45.00 (Batería Samsung A15) = 165.00
    const quote = await simulateInboundTurn(tenant, {
      from: '51955000999',
      name: 'Rosa Diaz',
      text: 'Cuanto me sale 2 pantallas Samsung A15 y 1 bateria Samsung A15?',
    });
    expect(quote.accepted).toBe(true);
    expect(quote.reply).toContain('165.00');
    expect(quote.reply).toContain('proforma');

    const confirm = await simulateInboundTurn(tenant, {
      from: '51955000999',
      name: 'Rosa Diaz',
      text: 'Si, mandame la proforma, soy Rosa Diaz, DNI 47891234',
    });
    expect(confirm.accepted).toBe(true);
    expect(confirm.reply).toContain('PROF-');
    expect(confirm.reply).toContain('165.00');

    const proformas = listProformas(tenant.id);
    expect(proformas).toHaveLength(1);
    expect(proformas[0].total).toBe(165);
  });

  it('al pedir la proforma con carrito activo la emite con PDF en lugar de responder solo texto', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-pide-proforma.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Tienda Pide Proforma',
      slug: 'tienda-pide-proforma',
      openwa_session_id: 'wa-tienda-pide-proforma',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Armado del carrito (sin DNI: queda en primera propuesta/confirmación)
    const order = await simulateInboundTurn(tenant, {
      from: '51977000111',
      name: 'Ana Torres',
      text: 'Quiero cotizar 2 pantallas Samsung A15 y 1 bateria Samsung A15',
    });
    expect(order.accepted).toBe(true);
    expect(order.reply).toContain('165.00');

    // 2) Pide la proforma explícitamente con el carrito armado: debe pedir los
    //    datos faltantes y NO finge el envío (regresión del bug de Kiri)
    const ask = await simulateInboundTurn(tenant, {
      from: '51977000111',
      name: 'Ana Torres',
      text: 'si dame las 2 pantallas Samsung A15, normal hazlo, asi que generme la proforma',
    });
    expect(ask.accepted).toBe(true);
    expect(ask.reply).not.toContain('PROF-');
    expect(ask.reply).toMatch(/DNI/i);
    expect(listProformas(tenant.id)).toHaveLength(0);

    // 3) Da su DNI -> se emite la proforma real con PDF por el total del carrito completo
    const withData = await simulateInboundTurn(tenant, {
      from: '51977000111',
      name: 'Ana Torres',
      text: 'Ana Torres DNI 47891234',
    });
    expect(withData.reply).toContain('PROF-');
    const proformas = listProformas(tenant.id);
    expect(proformas).toHaveLength(1);
    expect(proformas[0].total).toBe(165);
    expect(proformas[0].pdf_path).toBeTruthy();
  });

  it('opera ambos servicios juntos (Ventas + Reservas en modo mixto) en el mismo cliente sin colisiones', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-mixto.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Clínica y Óptica Dual',
      slug: 'clinica-dual',
      openwa_session_id: 'wa-clinica-dual',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
      business_profile: {
        modo_negocio: 'mixto',
        reservas: {
          etiqueta: 'Cita',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '09:00',
          hora_fin: '18:00',
          duracion_min: 60,
          capacidad: 2,
          anticipacion_min_horas: 0,
          servicios: ['Evaluación'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Venta en modo mixto
    const quote = await simulateInboundTurn(tenant, {
      from: '51944888777',
      name: 'Elena Soto',
      text: 'Cuanto me sale 2 pantallas Samsung A15?',
    });
    expect(quote.reply).toContain('120.00');

    const buy = await simulateInboundTurn(tenant, {
      from: '51944888777',
      name: 'Elena Soto',
      text: 'Si, mandame la proforma, soy Elena Soto, DNI 43218765',
    });
    expect(buy.reply).toContain('PROF-');

    // 2) Reserva en el mismo chat y cliente (ya registrada con Nombre y DNI: NO vuelve a pedirlos)
    const askCita = await simulateInboundTurn(tenant, {
      from: '51944888777',
      name: 'Elena Soto',
      text: 'Tambien quiero agendar una cita para mañana',
    });
    expect(askCita.reply).toContain('tengo libre');

    const confirmCita = await simulateInboundTurn(tenant, {
      from: '51944888777',
      name: 'Elena Soto',
      text: 'A las 11:00 am',
    });
    expect(confirmCita.reply).toContain('RES-0001');

    const customers = listCustomers(tenant.id);
    expect(customers).toHaveLength(1);
    expect(customers[0].proformas_count).toBe(1);
    expect(customers[0].reservations_count).toBe(1);
  });

  it('autogenera usuario <negocio>@scroll.com, clave segura y soporta failover automático entre las 3 IAs con alerta solo al agotarse todas', async () => {
    expect(suggestTenantLoginEmail('Rudy Store')).toBe('rudystore@scroll.com');

    const { tenant: rudy, panelPassword } = createTenant({
      name: 'Rudy Store',
      status: 'ACTIVO',
      billing_cycle: 'MENSUAL',
      valid_until: '2027-12-31',
      business_profile: { rubro: 'Tienda de calzado', modo_negocio: 'ventas' },
    });
    expect(rudy.email).toBe('rudystore@scroll.com');
    expect(rudy.phone).toBeNull();
    expect(verifyTenantPassword(rudy, panelPassword)).toBe(true);
    expect(suggestTenantLoginEmail('Rudy Store')).toBe('rudystore2@scroll.com');
    expect(Number(rudy.login_count ?? 0)).toBe(0);

    // Configura las 3 IAs: OpenAI -> Gemini -> Claude
    saveTenantAiConfig(rudy.id, {
      priorityOrder: ['openai', 'gemini', 'anthropic'],
      providers: {
        openai: { apiKey: 'sk-openai-1', modelPrimary: 'gpt-4o-mini', modelFallback: 'gpt-4o-mini' },
        gemini: { apiKey: 'AIza-gemini-1', modelPrimary: 'gemini-2.5-flash', modelFallback: 'gemini-2.5-flash' },
        anthropic: { apiKey: 'sk-ant-claude-1', modelPrimary: 'claude-3-5-haiku-latest', modelFallback: 'claude-3-5-haiku-latest' },
      },
    });
    expect(getPublicTenantAiConfig(rudy.id).configuredCount).toBe(3);

    // Escenario 1: OpenAI agota cuota (429), Gemini responde OK -> failover silencioso, SIN alerta de corte
    resetTenantProviderHealth(rudy.id);
    resetAiExhaustedWarningsForTest();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.openai.com')) {
        return new Response(JSON.stringify({ error: { message: 'insufficient_quota' } }), { status: 429 });
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Respuesta desde Gemini' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: { message: 'credit balance is too low' } }), { status: 429 });
    });

    try {
      const res = await chat(rudy.id, [{ role: 'user', content: 'hola' }]);
      expect(res.provider).toBe('gemini');
      expect(res.content).toContain('Gemini');
      expect(getPublicTenantAiConfig(rudy.id).allExhausted).toBe(false);
      expect(listPanelNotifications(rudy.id).some((n) => n.title === 'Tokens de IA agotados')).toBe(false);

      // Escenario 2: Ahora las 3 IAs agotan tokens/cuota -> allExhausted=true y emite 1 alerta en panel_notifications
      fetchSpy.mockImplementation(async () => {
        return new Response(JSON.stringify({ error: { message: 'RESOURCE_EXHAUSTED quota exceeded' } }), { status: 429 });
      });

      const turn = await simulateInboundTurn(rudy, {
        from: '51900111222',
        name: 'Carlos Ruiz',
        text: 'Hola quiero info',
      });
      expect(turn.accepted).toBe(true);
      expect(turn.reply).toBeTruthy();
      expect(getPublicTenantAiConfig(rudy.id).allExhausted).toBe(true);

      const alerts = listPanelNotifications(rudy.id).filter((n) => n.title === 'Tokens de IA agotados');
      expect(alerts).toHaveLength(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('reconoce cliente registrado por DNI, planifica brackets 2x/mes con horarios libres, envía recordatorio y permite alta manual de productos', async () => {
    const { tenant } = createTenant({
      name: 'Odontología Integral',
      slug: 'odonto-integral',
      openwa_session_id: 'wa-odonto-int',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'mixto',
        reservas: {
          etiqueta: 'Cita odontológica',
          dias: [1, 2, 3, 4, 5, 6],
          hora_inicio: '09:00',
          hora_fin: '18:00',
          duracion_min: 60,
          capacidad: 1,
          anticipacion_min_horas: 0,
          servicios: ['Control de Brackets', 'Limpieza dental'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    // 1) Alta manual de producto
    const item = upsertManualCatalogItem(tenant.id, {
      sku: 'KIT-BRK-01',
      nombre: 'Kit Limpieza Ortodoncia',
      categoria: 'Higiene',
      precio_venta: 45,
      stock: 20,
    });
    expect(item.sku).toBe('KIT-BRK-01');

    // 2) Cliente registrado previamente en cartera (por el doctor)
    saveCustomerFromPanel(tenant.id, {
      name: 'Andrea Quispe',
      phone: '51933444555',
      dni_ruc: '71234567',
      address: 'Jr. Puno 310',
    });

    // Escribe por WhatsApp y ya está registrada por teléfono/DNI -> agenda sin volver a pedirle nombre/DNI
    // Usa el próximo día hábil (lun-sáb, sin domingos) para que el test no dependa del día de la semana en que corre
    const nextOpen = new Date(Date.now() + 2 * 86400000);
    while (nextOpen.getDay() === 0) nextOpen.setDate(nextOpen.getDate() + 1);
    const openDate = `${nextOpen.getDate()}/${nextOpen.getMonth() + 1}`;
    const resTurn = await simulateInboundTurn(tenant, {
      from: '51933444555',
      text: `Quiero reservar limpieza dental el ${openDate} a las 10:00 am`,
    });
    expect(resTurn.accepted).toBe(true);
    expect(resTurn.reply).toContain('RES-0001');

    // 3) Planificador recurrente de brackets 2 veces al mes (días 5 y 20)
    const startDate = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const proposals = previewRecurringSchedule(tenant, {
      startDate,
      horaPreferida: '11:00',
      frequency: 'dos_veces_mes',
      daysOfMonth: [5, 20],
      sessionsCount: 4,
    });
    expect(proposals).toHaveLength(4);
    expect(proposals.every((p) => p.availableSlots.length > 0)).toBe(true);

    const planRes = await createRecurringReservations(tenant, {
      customer_name: 'Andrea Quispe',
      customer_dni: '71234567',
      customer_phone: '51933444555',
      servicio: 'Control de Brackets',
      items: proposals.map((p) => ({ fecha: p.fecha, hora: p.hora })),
      sendWhatsAppSummary: false,
    });
    expect(planRes.ok).toBe(true);
    expect(planRes.created).toHaveLength(4);

    // 4) Recordatorio de cita
    const remind = await sendReservationReminder(tenant, planRes.created[0].id);
    expect(remind.ok).toBe(true);
    expect(remind.message).toContain('Andrea Quispe');
    expect(remind.waMeUrl).toContain('wa.me/51933444555');
    // Sin OPENWA_BASE_URL el transporte es mock: no debe reportar entrega real.
    expect(remind.sentViaWhatsApp).toBe(false);
  });

  it('en cita médica urgente toma la primera hora sin listar horarios y no vuelve a pedir datos ya enviados', async () => {
    const { tenant } = createTenant({
      name: 'Clínica San Rafael',
      slug: 'clinica-san-rafael',
      openwa_session_id: 'wa-clinica-rafael',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
        reservas: {
          tipo_reserva: 'clinica_medica',
          etiqueta: 'Cita médica',
          dias: [1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '12:00',
          duracion_min: 30,
          capacidad: 1,
          anticipacion_min_horas: 0,
          captura_historial_clinico: true,
          servicios: ['Consulta general', 'Control', 'Urgencia'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    const firstTurn = await simulateInboundTurn(tenant, {
      from: '51988776655',
      text: 'Hola, quiero una cita para el lunes a primera hora, es urgente',
    });
    expect(firstTurn.accepted).toBe(true);
    expect(firstTurn.reply).toContain('8:00');
    expect(firstTurn.reply).not.toContain('¿A qué hora');

    const dataTurn = await simulateInboundTurn(tenant, {
      from: '51988776655',
      text: 'elias antonio guevara lozano, 56998875, calle las palmeras',
    });
    expect(dataTurn.reply).toContain('RES-0001');
    expect(dataTurn.reply).not.toContain('Nombre y Apellido');
  });

  it('cotiza múltiples ítems aunque exista carrito previo y reporta modelos faltantes (A16)', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-multi.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Multi Test',
      slug: 'importadora-multi-test',
      openwa_session_id: 'wa-importadora-multi',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Turno previo que deja un carrito de 2x Pantalla Samsung A15 (S/ 120.00)
    const first = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Prueba',
      text: 'Cuanto me sale 2 pantallas Samsung A15?',
    });
    expect(first.reply).toContain('120.00');

    // 2) Nueva solicitud multi-ítem con un modelo inexistente ("A16 ... 5 de cada uno")
    const second = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Prueba',
      text: 'hola quiero cotizar lo siguiente 10 pantallas A15, 10 baterias Samsung A15 y si tienes del A16 quiero 5 de cada uno',
    });
    expect(second.accepted).toBe(true);
    expect(second.reply).toContain('10x Pantalla Samsung A15');
    expect(second.reply).toContain('10x Batería Samsung A15');
    expect(second.reply).toContain('1050.00');
    expect(second.reply).toContain('Pantalla A16');
    expect(second.reply).toContain('Batería A16');
    expect(second.reply).toContain('Conforme');

    // 3) Confirma -> pide datos; luego envía Nombre y DNI reales -> emite proforma por S/ 1050.00
    const askData = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Prueba',
      text: 'Conforme',
    });
    expect(askData.reply).toContain('DNI');

    const third = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Prueba',
      text: 'Juan Perez 73469693',
    });
    expect(third.accepted).toBe(true);
    expect(third.reply).toContain('1050.00');
    expect(third.reply).toContain('10x Pantalla Samsung A15');
    expect(third.reply).toContain('10x Batería Samsung A15');
    const profs = listProformas(tenant.id);
    expect(profs).toHaveLength(1);
    expect(profs[0].total).toBe(1050);
    expect(profs[0].items).toHaveLength(2);
  });

  it('si el catálogo sí tiene Pantalla Samsung A16, incluye 5 unidades y solo reporta faltante batería A16', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-a16.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora A16 Test',
      slug: 'importadora-a16-test',
      openwa_session_id: 'wa-importadora-a16',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);
    upsertManualCatalogItem(tenant.id, {
      sku: 'PAN-SAM-A16',
      nombre: 'Pantalla Samsung A16',
      categoria: 'Pantallas',
      stock: 20,
      precio_venta: 70,
    });

    // 10*60 + 10*45 + 5*70 = 600 + 450 + 350 = 1400.00
    const res = await simulateInboundTurn(tenant, {
      from: '51944555777',
      name: 'Lucia Torres',
      text: 'hola quiero cotizar lo siguiente 10 pantallas A15, 10 baterias Samsung A15 y si tienes del A16 quiero 5 de cada uno',
    });
    expect(res.reply).toContain('10x Pantalla Samsung A15');
    expect(res.reply).toContain('10x Batería Samsung A15');
    expect(res.reply).toContain('5x Pantalla Samsung A16');
    expect(res.reply).toContain('1400.00');
    expect(res.reply).toContain('Batería A16');
  });

  it('registra demanda de productos sin stock con 1 sola notificación y permite actualizar su estado', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-demanda.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Demanda',
      slug: 'importadora-demanda',
      openwa_session_id: 'wa-importadora-demanda',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    await simulateInboundTurn(tenant, {
      from: '51944555888',
      name: 'Cliente Prueba',
      text: 'hola quiero cotizar lo siguiente 10 pantallas A15, 10 baterias Samsung A15 y si tienes del A16 quiero 5 de cada uno',
    });

    const demand = listProductDemand(tenant.id, { status: 'all' });
    expect(demand).toHaveLength(2);
    const keys = demand.map((d) => d.label_key).sort();
    expect(keys).toEqual(['bateria a16', 'pantalla a16']);
    expect(demand.every((d) => d.total_qty === 5 && d.reason === 'sin_modelo')).toBe(true);

    const notifs = listPanelNotifications(tenant.id).filter((n) => n.kind === 'demanda');
    expect(notifs).toHaveLength(1);

    // Repetir el mismo pedido dentro de 24 h no duplica la notificación
    await simulateInboundTurn(tenant, {
      from: '51944555888',
      name: 'Cliente Prueba',
      text: 'quiero 5 pantallas A16',
    });
    expect(listPanelNotifications(tenant.id).filter((n) => n.kind === 'demanda')).toHaveLength(1);

    setProductDemandStatus(tenant.id, 'pantalla a16', 'por_comprar');
    const updated = listProductDemand(tenant.id, { status: 'por_comprar' });
    expect(updated).toHaveLength(1);
    expect(updated[0].label_key).toBe('pantalla a16');
  });

  it('limita cantidad al stock disponible y registra demanda por el faltante', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-stock.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Stock',
      slug: 'importadora-stock',
      openwa_session_id: 'wa-importadora-stock',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // Pantalla iPhone 13 tiene stock 5 -> cotiza 5 y registra 25 de demanda stock_insuficiente
    const ask = await simulateInboundTurn(tenant, {
      from: '51944555999',
      name: 'Cliente Prueba',
      text: 'quiero 30 pantallas iphone 13',
    });
    expect(ask.reply).toContain('5x Pantalla iPhone 13');
    expect(ask.reply).toContain('tenemos 5');
    expect(ask.reply).toContain('Conforme');

    const demand = listProductDemand(tenant.id, { status: 'all' });
    expect(demand).toHaveLength(1);
    expect(demand[0].reason).toBe('stock_insuficiente');
    expect(demand[0].total_qty).toBe(25);

    await simulateInboundTurn(tenant, {
      from: '51944555999',
      name: 'Cliente Prueba',
      text: 'Conforme',
    });

    const confirm = await simulateInboundTurn(tenant, {
      from: '51944555999',
      name: 'Cliente Prueba',
      text: 'Ana Torres 70112233',
    });
    expect(confirm.accepted).toBe(true);
    const profs = listProformas(tenant.id);
    expect(profs).toHaveLength(1);
    expect(profs[0].items[0].cantidad).toBe(5);
  });

  it('permite agregar productos al carrito existente y maneja consulta sin cantidad', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-cart-add.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Cart Add',
      slug: 'importadora-cart-add',
      openwa_session_id: 'wa-importadora-cart-add',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    const quote = await simulateInboundTurn(tenant, {
      from: '51944555111',
      name: 'Luis Vega',
      text: 'Cuanto me sale 10 pantallas A15 y 10 baterias Samsung A15?',
    });
    expect(quote.reply).toContain('1050.00');

    const added = await simulateInboundTurn(tenant, {
      from: '51944555111',
      name: 'Luis Vega',
      text: 'agrega 10 tempered A15',
    });
    expect(added.reply).toContain('10x Tempered Samsung A15');
    expect(added.reply).toContain('1130.00');

    const inquiry = await simulateInboundTurn(tenant, {
      from: '51944555222',
      name: 'Mario Ruiz',
      text: 'tienes pantalla A16?',
    });
    expect(inquiry.reply).toContain('no tenemos *Pantalla A16*');
    const demand = listProductDemand(tenant.id, { status: 'all' });
    expect(demand).toHaveLength(1);
    expect(demand[0].label_key).toBe('pantalla a16');
  });

  it('corrige typos como "caracasas", ofrece alternativas del catálogo y no ensucia el chat con mensajes de demanda', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-typo.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Typo',
      slug: 'importadora-typo',
      openwa_session_id: 'wa-importadora-typo',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    const res = await simulateInboundTurn(tenant, {
      from: '51944555333',
      name: 'Cliente Prueba',
      text: 'ya entonces psame 5 baterias del A15 y 2 caracasas del a12',
    });
    expect(res.accepted).toBe(true);
    expect(res.reply).toContain('225.00');
    expect(res.reply).toContain('Carcasa A12');
    expect(res.reply).toContain('Conforme');
    expect(res.reply).toMatch(/Carcasa\s+(Samsung\s+A15|iPhone\s+13)/i);

    const demand = listProductDemand(tenant.id, { status: 'all' });
    expect(demand).toHaveLength(1);
    expect(demand[0].label_key).toBe('carcasa a12');
    expect(demand[0].total_qty).toBe(2);

    const msgs = (res.messages ?? []) as { direction: string; body: string }[];
    expect(msgs.some((m) => m.direction === 'system' && m.body.includes('Demanda registrada'))).toBe(false);
  });

  it('desambigua variantes del mismo modelo (OLED vs LCD) y cierra flujo Conforme -> Delivery -> descuento de stock', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-oled.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Variantes',
      slug: 'importadora-variantes',
      openwa_session_id: 'wa-importadora-variantes',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);
    upsertManualCatalogItem(tenant.id, {
      sku: 'PAN-SAM-A15-OLED',
      nombre: 'Pantalla Samsung A15 OLED',
      categoria: 'Pantallas',
      stock: 10,
      precio_venta: 110,
      atributos: { calidad: 'OLED' },
    });

    // 1) Consulta/pedido ambiguo entre OLED y LCD -> muestra ambas variantes con precio y stock
    const askVar = await simulateInboundTurn(tenant, {
      from: '51944555444',
      name: 'Cliente Prueba',
      text: 'quiero 2 pantallas A15',
    });
    expect(askVar.reply).toContain('OLED');
    expect(askVar.reply).toContain('110.00');
    expect(askVar.reply).toContain('60.00');

    // 2) Elige OLED -> cotiza 220.00 y pregunta "¿Conforme?"
    const picked = await simulateInboundTurn(tenant, {
      from: '51944555444',
      name: 'Cliente Prueba',
      text: 'dame 2 de la OLED',
    });
    expect(picked.reply).toContain('220.00');
    expect(picked.reply).toContain('Conforme');

    // 3) Confirma -> pide datos (sin delivery aún en este paso)
    const conf = await simulateInboundTurn(tenant, {
      from: '51944555444',
      name: 'Cliente Prueba',
      text: 'Conforme',
    });
    expect(conf.reply).toContain('DNI');
    // El delivery se pregunta en el siguiente paso, tras dar el DNI

    // 4) Envía DNI y pide delivery -> pregunta dirección
    const askPlace = await simulateInboundTurn(tenant, {
      from: '51944555444',
      name: 'Cliente Prueba',
      text: 'Soy Mario Salas, DNI 45678901, con delivery',
    });
    expect(askPlace.reply).toMatch(/direcci[oó]n|lugar/i);

    // 5) Envía dirección -> emite proforma con delivery_address
    const done = await simulateInboundTurn(tenant, {
      from: '51944555444',
      name: 'Cliente Prueba',
      text: 'Enviar a Av. Brasil 840 Jesus Maria',
    });
    expect(done.reply).toContain('PROF-');
    expect(done.reply).toContain('220.00');

    const profs = listProformas(tenant.id);
    expect(profs).toHaveLength(1);
    expect(profs[0].delivery_address).toContain('Av. Brasil 840 Jesus Maria');

    // 6) Al cerrar la venta, descuenta stock real de PAN-SAM-A15-OLED (10 -> 8)
    updateProformaStatus(tenant.id, profs[0].id, 'CERRADA');
    const updatedItem = getCatalogItem(tenant.id, 'PAN-SAM-A15-OLED');
    expect(updatedItem?.stock).toBe(8);
  });

  it('responde consultas con modelos de 1 dígito sin falsas alertas de sin stock, no confunde modelo con cantidad y concilia al reponer stock', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-call5.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Call 5',
      slug: 'importadora-call5',
      openwa_session_id: 'wa-importadora-call5',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Consulta exacta reportada por usuario: Audífonos TWS Call 5 (stock: 38, S/ 28.00)
    const call5Inquiry = await simulateInboundTurn(tenant, {
      from: '51944555777',
      name: 'Cliente Call 5',
      text: 'hola buenos dias dime tienes Audífonos TWS Call 5 y cuanto es su precio',
    });
    expect(call5Inquiry.reply).toContain('Audífonos TWS Call 5');
    expect(call5Inquiry.reply).toContain('28.00');
    expect(call5Inquiry.reply).toContain('38');
    expect(call5Inquiry.reply).not.toContain('**');
    expect(listProductDemand(tenant.id, { status: 'all' })).toHaveLength(0);

    // 2) Modelo con número al final sin cantidad explícita -> cotiza 1x (210.00), NO 13x
    const iphone13Order = await simulateInboundTurn(tenant, {
      from: '51944555778',
      name: 'Cliente iPhone 13',
      text: 'quiero Pantalla iPhone 13',
    });
    expect(iphone13Order.reply).toContain('210.00');
    expect(listProductDemand(tenant.id, { status: 'all' })).toHaveLength(0);

    // 3) Cantidad explícita + modelo de 1 dígito -> cotiza 3x = 84.00
    const call5Order = await simulateInboundTurn(tenant, {
      from: '51944555779',
      name: 'Cliente Pedido Call 5',
      text: 'quiero 3 Audífonos TWS Call 5',
    });
    expect(call5Order.reply).toContain('84.00');
    expect(listProductDemand(tenant.id, { status: 'all' })).toHaveLength(0);

    // 4) Producto agotado (PAN-XIA-R15 stock: 0) registra demanda y se concilia al reponer stock
    const oosInquiry = await simulateInboundTurn(tenant, {
      from: '51944555780',
      name: 'Cliente Agotado',
      text: 'tienes Pantalla Xiaomi Redmi 15?',
    });
    expect(oosInquiry.reply).toMatch(/agotado/i);
    expect(countPendingDemand(tenant.id)).toBe(1);

    setCatalogItemStock(tenant.id, 'PAN-XIA-R15', 12);
    expect(countPendingDemand(tenant.id)).toBe(0);
  });

  it('procesa listas multilínea con encabezado de categoría, modelos pegados (7lite), cantidades variadas y pregunta si está todo correcto', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-lista.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Lista WA',
      slug: 'importadora-lista-wa',
      openwa_session_id: 'wa-importadora-lista',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);
    upsertManualCatalogItem(tenant.id, {
      sku: 'PAN-HON-M7L',
      nombre: 'Pantalla Honor Magic 7 Lite',
      categoria: 'Pantallas',
      stock: 10,
      precio_venta: 130,
      atributos: { marca: 'Honor', modelo: 'Magic 7 Lite' },
    });

    // 2*60 (A15) + 1*130 (Honor Magic 7 Lite) + 1*85 (A35) = 335.00
    const res = await simulateInboundTurn(tenant, {
      from: '51944555801',
      name: 'Taller Lista',
      text: 'pantallas de\nredmi Note 14\nNote 15 pro\n14c\nA15 - 2\nA16\nHonor Magic 7lite\nA31\nA35',
    });
    expect(res.accepted).toBe(true);
    expect(res.reply).toContain('2x Pantalla Samsung A15');
    expect(res.reply).toContain('1x Pantalla Honor Magic 7 Lite');
    expect(res.reply).toContain('1x Pantalla Samsung A35');
    expect(res.reply).toContain('335.00');
    expect(res.reply).toMatch(/todo correcto|marca,\s*modelo\s*y\s*cantidad/i);

    const demand = listProductDemand(tenant.id, { status: 'all' });
    const keys = demand.map((d) => d.label_key);
    expect(keys.some((k) => k.includes('redmi') && k.includes('14'))).toBe(true);
    expect(keys.some((k) => k.includes('14c'))).toBe(true);
    expect(keys.some((k) => k.includes('a16'))).toBe(true);
    expect(keys.some((k) => k.startsWith('lite '))).toBe(false);
    // El encabezado "pantallas de" nunca debe registrarse como producto faltante
    expect(keys.some((k) => k === 'pantalla' || k === 'pantallas de')).toBe(false);
  });

  it('identifica ítems poco claros sin ensuciar demanda, rehace proforma tras corrección y pide categoría en listas sin tipo', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-rebuild.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Rebuild',
      slug: 'importadora-rebuild',
      openwa_session_id: 'wa-importadora-rebuild',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Lista con 1 ítem válido y 1 ítem ambiguo sin modelo ("motorola sin modelo")
    const step1 = await simulateInboundTurn(tenant, {
      from: '51944555802',
      name: 'Pedro Gomez',
      text: 'pantallas de\n2 Samsung A15\nmotorola sin modelo',
    });
    expect(step1.reply).toContain('120.00');
    expect(step1.reply).toContain('motorola sin modelo');
    expect(step1.reply).toMatch(/todo correcto/i);
    expect(listProductDemand(tenant.id, { status: 'all' })).toHaveLength(0);

    // 2) Confirma y emite primera proforma PROF-2026-0001 (S/ 120.00)
    await simulateInboundTurn(tenant, { from: '51944555802', name: 'Pedro Gomez', text: 'Conforme' });
    const step2 = await simulateInboundTurn(tenant, {
      from: '51944555802',
      name: 'Pedro Gomez',
      text: 'Pedro Gomez 44556677',
    });
    expect(step2.reply).toContain('PROF-2026-0001');
    expect(step2.reply).toContain('120.00');

    // 3) Cliente envía corrección para rehacer la proforma -> 2*60 + 2*210 = 540.00
    const step3 = await simulateInboundTurn(tenant, {
      from: '51944555802',
      name: 'Pedro Gomez',
      text: 'faltó el otro modelo: era 2 Pantalla iPhone 13, rehaz la proforma',
    });
    expect(step3.reply).toContain('PROF-2026-0002');
    expect(step3.reply).toContain('540.00');

    const profs = listProformas(tenant.id);
    expect(profs).toHaveLength(2);
    const oldProf = profs.find((p) => p.numero === 'PROF-2026-0001');
    const newProf = profs.find((p) => p.numero === 'PROF-2026-0002');
    expect(oldProf?.status).toBe('RECHAZADA');
    expect(newProf?.total).toBe(540);
    expect(newProf?.items).toHaveLength(2);

    // 4) Lista de modelos sueltos sin categoría -> pide categoría y luego cotiza
    const bare1 = await simulateInboundTurn(tenant, {
      from: '51944555803',
      name: 'Luis Bare',
      text: 'Note 14\nA15\nA35',
    });
    expect(bare1.reply).toMatch(/pantallas|bater[ií]as|producto necesitas/i);

    const bare2 = await simulateInboundTurn(tenant, {
      from: '51944555803',
      name: 'Luis Bare',
      text: 'baterias',
    });
    expect(bare2.reply).toContain('Batería Samsung A15');
    expect(bare2.reply).toContain('45.00');
  });

  it('exige pago obligatorio en reservas de hotel, registra voucher por WhatsApp y confirma pago desde recepción', async () => {
    const { tenant } = createTenant({
      name: 'Hotel Sol S.A.C.',
      slug: 'hotel-sol-test',
      openwa_session_id: 'wa-hotel-sol',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      business_profile: {
        rubro: 'Hotel y Hospedaje',
        modo_negocio: 'reservas',
        cuentas_pago: [{ tipo: 'Yape', titular: 'Hotel Sol S.A.C.', numero: '999888777' }],
        reservas: {
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '22:00',
          hora_checkin: '14:00',
          hora_checkout: '12:00',
          servicios: ['Habitación Matrimonial (S/ 150)', 'Habitación Doble (S/ 200)'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    const cfg = getReservationSettings(tenant);
    expect(cfg.tipo_reserva).toBe('hotel_hospedaje');
    expect(cfg.requiere_pago).toBe(true);

    // 1) Solicita habitación por 2 noches para 2 personas -> pide Nombre y DNI
    const turn1 = await simulateInboundTurn(tenant, {
      from: '51977111222',
      name: 'Cliente Prueba',
      text: 'Hola quiero reservar Habitación Matrimonial para mañana por 2 noches para 2 personas',
    });
    expect(turn1.accepted).toBe(true);
    expect(turn1.reply).toContain('DNI');

    // 2) Envía datos personales -> crea RES-0001 en PENDIENTE + PENDIENTE_PAGO con monto 300.00 y cuenta Yape
    const turn2 = await simulateInboundTurn(tenant, {
      from: '51977111222',
      name: 'Cliente Prueba',
      text: 'Carlos Mendoza DNI 44556677 Av. Sol 123',
    });
    expect(turn2.reply).toContain('RES-0001');
    expect(turn2.reply).toContain('300.00');
    expect(turn2.reply).toContain('999888777');
    expect(turn2.reply).toMatch(/comprobante|pago/i);

    const createdList = listReservations(tenant.id);
    expect(createdList).toHaveLength(1);
    expect(createdList[0].status).toBe('PENDIENTE');
    expect(createdList[0].payment_status).toBe('PENDIENTE_PAGO');
    expect(createdList[0].noches).toBe(2);
    expect(createdList[0].payment_amount).toBe(300);

    // 3) Huésped envía captura/voucher por WhatsApp -> pasa a COMPROBANTE_RECIBIDO + alerta 'pago'
    const turn3 = await simulateInboundTurn(tenant, {
      from: '51977111222',
      name: 'Carlos Mendoza',
      hasMedia: true,
    });
    expect(turn3.reply).toContain('RES-0001');
    expect(turn3.reply).toMatch(/comprobante|valid/i);

    const afterProof = listReservations(tenant.id);
    expect(afterProof[0].payment_status).toBe('COMPROBANTE_RECIBIDO');
    const notifs = listPanelNotifications(tenant.id);
    expect(notifs.some((n) => n.kind === 'pago' && n.body.includes('RES-0001'))).toBe(true);

    // 4) Recepción valida y confirma el pago -> PAGADO + CONFIRMADA
    const paid = await runWithTransport(mockTransport, () => confirmReservationPayment(tenant, afterProof[0].id));
    expect(paid.ok).toBe(true);
    expect(paid.reservation?.payment_status).toBe('PAGADO');
    expect(paid.reservation?.status).toBe('CONFIRMADA');
  });

  it('gestiona citas en consultorio médico/odontológico, captura motivo/alergias y registra historial clínico completo', async () => {
    const { tenant } = createTenant({
      name: 'Centro Médico y Dental Sonrisa',
      slug: 'clinica-historial-test',
      openwa_session_id: 'wa-clinica-hist',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      business_profile: {
        rubro: 'Clínica Odontológica y Consultorio Médico',
        modo_negocio: 'reservas',
        reservas: {
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '20:00',
          servicios: ['Limpieza dental', 'Consulta médica general', 'Ortodoncia'],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    const cfg = getReservationSettings(tenant);
    expect(cfg.tipo_reserva).toBe('clinica_medica');
    expect(cfg.captura_historial_clinico).toBe(true);

    // 1) Paciente pide cita indicando síntomas y alergia
    const turn1 = await simulateInboundTurn(tenant, {
      from: '51966333444',
      name: 'Cliente Prueba',
      text: 'Quiero cita de Limpieza dental mañana a las 10:00 am, vengo por dolor de muela y soy alérgica a la penicilina',
    });
    expect(turn1.accepted).toBe(true);
    expect(turn1.reply).toContain('DNI');

    // 2) Envía datos -> agenda cita RES-0001, notifica y crea pre-consulta en historial clínico
    const turn2 = await simulateInboundTurn(tenant, {
      from: '51966333444',
      name: 'Cliente Prueba',
      text: 'Lucía Paredes DNI 71829304 Jr. Grau 200',
    });
    expect(turn2.reply).toContain('RES-0001');

    const resList = listReservations(tenant.id);
    expect(resList).toHaveLength(1);
    const res = resList[0];
    expect(res.servicio).toBe('Limpieza dental');
    expect((res.motivo_consulta ?? '').toLowerCase()).toContain('dolor de muela');
    expect(res.customer_id).toBeTruthy();

    const notifs = listPanelNotifications(tenant.id);
    expect(notifs.some((n) => n.kind === 'reserva' && n.body.includes('RES-0001'))).toBe(true);

    // 3) Especialista registra diagnóstico y tratamiento en la historia clínica del paciente
    createMedicalRecord(tenant.id, {
      customer_id: res.customer_id!,
      reservation_id: res.id,
      especialidad: 'Odontología',
      profesional: 'Dra. Elena Ríos',
      motivo_consulta: 'Dolor molar inferior',
      diagnostico: 'Pulpitis reversible en pieza 46',
      tratamiento: 'Profilaxis y obturación temporal',
      indicaciones: 'Dieta blanda por 24h',
      proxima_cita: '2026-12-20',
    });

    const history = getCustomerClinicalHistory(tenant.id, res.customer_id!);
    expect(history).not.toBeNull();
    expect((history!.customer.alergias ?? '').toLowerCase()).toContain('penicilina');
    expect(history!.records.length).toBeGreaterThanOrEqual(2);
    expect(history!.reservations[0].codigo).toBe('RES-0001');
    expect(listAllMedicalRecordsForTenant(tenant.id, 'Pulpitis')).toHaveLength(1);
  });

  it('genera ticket PDF de reserva de hotel con voucher adjunto y ejecuta backups por empresa y global', async () => {
    const { tenant: hotel } = createTenant({
      name: 'Hotel Pacífico',
      slug: 'hotel-pacifico-backup',
      openwa_session_id: 'wa-hotel-pacifico',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      business_profile: {
        rubro: 'Hotel y Hospedaje',
        modo_negocio: 'reservas',
        reservas: { dias: [0, 1, 2, 3, 4, 5, 6], hora_inicio: '08:00', hora_fin: '22:00' },
      },
    });
    invalidateLicenseCache(hotel.id);

    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const created = createReservation(hotel, {
      fecha: tomorrow,
      hora: '14:00',
      customer_name: 'Jorge Castillo',
      customer_phone: '51955111222',
      customer_dni: '40506070',
      servicio: 'Suite Ejecutiva',
      promocion: 'Promo Fin de Semana 2x1',
      noches: 2,
      personas: 2,
      payment_amount: 320,
      source: 'panel',
      force: true,
    });
    expect(created.ok).toBe(true);
    const res = created.reservation!;

    // Adjuntar voucher PNG (1x1 px) y generar ticket PDF
    const fakePng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );
    const withVoucher = attachReservationVoucher(hotel, res.id, fakePng, '.png', 'YAPE-884422');
    expect(withVoucher?.voucher_path).toBeTruthy();
    expect(fs.existsSync(withVoucher!.voucher_path!)).toBe(true);
    expect(withVoucher?.payment_status).toBe('COMPROBANTE_RECIBIDO');

    const ticketPath = await renderReservationTicketPdf(hotel, res.id);
    expect(ticketPath).toBeTruthy();
    expect(fs.existsSync(ticketPath!)).toBe(true);
    expect(fs.readFileSync(ticketPath!).subarray(0, 4).toString('utf8')).toBe('%PDF');

    // Backup propio de empresa -> limpiar reservas -> restaurar y verificar
    const backup = exportTenantBackup(hotel.id);
    expect(backup.tenant.id).toBe(hotel.id);
    expect(backup.data.reservations).toHaveLength(1);

    getDb().prepare('DELETE FROM reservations WHERE tenant_id = ?').run(hotel.id);
    expect(listReservations(hotel.id)).toHaveLength(0);

    const restored = restoreTenantBackup(hotel.id, backup);
    expect(restored.ok).toBe(true);
    expect(restored.restored.reservations).toBe(1);
    const restoredList = listReservations(hotel.id);
    expect(restoredList).toHaveLength(1);
    expect(restoredList[0].promocion).toBe('Promo Fin de Semana 2x1');

    // Backup global SQLite (Super Admin)
    const dbSnap = createPlatformSqliteBackupFile();
    expect(fs.existsSync(dbSnap)).toBe(true);
    expect(fs.statSync(dbSnap).size).toBeGreaterThan(4096);
  });

  it('adjunta proforma PDF en la conversación, confirma despacho ("si confirmalo"), reenvía PDF por código y procesa comprobante sin errores CHECK', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-pdf-flow.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Scroll PDF',
      slug: 'importadora-pdf-flow',
      openwa_session_id: 'wa-importadora-pdf-flow',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
      business_profile: {
        modo_negocio: 'ventas',
        politicas_envio: 'Envíos a todo el Perú por Olva/Shalom.',
        cuentas_pago: [{ tipo: 'Yape', numero: '999888777', titular: 'Importadora Scroll' }],
      },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Cotización -> Conforme -> Datos del cliente -> Emisión proforma + burbuja PDF adjunto
    await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Kiri',
      text: 'Quiero 2 pantallas Samsung A15',
    });
    await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Kiri',
      text: 'Conforme',
    });
    const emitted = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Kiri',
      text: 'Carlos Mendoza 70112233',
    });
    expect(emitted.accepted).toBe(true);
    expect(emitted.reply).toContain('Proforma *PROF-');
    expect(emitted.reply).not.toMatch(/[\u2600-\u27BF]|\uD83D[\uDC00-\uDEFF]/);

    const profs = listProformas(tenant.id);
    expect(profs).toHaveLength(1);
    const prof = profs[0];
    expect(prof.pdf_path).toBeTruthy();
    expect(fs.existsSync(prof.pdf_path!)).toBe(true);

    // Verificar que conversations.state se mantiene en 'bot' (nunca 'awaiting_payment')
    const convRow = getDb().prepare('SELECT state FROM conversations WHERE id = ?').get(emitted.conversationId) as { state: string };
    expect(convRow.state).toBe('bot');

    // Verificar que messages contiene UNA sola burbuja unificada (kind === 'proforma' con texto + payload) y CERO mensajes 'system'
    const msgsAfterEmit = emitted.messages as { direction: string; kind: string; body?: string; payload?: string }[];
    expect(msgsAfterEmit.some((m) => m.direction === 'system')).toBe(false);
    const lastTwo = msgsAfterEmit.slice(-2);
    expect(lastTwo[0].direction).toBe('in');
    expect(lastTwo[1].direction).toBe('out');
    expect(lastTwo[1].kind).toBe('proforma');
    expect(lastTwo[1].body).toContain('Proforma *PROF-');
    const payloadObj = JSON.parse(lastTwo[1].payload || '{}') as { proformaId?: string; numero?: string };
    expect(payloadObj.proformaId).toBe(prof.id);
    expect(payloadObj.numero).toBe(prof.numero);

    // 2) Cliente responde "si confirmalo" -> confirma orden con medios de pago (no política genérica de envío)
    const confirmed = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Kiri',
      text: 'si confirmalo',
    });
    expect(confirmed.reply).toContain(prof.numero);
    expect(confirmed.reply).toContain('Yape');
    expect(confirmed.reply).not.toContain('Olva/Shalom');

    // 3) Cliente pide reenvío en PDF por código -> reenvía la misma proforma sin duplicar PROF-0002
    const resent = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Kiri',
      text: `mandame en pdf la proforma que me enviaste la ${prof.numero}`,
    });
    expect(resent.reply).toContain(prof.numero);
    expect(listProformas(tenant.id)).toHaveLength(1);
    const msgsAfterResend = resent.messages as { kind: string; payload?: string }[];
    const proformaMsgs = msgsAfterResend.filter((m) => m.kind === 'proforma');
    expect(proformaMsgs).toHaveLength(2);

    // 4) Cliente envía comprobante multimedia -> notificación de pago recibida
    const proofTurn = await simulateInboundTurn(tenant, {
      from: '51944555666',
      name: 'Cliente Kiri',
      text: '',
      hasMedia: true,
    });
    expect(proofTurn.reply).toContain(prof.numero);
    const payNotifs = listPanelNotifications(tenant.id).filter((n) => n.kind === 'pago');
    expect(payNotifs.length).toBeGreaterThanOrEqual(1);
  });

  it('unifica proforma cuando el cliente pide agregar ("agregues a mi proforma"), resuelve "de estos" y pregunta opción 1 vs 2 cuando es ambiguo', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-merge-choice.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Unificada',
      slug: 'importadora-unificada',
      openwa_session_id: 'wa-importadora-unificada',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
      business_profile: {
        modo_negocio: 'ventas',
        cuentas_pago: [{ tipo: 'Yape', numero: '987654321', titular: 'Importadora Unificada' }],
      },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Emite primera proforma PROF-2026-0001 por 2x Pantalla Samsung A15 = S/ 120.00
    await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'Quiero 2 pantallas Samsung A15',
    });
    await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'Conforme',
    });
    const firstEmit = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'Luis Ramos 70112244',
    });
    expect(firstEmit.reply).toContain('PROF-2026-0001');
    expect(firstEmit.reply).toContain('120.00');

    // Simular que pasaron >3 horas en conversations.context (TTL largo / fallback a BD)
    const convRow = getDb()
      .prepare('SELECT id, context FROM conversations WHERE id = ?')
      .get(firstEmit.conversationId) as { id: string; context: string };
    const ctxObj = JSON.parse(convRow.context || '{}') as { lastProforma?: { updatedAt?: string } };
    if (ctxObj.lastProforma) {
      ctxObj.lastProforma.updatedAt = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
      getDb().prepare('UPDATE conversations SET context = ? WHERE id = ?').run(JSON.stringify(ctxObj), convRow.id);
    }

    // Caso A: Frase exacta del usuario ("agregues a mi proforma") -> unifica en 1 sola proforma activa (120 + 280 = 400.00)
    const mergedTurn = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'si quiero  Audífonos TWS Call 5 de estos en 10 unidades que quiero que agregues a mi proforma',
    });
    expect(mergedTurn.reply).toContain('PROF-2026-0002');
    expect(mergedTurn.reply).toContain('400.00');
    const activeAfterA = listProformas(tenant.id).filter((p) => p.status === 'ENVIADA');
    expect(activeAfterA).toHaveLength(1);
    expect(activeAfterA[0].numero).toBe('PROF-2026-0002');
    expect(activeAfterA[0].total).toBe(400);
    expect(activeAfterA[0].items).toHaveLength(2);
    expect(listProformas(tenant.id).find((p) => p.numero === 'PROF-2026-0001')?.status).toBe('RECHAZADA');

    // Caso B: Consulta producto ("tienes Cargador USB-C?") y luego dice "agregame 2 de estos a mi proforma" (400 + 2*18 = 436.00)
    const inq = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'tienes Cargador USB-C?',
    });
    expect(inq.reply).toContain('PROF-2026-0002');
    const addPronom = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'agregame 2 de estos a mi proforma',
    });
    expect(addPronom.reply).toContain('PROF-2026-0003');
    expect(addPronom.reply).toContain('436.00');
    const activeAfterB = listProformas(tenant.id).filter((p) => p.status === 'ENVIADA');
    expect(activeAfterB).toHaveLength(1);
    expect(activeAfterB[0].total).toBe(436);
    expect(activeAfterB[0].items).toHaveLength(3);

    // Caso C: Pide otro producto sin decir si agregar o aparte -> pregunta opción 1 vs 2
    const choiceAsk = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'Quiero 2 baterias Samsung A15',
    });
    expect(choiceAsk.reply).toContain('PROF-2026-0003');
    expect(choiceAsk.reply).toContain('526.00'); // 436 + 90
    expect(choiceAsk.reply).toContain('90.00');
    expect(choiceAsk.reply).toContain('1.');
    expect(choiceAsk.reply).toContain('2.');

    // Responde "1" -> unifica en PROF-2026-0004 (526.00)
    const choice1 = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: '1',
    });
    expect(choice1.reply).toContain('PROF-2026-0004');
    expect(choice1.reply).toContain('526.00');
    expect(listProformas(tenant.id).filter((p) => p.status === 'ENVIADA')).toHaveLength(1);

    // Pide otro producto y elige "2 aparte" -> mantiene PROF-2026-0004 y crea PROF-2026-0005 aparte
    await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'Quiero 1 Cargador USB-C',
    });
    const choice2 = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: '2 aparte',
    });
    expect(choice2.reply).toContain('PROF-2026-0005');
    expect(choice2.reply).toContain('18.00');
    expect(listProformas(tenant.id).filter((p) => p.status === 'ENVIADA')).toHaveLength(2);

    // Caso D: Mensaje con errores de tipeo ("agregale ... 5 unbidades a ;la proforma") y filtro de pensamiento IA
    expect(stripAiThinking('<think>razonamiento interno</think>Hola cliente')).toBe('Hola cliente');
    expect(stripAiThinking('<thought>cadena interna</thought>Listo')).toBe('Listo');
    const typoMerge = await simulateInboundTurn(tenant, {
      from: '51944555700',
      name: 'Cliente Merge',
      text: 'tambien a la proforma agregale Audífonos TWS Call 5 de esto 5 unbidades a ;la proforma',
    });
    expect(typoMerge.reply).toContain('PROF-2026-0006');
    expect(typoMerge.reply).not.toContain('Agregale');
    expect(typoMerge.reply).toContain('158.00'); // 18.00 + 5*28.00 = 158.00
  });

  it('modalidades de pago (Yape/Plin, Bancaria, Interbancaria), foto de voucher -> Super Notificación -> confirmación o aún no llega + dirección y envío', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-voucher-flow.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant } = createTenant({
      name: 'Importadora Voucher Flow',
      slug: 'importadora-voucher-flow',
      openwa_session_id: 'wa-importadora-voucher',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
      business_profile: {
        modo_negocio: 'ventas',
        cuentas_pago: [
          { modalidad: 'yape_plin', tipo: 'Yape / Plin', titular: 'Importadora Scroll', numero: '987654321' },
          { modalidad: 'transferencia_bancaria', tipo: 'Transferencia Bancaria', banco: 'BCP', titular: 'Importadora Scroll', numero: '194-2-34567890' },
          { modalidad: 'interbancaria_cci', tipo: 'Transferencia Interbancaria', banco: 'Interbank', titular: 'Importadora Scroll', numero: '898-3001122334', cci: '00389801300112233455' },
        ],
      },
    });
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // 1) Cliente genera proforma PROF-2026-0001 (sin dirección de envío todavía)
    await simulateInboundTurn(tenant, {
      from: '51944555333',
      name: 'Valeria Cruz',
      text: 'Quiero 2 pantallas Samsung A15',
    });
    await simulateInboundTurn(tenant, {
      from: '51944555333',
      name: 'Valeria Cruz',
      text: 'Conforme',
    });
    const emitted = await simulateInboundTurn(tenant, {
      from: '51944555333',
      name: 'Valeria Cruz',
      text: 'Valeria Cruz 70223344',
    });
    expect(emitted.reply).toContain('PROF-2026-0001');
    expect(emitted.reply).toContain('Yape / Plin');
    expect(emitted.reply).toContain('Transferencia Bancaria');
    expect(emitted.reply).toContain('CCI Interbancario');
    const prof = listProformas(tenant.id)[0];

    // 2) Cliente envía foto de voucher (PNG 1x1) por transferencia interbancaria
    const fakePngB64 = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    ).toString('base64');
    const voucherTurn = await simulateInboundTurn(tenant, {
      from: '51944555333',
      name: 'Valeria Cruz',
      text: 'envio voucher transferencia interbancaria op 998877',
      hasMedia: true,
      mediaBase64: `data:image/png;base64,${fakePngB64}`,
      mediaMimeType: 'image/png',
    });
    expect(voucherTurn.reply).toContain('PROF-2026-0001');
    expect(voucherTurn.reply).toContain('998877');

    const afterVoucher = getProforma(tenant.id, prof.id)!;
    expect(afterVoucher.payment_status).toBe('EN_VERIFICACION');
    expect(afterVoucher.payment_method).toBe('Transferencia Interbancaria (CCI)');
    expect(afterVoucher.payment_ref).toBe('998877');
    expect(afterVoucher.voucher_path).toBeTruthy();
    expect(fs.existsSync(afterVoucher.voucher_path!)).toBe(true);
    expect(listPendingVerificationProformas(tenant.id)).toHaveLength(1);
    expect(listPanelNotifications(tenant.id).some((n) => n.title.includes('SUPER ALERTA'))).toBe(true);

    // 3) Admin pulsa "Aún no llega" por 1ra vez -> avisa "Estamos confirmando", alerta al admin y reitera depósito 1 vez
    const notYet1 = await runWithTransport(mockTransport, () =>
      deliverAdminPaymentDecisionToCustomer(tenant, getProforma(tenant.id, prof.id)!, 'not_yet'),
    );
    expect(notYet1.remindedNow).toBe(true);
    expect(notYet1.replyText).toContain('Estamos confirmando');
    expect(notYet1.replyText).toContain('no olvides realizar o completar el depósito');
    expect(getProforma(tenant.id, prof.id)!.payment_status).toBe('AUN_NO_LLEGA');
    expect(getProforma(tenant.id, prof.id)!.payment_reminded).toBe(1);
    expect(listPanelNotifications(tenant.id).some((n) => n.kind === 'asesor' && n.title.includes(prof.numero))).toBe(true);

    // 4) Admin pulsa "Aún no llega" por 2da vez -> NO repite el recordatorio del depósito
    const notYet2 = await runWithTransport(mockTransport, () =>
      deliverAdminPaymentDecisionToCustomer(tenant, getProforma(tenant.id, prof.id)!, 'not_yet'),
    );
    expect(notYet2.remindedNow).toBe(false);
    expect(notYet2.replyText).toContain('Estamos confirmando');
    expect(notYet2.replyText).not.toContain('no olvides realizar o completar el depósito');

    // 5) Admin pulsa "Confirmar depósito" -> PAGADO + PARA_ENVIAR, agradece, anuncia empaquetado y pide dirección
    const skuBought = prof.items[0].sku;
    const stockBefore = getCatalogItem(tenant.id, skuBought)!.stock!;
    const confirmed = await runWithTransport(mockTransport, () =>
      deliverAdminPaymentDecisionToCustomer(tenant, getProforma(tenant.id, prof.id)!, 'confirm'),
    );
    expect(confirmed.needsAddress).toBe(true);
    expect(confirmed.replyText).toContain('Muchas gracias por tu compra');
    expect(confirmed.replyText).toContain('empaquetado para su envío');
    expect(confirmed.replyText).toContain('dirección');
    const paidProf = getProforma(tenant.id, prof.id)!;
    expect(paidProf.payment_status).toBe('PAGADO');
    expect(paidProf.dispatch_status).toBe('PARA_ENVIAR');
    expect(paidProf.status).toBe('ACEPTADA');
    expect(getCatalogItem(tenant.id, skuBought)!.stock).toBe(stockBefore - 2);

    // 6) Cliente envía su dirección de envío -> se guarda automáticamente en la proforma
    const addrReply = await simulateInboundTurn(tenant, {
      from: '51944555333',
      name: 'Valeria Cruz',
      text: 'Av. Javier Prado 1520 San Isidro, recibe Valeria Cruz',
    });
    expect(addrReply.reply).toContain('Av. Javier Prado 1520 San Isidro');
    expect(getProforma(tenant.id, prof.id)!.delivery_address).toBe('Av. Javier Prado 1520 San Isidro, recibe Valeria Cruz');

    // 7) Admin marca pedido como ENVIADO -> estado CERRADA + ENVIADO
    const shipped = await runWithTransport(mockTransport, () =>
      deliverAdminPaymentDecisionToCustomer(tenant, getProforma(tenant.id, prof.id)!, 'shipped'),
    );
    expect(shipped.replyText).toContain('enviado / despachado');
    const finalProf = getProforma(tenant.id, prof.id)!;
    expect(finalProf.dispatch_status).toBe('ENVIADO');
    expect(finalProf.status).toBe('CERRADA');
    expect(getCatalogItem(tenant.id, skuBought)!.stock).toBe(stockBefore - 2); // sin doble descuento
  });

  it('genera Catálogo PDF por categorías respetando checkboxes de columnas, lo envía al pedir catálogo y aplica descuentos por cantidad', async () => {
    const samplePath = await generateSampleCatalog(path.join(tmpDir, 'catalogo-pdf-desc.xlsx'));
    const headers = ['CÓDIGO', 'DESCRIPCIÓN', 'FAMILIA', 'STOCK', 'PRECIO_VENTA', 'MARCA', 'MODELO', 'CALIDAD'];
    const mapping = autoDetectMapping(headers);
    const { tenant: rawTenant } = createTenant({
      name: 'Importadora Mayorista PDF',
      slug: 'importadora-mayorista-pdf',
      openwa_session_id: 'wa-importadora-mayorista-pdf',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: { type: 'excel', file: samplePath, headerRow: 1, mapping },
      business_profile: {
        modo_negocio: 'ventas',
        catalogo_pdf: {
          habilitado: true,
          solo_con_stock: true,
          mostrar_marca: true,
          mostrar_modelo: true,
          mostrar_calidad: false,
          mostrar_stock: false,
          mostrar_precio: true,
          mostrar_descuentos: true,
          mostrar_sku: false,
          mostrar_nombre: false,
        },
        reglas_descuento: [
          {
            id: 'desc-pantallas-30',
            activo: true,
            aplica_a: 'categoria',
            valor_filtro: 'Pantallas',
            cantidad_minima: 30,
            tipo_descuento: 'porcentaje',
            valor_descuento: 10,
          },
        ],
      },
    });
    const tenant = getTenant(rawTenant.id)!;
    invalidateLicenseCache(tenant.id);
    await syncCatalog(tenant);

    // Asegurar stock suficiente para 20 + 10 = 30 pantallas
    for (const item of listCatalog(tenant.id, { pageSize: 100 }).items) {
      if (item.categoria === 'Pantallas') setCatalogItemStock(tenant.id, item.sku, 40);
    }

    // 1) HTML del catálogo incluye solo Marca, Modelo y Precio (y NO Stock ni Calidad), además de la regla de descuento
    const catHtml = await renderCatalogHtml(tenant);
    expect(catHtml.totalItems).toBeGreaterThanOrEqual(3);
    expect(catHtml.categoriesCount).toBeGreaterThanOrEqual(2);
    expect(catHtml.html).toContain('<th>Marca</th>');
    expect(catHtml.html).toContain('<th>Modelo</th>');
    expect(catHtml.html).toContain('Precio</th>');
    expect(catHtml.html).not.toContain('Stock</th>');
    expect(catHtml.html).not.toContain('<th>Calidad</th>');
    expect(catHtml.html).toContain('30+');
    expect(catHtml.html).toContain('10% de descuento');

    // 2) Renderiza un PDF válido en disco
    const rendered = await renderCatalogPdf(tenant);
    expect(fs.existsSync(rendered.filePath)).toBe(true);
    expect(fs.readFileSync(rendered.filePath).slice(0, 4).toString()).toBe('%PDF');

    // 3) Cliente pide catálogo por WhatsApp -> responde en UNA sola burbuja con kind='file' y payload.catalogPdf=true
    const catTurn = await simulateInboundTurn(tenant, {
      from: '51944555888',
      name: 'Mayorista Norte',
      text: 'hola pasame tu catalogo en pdf por favor',
    });
    expect(catTurn.accepted).toBe(true);
    expect(catTurn.reply).toContain('Catálogo actualizado en PDF');
    const msgsCat = (catTurn.messages ?? []) as { direction: string; kind: string; payload: string | null }[];
    const outCatMsgs = msgsCat.filter((m) => m.direction === 'out');
    expect(outCatMsgs).toHaveLength(1);
    expect(outCatMsgs[0].kind).toBe('file');
    const catPayload = JSON.parse(outCatMsgs[0].payload || '{}') as { catalogPdf?: boolean; filename?: string };
    expect(catPayload.catalogPdf).toBe(true);
    expect(catPayload.filename).toBe('Catalogo-importadora-mayorista-pdf.pdf');

    // 4) Cliente cotiza 20 pantallas A15 (60 c/u = 1200) + 10 pantallas iPhone 11 (145 c/u = 1450) -> 30 pantallas -> 10% dscto (2650 - 265 = 2385)
    const quoteTurn = await simulateInboundTurn(tenant, {
      from: '51944555888',
      name: 'Mayorista Norte',
      text: 'quiero 20 pantallas Samsung A15 y 10 pantallas iPhone 11',
    });
    expect(quoteTurn.reply).toContain('2650.00');
    expect(quoteTurn.reply).toContain('265.00');
    expect(quoteTurn.reply).toContain('2385.00');

    // 5) Confirma y entrega datos -> Proforma persistida con discount=265, total=2385 y PDF con fila de descuento
    const confTurn = await simulateInboundTurn(tenant, {
      from: '51944555888',
      name: 'Mayorista Norte',
      text: 'conforme',
    });
    expect(confTurn.reply).toContain('DNI');

    const emitTurn = await simulateInboundTurn(tenant, {
      from: '51944555888',
      name: 'Mayorista Norte',
      text: 'Mayorista Norte, DNI 44556677',
    });
    expect(emitTurn.reply).toContain('2385.00');
    const proformas = listProformas(tenant.id);
    expect(proformas).toHaveLength(1);
    expect(proformas[0].subtotal).toBe(2650);
    expect(proformas[0].discount).toBe(265);
    expect(proformas[0].total).toBe(2385);

    const profHtml = await renderProformaHtml({
      tenant,
      proforma: proformas[0],
      customerName: 'Mayorista Norte',
      customerPhone: '51944555888',
    });
    expect(profHtml).toContain('Descuento');
    expect(profHtml).toContain('265.00');
    expect(profHtml).toContain('2,385.00');
  });

  it('valida y rota credenciales cifradas de Super Admin sin exponer valores por defecto', () => {
    expect(verifySuperAdminLogin('test-root@internal.local', 'TestOnly_Secret_99x!')).toBe(true);
    expect(verifySuperAdminLogin('test-root@internal.local', 'clave-incorrecta')).toBe(false);
    expect(verifySuperAdminLogin('', '')).toBe(false);

    const saved = saveSuperAdminCredentials('dueno@acochoba.com', 'ClaveSuperSegura2026!');
    expect(saved.email).toBe('dueno@acochoba.com');
    expect(getEffectiveSuperAdminEmail()).toBe('dueno@acochoba.com');
    expect(verifySuperAdminLogin('dueno@acochoba.com', 'ClaveSuperSegura2026!')).toBe(true);
    expect(verifySuperAdminLogin('test-root@internal.local', 'TestOnly_Secret_99x!')).toBe(false);
  });

  it('autodetecta Excel real de PANTALLAS con título en fila 1, encabezados en fila 3 y modelos duplicados sin SKU ni categoría', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const { ExcelAdapter } = await import('../src/adapters/datasource/excel.adapter.js');

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Hoja1');
    ws.addRow(['LISTA MAYORISTA PANTALLAS']);
    ws.addRow([]);
    ws.addRow(['MARCA', 'MODELO', 'CALIDAD', 'PRECIO', 'STOCK']);
    ws.addRow(['Samsung', 'A21s', 'Incell', 'S/ 55.00', 10]);
    ws.addRow(['Samsung', 'A21s', 'Original', 'S/ 110.00', 4]);
    ws.addRow(['Xiaomi', 'Redmi Note 12', 'OLED', '140', 6]);

    const xlsxPath = path.join(tmpDir, 'pantallas-reales.xlsx');
    await wb.xlsx.writeFile(xlsxPath);

    const previewAdapter = new ExcelAdapter({ file: xlsxPath, mapping: { precios: {}, atributos: {} } });
    const inspected = await previewAdapter.previewRows(5);
    expect(inspected.headerRow).toBe(3);
    expect(inspected.headers).toEqual(['MARCA', 'MODELO', 'CALIDAD', 'PRECIO', 'STOCK']);

    const detected = autoDetectMapping(inspected.headers, inspected.rows);
    expect(detected.nombre).toBe('MODELO');
    expect(detected.precios.venta).toBe('PRECIO');
    expect(detected.stock).toBe('STOCK');
    expect(detected.atributos.marca).toBe('MARCA');
    expect(detected.atributos.calidad).toBe('CALIDAD');

    const { tenant } = createTenant({
      name: 'Pantallas Express',
      slug: 'pantallas-express',
      openwa_session_id: 'wa-pantallas-express',
      status: 'ACTIVO',
      valid_until: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      data_source_type: 'excel',
      data_source_config: {
        type: 'excel',
        file: xlsxPath,
        headerRow: inspected.headerRow,
        defaultCategoria: 'PANTALLAS',
        allSheets: true,
        mapping: detected,
      },
    });

    const sync = await syncCatalog(tenant);
    expect(sync.ok).toBe(true);
    expect(sync.items).toBe(3);

    const cat = listCatalog(tenant.id, { pageSize: 20 });
    expect(cat.total).toBe(3);
    expect(cat.items.every((i) => i.categoria === 'PANTALLAS')).toBe(true);
    expect(new Set(cat.items.map((i) => i.sku)).size).toBe(3);
    const incell = cat.items.find((i) => i.nombre.includes('Incell'));
    const orig = cat.items.find((i) => i.nombre.includes('Original'));
    expect(incell?.precios.venta).toBe(55);
    expect(orig?.precios.venta).toBe(110);

    // Verifica que el motor PDF vectorial dibuje tablas reales y no una lista con "|"
    const { renderVectorPdfFromHtml } = await import('../src/adapters/pdf/vector-pdf.js');
    const catHtml = await renderCatalogHtml(tenant);
    expect(catHtml.html).toContain('id="arm-pdf-spec"');
    const vecCatalogPdf = renderVectorPdfFromHtml(catHtml.html).toString('latin1');
    expect(vecCatalogPdf.startsWith('%PDF-1.4\n%ARM-VECTOR-V2')).toBe(true);
    expect(vecCatalogPdf).toContain('re f');
    expect(vecCatalogPdf).not.toContain('| INCELL |');
  });

  it('configura presets y resuelve verticales para los 5 rubros definidos', () => {
    const odonto = getOnboardingPreset('medica', 'Sonrisa', 'odontologia');
    expect(odonto.tipo_reserva).toBe('clinica_medica');
    expect(odonto.etiqueta).toBe('Cita odontológica');
    expect(odonto.captura_historial_clinico).toBe(true);

    const general = getOnboardingPreset('medica', 'Salud', 'consultorio');
    expect(general.tipo_reserva).toBe('clinica_medica');
    expect(general.etiqueta).toBe('Cita médica');
    expect(general.duracion_min).toBe(30);

    const psico = getOnboardingPreset('medica', 'Mente Sana', 'psicologia');
    expect(psico.tipo_reserva).toBe('clinica_medica');
    expect(psico.etiqueta).toBe('Sesión psicológica');
    expect(psico.duracion_min).toBe(50);

    const hotel = getOnboardingPreset('hotel', 'Hotel Sol');
    expect(hotel.tipo_reserva).toBe('hotel_hospedaje');
    expect(hotel.requiere_pago).toBe(true);
    expect(hotel.captura_historial_clinico).toBe(false);

    const evento = getOnboardingPreset('reunion', 'Centro Eventos');
    expect(evento.tipo_reserva).toBe('salon_servicio');
    expect(evento.etiqueta).toBe('Reserva de evento / reunión');
    expect(evento.captura_historial_clinico).toBe(false);
    expect(evento.pide_personas).toBe(true);

    const mkTenant = (rubro: string) =>
      createTenant({
        name: `Negocio ${rubro}`,
        status: 'ACTIVO',
        valid_until: '2027-12-31',
        business_profile: { modo_negocio: 'reservas', rubro },
      }).tenant;

    expect(resolveReservationVertical(mkTenant('Consultorio Odontológico'))).toBe('clinica_medica');
    expect(resolveReservationVertical(mkTenant('Consultorio General'))).toBe('clinica_medica');
    expect(resolveReservationVertical(mkTenant('Consultorio Psicológico'))).toBe('clinica_medica');
    expect(resolveReservationVertical(mkTenant('Hotelería'))).toBe('hotel_hospedaje');
    expect(resolveReservationVertical(mkTenant('Reuniones para Evento'))).toBe('salon_servicio');
  });

  it('asigna roles de IA diferenciados para ventas, reservas y modo mixto', () => {
    const ventasTenant = createTenant({
      name: 'Tienda General',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: { modo_negocio: 'ventas' },
    }).tenant;
    const ventasPrompt = businessSystemPrompt(ventasTenant, '');
    expect(ventasPrompt).toContain('MODO DE OPERACIÓN: Ventas y Catálogo (General)');
    expect(ventasPrompt).not.toContain('CATEGORÍA DE RESERVAS');

    const odontoTenant = createTenant({
      name: 'Dental Plus',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: { modo_negocio: 'reservas', rubro: 'Consultorio Odontológico' },
    }).tenant;
    const odontoPrompt = businessSystemPrompt(odontoTenant, '');
    expect(odontoPrompt).toContain('MODO DE OPERACIÓN: Reservas / Agenda');
    expect(odontoPrompt).toContain('Consultorio Odontológico');
    expect(odontoPrompt).toContain('admisión odontológica');

    const hotelTenant = createTenant({
      name: 'Hotel Kazua',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: { modo_negocio: 'reservas', rubro: 'Hotelería' },
    }).tenant;
    expect(businessSystemPrompt(hotelTenant, '')).toContain('Hotelería / Hospedaje');

    const eventoTenant = createTenant({
      name: 'Salón Central',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: { modo_negocio: 'reservas', rubro: 'Reuniones para Evento' },
    }).tenant;
    expect(businessSystemPrompt(eventoTenant, '')).toContain('Reuniones para Evento');

    const mixtoTenant = createTenant({
      name: 'Clínica + Farmacia',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: { modo_negocio: 'mixto', rubro: 'Consultorio General' },
    }).tenant;
    const mixtoPrompt = businessSystemPrompt(mixtoTenant, '');
    expect(mixtoPrompt).toContain('MODO DE OPERACIÓN: Mixto (Ventas de Catálogo + Reservas)');
    expect(mixtoPrompt).toContain('ROL DUAL:');
    expect(mixtoPrompt).toContain('Consultorio General / Clínica');
  });

  it('persiste datos faltantes (RUC, teléfono del dueño, dirección y rubro) al completar onboarding', async () => {
    const Fastify = (await import('fastify')).default;
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');

    const app = Fastify();
    registerPanelRoutes(app);

    const { tenant } = createTenant({
      name: 'Hotel Prueba Onboarding',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: { modo_negocio: 'reservas', onboarding_completed: false },
    });
    const token = signTenantToken(tenant.id);

    const statusBefore = await app.inject({
      method: 'GET',
      url: '/api/panel/onboarding/status',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(statusBefore.statusCode).toBe(200);
    expect(statusBefore.json()).toEqual({ completed: false, modo: 'reservas' });

    const completeRes = await app.inject({
      method: 'POST',
      url: '/api/panel/onboarding/complete',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        tipo: 'hotel',
        nombre_negocio: 'Hotel Kazua Test',
        rubro: 'Hotelería',
        ruc: '20601234567',
        telefono_dueno: '51987654321',
        contacto_email: 'dueno@kazua.pe',
        direccion: 'Av. Los Pinos 450',
      },
    });
    expect(completeRes.statusCode).toBe(200);
    expect(completeRes.json()).toEqual({ ok: true, tipo_reserva: 'hotel_hospedaje' });

    const updated = getTenant(tenant.id)!;
    expect(updated.name).toBe('Hotel Kazua Test');
    expect(updated.ruc).toBe('20601234567');
    expect(updated.phone).toBe('51987654321');
    expect(updated.business_profile.rubro).toBe('Hotelería');
    expect(updated.business_profile.contacto_telefono).toBe('51987654321');
    expect(updated.business_profile.notificar_telefonos).toContain('51987654321');
    expect(updated.business_profile.contacto_email).toBe('dueno@kazua.pe');
    expect(updated.business_profile.direccion).toBe('Av. Los Pinos 450');
    expect(updated.business_profile.onboarding_completed).toBe(true);

    await app.close();
  });

  it('hotelería normaliza calidades de habitación y paquetes todo incluido y la IA los ofrece correctamente', async () => {
    const { tenant } = createTenant({
      name: 'Hotel Kazua Resort',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
        rubro: 'Hotelería',
        reservas: {
          tipo_reserva: 'hotel_hospedaje',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '22:00',
          hora_checkin: '14:00',
          hora_checkout: '11:00',
          habitaciones_tipos: [
            { nombre: 'Estándar', cantidad: 4, precio_noche: 110, capacidad_personas: 2, descripcion: 'Cama 2 plazas, TV, WiFi' },
            { nombre: 'Suite VIP', cantidad: 2, precio_noche: 280, capacidad_personas: 2, descripcion: 'Jacuzzi y balcón' },
          ],
          promociones: [
            {
              nombre: 'Paquete Mes Patrio Todo Incluido',
              descripcion: 'Incluye alimentación completa y traslados',
              precio: 950,
              noches: 3,
              tipo_habitacion: 'Suite VIP',
              servicios_incluidos: ['Todo incluido', 'Restaurante', 'Transporte'],
              vigencia: 'Mes Patrio (26-30 Julio)',
              personas: 2,
              activo: true,
            },
          ],
        },
      },
    });
    invalidateLicenseCache(tenant.id);

    const cfg = getReservationSettings(tenant);
    expect(cfg.habitaciones_tipos).toHaveLength(2);
    expect(cfg.habitaciones_unidades).toEqual([
      'Estándar #1',
      'Estándar #2',
      'Estándar #3',
      'Estándar #4',
      'Suite VIP #1',
      'Suite VIP #2',
    ]);
    expect(cfg.promociones[0].servicios_incluidos).toEqual(['Todo incluido', 'Restaurante', 'Transporte']);

    expect(estimateReservationAmount(tenant, cfg, 'Suite VIP', 2)).toBe(560);
    expect(estimateReservationAmount(tenant, cfg, 'Suite VIP', 3, 'Paquete Mes Patrio Todo Incluido')).toBe(950);

    const prompt = businessSystemPrompt(tenant, '');
    expect(prompt).toContain('Suite VIP: 2 unidad(es)');
    expect(prompt).toContain('S/ 280.00 por noche');
    expect(prompt).toContain('Paquete Mes Patrio Todo Incluido');
    expect(prompt).toContain('Incluye: Todo incluido, Restaurante, Transporte');
    expect(prompt).toContain('Mes Patrio (26-30 Julio)');

    const inquiry = await simulateInboundTurn(tenant, {
      from: '51977665544',
      text: 'Hola, qué promociones tienen para Mes Patrio con transporte y restaurante?',
    });
    expect(inquiry.accepted).toBe(true);
    expect(inquiry.reply).toContain('Paquete Mes Patrio Todo Incluido');
    expect(inquiry.reply).toContain('Suite VIP');
  });

  it('odontograma, mapa corporal, sugerencia de horarios en 6 días y follow-up con receta por WhatsApp', async () => {
    const Fastify = (await import('fastify')).default;
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');

    const app = Fastify();
    registerPanelRoutes(app);

    const { tenant } = createTenant({
      name: 'Clínica Sonrisa Integral',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
        rubro: 'Consultorio Odontológico',
        reservas: {
          tipo_reserva: 'clinica_medica',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '18:00',
          duracion_min: 30,
          capacidad: 1,
          captura_historial_clinico: true,
        },
      },
    });
    const token = signTenantToken(tenant.id);
    const patient = saveCustomerFromPanel(tenant.id, {
      name: 'Lucía Paredes',
      phone: '51966554433',
      dni_ruc: '44556677',
    });

    const chartJson = JSON.stringify({
      kind: 'odontograma',
      teeth: [
        {
          tooth: 16,
          toothType: 'Primer molar superior derecho',
          status: 'Caries',
          exceptionality: 'Sensibilidad extrema',
          note: 'Caries oclusal profunda',
        },
      ],
    });

    const createRec = await app.inject({
      method: 'POST',
      url: `/api/panel/customers/${patient.id}/medical-records`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        especialidad: 'Odontología',
        motivo_consulta: 'Dolor en molar superior derecho',
        diagnostico: 'Caries profunda pieza 16',
        tratamiento: 'Curación provisional',
        receta_medica: 'Amoxicilina 500mg c/8h por 5 días + Ibuprofeno 400mg',
        indicaciones: 'Evitar alimentos duros',
        chart_data: chartJson,
      },
    });
    expect(createRec.statusCode).toBe(200);
    const createdRecord = createRec.json().record;
    expect(createdRecord.receta_medica).toContain('Amoxicilina 500mg');
    expect(createdRecord.chart_data).toContain('Primer molar superior derecho');

    const suggestRes = await app.inject({
      method: 'GET',
      url: '/api/panel/reservations/suggest-slots?inDays=6',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(suggestRes.statusCode).toBe(200);
    const suggestBody = suggestRes.json();
    expect(suggestBody.slots.length).toBeGreaterThan(0);
    expect(suggestBody.recommendation).toContain('horario');

    const followRes = await app.inject({
      method: 'POST',
      url: `/api/panel/medical-records/${createdRecord.id}/follow-up`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        fecha: suggestBody.targetDate,
        hora: suggestBody.slots[0],
        servicio: 'Control odontológico',
        receta_medica: 'Amoxicilina 500mg c/8h por 5 días',
        indicaciones: 'Regresar en 6 días para curación definitiva',
        notify: true,
      },
    });
    expect(followRes.statusCode).toBe(200);
    const followBody = followRes.json();
    expect(followBody.ok).toBe(true);
    expect(followBody.reservation.fecha).toBe(suggestBody.targetDate);
    expect(followBody.whatsappMessage).toContain('Amoxicilina 500mg');
    expect(followBody.whatsappMessage).toContain(followBody.reservation.codigo);
    expect(followBody.waMeUrl).toContain('https://wa.me/51966554433');

    await app.close();
  });

  it('negocio nuevo inicia con WhatsApp sin vincular y detecta al instante desconexión creando alerta', async () => {
    resetWhatsAppMonitorState();
    const { tenant } = createTenant({
      name: 'Hotel Kazua Nuevo',
      slug: `hotel-kazua-nuevo-${Date.now()}`,
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
        reservas: { tipo_reserva: 'hotel_hospedaje' },
      },
    });

    const mockStatus = await mockTransport.getSessionStatus(tenant.openwa_session_id!);
    expect(mockStatus.online).toBe(false);
    expect(mockStatus.state).toBe('NOT_LINKED');
    expect(mockStatus.mockMode).toBe(true);

    const { default: Fastify } = await import('fastify');
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');
    const app = Fastify({ logger: false });
    registerPanelRoutes(app);
    const token = signTenantToken(tenant.id);

    const sessRes = await app.inject({
      method: 'GET',
      url: '/api/panel/session',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(sessRes.statusCode).toBe(200);
    expect(sessRes.json().online).toBe(false);
    expect(sessRes.json().state).toBe('NOT_LINKED');
    expect(sessRes.json().mockMode).toBe(true);

    // Simular desconexión instantánea vía webhook OpenWA + transición online -> offline
    const extracted = extractOpenWaSessionStatusEvents({
      event: 'session.disconnected',
      sessionId: tenant.openwa_session_id,
      data: { status: 'logged_out', reason: 'Cerrado desde la app móvil' },
    });
    expect(extracted).toHaveLength(1);
    expect(extracted[0].online).toBe(false);
    expect(extracted[0].status).toBe('logged_out');

    const firstOnline = observeWhatsAppSessionState(tenant, { online: true, state: 'ready', phone: '51999111222' }, 'poll');
    expect(firstOnline.justDisconnected).toBe(false);

    const disconnectObs = observeWhatsAppSessionState(
      tenant,
      { online: false, state: extracted[0].status, error: extracted[0].reason },
      'webhook',
    );
    expect(disconnectObs.justDisconnected).toBe(true);

    // No duplicar notificación ante otro poll inmediato mientras sigue desconectado
    const secondPoll = observeWhatsAppSessionState(tenant, { online: false, state: 'logged_out' }, 'poll');
    expect(secondPoll.justDisconnected).toBe(false);

    const notifs = listPanelNotifications(tenant.id).filter((n) => n.kind === 'whatsapp');
    expect(notifs).toHaveLength(1);
    expect(notifs[0].title).toContain('WhatsApp desconectado');
    expect(notifs[0].body).toContain('Cerrado desde la app móvil');

    await app.close();
  });

  it('recordatorios automáticos envían 1 día antes y 1 hora antes sin duplicar', async () => {
    const { tenant } = createTenant({
      name: 'Consultorio Dental Recordatorios',
      slug: `dental-rem-${Date.now()}`,
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
        direccion: 'Av. Arequipa 1234',
        reservas: {
          tipo_reserva: 'clinica_medica',
          etiqueta: 'Cita odontológica',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '21:00',
          duracion_min: 30,
          auto_recordatorio: true,
          captura_historial_clinico: true,
          zona_horaria: 'America/Lima',
        },
      },
    });

    const patient = saveCustomerFromPanel(tenant.id, {
      name: 'Carlos Mendoza',
      phone: '51944556677',
      dni_ruc: '40506070',
    });

    // Fecha base fija en Lima (UTC-5): 2027-06-15 09:05 America/Lima => 2027-06-15T14:05:00Z
    const baseNow = new Date('2027-06-15T14:05:00Z');
    const cToday = createReservation(tenant, {
      fecha: '2027-06-15',
      hora: '10:00',
      customer_id: patient.id,
      customer_name: 'Carlos Mendoza',
      customer_phone: '51944556677',
      servicio: 'Control de ortodoncia',
      notas: 'Traer placa panorámica',
      status: 'CONFIRMADA',
      source: 'panel',
      force: true,
    });
    const cTomorrow = createReservation(tenant, {
      fecha: '2027-06-16',
      hora: '11:00',
      customer_id: patient.id,
      customer_name: 'Carlos Mendoza',
      customer_phone: '51944556677',
      servicio: 'Curación dental',
      status: 'CONFIRMADA',
      source: 'panel',
      force: true,
    });
    expect(cToday.ok && cTomorrow.ok).toBe(true);

    const sentTexts: string[] = [];
    const customSpyTransport = {
      ...mockTransport,
      sendText: async (_s: string, _c: string, text: string) => {
        sentTexts.push(text);
        return { ok: true, messageId: `spy_${sentTexts.length}` };
      },
      sendFile: mockTransport.sendFile.bind(mockTransport),
    };

    const sweep1 = await runWithTransport(customSpyTransport, () =>
      runAppointmentReminderSweep({ now: baseNow, forceLive: true }),
    );
    expect(sweep1.dayBefore).toBe(1);
    expect(sweep1.hourBefore).toBe(1);
    expect(sweep1.total).toBe(2);
    expect(sentTexts.some((m) => m.includes('mañana') && m.includes('Curación dental'))).toBe(true);
    expect(sentTexts.some((m) => m.includes('1 hora') && m.includes('Control de ortodoncia'))).toBe(true);

    // Segunda pasada en la misma ventana: no debe duplicar ni el de 1d ni el de 1h
    const sweep2 = await runWithTransport(customSpyTransport, () =>
      runAppointmentReminderSweep({ now: baseNow, forceLive: true }),
    );
    expect(sweep2.total).toBe(0);

    // Avanzar al día siguiente 50 minutos antes de la cita de las 11:00 (2027-06-16 10:10 Lima => 15:10Z)
    const nextDayNow = new Date('2027-06-16T15:10:00Z');
    const sweep3 = await runWithTransport(customSpyTransport, () =>
      runAppointmentReminderSweep({ now: nextDayNow, forceLive: true }),
    );
    expect(sweep3.hourBefore).toBe(1);
    expect(sweep3.dayBefore).toBe(0);
    expect(sentTexts.some((m) => m.includes('1 hora') && m.includes('Curación dental'))).toBe(true);
  });

  it('envía información completa de paquete hotelero por WhatsApp en consulta, confirmación y endpoint del panel', async () => {
    const { tenant } = createTenant({
      name: 'Hotel Kazua Resort',
      slug: `hotel-kazua-pkg-${Date.now()}`,
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
        direccion: 'Malecón Sur 450, Lima',
        cuentas_pago: [{ tipo: 'Yape', titular: 'Hotel Kazua SAC', numero: '987654321' }],
        reservas: {
          tipo_reserva: 'hotel_hospedaje',
          etiqueta: 'Reserva de habitación',
          dias: [0, 1, 2, 3, 4, 5, 6],
          hora_inicio: '08:00',
          hora_fin: '22:00',
          hora_checkin: '14:00',
          hora_checkout: '12:00',
          requiere_pago: true,
          servicios: ['Piscina temperada', 'WiFi fibra'],
          habitaciones_tipos: [
            { nombre: 'Suite Matrimonial', cantidad: 3, capacidad_personas: 2, precio_noche: 350 },
          ],
          promociones: [
            {
              nombre: 'Mes Patrio Todo Incluido',
              tipo_habitacion: 'Suite Matrimonial',
              noches: 3,
              personas: 2,
              precio: 950,
              vigencia: '26 al 30 de julio',
              servicios_incluidos: ['Restaurante todo incluido', 'Transporte aeropuerto', 'Desayuno buffet'],
              descripcion: 'Late check-out sujeto a disponibilidad',
              activo: true,
            },
          ],
        },
      },
    });

    const pkgText = formatHotelPackageWhatsAppMessage(tenant, {
      promo: tenant.business_profile.reservas?.promociones?.[0],
      fecha: '2027-07-26',
      noches: 3,
      personas: 2,
      includePaymentAccounts: true,
    });
    expect(pkgText).toContain('Hotel Kazua Resort');
    expect(pkgText).toContain('Suite Matrimonial');
    expect(pkgText).toContain('Mes Patrio Todo Incluido');
    expect(pkgText).toContain('Restaurante todo incluido');
    expect(pkgText).toContain('Yape');

    const res = createReservation(tenant, {
      fecha: '2027-07-26',
      hora: '14:00',
      servicio: 'Suite Matrimonial',
      promocion: 'Mes Patrio Todo Incluido',
      noches: 3,
      personas: 2,
      customer_name: 'Sofía Vargas',
      customer_phone: '51988776655',
      customer_dni: '77889900',
      source: 'whatsapp',
      force: true,
    });
    expect(res.ok && res.reservation).toBeTruthy();

    const remindHotel = await sendReservationReminder(tenant, res.reservation!.id, { stage: 'day_before' });
    expect(remindHotel.message).toContain('Mes Patrio Todo Incluido');
    expect(remindHotel.message).toContain('Suite Matrimonial');
    expect(remindHotel.message).toContain('Restaurante todo incluido');
    expect(remindHotel.message).toContain('Transporte aeropuerto');
    expect(remindHotel.message).toContain('Desayuno buffet');
    expect(remindHotel.message).toContain('26 al 30 de julio');
    expect(remindHotel.message).toContain('950.00');
    expect(remindHotel.message).toContain('Yape');

    const sentPaymentMsgs: string[] = [];
    const spyTransport = {
      ...mockTransport,
      sendText: async (_s: string, _c: string, text: string) => {
        sentPaymentMsgs.push(text);
        return { ok: true, messageId: 'p1' };
      },
      sendFile: async (_s: string, _c: string, _f: string, caption: string) => {
        sentPaymentMsgs.push(caption);
        return { ok: true, messageId: 'f1' };
      },
    };
    const confirmed = await runWithTransport(spyTransport, () =>
      confirmReservationPayment(tenant, res.reservation!.id, { amount: 950 }),
    );
    expect(confirmed.ok).toBe(true);
    expect(sentPaymentMsgs.some((m) => m.includes('Mes Patrio Todo Incluido') && m.includes('Restaurante todo incluido') && m.includes('Transporte aeropuerto'))).toBe(true);

    const { default: Fastify } = await import('fastify');
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');
    const app = Fastify({ logger: false });
    registerPanelRoutes(app);
    const token = signTenantToken(tenant.id);

    const sendPkgRes = await app.inject({
      method: 'POST',
      url: '/api/panel/reservations/send-package',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        phone: '51988776655',
        promoName: 'Mes Patrio Todo Incluido',
        customerName: 'Sofía Vargas',
      },
    });
    expect(sendPkgRes.statusCode).toBe(200);
    const body = sendPkgRes.json();
    expect(body.ok).toBe(true);
    expect(body.message).toContain('Mes Patrio Todo Incluido');
    expect(body.message).toContain('Restaurante todo incluido');
    expect(body.message).toContain('Transporte aeropuerto');
    expect(body.waMeUrl).toContain('https://wa.me/51988776655');

    await app.close();
  });

  it('restaura backup global .zip (backup-global-armscroll-*.zip) y archivos adjuntos desde Super Admin', async () => {
    const { config } = await import('../src/config.js');
    const { deleteTenant } = await import('../src/services/tenants.service.js');
    const { registerSuperAdminRoutes } = await import('../src/routes/superadmin.routes.js');
    const { registerAuthRoutes } = await import('../src/routes/auth.routes.js');
    const { signSuperToken } = await import('../src/lib/jwt.js');
    const { default: Fastify } = await import('fastify');

    const { tenant } = createTenant({
      name: 'Empresa Global Restore Test',
      slug: `global-restore-${Date.now()}`,
      email: 'goriak@scroll.com',
      panel_password: 'DbakqsugN6',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
    });

    const uploadDir = path.join(config.paths.uploads, tenant.id);
    fs.mkdirSync(uploadDir, { recursive: true });
    const logoPath = path.join(uploadDir, 'logo-test.png');
    fs.writeFileSync(logoPath, Buffer.from('fake-png-content'));

    const globalZip = await buildPlatformBackupZip();
    expect(globalZip.filename).toMatch(/^backup-global-armscroll-.*\.zip$/);
    expect(globalZip.buffer.subarray(0, 2).toString('utf8')).toBe('PK');

    // Borrar empresa y archivo subido para comprobar restauración completa
    deleteTenant(tenant.id);
    fs.unlinkSync(logoPath);
    expect(getTenant(tenant.id)).toBeNull();
    expect(fs.existsSync(logoPath)).toBe(false);

    // 1) Restaurar directamente desde ZIP global (fusión segura por defecto + copia previa automática)
    const directRes = await restorePlatformSqliteBackupBuffer(globalZip.buffer);
    expect(directRes.ok).toBe(true);
    expect(directRes.format).toBe('zip');
    expect(directRes.tenantsCount).toBeGreaterThanOrEqual(1);
    expect(directRes.restoredFiles).toBeGreaterThanOrEqual(1);
    expect(directRes.preRestoreBackup).toMatch(/^backup-global-pre-restore-.*\.zip$/);
    expect(getTenant(tenant.id)?.name).toBe('Empresa Global Restore Test');
    expect(fs.existsSync(logoPath)).toBe(true);

    // 2) Debe rechazar un ZIP de empresa individual en restauración global
    const tenantZip = await buildTenantBackupZip(getTenant(tenant.id)!);
    await expect(restorePlatformSqliteBackupBuffer(tenantZip.buffer)).rejects.toThrow(/sola empresa/i);

    // 3) Restaurar vía endpoint HTTP POST /api/super-admin/backup/restore con el ZIP
    deleteTenant(tenant.id);
    expect(getTenant(tenant.id)).toBeNull();

    const app = Fastify({ logger: false, bodyLimit: 50 * 1024 * 1024 });
    registerSuperAdminRoutes(app);
    registerAuthRoutes(app);
    const superToken = signSuperToken();
    const restoreRes = await app.inject({
      method: 'POST',
      url: '/api/super-admin/backup/restore',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        filename: globalZip.filename,
        mimetype: 'application/zip',
        base64: globalZip.buffer.toString('base64'),
      },
    });
    expect(restoreRes.statusCode).toBe(200);
    const restoreJson = restoreRes.json();
    expect(restoreJson.ok).toBe(true);
    expect(restoreJson.format).toBe('zip');
    expect(getTenant(tenant.id)?.name).toBe('Empresa Global Restore Test');

    // 4) Verificar que las credenciales originales funcionan tras restaurar (email, slug, usuario 'goriak' y contraseña con espacio)
    for (const [idInput, pwInput] of [
      ['goriak@scroll.com', 'DbakqsugN6'],
      [tenant.slug, 'DbakqsugN6'],
      ['goriak', 'DbakqsugN6 '],
    ]) {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/panel/login',
        payload: { email: idInput, password: pwInput },
      });
      expect(loginRes.statusCode).toBe(200);
      expect(loginRes.json().tenant.id).toBe(tenant.id);
    }

    await app.close();
  });

  it('identifica columnas (minoreo/mayoreo/fijo), limita 8 columnas en plan BASE y califica Importador vs Técnico en Ventas', async () => {
    const headers10 = [
      'Código',
      'Producto / Servicio',
      'Categoría',
      'Stock',
      'Precio de venta',
      'Precio de importador',
      'Precio fijo',
      'Marca',
      'Modelo',
      'Observación',
    ];
    const mBase = autoDetectMapping(headers10, undefined, { maxColumns: BASE_PLAN_MAX_COLUMNS });
    expect(mBase.precios.venta).toBe('Precio de venta');
    expect(mBase.precios.importador).toBe('Precio de importador');
    expect(mBase.precios.fijo).toBe('Precio fijo');
    expect(mBase.precios_meta?.venta?.tier).toBe('minoreo');
    expect(mBase.precios_meta?.importador?.tier).toBe('mayoreo');
    expect(mBase.precios_meta?.fijo?.tier).toBe('fijo');
    expect(countConfiguredColumns(mBase)).toBe(8);

    const mPremium = autoDetectMapping(headers10);
    expect(countConfiguredColumns(mPremium)).toBe(10);

    const { default: Fastify } = await import('fastify');
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');
    const app = Fastify({ logger: false });
    registerPanelRoutes(app);

    const { tenant } = createTenant({
      name: 'Goriak Ventas Tier',
      slug: `goriak-tier-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'ventas',
        politica_precios: {
          preguntar_tipo_cliente: true,
          mayoreo_min_modelos: 5,
          mayoreo_min_unidades_por_modelo: 6,
        },
      },
    });
    const token = signTenantToken(tenant.id);

    // Exceder 8 columnas en plan BASE debe ser rechazado (400)
    const overLimitRes = await app.inject({
      method: 'PUT',
      url: '/api/panel/datasource',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        type: 'excel',
        config: { file: 'uploads/dummy.xlsx', mapping: mPremium },
      },
    });
    expect(overLimitRes.statusCode).toBe(400);
    expect(overLimitRes.json().error).toMatch(/8 columnas|PREMIUM/i);

    // 8 columnas exactas en plan BASE sí debe permitirse (200)
    const okLimitRes = await app.inject({
      method: 'PUT',
      url: '/api/panel/datasource',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        type: 'excel',
        config: { file: 'uploads/dummy.xlsx', mapping: mBase },
      },
    });
    expect(okLimitRes.statusCode).toBe(200);

    // En plan PREMIUM se permiten > 8 columnas (200)
    updateTenant(tenant.id, { plan: 'PREMIUM' });
    const premRes = await app.inject({
      method: 'PUT',
      url: '/api/panel/datasource',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        type: 'excel',
        config: { file: 'uploads/dummy.xlsx', mapping: mPremium },
      },
    });
    expect(premRes.statusCode).toBe(200);

    // Cargar 5 modelos con Precio Venta (120) y Precio Importador (90)
    for (const [idx, model] of ['X5B', 'X5C', 'X5D', 'X6A', 'X7A'].entries()) {
      upsertManualCatalogItem(tenant.id, {
        sku: `PANT-HON-${model}`,
        nombre: `Pantalla Honor ${model} Original`,
        categoria: 'Pantallas',
        stock: 30,
        precio_venta: 120 + idx * 0,
        precios: { venta: 120, importador: 90 },
        atributos: { marca: 'Honor', modelo: model },
      });
    }

    const updatedTenant = getTenant(tenant.id)!;

    // 1) Cliente pregunta precio sin identificarse -> pregunta si es Importador o Técnico sin soltar precios
    const ask1 = await simulateInboundTurn(updatedTenant, {
      from: '51955112233',
      text: 'Hola, cuánto cuesta la pantalla Honor X5B?',
    });
    expect(ask1.reply).toMatch(/Importador|Técnico/i);
    expect(ask1.reply).not.toContain('90.00');
    expect(ask1.reply).not.toContain('120.00');

    // 2) Cliente responde Técnico -> responde con Precio de venta (120.00), NO importador (90.00)
    const ask2 = await simulateInboundTurn(updatedTenant, {
      from: '51955112233',
      text: 'Soy técnico',
    });
    expect(ask2.reply).toContain('120.00');
    expect(ask2.reply).not.toContain('90.00');

    // 3) Otro cliente pide 2 unidades -> aplica precio de venta/técnico (120.00 c/u = 240.00)
    const minorQuote = await simulateInboundTurn(updatedTenant, {
      from: '51955998877',
      text: 'Quiero 2 Pantalla Honor X5B',
    });
    expect(minorQuote.reply).toContain('240.00');
    expect(minorQuote.reply).toMatch(/Precio de venta|Técnico/i);

    // 4) Cliente importador pide 5 modelos con 6 unidades c/u (>4 modelos y >5 unidades) -> aplica Precio importador (90.00 c/u => 30 * 90 = 2700.00)
    const importQuote = await simulateInboundTurn(updatedTenant, {
      from: '51955443322',
      text: 'Quiero 6 Pantalla Honor X5B, 6 Pantalla Honor X5C, 6 Pantalla Honor X5D, 6 Pantalla Honor X6A, 6 Pantalla Honor X7A',
    });
    expect(importQuote.reply).toContain('2700.00');
    expect(importQuote.reply).toMatch(/Precio de importador/i);

    // Confirmar proforma PDF con datos del importador y validar que usa precio_unitario = 90
    const confirmImport = await simulateInboundTurn(updatedTenant, {
      from: '51955443322',
      text: 'Conforme, Juan Perez DNI 45678912 recojo en tienda',
    });
    expect(confirmImport.reply).toContain('2700.00');
    const proformas = listProformas(tenant.id);
    expect(proformas).toHaveLength(1);
    expect(proformas[0].total).toBe(2700);
    expect(proformas[0].items.every((it) => it.precio_unitario === 90 && it.precio_key === 'importador')).toBe(true);

    // 5) Cliente dice ser importador y consulta precio de 1 unidad -> no regala precio importador, explica el umbral
    const askImp = await simulateInboundTurn(updatedTenant, {
      from: '51955000111',
      text: 'Hola, soy importador, cuánto cuesta la pantalla Honor X5C?',
    });
    expect(askImp.reply).not.toContain('90.00');
    expect(askImp.reply).toMatch(/5 modelos|6\+?\s*unidades/i);

    await app.close();
  });

  it('GORIAK: detecta solo las 6 columnas reales, define column_types, genera SKUs limpios/únicos y funciona Ventas sin precios fantasma', async () => {
    const Fastify = (await import('fastify')).default;
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');
    const { ExcelAdapter } = await import('../src/adapters/datasource/excel.adapter.js');

    const realGoriakPath = path.resolve(process.cwd(), '../GORIAK COMPANY PANTALLAS.xlsx');
    expect(fs.existsSync(realGoriakPath)).toBe(true);

    const adapter = new ExcelAdapter({
      file: realGoriakPath,
      mapping: { precios: {}, atributos: {} },
    });
    const preview = await adapter.previewRows(5);
    expect(preview.headers).toEqual(['CATEGORIA', 'MARCA', 'MODELO', 'CALIDAD', 'STOCK', 'PRECIO IMPORTADOR']);

    const detected = autoDetectMapping(preview.headers, preview.rows, { maxColumns: BASE_PLAN_MAX_COLUMNS });
    expect(countConfiguredColumns(detected)).toBe(6);
    expect(detected.sku).toBeUndefined();
    expect(detected.categoria).toBe('CATEGORIA');
    expect(detected.nombre).toBe('MODELO');
    expect(detected.stock).toBe('STOCK');
    expect(detected.precios).toEqual({ importador: 'PRECIO IMPORTADOR' });
    expect(detected.precios_meta?.importador?.tier).toBe('mayoreo');
    expect(detected.column_types).toEqual({
      CATEGORIA: 'texto',
      MARCA: 'texto',
      MODELO: 'texto',
      CALIDAD: 'texto',
      STOCK: 'entero',
      'PRECIO IMPORTADOR': 'precio',
    });

    const detectedExtraTypes = detectColumnTypes(
      ['CATEGORIA', 'DESCUENTO', 'MARGEN', 'PESO_KG', 'CAJA'],
      [{ CATEGORIA: 'Pantalla', DESCUENTO: '15%', MARGEN: 0.25, PESO_KG: 1.45, CAJA: 12 }],
    );
    expect(detectedExtraTypes).toEqual({
      CATEGORIA: 'texto',
      DESCUENTO: 'porcentaje',
      MARGEN: 'porcentaje',
      PESO_KG: 'decimal',
      CAJA: 'entero',
    });

    const app = Fastify();
    registerPanelRoutes(app);

    const { tenant } = createTenant({
      name: 'Goriak Company Test',
      slug: `goriak-real-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      data_source_type: 'excel',
      data_source_config: {
        type: 'excel',
        file: realGoriakPath,
        headerRow: preview.headerRow,
        allSheets: true,
        mapping: detected,
      },
      business_profile: {
        modo_negocio: 'ventas',
        politica_precios: {
          preguntar_tipo_cliente: true,
          mayoreo_min_modelos: 5,
          mayoreo_min_unidades_por_modelo: 6,
        },
      },
    });
    const token = signTenantToken(tenant.id);

    const syncRes = await syncCatalog(tenant);
    expect(syncRes.ok).toBe(true);
    expect(syncRes.items).toBeGreaterThanOrEqual(170);

    // Verificar SKUs limpios auto-generados y únicos (sin CDTOUCHH)
    const listed = listCatalog(tenant.id, { pageSize: 200 });
    expect(listed.total).toBe(syncRes.items);
    const skuSet = new Set(listed.items.map((it) => it.sku));
    expect(skuSet.size).toBe(listed.items.length);
    const x5b = listed.items.find((it) => it.nombre.includes('Honor X5B'));
    expect(x5b).toBeDefined();
    expect(x5b!.sku).toBe('PANT-HON-X5B-NEG');
    expect(x5b!.sku).not.toContain('CDTOUCHH');

    // Verificar que GET /api/panel/catalog solo exponga importador (no inventa venta)
    const catRes = await app.inject({
      method: 'GET',
      url: '/api/panel/catalog',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(catRes.statusCode).toBe(200);
    const catJson = catRes.json() as { priceMeta: Record<string, { tier: string }> };
    expect(Object.keys(catJson.priceMeta)).toEqual(['importador']);
    expect(catJson.priceMeta.venta).toBeUndefined();

    // Crear producto manual SIN SKU -> debe auto-generar SKU único y permitir solo precio importador
    const manualRes = await app.inject({
      method: 'POST',
      url: '/api/panel/catalog/item',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        nombre: 'Lcd + Touch Honor X9B 5G Negro',
        categoria: 'Pantalla',
        stock: 15,
        precios: { importador: 145 },
        atributos: { marca: 'HONOR', modelo: 'Lcd + Touch Honor X9B 5G Negro', calidad: 'ORIGINAL' },
      },
    });
    expect(manualRes.statusCode).toBe(200);
    const manualJson = manualRes.json() as { ok: boolean; item: { sku: string; precios: Record<string, number> } };
    expect(manualJson.ok).toBe(true);
    expect(manualJson.item.sku).toBe('PANT-HON-X9B5G-NEG');
    expect(manualJson.item.precios).toEqual({ importador: 145 });

    // Verificar Ventas activo con catálogo real de GORIAK
    const updatedTenant = getTenant(tenant.id)!;
    const quoteTurn = await simulateInboundTurn(updatedTenant, {
      from: '51988112233',
      text: 'Quiero 2 Pantalla Honor X5B',
    });
    expect(quoteTurn.reply).toContain('226.00'); // 2 * 113.00

    await app.close();
  });

  it('barber: onboarding Barber & Centro Estético configura servicios, combos y bot de citas sin afectar otros rubros', async () => {
    const Fastify = (await import('fastify')).default;
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');

    const app = Fastify({ logger: false });
    registerPanelRoutes(app);

    const { tenant } = createTenant({
      name: 'Imperial Barber Studio',
      slug: `barber-test-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      business_profile: {
        modo_negocio: 'reservas',
      },
    });
    const token = signTenantToken(tenant.id);

    // 1) Onboarding con tipo: 'barber'
    const onbRes = await app.inject({
      method: 'POST',
      url: '/api/panel/onboarding/complete',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        tipo: 'barber',
        nombre_negocio: 'Imperial Barber & Estética',
        telefono_dueno: '51988777666',
      },
    });
    expect(onbRes.statusCode).toBe(200);
    expect(onbRes.json().tipo_reserva).toBe('barber_estetica');

    const updated = getTenant(tenant.id)!;
    expect(updated.business_profile.rubro).toBe('Barber & Centro Estético');
    const cfg = getReservationSettings(updated);
    expect(cfg.tipo_reserva).toBe('barber_estetica');
    expect(cfg.servicios_catalogo.length).toBeGreaterThanOrEqual(5);
    expect(cfg.promociones.length).toBeGreaterThanOrEqual(2);

    // 2) Verificar aislamiento de rubros (no rompe hotel, médica ni reuniones)
    expect(resolveReservationVertical(updated, undefined)).toBe('barber_estetica');
    expect(resolveReservationVertical({ ...updated, name: 'Eventos Lima', business_profile: { rubro: 'Reuniones para Evento' } }, undefined)).toBe('salon_servicio');
    expect(resolveReservationVertical({ ...updated, name: 'Hotel Sol', business_profile: { rubro: 'Hotelería' } }, undefined)).toBe('hotel_hospedaje');
    expect(resolveReservationVertical({ ...updated, name: 'Clínica Sonrisa', business_profile: { rubro: 'Consultorio Odontológico' } }, undefined)).toBe('clinica_medica');

    // 3) Estimación de precio por servicio del catálogo y por combo
    expect(estimateReservationAmount(updated, cfg, 'Corte Fade / Degradado', 1)).toBe(35);
    expect(estimateReservationAmount(updated, cfg, undefined, 1, 'Combo Corte + Barba VIP')).toBe(55);

    // 4) Formato de oferta y envío de combo por WhatsApp sin mencionar noches ni habitación
    const offerText = formatBeautyOfferForAi(cfg, updated.currency_symbol);
    expect(offerText).toContain('Corte Fade / Degradado');
    expect(offerText).toContain('Combo Corte + Barba VIP');
    expect(offerText).not.toMatch(/habitaci[oó]n|noche/i);

    const pkgRes = await app.inject({
      method: 'POST',
      url: '/api/panel/reservations/send-package',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        phone: '51944112233',
        promoName: 'Combo Corte + Barba VIP',
      },
    });
    expect(pkgRes.statusCode).toBe(200);
    const pkgJson = pkgRes.json() as { ok: boolean; message: string };
    expect(pkgJson.ok).toBe(true);
    expect(pkgJson.message).toContain('Combo Corte + Barba VIP');
    expect(pkgJson.message).toContain('55.00');
    expect(pkgJson.message).not.toMatch(/Check-in|noche\(s\)|Habitación/i);

    // 5) Bot de citas atiende consulta de servicios y registra cita con duración del servicio (40 min para Corte Fade)
    const qTurn = await simulateInboundTurn(updated, {
      from: '51933445566',
      text: 'Hola, qué cortes y servicios tienen y cuánto cuestan?',
    });
    expect(qTurn.reply).toContain('Corte Fade');
    expect(qTurn.reply).toContain('35.00');

    const bookTurn1 = await simulateInboundTurn(updated, {
      from: '51933445566',
      text: 'Quiero agendar Corte Fade el próximo lunes a las 11:00 am',
    });
    expect(bookTurn1.reply).toContain('DNI');

    const bookTurn2 = await simulateInboundTurn(updated, {
      from: '51933445566',
      text: 'Mateo Quispe DNI 72839405 Av. Pardo 450',
    });
    expect(bookTurn2.reply).toContain('RES-0001');

    const createdList = listReservations(tenant.id);
    expect(createdList).toHaveLength(1);
    expect(createdList[0].servicio).toBe('Corte Fade / Degradado');
    expect(createdList[0].duracion_min).toBe(40);

    await app.close();
  });

  it('aislamiento: hotel_hospedaje responde exclusivamente como hotel (sin fuga a ventas/envíos/médica/restaurante) y envía recordatorio autónomo', async () => {
    const hotelPreset = getOnboardingPreset('hotel', 'Hotel Mirador');
    const hotel = createTenant({
      name: 'Hotel Mirador Real',
      slug: `hotel-iso-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-hotel-iso-${Date.now()}`,
      business_profile: {
        rubro: 'Hotelería',
        modo_negocio: 'reservas',
        direccion: 'Av. Costanera 500, Miraflores',
        politicas_envio: 'Delivery en Lima', // No debe aparecer en prompt de hotel
        cuentas_pago: [{ tipo: 'Yape', titular: 'Hotel Mirador', numero: '991112223' }],
        reservas: hotelPreset,
      },
    }).tenant;
    invalidateLicenseCache(hotel.id);

    const sysPrompt = businessSystemPrompt(hotel);
    expect(sysPrompt).toContain('AISLAMIENTO ESTRICTO DE VERTICAL (HOTELERÍA)');
    expect(sysPrompt).toContain('Suite VIP');
    expect(sysPrompt).not.toContain('Políticas de envío:');

    const qOffer = await simulateInboundTurn(hotel, {
      from: '51944001122',
      text: 'Hola, qué habitaciones y paquetes tienen?',
    });
    expect(qOffer.reply).toContain('Suite VIP');
    expect(qOffer.reply).not.toMatch(/proforma|cat[aá]logo|coordinar tu env[ií]o|odontol|platillo|barber/i);

    const qPay = await simulateInboundTurn(hotel, {
      from: '51944001122',
      text: 'Cuáles son sus números de Yape o cuenta bancaria?',
    });
    expect(qPay.reply).toContain('991112223');
    expect(qPay.reply).toContain('confirmar tu reserva de habitación');
    expect(qPay.reply).not.toMatch(/coordinar tu env[ií]o|proforma/i);

    const qPrices = await simulateInboundTurn(hotel, {
      from: '51944001122',
      text: 'Me envías los precios por favor?',
    });
    expect(qPrices.reply).not.toMatch(/Coordinamos el env[ií]o|proforma/i);

    // Recordatorio autónomo 1 día antes para reserva hotelera
    const tzNow = nowInZone('America/Lima');
    const [y, m, d] = tzNow.date.split('-').map(Number);
    const tomorrowDate = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    const created = createReservation(hotel, {
      fecha: tomorrowDate,
      hora: '15:00',
      servicio: 'Suite VIP',
      promocion: 'Paquete Fin de Semana Todo Incluido',
      noches: 2,
      personas: 2,
      customer_name: 'Lucía Paredes',
      customer_phone: '51944001122',
      source: 'panel',
    });
    expect(created.ok).toBe(true);

    const sweep = await runAppointmentReminderSweep({ forceLive: true });
    expect(sweep.dayBefore).toBeGreaterThanOrEqual(1);
    const remRow = listReservations(hotel.id).find((r) => r.id === created.reservation?.id);
    expect(remRow?.reminded_day_before_at).toBeTruthy();
  });

  it('restaurante responde carta de platillos, adicionales y combos sin mezclar contexto de hotel o ventas, y recuerda mesas autónomamente', async () => {
    const restPreset = getOnboardingPreset('restaurante', 'Sabores del Perú');
    const rest = createTenant({
      name: 'Sabores del Perú',
      slug: `rest-iso-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-rest-iso-${Date.now()}`,
      business_profile: {
        rubro: 'Restaurante',
        modo_negocio: 'reservas',
        direccion: 'Calle Gourmet 220',
        cuentas_pago: [{ tipo: 'Yape', titular: 'Sabores SAC', numero: '992223334' }],
        reservas: restPreset,
      },
    }).tenant;
    invalidateLicenseCache(rest.id);

    const sysPrompt = businessSystemPrompt(rest);
    expect(sysPrompt).toContain('AISLAMIENTO ESTRICTO DE VERTICAL (RESTAURANTE)');
    expect(sysPrompt).toContain('Lomo Saltado Clásico');
    expect(sysPrompt).toContain('Porción de papas fritas');

    const qCarta = await simulateInboundTurn(rest, {
      from: '51955001122',
      text: 'Hola, me pasas la carta de platillos y los adicionales?',
    });
    expect(qCarta.reply).toContain('Ceviche Clásico');
    expect(qCarta.reply).toContain('Porción de papas fritas');
    expect(qCarta.reply).not.toMatch(/habitaci[oó]n|check-in|noches|proforma/i);

    const tzNow = nowInZone('America/Lima');
    const [y, m, d] = tzNow.date.split('-').map(Number);
    const tomorrowDate = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    const created = createReservation(rest, {
      fecha: tomorrowDate,
      hora: '13:30',
      servicio: 'Mesa en terraza',
      personas: 4,
      customer_name: 'Jorge Campos',
      customer_phone: '51955001122',
      source: 'panel',
    });
    expect(created.ok).toBe(true);

    const rem = await sendReservationReminder(rest, created.reservation!.id, { stage: 'day_before', forceLive: true });
    expect(rem.ok).toBe(true);
    expect(rem.message).toContain('4 persona(s)');
    expect(rem.message).not.toMatch(/Check-in|habitaci[oó]n/i);
  });

  it('consultorio odontológico y ventas operan completamente aislados entre sí sin cruzar mensajes', async () => {
    const dentalPreset = getOnboardingPreset('medica', 'Sonrisa Total', 'odontologia');
    const dental = createTenant({
      name: 'Sonrisa Total',
      slug: `dental-iso-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-dental-iso-${Date.now()}`,
      business_profile: {
        rubro: 'Consultorio Odontológico',
        modo_negocio: 'reservas',
        cuentas_pago: [{ tipo: 'Plin', titular: 'Sonrisa Total', numero: '993334445' }],
        reservas: dentalPreset,
      },
    }).tenant;
    invalidateLicenseCache(dental.id);

    const ventasOnly = createTenant({
      name: 'Importadora Tech',
      slug: `ventas-iso-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-ventas-iso-${Date.now()}`,
      business_profile: {
        rubro: 'Repuestos y Tecnología',
        modo_negocio: 'ventas',
      },
    }).tenant;
    invalidateLicenseCache(ventasOnly.id);

    const dentalPrompt = businessSystemPrompt(dental);
    expect(dentalPrompt).toContain('AISLAMIENTO ESTRICTO DE VERTICAL (SALUD / CONSULTORIO)');
    const dentalPay = await simulateInboundTurn(dental, {
      from: '51966001122',
      text: 'Cuáles son sus cuentas de Plin?',
    });
    expect(dentalPay.reply).toContain('confirmar tu cita');
    expect(dentalPay.reply).not.toMatch(/habitaci[oó]n|coordinar tu env[ií]o|proforma/i);

    const ventasPrompt = businessSystemPrompt(ventasOnly);
    expect(ventasPrompt).toContain('Eres un comercio de VENTAS');
    const salesTurn = await simulateInboundTurn(ventasOnly, {
      from: '51977001122',
      text: 'Quiero reservar una habitación para mañana',
    });
    expect(salesTurn.reply).not.toMatch(/Check-in|RES-0001|habitaci[oó]n disponible/i);
    expect(listReservations(ventasOnly.id)).toHaveLength(0);
  });

  it('v1.3.0: restauración no destructiva conserva empresas actuales y crea copia previa automática', async () => {
    const { config } = await import('../src/config.js');
    const oldTenant = createTenant({
      name: 'Empresa Histórica Backup',
      slug: `old-merge-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-old-${Date.now()}`,
    }).tenant;
    const oldZip = await buildPlatformBackupZip();

    // Simulamos que luego de ese backup antiguo se registró una empresa nueva activa (ej. Goriak Live)
    deleteTenant(oldTenant.id);
    const liveNewTenant = createTenant({
      name: 'Goriak Live Protegida',
      slug: `goriak-live-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      phone: '51958762919',
      openwa_session_id: `wa-goriak-${Date.now()}`,
    }).tenant;

    const merged = await restorePlatformSqliteBackupBuffer(oldZip.buffer, { mode: 'merge' });
    expect(merged.ok).toBe(true);
    expect(merged.mode).toBe('merge');
    expect(merged.preRestoreBackup).toMatch(/^backup-global-pre-restore-.*\.zip$/);
    expect(fs.existsSync(path.join(config.paths.backups, merged.preRestoreBackup!))).toBe(true);
    // Ambas empresas deben existir tras la fusión segura
    expect(getTenant(liveNewTenant.id)?.name).toBe('Goriak Live Protegida');
    expect(getTenant(liveNewTenant.id)?.phone).toBe('51958762919');
    expect(getTenant(oldTenant.id)?.name).toBe('Empresa Histórica Backup');
  });

  it('v1.3.0: vaciar datos operativos limpia catálogo/clientes/reservas y preserva cuenta, logo, licencia y WhatsApp', async () => {
    const { config } = await import('../src/config.js');
    const tenant = createTenant({
      name: 'Empresa Limpia Test',
      slug: `clear-data-${Date.now()}`,
      email: `limpia-${Date.now()}@scroll.com`,
      panel_password: 'ClaveSegura99',
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      phone: '51987654321',
      openwa_session_id: `wa-clear-${Date.now()}`,
      business_profile: { rubro: 'Venta de Importacion', modo_negocio: 'ventas' },
    }).tenant;

    upsertManualCatalogItem(tenant.id, {
      sku: 'SKU-CLR-1',
      nombre: 'Pantalla OLED Prueba',
      categoria: 'Pantallas',
      stock: 10,
      precios: { venta: 120 },
    });
    saveCustomerFromPanel(tenant.id, { name: 'Cliente Temporal', phone: '51911223344' });

    const upDir = path.join(config.paths.uploads, tenant.id);
    fs.mkdirSync(upDir, { recursive: true });
    const logoFile = path.join(upDir, 'logo-abc1.png');
    const excelFile = path.join(upDir, 'catalogo.xlsx');
    fs.writeFileSync(logoFile, Buffer.from('logo-bytes'));
    fs.writeFileSync(excelFile, Buffer.from('excel-bytes'));

    const res = await clearTenantOperationalData(tenant.id);
    expect(res.ok).toBe(true);
    expect(res.safetyBackup).toMatch(/^backup-.*\.zip$/);
    expect(fs.existsSync(path.join(config.paths.backups, res.safetyBackup))).toBe(true);
    expect(listCatalog(tenant.id).items.length).toBe(0);
    expect(listCustomers(tenant.id).length).toBe(0);
    expect(fs.existsSync(logoFile)).toBe(true);
    expect(fs.existsSync(excelFile)).toBe(false);

    // Cuenta, credenciales y WhatsApp intactos
    const preserved = getTenant(tenant.id)!;
    expect(preserved.status).toBe('ACTIVO');
    expect(preserved.phone).toBe('51987654321');
    expect(verifyTenantPassword(preserved, 'ClaveSegura99')).toBe(true);
  });

  it('v1.3.4: empresa suspendida queda bloqueada en login, sesiones activas del panel y bot WhatsApp; VERSION = 1.3.4', async () => {
    const versionContent = fs.readFileSync(path.resolve(process.cwd(), '..', 'VERSION'), 'utf8').trim();
    expect(versionContent).toBe('1.3.4');

    const { default: Fastify } = await import('fastify');
    const { registerAuthRoutes } = await import('../src/routes/auth.routes.js');
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');

    const tenant = createTenant({
      name: 'Empresa Suspendida Test',
      slug: `susp-${Date.now()}`,
      email: `susp-${Date.now()}@scroll.com`,
      panel_password: 'PassSusp123',
      plan: 'BASE',
      status: 'SUSPENDIDO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-susp-${Date.now()}`,
    }).tenant;
    invalidateLicenseCache(tenant.id);

    const app = Fastify({ logger: false });
    registerAuthRoutes(app);
    registerPanelRoutes(app);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/panel/login',
      payload: { email: tenant.email, password: 'PassSusp123' },
    });
    expect(loginRes.statusCode).toBe(403);

    const token = signTenantToken(tenant.id);
    const panelRes = await app.inject({
      method: 'GET',
      url: '/api/panel/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(panelRes.statusCode).toBe(403);

    const lic = checkLicenseBySession(tenant.openwa_session_id!);
    expect(lic.ok).toBe(false);
    expect(lic.reason).toBe('SUSPENDIDO');
  });

  it('v1.3.1: subida de logo soporta imagen binaria directa (fallback anti-WAF HTTP 418)', async () => {
    const { default: Fastify } = await import('fastify');
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { registerBinaryUploadParsers } = await import('../src/lib/upload.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');

    const tenant = createTenant({
      name: 'The House Barber Shop Test',
      slug: `barber-logo-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-barber-logo-${Date.now()}`,
    }).tenant;

    const app = Fastify({ logger: false });
    registerBinaryUploadParsers(app);
    registerPanelRoutes(app);

    const token = signTenantToken(tenant.id);
    const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const res = await app.inject({
      method: 'POST',
      url: '/api/panel/logo?filename=logo-barber.jpg',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'image/jpeg',
      },
      payload: jpegHeader,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { ok: boolean; logo_url: string };
    expect(body.ok).toBe(true);
    expect(body.logo_url).toMatch(/^\/files\/.*\/logo-.*\.jpg$/);
    expect(getTenant(tenant.id)?.logo_url).toBe(body.logo_url);
  });

  it('v1.3.2: GET /api/panel/reports entrega métricas reales de ventas, reservas, cartera e IA', async () => {
    const { default: Fastify } = await import('fastify');
    const { registerPanelRoutes } = await import('../src/routes/panel.routes.js');
    const { signTenantToken } = await import('../src/lib/jwt.js');

    const barber = createTenant({
      name: 'Barber Reportes Test',
      slug: `barber-rep-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-rep-${Date.now()}`,
      business_profile: {
        rubro: 'Barber & Centro Estético',
        modo_negocio: 'mixto',
        reservas: { tipo_reserva: 'barber_estetica' },
      },
    }).tenant;

    saveCustomerFromPanel(barber.id, { name: 'Cliente Top', phone: '51900112233' });
    const today = nowInZone('America/Lima').date;
    const [ry, rm, rd] = today.split('-').map(Number);
    const nextOpenDate = new Date(Date.UTC(ry, rm - 1, rd + 1));
    if (nextOpenDate.getUTCDay() === 0) nextOpenDate.setUTCDate(nextOpenDate.getUTCDate() + 1);
    const tomorrow = nextOpenDate.toISOString().slice(0, 10);
    const created = createReservation(barber, {
      fecha: tomorrow,
      hora: '15:00',
      servicio: 'Corte Clásico + Barba',
      customer_name: 'Cliente Top',
      customer_phone: '51900112233',
      payment_amount: 45,
      source: 'panel',
    });
    expect(created.ok).toBe(true);

    const app = Fastify({ logger: false });
    registerPanelRoutes(app);
    const token = signTenantToken(barber.id);
    const res = await app.inject({
      method: 'GET',
      url: '/api/panel/reports?days=30',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const json = res.json() as {
      mode: string;
      overview: { customersTotal: number };
      reservations: { total: number; topServices: Array<{ label: string; count: number }>; dailySeries: unknown[] };
      sales: { dailySeries: unknown[] };
    };
    expect(json.mode).toBe('mixto');
    expect(json.overview.customersTotal).toBe(1);
    expect(json.reservations.total).toBe(1);
    expect(json.reservations.topServices[0]?.label).toBe('Corte Clásico + Barba');
    expect(json.reservations.dailySeries).toHaveLength(14);
    expect(json.sales.dailySeries).toHaveLength(14);
  });

  it('v1.3.3: pago previo opcional en Barbería recibe screenshot por WhatsApp, notifica a recepción y confirma al aprobar; extras en Médico recalculan total', async () => {
    const barber = createTenant({
      name: 'Barber Pago Previo',
      slug: `barber-pay-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-bpay-${Date.now()}`,
      business_profile: {
        rubro: 'Barber & Centro Estético',
        modo_negocio: 'reservas',
        cuentas_pago: [{ tipo: 'Yape', titular: 'Barber SAC', numero: '991112223' }],
        reservas: {
          ...getOnboardingPreset('barber', 'Barber Pago Previo'),
          requiere_pago: true,
          pago_modalidad: 'precio_completo',
          servicios_catalogo: [{ nombre: 'Corte Fade', precio: 30, duracion_min: 45, activo: true }],
          adicionales_menu: [{ nombre: 'Bebida fría', categoria: 'Bebida / Snack', precio: 8, activo: true }],
        },
      },
    }).tenant;
    invalidateLicenseCache(barber.id);

    // 1) Verifica que la IA recibe tanto la regla de pago obligatorio como los extras
    const prompt = businessSystemPrompt(barber);
    expect(prompt).toContain('REGLA DE PAGO PREVIO OBLIGATORIO');
    expect(prompt).toContain('Bebida fría');

    // 2) Pre-registro por WhatsApp con extra detectado: Corte Fade (30) + Bebida fría (8) = 38
    const today = nowInZone('America/Lima').date;
    const [ry, rm, rd] = today.split('-').map(Number);
    const nextOpenDate = new Date(Date.UTC(ry, rm - 1, rd + 1));
    if (nextOpenDate.getUTCDay() === 0) nextOpenDate.setUTCDate(nextOpenDate.getUTCDate() + 1);
    const tomorrow = nextOpenDate.toISOString().slice(0, 10);
    const created = createReservation(barber, {
      fecha: tomorrow,
      hora: '11:00',
      servicio: 'Corte Fade',
      extras: [{ nombre: 'Bebida fría', cantidad: 1, precio: 8 }],
      customer_name: 'Luis Gómez',
      customer_phone: '51944001122',
      source: 'whatsapp',
    });
    expect(created.ok).toBe(true);
    const cust = saveCustomerFromPanel(barber.id, { name: 'Luis Gómez', phone: '51944001122' });
    getDb().prepare('UPDATE reservations SET customer_id = ? WHERE id = ?').run(cust.id, created.reservation!.id);
    expect(created.reservation!.status).toBe('PENDIENTE');
    expect(created.reservation!.payment_status).toBe('PENDIENTE_PAGO');
    expect(created.reservation!.payment_amount).toBe(38);

    // 3) Cliente envía screenshot de pago por WhatsApp -> pasa a COMPROBANTE_RECIBIDO y guarda voucher_path
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const sim = await simulateInboundTurn(barber, {
      from: '51944001122',
      name: 'Luis Gómez',
      text: '[multimedia]',
      hasMedia: true,
      mediaBase64: fakeJpeg.toString('base64'),
      mediaMimeType: 'image/jpeg',
    });
    expect(sim.accepted).toBe(true);
    expect(sim.reply).toMatch(/recibimos tu captura|validará en breve/i);

    const pending = listPendingVerificationReservations(barber.id);
    expect(pending.length).toBe(1);
    expect(pending[0].voucher_path).toBeTruthy();

    // 4) Recepcionista rechaza -> vuelve a PENDIENTE_PAGO
    const rej = await rejectReservationPayment(barber, created.reservation!.id, 'Captura borrosa');
    expect(rej.ok).toBe(true);
    expect(rej.reservation?.payment_status).toBe('PENDIENTE_PAGO');

    // 5) Recepcionista acepta pago -> CONFIRMADA + PAGADO + Ticket PDF
    const okPay = await confirmReservationPayment(barber, created.reservation!.id, { notifyCustomer: false });
    expect(okPay.ok).toBe(true);
    expect(okPay.reservation?.status).toBe('CONFIRMADA');
    expect(okPay.reservation?.payment_status).toBe('PAGADO');
    expect(okPay.reservation?.ticket_pdf_path).toBeTruthy();

    // 6) Consultorio Médico: agregar medicamentos/extras recalcula payment_amount
    const clinic = createTenant({
      name: 'Clínica Extras Test',
      slug: `clinic-ext-${Date.now()}`,
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-cext-${Date.now()}`,
      business_profile: {
        rubro: 'Consultorio General',
        modo_negocio: 'reservas',
        reservas: {
          ...getOnboardingPreset('medica', 'Clínica Extras Test', 'consultorio'),
          requiere_pago: true,
          monto_adelanto: 60,
          pago_modalidad: 'adelanto_fijo',
          adicionales_menu: [{ nombre: 'Medicamento / Receta', categoria: 'Medicamento', precio: 35, activo: true }],
        },
      },
    }).tenant;
    const medRes = createReservation(clinic, {
      fecha: tomorrow,
      hora: '10:00',
      servicio: 'Consulta general',
      customer_name: 'Ana Pérez',
      customer_phone: '51933001122',
      source: 'panel',
    });
    expect(medRes.ok).toBe(true);
    expect(medRes.reservation!.payment_amount).toBe(60);
    const updatedMed = updateReservationExtras(clinic, medRes.reservation!.id, [
      { nombre: 'Medicamento / Receta', cantidad: 1, precio: 35 },
    ]);
    expect(updatedMed?.payment_amount).toBe(95);
    expect(parseReservationExtras(updatedMed?.extras_json)).toHaveLength(1);
    const medPdf = await renderReservationTicketPdf(clinic, medRes.reservation!.id);
    expect(medPdf && fs.existsSync(medPdf)).toBe(true);
  });

  it('v1.3.4: send-credentials genera enlace directo ?u=<slug> sin correo @ y panel login acepta slug + clave pegada con espacios', async () => {
    const { default: Fastify } = await import('fastify');
    const { registerSuperAdminRoutes } = await import('../src/routes/superadmin.routes.js');
    const { registerAuthRoutes } = await import('../src/routes/auth.routes.js');
    const { signSuperToken } = await import('../src/lib/jwt.js');

    const slug = `demo-direct-${Date.now()}`;
    const created = createTenant({
      name: 'Demo Acceso Directo',
      slug,
      email: `${slug}@scroll.com`,
      panel_password: 'ClaveSegura99',
      plan: 'BASE',
      status: 'ACTIVO',
      valid_until: '2027-12-31',
      openwa_session_id: `wa-dir-${Date.now()}`,
      business_profile: {
        rubro: 'Comercio / Retail',
        modo_negocio: 'ventas',
      },
    }).tenant;

    const app = Fastify({ logger: false });
    registerSuperAdminRoutes(app);
    registerAuthRoutes(app);

    const superToken = signSuperToken();
    const sendRes = await app.inject({
      method: 'POST',
      url: `/api/super-admin/tenants/${created.id}/send-credentials`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        via: ['whatsapp'],
        password: 'ClaveSegura99',
        origin: 'https://scrollwpp.acochoba.com',
      },
    });
    expect(sendRes.statusCode).toBe(200);
    const sendJson = sendRes.json() as { ok: boolean; directUrl: string; message: string };
    expect(sendJson.ok).toBe(true);
    expect(sendJson.directUrl).toBe(`https://scrollwpp.acochoba.com/panel/login?u=${encodeURIComponent(slug)}`);
    expect(sendJson.message).toContain(sendJson.directUrl);
    expect(sendJson.message).toContain('ClaveSegura99');
    expect(sendJson.message).not.toContain('@');

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/panel/login',
      payload: { email: slug, password: '  ClaveSegura99\n' },
    });
    expect(loginRes.statusCode).toBe(200);
    expect((loginRes.json() as { token?: string }).token).toBeTruthy();

    await app.close();
  });
});
