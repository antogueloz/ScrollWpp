import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/connection.js';
import { config } from '../config.js';
import { randomId } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import { parseProforma } from '../types.js';
import { getCatalogItem, pickSellingPrice, pickPriceForTier, hasWholesaleTierConfigured, evaluateWholesaleEligibility, deductStockForItems, evaluateVolumeDiscounts, } from './catalog.service.js';
import { getPdfGenerator } from '../adapters/pdf/index.js';
import { renderCatalogHtml, renderProformaHtml } from '../adapters/pdf/template.js';
import { sendFileWithFallback, sendTextWithFallback } from './whatsapp.service.js';
import { notifyAdminGroup } from './notify.service.js';
import { upsertAndRegisterCustomer } from './customers.service.js';
function nextNumero(tenantId) {
    const year = new Date().getFullYear();
    const like = `PROF-${year}-%`;
    const row = getDb()
        .prepare(`SELECT COUNT(*) as c FROM proformas WHERE tenant_id = ? AND numero LIKE ?`)
        .get(tenantId, like);
    const seq = Number(row.c) + 1;
    return `PROF-${year}-${String(seq).padStart(4, '0')}`;
}
function computeTotals(tenant, items) {
    const evalDisc = evaluateVolumeDiscounts(tenant, items.map((it) => ({ sku: it.sku, nombre: it.nombre, cantidad: it.cantidad, precio_unitario: it.precio_unitario })));
    // Los precios ya se muestran finales al cliente: si IGV activo, se desglosa sobre el total neto
    const tax = tenant.igv_enabled ? evalDisc.finalTotal - evalDisc.finalTotal / (1 + tenant.igv_rate) : 0;
    return {
        subtotal: evalDisc.grossSubtotal,
        discount: evalDisc.discountAmount,
        discountLabel: evalDisc.appliedLabels.length > 0 ? evalDisc.appliedLabels.join(' + ') : null,
        tax: Math.round(tax * 100) / 100,
        total: evalDisc.finalTotal,
    };
}
function insertProforma(tenant, conversationId, customerId, customerName, customerPhone, customerDni, customerRuc, items, initialStatus = 'ENVIADA', deliveryAddress = null) {
    const db = getDb();
    const { subtotal, discount, discountLabel, tax, total } = computeTotals(tenant, items);
    const numero = nextNumero(tenant.id);
    const validityDays = Number(tenant.business_profile?.vigencia_proforma_dias ?? 7);
    const validUntil = new Date(Date.now() + validityDays * 86400000).toISOString().slice(0, 10);
    const now = new Date().toISOString();
    const isSold = initialStatus === 'ACEPTADA' || initialStatus === 'CERRADA';
    const soldAt = isSold ? now : null;
    const stockDeducted = isSold ? 1 : 0;
    const id = randomId('pro');
    db.prepare(`INSERT INTO proformas (id, tenant_id, conversation_id, customer_id, numero, customer_name, customer_phone, customer_dni, customer_ruc, delivery_address, stock_deducted, sold_at,
      items, subtotal, discount, discount_label, tax, total, currency_symbol, status, pdf_path, valid_until, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?)`).run(id, tenant.id, conversationId, customerId, numero, customerName, customerPhone, customerDni, customerRuc, deliveryAddress, stockDeducted, soldAt, JSON.stringify(items), subtotal, discount, discountLabel, tax, total, tenant.currency_symbol || 'S/', initialStatus, validUntil, now, now);
    if (isSold) {
        deductStockForItems(tenant.id, items);
    }
    const row = db.prepare('SELECT * FROM proformas WHERE id = ?').get(id);
    return parseProforma(row);
}
/** Renderiza el PDF de la proforma y lo guarda en data/proformas/{tenantId}/. */
export async function renderProformaPdf(tenant, proforma) {
    const generator = await getPdfGenerator();
    const html = await renderProformaHtml({
        tenant,
        proforma,
        customerName: proforma.customer_name ?? 'Cliente',
        customerPhone: proforma.customer_phone ?? '',
    });
    const dir = path.join(config.paths.proformas, tenant.id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${proforma.numero}.pdf`);
    fs.writeFileSync(file, await generator.render(html, { filenameBase: proforma.numero }));
    getDb().prepare('UPDATE proformas SET pdf_path = ?, updated_at = ? WHERE id = ?').run(file, new Date().toISOString(), proforma.id);
    return file;
}
export function formatPaymentAccountSingle(c) {
    const bankTag = c.banco && !c.tipo.toLowerCase().includes(c.banco.toLowerCase()) ? ` (${c.banco})` : '';
    const mod = c.modalidad ??
        (/yape|plin/i.test(c.tipo)
            ? 'yape_plin'
            : /interbanc|cci/i.test(c.tipo) || (Boolean(c.cci) && !c.numero)
                ? 'interbancaria_cci'
                : /bcp|bbva|interbank|scotiabank|banbif|banco|cta|cuenta|transfer/i.test(c.tipo)
                    ? 'transferencia_bancaria'
                    : 'otro');
    if (mod === 'yape_plin') {
        return `*${c.tipo}* — Celular: *${c.numero}* (Titular: ${c.titular})`;
    }
    if (mod === 'interbancaria_cci') {
        const cciVal = c.cci?.trim() || c.numero;
        const ctaExtra = c.cci?.trim() && c.numero && c.cci.trim() !== c.numero.trim() ? ` · Cta: ${c.numero}` : '';
        return `*${c.tipo}${bankTag}* — CCI Interbancario: *${cciVal}*${ctaExtra} (Titular: ${c.titular})`;
    }
    if (mod === 'transferencia_bancaria') {
        const cciExtra = c.cci?.trim() ? ` · CCI: *${c.cci.trim()}*` : '';
        return `*${c.tipo}${bankTag}* — N° Cuenta: *${c.numero}*${cciExtra} (Titular: ${c.titular})`;
    }
    const cciExtra = c.cci?.trim() ? ` · CCI: *${c.cci.trim()}*` : '';
    return `*${c.tipo}${bankTag}* — ${c.numero}${cciExtra} (Titular: ${c.titular})`;
}
export function formatPaymentAccountsBlock(cuentas) {
    if (!cuentas || cuentas.length === 0) {
        return '• Aceptamos *Yape / Plin*, *Transferencia Bancaria* e *Interbancaria (CCI)*. Solicita los datos de cuenta por este chat.';
    }
    return cuentas.map((c) => `• ${formatPaymentAccountSingle(c)}`).join('\n');
}
/** Leyenda de WhatsApp de una proforma: empresa, RUC, total, vigencia y medios de pago adjuntos. */
function buildProformaCaption(tenant, proforma, customerName) {
    const symbol = tenant.currency_symbol || 'S/';
    const cuentas = tenant.business_profile?.cuentas_pago ?? [];
    const pagoLine = cuentas.length
        ? `\nMedios de pago (Yape/Plin, Transferencia Bancaria o Interbancaria):\n${formatPaymentAccountsBlock(cuentas)}`
        : '';
    const hola = customerName ? `Hola ${customerName}, adjunto` : 'Adjunto';
    const discLine = Number(proforma.discount ?? 0) > 0
        ? `\nDescuento aplicado (${proforma.discount_label || 'Volumen'}): - ${symbol} ${Number(proforma.discount).toFixed(2)}`
        : '';
    return (`*Proforma ${proforma.numero}*\n` +
        `${tenant.name}${tenant.ruc ? ` · RUC ${tenant.ruc}` : ''}\n` +
        `${hola} la proforma por *${symbol} ${proforma.total.toFixed(2)}*. Válida hasta ${proforma.valid_until}.${discLine}${pagoLine}\n` +
        `Para confirmar tu pedido, realiza el pago y envía la foto de tu voucher/comprobante por este chat.`);
}
/** Garantiza que el PDF de una proforma exista en disco (lo regenera si falta o si es de la versión antigua sin vector-v2). */
export async function ensureProformaPdf(tenant, proforma) {
    if (proforma.pdf_path && fs.existsSync(proforma.pdf_path)) {
        try {
            const fd = fs.openSync(proforma.pdf_path, 'r');
            const headBuf = Buffer.alloc(64);
            fs.readSync(fd, headBuf, 0, 64, 0);
            fs.closeSync(fd);
            const head = headBuf.toString('latin1');
            if (!head.startsWith('%PDF-1.4\n1 0 obj')) {
                return proforma.pdf_path;
            }
        }
        catch {
            return proforma.pdf_path;
        }
    }
    try {
        return await renderProformaPdf(tenant, proforma);
    }
    catch (err) {
        logger.error({ err, tenantId: tenant.id, proformaId: proforma.id }, 'Error generando PDF de proforma');
        return null;
    }
}
/** Registra en la tabla `messages` el adjunto PDF de una proforma para mostrarlo en el chat del panel. */
export function recordProformaAttachmentMessage(tenantId, conversationId, proforma, caption, createdAt) {
    const symbol = proforma.currency_symbol || 'S/';
    const body = caption || `Documento PDF adjunto: ${proforma.numero}.pdf (${symbol} ${proforma.total.toFixed(2)})`;
    const payload = JSON.stringify({
        proformaId: proforma.id,
        numero: proforma.numero,
        total: proforma.total,
        currency_symbol: symbol,
        items_count: proforma.items.length,
        filename: `${proforma.numero}.pdf`,
    });
    getDb()
        .prepare(`INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at)
       VALUES (?, ?, ?, 'out', 'proforma', ?, ?, ?)`)
        .run(randomId('msg'), tenantId, conversationId, body, payload, createdAt ?? new Date().toISOString());
}
/** Envía (o simula) la entrega del PDF de proforma en una conversación y la registra como burbuja única PDF + texto en el historial. */
export async function deliverProformaPdfToConversation(tenant, conversation, proforma, customer, customBody, createdAt) {
    const pdfPath = await ensureProformaPdf(tenant, proforma);
    const messageBody = customBody?.trim() || buildProformaCaption(tenant, proforma, customer?.name ?? proforma.customer_name);
    let sentOk = true;
    if (tenant.openwa_session_id) {
        const targetChatId = conversation.chat_id || (customer?.wa_id ? `${customer.wa_id.replace(/\D/g, '')}@c.us` : '');
        if (pdfPath && targetChatId) {
            const res = await sendFileWithFallback(tenant.openwa_session_id, targetChatId, pdfPath, messageBody, customer ?? undefined);
            if (!res.ok) {
                sentOk = false;
                logger.error({ err: res.error, tenantId: tenant.id, proformaId: proforma.id }, 'No se pudo enviar el PDF de la proforma');
            }
        }
        else if (targetChatId) {
            const res = await sendTextWithFallback(tenant.openwa_session_id, targetChatId, messageBody, customer ?? undefined);
            sentOk = res.ok;
        }
    }
    recordProformaAttachmentMessage(tenant.id, conversation.id, proforma, messageBody, createdAt);
    return { ok: sentOk, pdfPath };
}
/** Genera el Catálogo PDF categorizado de la empresa en data/proformas/{tenantId}/Catalogo-{slug}.pdf. */
export async function renderCatalogPdf(tenant) {
    const generator = await getPdfGenerator();
    const { html, totalItems, categoriesCount } = await renderCatalogHtml(tenant);
    const dir = path.join(config.paths.proformas, tenant.id);
    fs.mkdirSync(dir, { recursive: true });
    const safeSlug = tenant.slug.replace(/[^a-zA-Z0-9_-]/g, '') || 'empresa';
    const filename = `Catalogo-${safeSlug}.pdf`;
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, await generator.render(html, { filenameBase: `Catalogo-${safeSlug}` }));
    return { filePath, filename, totalItems, categoriesCount };
}
/** Envía el Catálogo PDF en una única burbuja unificada (PDF + texto) y la guarda en messages como kind='file'. */
export async function deliverCatalogPdfToConversation(tenant, conversation, customer, customBody, createdAt) {
    const { filePath, filename, totalItems, categoriesCount } = await renderCatalogPdf(tenant);
    const messageBody = customBody?.trim() ||
        `Adjunto nuestro catálogo actualizado en PDF (${totalItems} productos en ${categoriesCount} categorías).`;
    let sentOk = true;
    if (tenant.openwa_session_id) {
        const targetChatId = conversation.chat_id || (customer?.wa_id ? `${customer.wa_id.replace(/\D/g, '')}@c.us` : '');
        if (targetChatId) {
            const res = await sendFileWithFallback(tenant.openwa_session_id, targetChatId, filePath, messageBody, customer ?? undefined);
            if (!res.ok) {
                sentOk = false;
                logger.error({ err: res.error, tenantId: tenant.id }, 'No se pudo enviar el PDF del catálogo');
            }
        }
    }
    const payload = JSON.stringify({
        catalogPdf: true,
        filename,
        totalItems,
        categoriesCount,
    });
    getDb()
        .prepare(`INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at)
       VALUES (?, ?, ?, 'out', 'file', ?, ?, ?)`)
        .run(randomId('msg'), tenant.id, conversation.id, messageBody, payload, createdAt ?? new Date().toISOString());
    return { ok: sentOk, filePath, totalItems, categoriesCount };
}
/**
 * Envía por WhatsApp una proforma ya registrada (PDF con logo, datos de la empresa y
 * formas de pago + leyenda). Usado por el panel cuando la proforma se creó manualmente.
 */
export async function sendExistingProforma(tenant, proforma) {
    if (!tenant.openwa_session_id) {
        return { ok: false, error: 'La sesión de WhatsApp no está configurada. Conéctala desde el panel para enviar proformas.' };
    }
    const phone = (proforma.customer_phone ?? '').replace(/\D/g, '');
    if (phone.length < 9) {
        return { ok: false, error: 'La proforma no tiene un número de WhatsApp válido del cliente.' };
    }
    const pdfPath = await ensureProformaPdf(tenant, proforma);
    if (!pdfPath) {
        return { ok: false, error: 'No se pudo generar el PDF de la proforma.' };
    }
    const caption = buildProformaCaption(tenant, proforma, proforma.customer_name);
    const res = await sendFileWithFallback(tenant.openwa_session_id, `${phone}@c.us`, pdfPath, caption, {
        phone,
        wa_id: phone,
    });
    if (!res.ok)
        return { ok: false, error: res.error ?? 'No se pudo enviar el documento por WhatsApp.' };
    const convId = proforma.conversation_id ??
        getDb()
            .prepare(`SELECT id FROM conversations WHERE tenant_id = ? AND customer_id = ?
           ORDER BY COALESCE(last_inbound_at, created_at) DESC LIMIT 1`)
            .get(tenant.id, proforma.customer_id)?.id;
    if (convId) {
        recordProformaAttachmentMessage(tenant.id, convId, proforma);
    }
    return { ok: true };
}
/**
 * Crea una proforma a partir de líneas {sku, cantidad} validadas contra el catálogo
 * (stock y precio público), genera el PDF y lo envía por WhatsApp + aviso al dueño.
 */
export async function createProformaForOrder(tenant, conversation, customer, lines, opts = {}) {
    const send = opts.send ?? true;
    const notify = opts.notify ?? true;
    if (lines.length === 0)
        return { ok: false, reason: 'NO_MATCH' };
    const items = [];
    const stockIssues = [];
    const hasWholesale = hasWholesaleTierConfigured(tenant);
    const eligibility = hasWholesale ? evaluateWholesaleEligibility(tenant, lines) : null;
    const targetTier = eligibility?.qualifies ? 'mayoreo' : 'minoreo';
    let appliedLabel;
    for (const line of lines) {
        const item = getCatalogItem(tenant.id, line.sku);
        if (!item)
            return { ok: false, reason: 'NO_MATCH', detail: `SKU no encontrado: ${line.sku}` };
        const tierPrice = pickPriceForTier(tenant, item, targetTier);
        const price = tierPrice ?? pickSellingPrice(tenant.id, item);
        if (!price)
            return { ok: false, reason: 'SIN_PRECIO', detail: `Sin precio público para ${line.sku}` };
        if (!appliedLabel && tierPrice)
            appliedLabel = tierPrice.label;
        if (item.stock !== null && line.cantidad > item.stock) {
            stockIssues.push({ sku: item.sku, disponible: item.stock });
            continue;
        }
        items.push({ sku: item.sku, nombre: item.nombre, cantidad: line.cantidad, precio_unitario: price.value, precio_key: price.key });
    }
    if (items.length === 0) {
        return { ok: false, reason: 'SIN_STOCK', stockIssues };
    }
    const registeredCustomer = upsertAndRegisterCustomer(tenant.id, {
        waId: customer.wa_id,
        name: customer.name,
        dniRuc: customer.dni_ruc,
        ruc: customer.ruc,
        address: customer.address,
        markRegistered: true,
    });
    const resolvedDelivery = opts.deliveryAddress?.trim() || registeredCustomer.address || null;
    const proforma = insertProforma(tenant, conversation?.id ?? null, registeredCustomer.id, registeredCustomer.name ?? registeredCustomer.wa_id, registeredCustomer.wa_id, registeredCustomer.dni_ruc ?? null, registeredCustomer.ruc ?? null, items, 'ENVIADA', resolvedDelivery);
    const pdfPath = await ensureProformaPdf(tenant, proforma);
    if (send) {
        if (conversation) {
            await deliverProformaPdfToConversation(tenant, conversation, proforma, registeredCustomer);
        }
        else if (tenant.openwa_session_id) {
            const targetChatId = customer.wa_id;
            const caption = buildProformaCaption(tenant, proforma, customer.name);
            if (pdfPath) {
                const res = await sendFileWithFallback(tenant.openwa_session_id, targetChatId, pdfPath, caption, registeredCustomer);
                if (!res.ok)
                    logger.error({ err: res.error }, 'No se pudo enviar el PDF de la proforma');
            }
            else {
                await sendTextWithFallback(tenant.openwa_session_id, targetChatId, caption, registeredCustomer);
            }
        }
    }
    if (notify) {
        const symbol = tenant.currency_symbol || 'S/';
        const deliveryHint = proforma.delivery_address ? `\nEntrega: ${proforma.delivery_address}` : '';
        await notifyAdminGroup(tenant, `Nueva proforma *${proforma.numero}*:\nCliente: ${registeredCustomer.name ?? registeredCustomer.wa_id} (${registeredCustomer.wa_id})${deliveryHint}\nDetalle: ${items.map((i) => `${i.cantidad}x ${i.nombre}`).join(', ')}\nTotal: ${symbol} ${proforma.total.toFixed(2)}`, conversation?.id, { kind: 'pedido', title: `Proforma ${proforma.numero} emitida` });
    }
    const row = getDb().prepare('SELECT * FROM proformas WHERE id = ?').get(proforma.id);
    return { ok: true, proforma: parseProforma(row) };
}
// ── Flujos del panel ───────────────────────────────────────────────────────
export function listProformas(tenantId, limit = 100) {
    const rows = getDb()
        .prepare('SELECT * FROM proformas WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(tenantId, limit);
    return rows.map(parseProforma);
}
export function getProforma(tenantId, id) {
    const row = getDb().prepare('SELECT * FROM proformas WHERE tenant_id = ? AND id = ?').get(tenantId, id);
    return row ? parseProforma(row) : null;
}
export function getProformaByNumero(tenantId, numero) {
    const row = getDb()
        .prepare('SELECT * FROM proformas WHERE tenant_id = ? AND UPPER(numero) = UPPER(?) LIMIT 1')
        .get(tenantId, numero.trim());
    return row ? parseProforma(row) : null;
}
export function getLatestCustomerProforma(tenantId, customerId) {
    const row = getDb()
        .prepare(`SELECT * FROM proformas WHERE tenant_id = ? AND customer_id = ? AND status != 'RECHAZADA'
       ORDER BY created_at DESC LIMIT 1`)
        .get(tenantId, customerId);
    return row ? parseProforma(row) : null;
}
/** Devuelve la última proforma abierta y vigente (`status = 'ENVIADA'`) del cliente o conversación. */
export function getLatestOpenCustomerProforma(tenantId, customerId, conversationId) {
    const today = new Date().toISOString().slice(0, 10);
    const row = getDb()
        .prepare(`SELECT * FROM proformas
       WHERE tenant_id = ?
         AND status = 'ENVIADA'
         AND (customer_id = ? OR (? IS NOT NULL AND conversation_id = ?))
         AND (valid_until IS NULL OR valid_until >= ?)
       ORDER BY created_at DESC
       LIMIT 1`)
        .get(tenantId, customerId, conversationId ?? null, conversationId ?? null, today);
    return row ? parseProforma(row) : null;
}
export function updateProformaStatus(tenantId, id, status) {
    const existing = getProforma(tenantId, id);
    if (!existing)
        return null;
    const now = new Date().toISOString();
    if (status === 'ACEPTADA' || status === 'CERRADA') {
        const shouldDeduct = !existing.stock_deducted;
        getDb()
            .prepare('UPDATE proformas SET status = ?, sold_at = COALESCE(sold_at, ?), stock_deducted = 1, updated_at = ? WHERE tenant_id = ? AND id = ?')
            .run(status, now, now, tenantId, id);
        if (shouldDeduct) {
            deductStockForItems(tenantId, existing.items);
        }
    }
    else {
        getDb().prepare('UPDATE proformas SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?').run(status, now, tenantId, id);
    }
    return getProforma(tenantId, id);
}
/** Registra el voucher en foto/captura y pasa la proforma a estado EN_VERIFICACION. */
export function attachProformaVoucher(tenantId, proformaId, buffer, ext, meta = {}) {
    const existing = getProforma(tenantId, proformaId);
    if (!existing)
        return null;
    let voucherPath = existing.voucher_path ?? null;
    if (buffer && buffer.length > 0) {
        const cleanExt = ext && ext.startsWith('.') ? ext : `.${ext || 'jpg'}`;
        const dir = path.join(config.paths.uploads, tenantId, 'vouchers');
        fs.mkdirSync(dir, { recursive: true });
        voucherPath = path.join(dir, `${existing.numero}-${Date.now()}${cleanExt}`);
        fs.writeFileSync(voucherPath, buffer);
    }
    const now = new Date().toISOString();
    getDb()
        .prepare(`UPDATE proformas
       SET payment_status = 'EN_VERIFICACION',
           payment_method = COALESCE(?, payment_method),
           payment_ref = COALESCE(?, payment_ref),
           voucher_path = COALESCE(?, voucher_path),
           voucher_mime = COALESCE(?, voucher_mime),
           updated_at = ?
       WHERE tenant_id = ? AND id = ?`)
        .run(meta.paymentMethod ?? null, meta.paymentRef ?? null, voucherPath, meta.mimeType ?? null, now, tenantId, proformaId);
    return getProforma(tenantId, proformaId);
}
/** Lista las proformas con voucher recibido pendientes de confirmación del administrador. */
export function listPendingVerificationProformas(tenantId) {
    const rows = getDb()
        .prepare(`SELECT * FROM proformas
       WHERE tenant_id = ? AND payment_status = 'EN_VERIFICACION' AND status = 'ENVIADA'
       ORDER BY updated_at DESC`)
        .all(tenantId);
    return rows.map(parseProforma);
}
export function markProformaPaidForDispatch(tenantId, proformaId, deliveryAddress) {
    const updated = updateProformaStatus(tenantId, proformaId, 'ACEPTADA');
    if (!updated)
        return null;
    const now = new Date().toISOString();
    getDb()
        .prepare(`UPDATE proformas
       SET payment_status = 'PAGADO',
           dispatch_status = CASE WHEN dispatch_status = 'ENVIADO' THEN 'ENVIADO' ELSE 'PARA_ENVIAR' END,
           delivery_address = COALESCE(?, delivery_address),
           updated_at = ?
       WHERE tenant_id = ? AND id = ?`)
        .run(deliveryAddress?.trim() || null, now, tenantId, proformaId);
    return getProforma(tenantId, proformaId);
}
export function markProformaPaymentNotYetArrived(tenantId, proformaId) {
    const existing = getProforma(tenantId, proformaId);
    if (!existing)
        return { proforma: null, remindedBefore: false };
    const remindedBefore = Number(existing.payment_reminded ?? 0) >= 1;
    const now = new Date().toISOString();
    getDb()
        .prepare(`UPDATE proformas
       SET payment_status = 'AUN_NO_LLEGA',
           payment_reminded = 1,
           updated_at = ?
       WHERE tenant_id = ? AND id = ?`)
        .run(now, tenantId, proformaId);
    return { proforma: getProforma(tenantId, proformaId), remindedBefore };
}
export function updateProformaDeliveryAddress(tenantId, proformaId, address) {
    const existing = getProforma(tenantId, proformaId);
    if (!existing)
        return null;
    const now = new Date().toISOString();
    getDb()
        .prepare(`UPDATE proformas
       SET delivery_address = ?,
           dispatch_status = CASE WHEN payment_status = 'PAGADO' AND dispatch_status != 'ENVIADO' THEN 'PARA_ENVIAR' ELSE dispatch_status END,
           updated_at = ?
       WHERE tenant_id = ? AND id = ?`)
        .run(address.trim(), now, tenantId, proformaId);
    return getProforma(tenantId, proformaId);
}
export function updateProformaDispatchStatus(tenantId, proformaId, dispatchStatus) {
    const existing = getProforma(tenantId, proformaId);
    if (!existing)
        return null;
    if (dispatchStatus === 'ENVIADO') {
        updateProformaStatus(tenantId, proformaId, 'CERRADA');
    }
    const now = new Date().toISOString();
    getDb()
        .prepare('UPDATE proformas SET dispatch_status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?')
        .run(dispatchStatus, now, tenantId, proformaId);
    return getProforma(tenantId, proformaId);
}
export async function createManualProformaOrSale(tenant, input) {
    if (!input.lines.length)
        return { ok: false, reason: 'NO_MATCH', detail: 'Agrega al menos un producto' };
    const items = [];
    const stockIssues = [];
    for (const line of input.lines) {
        const item = getCatalogItem(tenant.id, line.sku);
        if (!item)
            return { ok: false, reason: 'NO_MATCH', detail: `Producto no encontrado: ${line.sku}` };
        const price = pickSellingPrice(tenant.id, item);
        if (!price)
            return { ok: false, reason: 'SIN_PRECIO', detail: `Sin precio de venta para ${line.sku}` };
        const cleanQty = Math.max(1, Math.round(line.cantidad));
        if (item.stock !== null && cleanQty > item.stock) {
            stockIssues.push({ sku: item.sku, disponible: item.stock });
            continue;
        }
        items.push({ sku: item.sku, nombre: item.nombre, cantidad: cleanQty, precio_unitario: price.value, precio_key: price.key });
    }
    if (items.length === 0) {
        return { ok: false, reason: 'SIN_STOCK', stockIssues };
    }
    const digits = (input.customer_phone ?? '').replace(/[^\d]/g, '');
    const waId = digits || `dni-${input.customer_dni.replace(/\D/g, '')}`;
    const customer = upsertAndRegisterCustomer(tenant.id, {
        waId,
        name: input.customer_name.trim(),
        phone: digits || null,
        dniRuc: input.customer_dni.trim(),
        ruc: input.customer_ruc?.trim() || null,
        markRegistered: true,
    });
    const proforma = insertProforma(tenant, null, customer.id, customer.name ?? input.customer_name.trim(), customer.phone ?? waId, customer.dni_ruc ?? input.customer_dni.trim(), customer.ruc ?? (input.customer_ruc?.trim() || null), items, input.status ?? 'ENVIADA');
    try {
        await renderProformaPdf(tenant, proforma);
    }
    catch (err) {
        logger.error({ err, tenantId: tenant.id }, 'Error generando PDF manual');
    }
    return { ok: true, proforma: getProforma(tenant.id, proforma.id) };
}
