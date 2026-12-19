import { logger } from '../lib/logger.js';
import { getDb } from '../db/connection.js';
import { randomId } from '../lib/crypto.js';
import { chat, extractJson, getActiveAiSummary, resolveTenantAiChain, stripEmojis, analyzeVoucherWithAi, AiUnavailableError, AiAllExhaustedError, AI_PROVIDER_LABELS, } from './ai.service.js';
import { getCatalogItem, searchCatalog, listCatalog, listCategorias, toPublicItem, pickSellingPrice, pickPriceForTier, hasWholesaleTierConfigured, getSalesPricingPolicy, evaluateWholesaleEligibility, stemSpanishToken, getCatalogPdfConfig, listCategorizedCatalogForPdf, evaluateVolumeDiscounts, formatVolumeDiscountsSummary, } from './catalog.service.js';
import { upsertAndRegisterCustomer, findRegisteredCustomer, hasValidFullName, hasValidDni, hasValidRuc, isPlaceholderCustomerName } from './customers.service.js';
import { getWhatsAppTransport, mockTransport, runWithTransport, sendFileWithFallback, sendTextWithFallback } from './whatsapp.service.js';
import { notifyAdminGroup } from './notify.service.js';
import { recordProductDemand } from './demand.service.js';
import { createProformaForOrder, updateProformaStatus, getProforma, getProformaByNumero, getLatestCustomerProforma, getLatestOpenCustomerProforma, ensureProformaPdf, deliverProformaPdfToConversation, deliverCatalogPdfToConversation, formatPaymentAccountsBlock, attachProformaVoucher, markProformaPaidForDispatch, markProformaPaymentNotYetArrived, updateProformaDeliveryAddress, updateProformaDispatchStatus, } from './proforma.service.js';
import { createMedicalRecord, findMedicalRecordByReservation } from './medical.service.js';
import { allowsReservations, allowsSales, checkSlot, getBusinessMode, getReservationSettings, listAvailableSlots, nextAvailableDays, findBestAvailableDates, createReservation, upcomingReservationsForCustomer, updateReservation, getReservationByCodigo, findPendingPaymentReservationForCustomer, registerReservationPaymentProof, attachReservationVoucher, detectMatchingReservationExtras, formatExtrasForAi, parseReservationExtras, renderReservationTicketPdf, parseReservationText, formatFechaHumana, formatHoraHumana, formatHotelOfferForAi, formatHotelPackageWhatsAppMessage, formatBeautyOfferForAi, formatBeautyPackageWhatsAppMessage, formatRestaurantOfferForAi, formatRestaurantPackageWhatsAppMessage, findMatchingBeautyService, findMatchingHotelPromotion, findMatchingHotelRoomType, findMatchingRestaurantDish, describeSchedule, nowInZone, } from './reservation.service.js';
import { checkLicenseBySession } from '../guards/license.js';
// ── Estado en memoria (dedupe, debounce, avisos de tope diario) ────────────
const DEBOUNCE_MS = 2500;
const pending = new Map();
const seenMsgIds = new Map();
const capWarned = new Map();
const aiExhaustedWarned = new Map(); // tenantId -> YYYY-MM-DD
const pendingProformaAttachments = new Map();
const pendingCatalogAttachments = new Set();
function queueProformaPdfAfterReply(conversationId, proforma) {
    const list = pendingProformaAttachments.get(conversationId) ?? [];
    if (!list.some((p) => p.id === proforma.id)) {
        list.push(proforma);
    }
    pendingProformaAttachments.set(conversationId, list);
}
function consumeQueuedProformaPdfs(conversationId) {
    const list = pendingProformaAttachments.get(conversationId) ?? [];
    pendingProformaAttachments.delete(conversationId);
    return list;
}
function queueCatalogPdfAfterReply(conversationId) {
    pendingCatalogAttachments.add(conversationId);
}
function consumeQueuedCatalogPdf(conversationId) {
    const has = pendingCatalogAttachments.has(conversationId);
    pendingCatalogAttachments.delete(conversationId);
    return has;
}
function isExplicitCatalogRequest(text) {
    const lower = normPlain(text);
    if (/\b(proforma|prof-\d{4}|voucher|comprobante)\b/.test(lower))
        return false;
    return (/\b(cat[aá]logo|lista\s+de\s+(?:precios|productos)|inventario\s+completo|todo\s+tu\s+inventario|todos?\s+(?:tus|sus|los)\s+productos)\b/i.test(text) ||
        /^\s*(?:hola[,.\s]*)?(?:qu[eé]\s+productos\s+(?:tienen|venden|manejan)|tienen\s+cat[aá]logo|p[aá]same\s+el\s+cat[aá]logo|m[aá]ndame\s+el\s+cat[aá]logo)\b/i.test(text));
}
async function buildCatalogReplyAndQueuePdf(tenant, conversation) {
    const cfg = getCatalogPdfConfig(tenant);
    const { categories, totalItems } = listCategorizedCatalogForPdf(tenant);
    const symbol = tenant.currency_symbol || 'S/';
    if (totalItems === 0) {
        return `En ${tenant.name} estamos actualizando nuestro catálogo en este momento. Indícame qué producto o modelo buscas y te confirmo disponibilidad al instante.`;
    }
    const catList = categories
        .slice(0, 10)
        .map((c) => `${c.categoria} (${c.items.length})`)
        .join(', ');
    const discountHint = cfg.mostrar_descuentos ? formatVolumeDiscountsSummary(tenant) : '';
    const discountLine = discountHint ? `\n${discountHint}.` : '';
    if (cfg.habilitado) {
        queueCatalogPdfAfterReply(conversation.id);
        return (`Aquí tienes nuestro *Catálogo actualizado en PDF* de *${tenant.name}* (${totalItems} productos en ${categories.length} categoría${categories.length === 1 ? '' : 's'}):\n` +
            `Categorías: ${catList}.${discountLine}\n` +
            `Revisa el PDF adjunto y envíame los modelos y cantidades que te interesen para prepararte tu proforma.`);
    }
    // Si el admin desactivó el envío en PDF, responder en texto respetando visibilidad de precio/stock
    const sampleLines = categories.slice(0, 4).map((cat) => {
        const itemsTxt = cat.items
            .slice(0, 4)
            .map((it) => {
            const label = [it.parsedAttrs.marca !== '-' ? it.parsedAttrs.marca : '', it.parsedAttrs.modelo].filter(Boolean).join(' ') || it.nombre;
            const priceTxt = cfg.mostrar_precio && it.publicPrice !== null ? ` — ${symbol} ${it.publicPrice.toFixed(2)}` : '';
            const stockTxt = cfg.mostrar_stock && it.stock !== null ? ` (stock: ${it.stock})` : '';
            return `  • ${label}${priceTxt}${stockTxt}`;
        })
            .join('\n');
        return `*${cat.categoria}*:\n${itemsTxt}`;
    });
    return `Categorías disponibles en *${tenant.name}* (${catList}):\n${sampleLines.join('\n')}${discountLine}\n¿Qué modelo y cantidad te gustaría cotizar?`;
}
function computeDraftTotalsWithDiscounts(tenant, lines) {
    return evaluateVolumeDiscounts(tenant, lines.map((l) => ({ sku: l.sku, nombre: l.nombre, cantidad: l.cantidad, precio_unitario: l.precio })));
}
export function resetAiExhaustedWarningsForTest() {
    aiExhaustedWarned.clear();
}
async function warnTenantAiExhaustedOnce(tenant, err, conversationId) {
    const today = todayStr();
    if (aiExhaustedWarned.get(tenant.id) === today)
        return;
    aiExhaustedWarned.set(tenant.id, today);
    const labels = err.failedProviders.map((p) => AI_PROVIDER_LABELS[p]).join(', ');
    const count = err.failedProviders.length;
    const msg = count <= 1
        ? `Aviso importante: Se agotaron los tokens o cuota de tu motor de IA (${labels}). Ingresa a "Mi Motor de IA" para recargar saldo o activar otra IA de respaldo (Claude, Gemini u OpenAI). Mientras tanto el sistema responde con reglas básicas.`
        : `Aviso importante: Se agotaron los tokens o cuota de tus ${count} motores de IA configurados (${labels}). Ingresa a "Mi Motor de IA" para recargar tus cuentas. Mientras tanto el sistema responde con reglas básicas.`;
    await notifyAdminGroup(tenant, msg, conversationId, { kind: 'asesor', title: 'Tokens de IA agotados' });
}
const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
const SHORT_HINT_TTL_MS = 30 * 60 * 1000;
const OPEN_PROFORMA_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function readConvContext(conversationId) {
    try {
        const row = getDb().prepare('SELECT context FROM conversations WHERE id = ?').get(conversationId);
        return row?.context ? JSON.parse(row.context) : {};
    }
    catch {
        return {};
    }
}
function writeConvContextKey(conversationId, key, value) {
    const ctx = readConvContext(conversationId);
    if (value !== null && value !== undefined)
        ctx[key] = value;
    else
        delete ctx[key];
    getDb().prepare('UPDATE conversations SET context = ? WHERE id = ?').run(JSON.stringify(ctx), conversationId);
}
function getReservationDraft(conversationId) {
    const draft = readConvContext(conversationId).reservationDraft;
    if (!draft?.updatedAt || Date.now() - new Date(draft.updatedAt).getTime() > DRAFT_TTL_MS)
        return null;
    return draft;
}
function setReservationDraft(conversationId, draft) {
    writeConvContextKey(conversationId, 'reservationDraft', draft);
}
function getCartDraft(conversationId) {
    const cart = readConvContext(conversationId).cartDraft;
    const hasLines = Array.isArray(cart?.lines) && cart.lines.length > 0;
    const hasDisambig = Array.isArray(cart?.pendingDisambiguation) && cart.pendingDisambiguation.length > 0;
    const hasUnidentified = Array.isArray(cart?.unidentifiedItems) && cart.unidentifiedItems.length > 0;
    if (!cart?.updatedAt || (!hasLines && !hasDisambig && !hasUnidentified))
        return null;
    if (Date.now() - new Date(cart.updatedAt).getTime() > DRAFT_TTL_MS)
        return null;
    return cart;
}
function setCartDraft(conversationId, cart) {
    writeConvContextKey(conversationId, 'cartDraft', cart);
}
function getCustomerPricingTier(conversationId) {
    const entry = readConvContext(conversationId).customerPricingTier;
    if (!entry?.tier || !entry.updatedAt || Date.now() - new Date(entry.updatedAt).getTime() > DRAFT_TTL_MS)
        return null;
    return entry.tier;
}
function setCustomerPricingTier(conversationId, tier) {
    writeConvContextKey(conversationId, 'customerPricingTier', tier ? { tier, updatedAt: new Date().toISOString() } : null);
}
function getPendingPriceInquiry(conversationId) {
    const entry = readConvContext(conversationId).pendingPriceInquiry;
    if (!entry?.text || !entry.updatedAt || Date.now() - new Date(entry.updatedAt).getTime() > SHORT_HINT_TTL_MS)
        return null;
    return { text: entry.text, updatedAt: entry.updatedAt };
}
function setPendingPriceInquiry(conversationId, text) {
    writeConvContextKey(conversationId, 'pendingPriceInquiry', text ? { text, updatedAt: new Date().toISOString() } : null);
}
function detectCustomerPricingTierFromText(text) {
    const flat = text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    if (/\b(importador\w*|mayorista\w*|al\s+por\s+mayor|x\s*mayor|mayoreo)\b/.test(flat)) {
        return 'importador';
    }
    if (/\b(tecnic[oa]s?|minoreo|minorista|por\s+unidad|unidad|pdv|punto\s+de\s+venta|uso\s+personal|para\s+mi)\b/.test(flat)) {
        return 'tecnico';
    }
    return null;
}
function pickLineUnitPrice(tenant, item, targetTier) {
    const picked = pickPriceForTier(tenant, item, targetTier);
    if (picked)
        return picked;
    const fallback = pickSellingPrice(tenant.id, item);
    return fallback ? { ...fallback, label: 'Precio de venta' } : null;
}
// Mapa para guardar timers de follow-up por conversationId (evita problemas de serialización)
const followUpTimers = new Map();
/** Programa 2 recordatorios (30 min y 2h) si el cliente no responde a "¿Conforme?" */
function scheduleConfirmationFollowUps(tenant, conversationId, customer, lines, total, symbol, missingItems, unidentifiedItems) {
    const cart = getCartDraft(conversationId);
    if (!cart)
        return;
    const sendFollowUp = (msg) => {
        const conv = getDb().prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
        if (!conv || conv.state !== 'bot')
            return;
        sendBotReply(tenant, conv, msg).catch((err) => logger.error({ err, tenantId: tenant.id, conversationId }, 'Error enviando follow-up de confirmación'));
    };
    // Follow-up 1: 30 minutos
    const timer1 = setTimeout(() => {
        const currentCart = getCartDraft(conversationId);
        if (currentCart?.stage === 'awaiting_confirmation' && currentCart.followUpCount === 0) {
            currentCart.followUpCount = 1;
            setCartDraft(conversationId, currentCart);
            sendFollowUp('¿Todo bien con tu cotización? Responde *Conforme* para generar tu proforma PDF o indícame cambios.');
        }
    }, 30 * 60 * 1000);
    // Follow-up 2: 2 horas
    const timer2 = setTimeout(() => {
        const currentCart = getCartDraft(conversationId);
        if (currentCart?.stage === 'awaiting_confirmation' && currentCart.followUpCount === 1) {
            currentCart.followUpCount = 2;
            setCartDraft(conversationId, currentCart);
            sendFollowUp('Tu cotización sigue pendiente. Último recordatorio: dime *Conforme* para emitir la proforma o avísame si necesitas ajustar algo.');
        }
    }, 2 * 60 * 60 * 1000);
    // Guardar timers en mapa separado
    followUpTimers.set(conversationId, { timer1, timer2 });
}
/** Cancela los follow-ups pendientes cuando el cliente responde */
function cancelConfirmationFollowUps(conversationId) {
    const timers = followUpTimers.get(conversationId);
    if (timers) {
        clearTimeout(timers.timer1);
        clearTimeout(timers.timer2);
        followUpTimers.delete(conversationId);
    }
}
/** Limpia todos los timers de follow-up (para tests) */
export function clearAllFollowUpTimers() {
    for (const timers of followUpTimers.values()) {
        clearTimeout(timers.timer1);
        clearTimeout(timers.timer2);
    }
    followUpTimers.clear();
}
function getLastProformaSnapshot(conversationId) {
    const snap = readConvContext(conversationId).lastProforma;
    if (!snap?.updatedAt || !snap.proformaId || !Array.isArray(snap.lines))
        return null;
    if (Date.now() - new Date(snap.updatedAt).getTime() > OPEN_PROFORMA_TTL_MS)
        return null;
    return snap;
}
function setLastProformaSnapshot(conversationId, snap) {
    writeConvContextKey(conversationId, 'lastProforma', snap);
}
/** Resuelve la proforma abierta (`status = 'ENVIADA'`) desde el contexto o consultando la BD. */
function resolveActiveProformaSnapshot(tenantId, conversationId, customerId) {
    const snap = getLastProformaSnapshot(conversationId);
    if (snap) {
        const existing = getProforma(tenantId, snap.proformaId);
        if (existing && existing.status === 'ENVIADA')
            return snap;
    }
    const open = getLatestOpenCustomerProforma(tenantId, customerId, conversationId);
    if (!open)
        return null;
    return {
        proformaId: open.id,
        numero: open.numero,
        lines: open.items.map((it) => ({
            sku: it.sku,
            nombre: it.nombre,
            cantidad: it.cantidad,
            precio: it.precio_unitario,
        })),
        deliveryAddress: open.delivery_address ?? null,
        updatedAt: open.updated_at || open.created_at,
    };
}
function getLastInquiredItem(conversationId) {
    const item = readConvContext(conversationId).lastInquiredItem;
    if (!item?.updatedAt || !item.sku)
        return null;
    if (Date.now() - new Date(item.updatedAt).getTime() > SHORT_HINT_TTL_MS)
        return null;
    return item;
}
function setLastInquiredItem(conversationId, item) {
    writeConvContextKey(conversationId, 'lastInquiredItem', item);
}
function getPendingProformaAddition(conversationId) {
    const draft = readConvContext(conversationId).pendingProformaAddition;
    if (!draft?.updatedAt || !draft.proformaId)
        return null;
    if (Date.now() - new Date(draft.updatedAt).getTime() > SHORT_HINT_TTL_MS)
        return null;
    return draft;
}
function setPendingProformaAddition(conversationId, draft) {
    writeConvContextKey(conversationId, 'pendingProformaAddition', draft);
}
function getPendingMergeChoice(conversationId) {
    const draft = readConvContext(conversationId).pendingMergeChoice;
    if (!draft?.updatedAt || !draft.proformaId || !Array.isArray(draft.newLines) || draft.newLines.length === 0)
        return null;
    if (Date.now() - new Date(draft.updatedAt).getTime() > DRAFT_TTL_MS)
        return null;
    return draft;
}
function setPendingMergeChoice(conversationId, draft) {
    writeConvContextKey(conversationId, 'pendingMergeChoice', draft);
}
function getAwaitingPaidShippingAddress(conversationId) {
    const draft = readConvContext(conversationId).awaitingPaidShippingAddress;
    if (!draft?.updatedAt || !draft.proformaId)
        return null;
    if (Date.now() - new Date(draft.updatedAt).getTime() > OPEN_PROFORMA_TTL_MS)
        return null;
    return draft;
}
function setAwaitingPaidShippingAddress(conversationId, draft) {
    writeConvContextKey(conversationId, 'awaitingPaidShippingAddress', draft ? { ...draft, updatedAt: new Date().toISOString() } : null);
}
function getPendingBareModels(conversationId) {
    const draft = readConvContext(conversationId).pendingBareModels;
    if (!draft?.updatedAt || !draft.rawText)
        return null;
    if (Date.now() - new Date(draft.updatedAt).getTime() > SHORT_HINT_TTL_MS)
        return null;
    return draft;
}
function setPendingBareModels(conversationId, draft) {
    writeConvContextKey(conversationId, 'pendingBareModels', draft);
}
function getLastCategoryHint(conversationId) {
    const hint = readConvContext(conversationId).lastCategoryHint;
    if (!hint?.updatedAt || !hint.category)
        return undefined;
    if (Date.now() - new Date(hint.updatedAt).getTime() > SHORT_HINT_TTL_MS)
        return undefined;
    return hint.category;
}
function setLastCategoryHint(conversationId, category) {
    writeConvContextKey(conversationId, 'lastCategoryHint', category ? { category, updatedAt: new Date().toISOString() } : null);
}
const NON_NAME_WORDS = new Set([
    'si', 'sí', 'dale', 'ok', 'okay', 'claro', 'perfecto', 'bueno', 'hola', 'buenas', 'gracias',
    'conforme', 'procede', 'correcto', 'listo', 'va', 'sep', 'hagamoslo',
    'reservar', 'reserva', 'cita', 'turno', 'agendar', 'agenda', 'registrame', 'regístrame', 'confirmo', 'confirmar',
    'proforma', 'cotizacion', 'cotización', 'pedido', 'quiero', 'necesito', 'comprar', 'llevar', 'mandame', 'enviame',
    'delivery', 'envio', 'envío', 'enviar', 'despacho', 'recojo', 'recoger', 'tienda', 'shalom', 'olva', 'marvisur', 'agencia', 'provincia',
    'dni', 'ruc', 'direccion', 'dirección', 'domicilio', 'factura', 'boleta', 'hoy', 'manana', 'mañana',
    'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo', 'enero', 'febrero', 'marzo', 'abril',
    'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]);
function titleCaseName(raw) {
    return raw
        .trim()
        .split(/\s+/)
        .slice(0, 4)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
}
function extractCustomerIdentity(text, opts = {}) {
    const out = {};
    // 1) RUC (11 dígitos) y DNI (8 dígitos)
    const rucExplicit = text.match(/\b(?:ruc)\s*[:#-]?\s*(\d{11})\b/i);
    const rucLoose = text.match(/\b((?:10|15|17|20)\d{9})\b/);
    if (rucExplicit)
        out.ruc = rucExplicit[1];
    else if (rucLoose)
        out.ruc = rucLoose[1];
    const dniExplicit = text.match(/\b(?:dni|documento)\s*[:#-]?\s*(\d{8})\b/i);
    if (dniExplicit) {
        out.dni = dniExplicit[1];
    }
    else {
        const numCandidates = [...text.matchAll(/\b(\d{8})\b/g)].map((m) => m[1]);
        if (numCandidates.length > 0) {
            out.dni = numCandidates[0];
        }
    }
    // 2) Dirección explícita o por prefijo vial común
    const addrExplicit = text.match(/(?:direcci[oó]n|domicilio|vivo\s+en|ubicado\s+en)\s*[:#-]?\s*([^\n;|]{4,90})/i);
    const addrStreet = text.match(/\b((?:Av\.?|Avenida|Jr\.?|Jir[oó]n|Calle|Calla|Callej[oó]n|Cl\.?|Pje\.?|Pasaje|Mz\.?|Manzana|Urb\.?|Urbanizaci[oó]n|Psje\.?)\s+[A-ZÁÉÍÓÚÜÑa-záéíóúüñ0-9\s.#\-]{3,75})/i);
    const rawAddr = (addrExplicit?.[1] ?? addrStreet?.[1] ?? '')
        .split(/\s*(?:,?\s*(?:dni|ruc)\b|\s+y\s+(?:mi\s+)?(?:dni|ruc)\b)/i)[0]
        .trim();
    if (rawAddr.length >= 5) {
        out.address = rawAddr.replace(/[.,;]+$/, '').trim();
    }
    // 3) Nombre y apellido explícito ("soy ...", "mi nombre es ...")
    const nameMatch = text.match(/(?:\bsoy|\bmi\s+nombre\s+es|\bnombre\s*[:\-]|\bme\s+llamo|\ba\s+nombre\s+de)\s+([A-ZÁÉÍÓÚÜÑa-záéíóúüñ][A-ZÁÉÍÓÚÜÑa-záéíóúüñ\s]{2,45})/i);
    if (nameMatch) {
        const cleaned = nameMatch[1]
            .split(/\s+(?:y\b|para\b|el\b|la\b|con\b|dni\b|ruc\b|direcci[oó]n\b|vivo\b|av\.?\b|jr\.?\b|calle\b|mañana\b|hoy\b|por\b)/i)[0]
            .trim();
        if (cleaned.length >= 3) {
            out.name = titleCaseName(cleaned);
        }
    }
    // 4) Fallback inteligente cuando esperamos datos del cliente o el mensaje trajo DNI/RUC.
    // El nombre suele venir primero: se evalúa cada segmento (separado por coma, salto de línea o |)
    // y se toma el primero que parezca un nombre, sin arrastrar la dirección.
    if (!out.name && (opts.awaitingCustomerData || out.dni || out.ruc)) {
        const nameWordsOf = (segment) => segment
            .replace(/(?:direcci[oó]n|domicilio|vivo\s+en|ubicado\s+en)\s*[:#-]?\s*/gi, ' ')
            .replace(/\b(?:dni|ruc|documento|nombre|apellido|apellidos|celular|tel[eé]fono)\s*[:#-]?\s*/gi, ' ')
            .replace(/\b\d{8,11}\b/g, ' ')
            .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)\b/gi, ' ')
            .split(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/)
            .filter((w) => w.length >= 2 && !NON_NAME_WORDS.has(w.toLowerCase()));
        const segments = text
            .split(/[\n,;|]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        for (const segment of [...segments, text]) {
            const words = nameWordsOf(segment);
            if (words.length >= 2 && words.length <= 5) {
                out.name = titleCaseName(words.join(' '));
                break;
            }
        }
    }
    return out;
}
function syncIncomingCustomerIdentity(tenantId, customer, text, awaitingCustomerData = false) {
    const identity = extractCustomerIdentity(text, { awaitingCustomerData });
    if (identity.dni) {
        const matched = findRegisteredCustomer(tenantId, { waId: customer.wa_id, dni: identity.dni });
        if (matched)
            customer = matched;
    }
    if (identity.name || identity.dni || identity.ruc || identity.address) {
        customer = upsertAndRegisterCustomer(tenantId, {
            waId: customer.wa_id,
            name: identity.name ?? customer.name,
            dniRuc: identity.dni,
            ruc: identity.ruc,
            address: identity.address,
        });
    }
    return { customer, identity };
}
function isAffirmativeReply(text) {
    const t = text.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return /^(si|dale|ok|okay|claro|perfecto|de acuerdo|bueno|esta bien|asi esta bien|conforme|procede|correcto|va bien|hagamoslo|aceptar|acepto|confirmar|confirmo|registrame|agendame|sep|va|listo)\b/.test(t);
}
function extractDeliveryDetails(text) {
    const wantsDelivery = /\b(delivery|env[ií]o|enviar\w*|enviame|mandar|despacho|domicilio|provincia|agencia|shalom|olva|marvisur)\b/i.test(text);
    const isPickup = /\b(recojo|recoger|en\s+tienda|paso\s+por|retiro\s+en\s+tienda)\b/i.test(text);
    const placeMatch = text.match(/(?:delivery|env[ií]o|enviar|despacho|mandar)\s+(?:para|a|hacia|en)\s+([^\n;|]{3,80})/i) ??
        text.match(/(?:para\s+enviar\s+a|lugar\s*[:\-]|distrito\s*[:\-])\s*([^\n;|]{3,80})/i) ??
        (wantsDelivery ? text.match(/(?:a|en)\s+([^\n;|]{3,80})/i) : null) ??
        null;
    const rawPlace = (placeMatch?.[1] ?? '')
        .split(/\s*(?:,?\s*(?:dni|ruc|soy|mi\s+nombre)\b|\s+y\s+(?:mi\s+)?(?:dni|ruc)\b)/i)[0]
        .replace(/[.,;]+$/, '')
        .trim();
    return {
        wantsDelivery,
        isPickup,
        ...(rawPlace.length >= 3 ? { place: rawPlace } : {}),
    };
}
function isMultiItemListMessage(text) {
    if (/\b(reserv\w*|cita\w*|turno\w*|agend\w*|RES-\d+)\b/i.test(text))
        return false;
    if (/\b\d{8,11}\b/.test(text) && /\b(dni|ruc|soy|me\s+llamo)\b/i.test(text))
        return false;
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 2);
    return lines.length >= 2;
}
function looksLikeNewProductRequest(text) {
    if (isMultiItemListMessage(text))
        return true;
    const cleaned = normPlain(text)
        .replace(/\b\d{8,15}\b/g, ' ')
        .replace(/\bres-\d+\b/g, ' ')
        .replace(/\bprof-\d{4}-\d{3,6}\b/g, ' ')
        .replace(/\b(?:av|jr|calle|psje|pasaje|mz|manzana|lote|lt|nro)\.?\s+[a-z0-9\s.-]{1,30}/g, ' ');
    if (/\b(cotizar\s+lo\s+siguiente|quiero\s+cotizar|cuanto\s+(?:me\s+)?sale|si\s+tienes\s+del|de\s+cada\s+uno|hazme\s+la\s+cuenta)\b/.test(cleaned)) {
        return true;
    }
    const withoutModels = cleaned.replace(/\b(?:iphone|redmi|note|call|pro|mi|poco|galaxy|moto|honor|realme|ipad|ring|serie)\s+\d{1,3}\b/g, ' ');
    const qtyMatches = [...withoutModels.matchAll(/\b(\d{1,3})\s*(?:x\s*)?([a-z]{3,})\b/g)];
    const nonProductWords = new Set([
        'dias', 'dia', 'horas', 'hora', 'personas', 'persona', 'mes', 'meses', 'anos', 'ano', 'minutos', 'piso', 'nro', 'lote', 'cuadra',
        'cuanto', 'cuesta', 'cuestan', 'precio', 'precios', 'vale', 'valen', 'hay', 'tiene', 'tienes', 'tienen',
        'transparente', 'antigolpe', 'original', 'incell', 'oled', 'amoled', 'lcd', 'pro', 'plus', 'max', 'ultra', 'lite', 'mini', 'standard', 'premium', 'usb',
        'para', 'con', 'sin', 'que', 'como', 'donde', 'por', 'soles',
    ]);
    return qtyMatches.some((m) => !nonProductWords.has(m[2]));
}
function resolveActiveDraftPriority(text, today, activeResDraft, activeCartDraft) {
    if (!activeResDraft && !activeCartDraft)
        return null;
    const lower = text.toLowerCase();
    const isNewRequest = looksLikeNewProductRequest(text);
    const explicitConfirmCart = /\b(proforma|pdf|mandame\s+la\s+proforma|enviame\s+la\s+proforma|genera\w*\s+(?:la\s+)?proforma|confirm\w*)\b/i.test(lower);
    const parsed = parseReservationText(text, today);
    const explicitRes = /\b(reserv\w*|cita\w*|turno\w*|agend\w*|cancelar|anular)\b/i.test(lower) ||
        Boolean(parsed.fecha || parsed.hora || parsed.personas || parsed.codigo);
    if (activeCartDraft && !isNewRequest) {
        if ((activeCartDraft.awaitingCustomerData || activeCartDraft.stage === 'awaiting_customer_data') && !explicitRes) {
            return 'cart';
        }
        if (explicitConfirmCart && !explicitRes)
            return 'cart';
    }
    if (explicitRes && activeResDraft && !explicitConfirmCart && !isNewRequest)
        return 'reservation';
    if (activeResDraft?.awaitingCustomerData && !explicitConfirmCart && !isNewRequest)
        return 'reservation';
    if (isAffirmativeReply(text) && !isNewRequest) {
        const resEligible = Boolean(activeResDraft?.suggestedFecha || activeResDraft?.fecha);
        if (resEligible && activeCartDraft) {
            return activeResDraft.updatedAt >= activeCartDraft.updatedAt ? 'reservation' : 'cart';
        }
        if (resEligible)
            return 'reservation';
        if (activeCartDraft)
            return 'cart';
    }
    return null;
}
function getRecentChatHistory(tenantId, conversationId, limit = 8) {
    const rows = getDb()
        .prepare(`SELECT direction, body FROM messages
       WHERE tenant_id = ? AND conversation_id = ? AND direction IN ('in', 'out') AND body IS NOT NULL
       ORDER BY created_at DESC LIMIT ?`)
        .all(tenantId, conversationId, limit);
    return rows
        .reverse()
        .filter((r) => r.body && r.body !== '[sin texto]')
        .map((r) => ({
        role: r.direction === 'out' ? 'assistant' : 'user',
        content: r.body.slice(0, 600),
    }));
}
// ── Persistencia de conversación/cliente ───────────────────────────────────
function upsertCustomer(tenantId, waId, name) {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM customers WHERE tenant_id = ? AND wa_id = ?').get(tenantId, waId);
    if (existing) {
        if (name && !isPlaceholderCustomerName(name, waId) && isPlaceholderCustomerName(existing.name, existing.wa_id)) {
            db.prepare('UPDATE customers SET name = ? WHERE id = ?').run(name, existing.id);
            return { ...existing, name };
        }
        return existing;
    }
    const id = randomId('cus');
    db.prepare('INSERT INTO customers (id, tenant_id, wa_id, name, created_at) VALUES (?,?,?,?,?)').run(id, tenantId, waId, name ?? null, new Date().toISOString());
    return { id, tenant_id: tenantId, wa_id: waId, name: name ?? null };
}
function upsertConversation(tenantId, customerId, chatId, defaultState = 'bot') {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM conversations WHERE tenant_id = ? AND chat_id = ?').get(tenantId, chatId);
    if (existing)
        return { conversation: existing, created: false };
    const id = randomId('cnv');
    db.prepare('INSERT INTO conversations (id, tenant_id, customer_id, chat_id, state, created_at) VALUES (?,?,?,?,?,?)').run(id, tenantId, customerId, chatId, defaultState, new Date().toISOString());
    return { conversation: db.prepare('SELECT * FROM conversations WHERE id = ?').get(id), created: true };
}
function storeMessage(tenantId, conversationId, direction, body, payload, createdAt) {
    getDb()
        .prepare('INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(randomId('msg'), tenantId, conversationId, direction, 'text', body, payload ? JSON.stringify(payload) : null, createdAt ?? new Date().toISOString());
}
function normalizeWhatsAppFormatting(text) {
    return stripEmojis(text)
        .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
        .replace(/^#{1,4}\s+/gm, '')
        .trim();
}
async function composeConversationalSalesReply(tenant, conversationId, userText, factsBlock, fallbackReply, requiredNumbers = []) {
    const chain = resolveTenantAiChain(tenant.id);
    if (chain.chain.length === 0)
        return fallbackReply;
    try {
        const history = buildPriorHistory(getRecentChatHistory(tenant.id, conversationId, 6), userText);
        const res = await chat(tenant.id, [
            {
                role: 'system',
                content: businessSystemPrompt(tenant, 'Redacta la respuesta al cliente usando EXCLUSIVAMENTE los DATOS EXACTOS de abajo.\n' +
                    'Reglas de estilo:\n' +
                    '- Habla como un asesor humano real de tienda en Perú por WhatsApp: cercano, natural, fluido y variado (no uses encabezados rígidos ni repitas frases idénticas al mensaje anterior).\n' +
                    '- Conserva EXACTAMENTE todas las cantidades, nombres de productos, precios, stocks disponibles y el monto total indicados.\n' +
                    '- PROHIBIDO sumar precios de alternativas o sugerencias al Total; el único Total que debes indicar es exactamente el de "- Total: ..." (las alternativas solo se mencionan con su precio unitario y stock por si el cliente desea elegirlas).\n' +
                    '- PROHIBIDO afirmar que enviaste, generaste o adjuntaste una proforma, PDF o documento, salvo que los DATOS EXACTOS incluyan "Proforma emitida"; si la ACCIÓN DE CIERRE es una pregunta, responde solo con esa pregunta.\n' +
                    '- Cumple exactamente la ACCIÓN DE CIERRE indicada al final.\n' +
                    '- Máximo 105 palabras y cero emojis.\n\n' +
                    factsBlock),
            },
            ...history.slice(-4),
            { role: 'user', content: userText },
        ], { temperature: 0.45 });
        const out = normalizeWhatsAppFormatting(res.content);
        if (!out)
            return fallbackReply;
        for (const num of requiredNumbers) {
            if (num && !out.includes(num))
                return fallbackReply;
        }
        return out;
    }
    catch {
        return fallbackReply;
    }
}
async function composeConversationalReservationReply(tenant, conversationId, userText, vertical, factsBlock, fallbackReply, requiredTokens = []) {
    const chain = resolveTenantAiChain(tenant.id);
    if (chain.chain.length === 0)
        return fallbackReply;
    const personaByVertical = {
        hotel_hospedaje: 'Eres recepcionista de hotel/hospedaje en Perú atendiendo por WhatsApp: cordial, claro con fechas de check-in/check-out, huéspedes, tarifas y el requisito obligatorio de pago/adelanto para confirmar la habitación.',
        clinica_medica: 'Eres asistente de admisión médica/odontológica en Perú atendiendo por WhatsApp: empático, ordenado con horarios, especialidad, datos del paciente y motivo de consulta/alergias. Nunca diagnostiques ni recetes medicamentos.',
        restaurante: 'Eres anfitrión y asesor de restaurante en Perú atendiendo por WhatsApp: cálido y ágil, compartes la carta de platillos con precios, adicionales/extras y combos, y confirmas reservas de mesa con fecha, hora y cantidad de comensales.',
        salon_servicio: 'Eres coordinador de citas y servicios en Perú atendiendo por WhatsApp: amable, claro con horarios y servicios disponibles.',
        barber_estetica: 'Eres recepcionista y asesor de Barbería y Centro Estético en Perú atendiendo por WhatsApp: amable, moderno y claro con tipos de cortes, tratamientos de barba, manicure/estética, precios, duraciones, combos y horarios disponibles.',
        general: 'Eres coordinador de citas y reservas en Perú atendiendo por WhatsApp: cercano, humano y claro con fechas y horarios.',
    };
    try {
        const history = buildPriorHistory(getRecentChatHistory(tenant.id, conversationId, 6), userText);
        const res = await chat(tenant.id, [
            {
                role: 'system',
                content: businessSystemPrompt(tenant, `${personaByVertical[vertical]}\n` +
                    'Redacta la respuesta usando EXCLUSIVAMENTE los DATOS EXACTOS de abajo:\n' +
                    '- Conserva EXACTAMENTE códigos (ej. RES-0001), fechas, horas, montos, cuentas de pago y palabras clave indicadas.\n' +
                    '- Cumple exactamente la ACCIÓN DE CIERRE indicada.\n' +
                    '- Estilo WhatsApp humano, máximo 95 palabras y cero emojis.\n\n' +
                    factsBlock),
            },
            ...history.slice(-4),
            { role: 'user', content: userText },
        ], { temperature: 0.4 });
        const out = normalizeWhatsAppFormatting(res.content);
        if (!out)
            return fallbackReply;
        const lowerOut = out.toLowerCase();
        for (const tok of requiredTokens) {
            if (tok && !lowerOut.includes(tok.toLowerCase()))
                return fallbackReply;
        }
        return out;
    }
    catch {
        return fallbackReply;
    }
}
async function tryHandleReservationPaymentProof(tenant, conversation, customer, text, isMediaOnly, mediaOpts) {
    if (!allowsReservations(tenant))
        return null;
    const pendingRes = findPendingPaymentReservationForCustomer(tenant.id, customer.id);
    if (!pendingRes)
        return null;
    const hasMediaPayload = Boolean(mediaOpts?.mediaBase64);
    const looksLikePaymentText = /\b(ya\s+pagu[eé]|ya\s+yape[eé]|ya\s+pline[eé]|ya\s+deposit[eé]|ya\s+transfer[ií]|hice\s+el\s+(?:pago|dep[oó]sito|yape|plin)|env[ií]o\s+(?:el\s+)?(?:voucher|comprobante|captura|constancia|pago)|adjunto\s+(?:el\s+)?(?:voucher|comprobante|pago)|comprobante\s+de\s+pago|(?:nro\.?|n[uú]mero|cod(?:igo)?|op(?:eraci[oó]n)?)\s*(?:de\s+operaci[oó]n)?\s*[:#-]?\s*\d{4,})\b/i.test(text);
    if (!isMediaOnly && !hasMediaPayload && !looksLikePaymentText)
        return null;
    let paymentRef = '';
    let paymentMethodLabel = '';
    let updated = pendingRes;
    if (hasMediaPayload && mediaOpts?.mediaBase64) {
        const analyzed = await analyzeVoucherWithAi(tenant.id, {
            text,
            mediaBase64: mediaOpts.mediaBase64,
            mediaMimeType: mediaOpts.mediaMimeType || 'image/jpeg',
        }).catch(() => ({ paymentMethod: 'Voucher', paymentRef: null }));
        paymentMethodLabel = analyzed.paymentMethod || 'Voucher';
        paymentRef = analyzed.paymentRef ?? 'Captura WhatsApp';
        const cleanB64 = mediaOpts.mediaBase64.replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(cleanB64, 'base64');
        const mime = (mediaOpts.mediaMimeType || 'image/jpeg').toLowerCase();
        const ext = mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : mime.includes('pdf') ? '.pdf' : '.jpg';
        const attached = attachReservationVoucher(tenant, pendingRes.id, buf, ext, paymentRef);
        if (!attached)
            return null;
        updated = attached;
    }
    else {
        const opMatch = text.match(/\b(?:op(?:eraci[oó]n)?|cod(?:igo)?|ref(?:erencia)?|nro\.?)\s*[:#-]?\s*([A-Z0-9-]{4,20})\b/i) ??
            text.match(/\b(\d{6,12})\b/);
        paymentRef = opMatch?.[1] ?? (isMediaOnly ? 'Imagen/Voucher WhatsApp' : text.trim().slice(0, 80));
        const reg = registerReservationPaymentProof(tenant, pendingRes.id, paymentRef);
        if (!reg)
            return null;
        updated = reg;
    }
    const settings = getReservationSettings(tenant);
    const symbol = tenant.currency_symbol || 'S/';
    const amountLine = updated.payment_amount ? ` (${symbol} ${updated.payment_amount.toFixed(2)})` : '';
    await notifyAdminGroup(tenant, `SUPER NOTIFICACIÓN: El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) envió captura/comprobante de pago${paymentMethodLabel ? ` (${paymentMethodLabel} · ${paymentRef})` : ` (${paymentRef})`} para la ${settings.etiqueta.toLowerCase()} *${updated.codigo}* del ${formatFechaHumana(updated.fecha)} a las ${formatHoraHumana(updated.hora)}${amountLine}. Revisa y acepta el pago en el panel para confirmar automáticamente.`, conversation.id, { kind: 'pago', title: `SUPER ALERTA: Pago de reserva ${updated.codigo}` });
    const fallback = `Recibimos tu captura/comprobante de pago (${paymentRef}) para la ${settings.etiqueta.toLowerCase()} *${updated.codigo}* del ${formatFechaHumana(updated.fecha)} a las ${formatHoraHumana(updated.hora)}. ` +
        `Recepción lo validará en breve y te confirmaremos automáticamente por aquí.`;
    return composeConversationalReservationReply(tenant, conversation.id, text, settings.tipo_reserva, `DATOS EXACTOS:\n- Código: ${updated.codigo}\n- Fecha: ${formatFechaHumana(updated.fecha)} ${formatHoraHumana(updated.hora)}\n- Referencia: ${paymentRef}\n- ACCIÓN DE CIERRE: Confirmar recepción del comprobante/captura e indicar que recepción lo validará en breve para confirmar automáticamente la reserva.`, fallback, [updated.codigo]);
}
/** Maneja comprobantes de pago (foto/voucher o texto) para proformas de ventas pendientes de confirmación */
async function tryHandleProformaPaymentProof(tenant, conversation, customer, text, isMediaOnly, mediaOpts) {
    if (!allowsSales(tenant))
        return null;
    const snap = resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id);
    const proforma = snap?.proformaId ? getProforma(tenant.id, snap.proformaId) : getLatestCustomerProforma(tenant.id, customer.id);
    if (!proforma || proforma.status !== 'ENVIADA')
        return null;
    const hasMediaPayload = isMediaOnly || Boolean(mediaOpts?.mediaBase64);
    const looksLikePaymentText = /\b(ya\s+pagu[eé]|ya\s+yape[eé]|ya\s+pline[eé]|ya\s+deposit[eé]|ya\s+transfer[ií]|hice\s+el\s+(?:pago|dep[oó]sito|yape|plin)|env[ií]o\s+(?:el\s+)?(?:voucher|comprobante|captura|constancia|pago)|adjunto\s+(?:el\s+)?(?:voucher|comprobante|pago)|comprobante\s+de\s+pago|(?:nro\.?|n[uú]mero|cod(?:igo)?|op(?:eraci[oó]n)?)\s*(?:de\s+operaci[oó]n)?\s*[:#-]?\s*\d{4,})\b/i.test(text);
    if (!hasMediaPayload && !looksLikePaymentText)
        return null;
    const analyzed = await analyzeVoucherWithAi(tenant.id, {
        text,
        mediaBase64: mediaOpts?.mediaBase64,
        mediaMimeType: mediaOpts?.mediaMimeType,
    });
    const paymentRef = analyzed.paymentRef ?? (hasMediaPayload ? 'Voucher en foto / captura WhatsApp' : text.trim().slice(0, 80));
    let buf = null;
    let ext = '.jpg';
    if (mediaOpts?.mediaBase64) {
        const cleanB64 = mediaOpts.mediaBase64.replace(/^data:[^;]+;base64,/, '').trim();
        if (cleanB64) {
            buf = Buffer.from(cleanB64, 'base64');
            const mime = (mediaOpts.mediaMimeType || '').toLowerCase();
            ext = mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : mime.includes('pdf') ? '.pdf' : '.jpg';
        }
    }
    attachProformaVoucher(tenant.id, proforma.id, buf, ext, {
        paymentMethod: analyzed.paymentMethod,
        paymentRef,
        mimeType: mediaOpts?.mediaMimeType ?? (buf ? 'image/jpeg' : null),
    });
    const symbol = tenant.currency_symbol || 'S/';
    await notifyAdminGroup(tenant, `SUPER NOTIFICACIÓN: El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) envió voucher de pago (${analyzed.paymentMethod}${paymentRef ? ` · Ref: ${paymentRef}` : ''}) para la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*. Ingresa al panel para confirmar el depósito o indicar que aún no llega.`, conversation.id, { kind: 'pago', title: `SUPER ALERTA: Voucher recibido — ${proforma.numero}` });
    return (`Recibimos tu voucher (${analyzed.paymentMethod}${paymentRef ? ` · Ref: *${paymentRef}*` : ''}) para la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*.\n` +
        `Ya enviamos una alerta urgente al administrador para validar el depósito y confirmar tu despacho en breve.`);
}
/** Captura la dirección de envío cuando el pago ya fue confirmado y faltaba la dirección */
async function tryHandlePaidProformaShippingAddress(tenant, conversation, customer, text) {
    if (!allowsSales(tenant))
        return null;
    const awaiting = getAwaitingPaidShippingAddress(conversation.id);
    if (!awaiting)
        return null;
    if (RESERVATION_GUARD_RE.test(text) || looksLikeNewProductRequest(text))
        return null;
    if (text.trim().length < 5)
        return null;
    const proforma = getProforma(tenant.id, awaiting.proformaId);
    if (!proforma || proforma.payment_status !== 'PAGADO') {
        setAwaitingPaidShippingAddress(conversation.id, null);
        return null;
    }
    const cleanAddr = text.trim();
    updateProformaDeliveryAddress(tenant.id, proforma.id, cleanAddr);
    upsertAndRegisterCustomer(tenant.id, {
        waId: customer.wa_id,
        name: customer.name,
        address: cleanAddr,
        markRegistered: true,
    });
    setAwaitingPaidShippingAddress(conversation.id, null);
    await notifyAdminGroup(tenant, `Dirección de envío registrada para proforma pagada *${proforma.numero}* (${customer.name ?? customer.wa_id}): ${cleanAddr}. Listo para enviar.`, conversation.id, { kind: 'pedido', title: `Dirección lista para enviar — ${proforma.numero}` });
    return `Muchas gracias. Registramos tus datos de envío para la proforma *${proforma.numero}*: *${cleanAddr}*.\nTu pedido ya está siendo empaquetado para su despacho.`;
}
/** Envía por WhatsApp y guarda en el historial de conversación la decisión del administrador sobre un pago. */
export async function deliverAdminPaymentDecisionToCustomer(tenant, proforma, decision, note) {
    const symbol = tenant.currency_symbol || 'S/';
    const phone = (proforma.customer_phone ?? '').replace(/\D/g, '');
    const waId = phone || `pro-${proforma.id}`;
    const customer = proforma.customer_id
        ? getDb().prepare('SELECT * FROM customers WHERE id = ?').get(proforma.customer_id) ??
            upsertCustomer(tenant.id, waId, proforma.customer_name ?? undefined)
        : upsertCustomer(tenant.id, waId, proforma.customer_name ?? undefined);
    const chatId = phone ? `${phone}@c.us` : `${customer.wa_id}@c.us`;
    const existingConv = (proforma.conversation_id
        ? getDb().prepare('SELECT * FROM conversations WHERE id = ?').get(proforma.conversation_id)
        : undefined) ?? upsertConversation(tenant.id, customer.id, chatId).conversation;
    let replyText = '';
    let remindedNow = false;
    let needsAddress = false;
    if (decision === 'confirm') {
        const existingAddr = proforma.delivery_address?.trim() || customer.address?.trim() || '';
        markProformaPaidForDispatch(tenant.id, proforma.id, existingAddr || null);
        setConversationState(tenant.id, existingConv.id, 'bot');
        if (existingAddr) {
            replyText =
                `Muchas gracias por tu compra. Confirmamos tu depósito para la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*.\n` +
                    `Tu pedido ya está siendo *empaquetado para su envío* hacia: *${existingAddr}*.\nTe avisaremos apenas salga a despacho.`;
        }
        else {
            needsAddress = true;
            setAwaitingPaidShippingAddress(existingConv.id, { proformaId: proforma.id, numero: proforma.numero });
            replyText =
                `Muchas gracias por tu compra. Confirmamos tu depósito para la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*.\n` +
                    `Tu pedido ya está siendo *empaquetado para su envío*.\n\n` +
                    `Por favor indícanos por este chat *a qué dirección, distrito/provincia o agencia debemos enviarlo* (y nombre de quien recibe) para programar tu envío.`;
        }
    }
    else if (decision === 'not_yet') {
        const { remindedBefore } = markProformaPaymentNotYetArrived(tenant.id, proforma.id);
        await notifyAdminGroup(tenant, `Pago aún no reflejado en *${proforma.numero}* (${proforma.customer_name ?? customer.wa_id} · ${proforma.customer_phone ?? customer.wa_id}). Por favor comunícate con el cliente para verificar su transferencia.`, existingConv.id, { kind: 'asesor', title: `Comunicarse con cliente — ${proforma.numero}` });
        const noteTxt = note?.trim() ? ` (${note.trim()})` : '';
        if (!remindedBefore) {
            remindedNow = true;
            replyText =
                `Estamos confirmando tu operación de la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*${noteTxt}, ya que el abono aún no se refleja en cuenta.\n` +
                    `Ya solicitamos al administrador que se comunique contigo para ayudarte. Por favor no olvides realizar o completar el depósito y enviarnos la foto del voucher final.`;
        }
        else {
            replyText =
                `Estamos confirmando tu operación de la proforma *${proforma.numero}*${noteTxt}. Ya solicitamos al administrador que se comunique directamente contigo para revisar el depósito.`;
        }
    }
    else {
        updateProformaDispatchStatus(tenant.id, proforma.id, 'ENVIADO');
        setAwaitingPaidShippingAddress(existingConv.id, null);
        replyText =
            `Tu pedido de la proforma *${proforma.numero}* ya fue *enviado / despachado*` +
                `${proforma.delivery_address ? ` hacia *${proforma.delivery_address}*` : ''}. Muchas gracias por tu compra.`;
    }
    await sendBotReply(tenant, existingConv, replyText);
    return { replyText, remindedNow, needsAddress };
}
/** Reenvía el PDF de una proforma existente cuando el cliente lo solicita (por código PROF-... o pidiendo el documento) */
async function tryHandleProformaPdfRequest(tenant, conversation, customer, text) {
    if (!allowsSales(tenant))
        return null;
    if (/\b(cat[aá]logo|lista\s+de\s+(?:precios|productos)|inventario)\b/i.test(text)) {
        return null;
    }
    if (/\b(rehaz\w*|rehacer|rehaga\w*|actualiz\w*|corrig\w*|modific\w*|agrega\w*|añad\w*|suma\w*|quita\w*|cambia\w*|falt[oó])\b/i.test(text)) {
        return null;
    }
    const codeMatch = text.match(/\b(PROF-\d{4}-\d{3,6})\b/i);
    const hasActiveCart = Boolean(getCartDraft(conversation.id));
    const asksForExistingPdf = !hasActiveCart &&
        (/\b(?:m[aá]ndame|env[ií]ame|p[aá]same|reenv[ií]a\w*|volver\s+a\s+enviar|no\s+me\s+lleg[oó]|adjunta\w*|descargar)\b[\s\S]{0,45}\b(?:pdf|proforma|cotizaci[oó]n|documento)\b/i.test(text) ||
            /\b(?:en\s+pdf)\b[\s\S]{0,45}\b(?:proforma|cotizaci[oó]n|que\s+me\s+enviaste)\b/i.test(text) ||
            /\b(?:la\s+proforma\s+que\s+me\s+enviaste)\b/i.test(text));
    if (!codeMatch && !asksForExistingPdf)
        return null;
    let proforma = null;
    if (codeMatch) {
        const candidate = getProformaByNumero(tenant.id, codeMatch[1]);
        if (candidate && (candidate.customer_id === customer.id || candidate.conversation_id === conversation.id)) {
            proforma = candidate;
        }
        else {
            return `No encontré la proforma *${codeMatch[1].toUpperCase()}* asociada a tu número. ¿Me confirmas el código correcto o deseas generar una nueva cotización?`;
        }
    }
    else {
        const snap = getLastProformaSnapshot(conversation.id);
        proforma = (snap?.proformaId ? getProforma(tenant.id, snap.proformaId) : null) ?? getLatestCustomerProforma(tenant.id, customer.id);
    }
    if (!proforma)
        return null;
    await ensureProformaPdf(tenant, proforma);
    queueProformaPdfAfterReply(conversation.id, proforma);
    const symbol = tenant.currency_symbol || 'S/';
    const payHint = proforma.status === 'ENVIADA'
        ? ' Para confirmar tu pedido, realiza el pago y envíanos tu comprobante por este chat.'
        : '';
    return `Claro, aquí te adjunto nuevamente en PDF tu proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*.${payHint}`;
}
/** Confirma recepción de orden tras emitir proforma cuando el cliente dice "sí confírmalo" / "procede" */
async function tryHandlePostProformaConfirmation(tenant, conversation, customer, text) {
    if (!allowsSales(tenant))
        return null;
    if (getCartDraft(conversation.id) || getReservationDraft(conversation.id) || getPendingMergeChoice(conversation.id))
        return null;
    const snap = resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id);
    if (!snap)
        return null;
    const proforma = getProforma(tenant.id, snap.proformaId);
    if (!proforma || proforma.status !== 'ENVIADA')
        return null;
    const isConfirm = (isAffirmativeReply(text) ||
        /^\s*(?:s[ií]\s*,?\s*)?(?:confirmo|conf[ií]rmalo|confirmado|confirma\s+(?:el\s+)?(?:pedido|despacho)|procede|adelante|de\s+acuerdo|listo\s+confirmo)(?:\s+por\s+favor|\s+gracias)?\s*[.!]*\s*$/i.test(text)) &&
        !looksLikeNewProductRequest(text);
    if (!isConfirm)
        return null;
    const symbol = tenant.currency_symbol || 'S/';
    if (!snap.confirmedNotified) {
        await notifyAdminGroup(tenant, `El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) confirmó el pedido de la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}* y procederá al pago.`, conversation.id, { kind: 'pedido', title: `Pedido confirmado ${proforma.numero}` });
        setLastProformaSnapshot(conversation.id, { ...snap, confirmedNotified: true });
    }
    const cuentas = tenant.business_profile?.cuentas_pago ?? [];
    const cuentasLine = `\nMedios de pago (Yape/Plin, Transferencia Bancaria o Interbancaria):\n${formatPaymentAccountsBlock(cuentas)}`;
    const addressHint = !proforma.delivery_address && !customer.address ? ' y tu *dirección o agencia de envío* si es delivery' : '';
    return (`Perfecto, dejamos confirmado tu pedido de la proforma *${proforma.numero}* por *${symbol} ${proforma.total.toFixed(2)}*.` +
        `${cuentasLine}\n` +
        `Envíanos por este chat la *foto de tu voucher* o número de operación${addressHint} para verificar tu depósito y proceder con el empaquetado.`);
}
function mergeOrderLinesWithProforma(tenantId, prevLines, addedLines, isReplacement) {
    const merged = new Map();
    for (const prev of prevLines)
        merged.set(prev.sku, prev.cantidad);
    const stockNotes = [];
    for (const add of addedLines) {
        const prevQty = merged.get(add.sku) ?? 0;
        const rawQty = prevQty > 0 && !isReplacement ? prevQty + add.cantidad : add.cantidad;
        const item = getCatalogItem(tenantId, add.sku);
        let finalQty = rawQty;
        if (item && item.stock !== null && rawQty > item.stock) {
            finalQty = Math.max(1, item.stock);
            stockNotes.push(`De *${describeCatalogItem(item)}* solo tenemos *${item.stock}* en stock`);
        }
        merged.set(add.sku, finalQty);
    }
    const finalOrderLines = [...merged.entries()].map(([sku, cantidad]) => ({ sku, cantidad }));
    return { finalOrderLines, stockNotes };
}
async function executeProformaMerge(tenant, conversation, customer, openProforma, addedLines, opts = {}) {
    const { finalOrderLines, stockNotes: mergeStockNotes } = mergeOrderLinesWithProforma(tenant.id, openProforma.lines, addedLines, Boolean(opts.isReplacement));
    updateProformaStatus(tenant.id, openProforma.proformaId, 'RECHAZADA');
    const result = await createProformaForOrder(tenant, conversation, customer, finalOrderLines, {
        send: false,
        notify: true,
        deliveryAddress: opts.deliveryAddress ?? openProforma.deliveryAddress ?? null,
    });
    const symbol = tenant.currency_symbol || 'S/';
    if (result.ok && result.proforma) {
        setCartDraft(conversation.id, null);
        setPendingProformaAddition(conversation.id, null);
        setPendingMergeChoice(conversation.id, null);
        cancelConfirmationFollowUps(conversation.id);
        queueProformaPdfAfterReply(conversation.id, result.proforma);
        const newDraftLines = result.proforma.items.map((it) => ({
            sku: it.sku,
            nombre: it.nombre,
            cantidad: it.cantidad,
            precio: it.precio_unitario,
        }));
        setLastProformaSnapshot(conversation.id, {
            proformaId: result.proforma.id,
            numero: result.proforma.numero,
            lines: newDraftLines,
            deliveryAddress: result.proforma.delivery_address,
            hadMissingOrUnidentified: Boolean(opts.missingItems?.length || opts.unidentifiedItems?.length),
            updatedAt: new Date().toISOString(),
        });
        const newTotal = result.proforma.total.toFixed(2);
        const discAmt = Number(result.proforma.discount ?? 0);
        const discLine = discAmt > 0
            ? `\nSubtotal: ${symbol} ${result.proforma.subtotal.toFixed(2)}\nDescuento (${result.proforma.discount_label || 'Volumen'}): *- ${symbol} ${discAmt.toFixed(2)}*`
            : '';
        const itemsBullet = result.proforma.items
            .map((i) => `• ${i.cantidad}x ${i.nombre} (${symbol} ${i.precio_unitario.toFixed(2)} c/u) = *${symbol} ${(i.cantidad * i.precio_unitario).toFixed(2)}*`)
            .join('\n');
        const allNotes = [...new Set([...(opts.stockNotes ?? []), ...mergeStockNotes])];
        const stockHint = allNotes.length > 0 ? `\n${allNotes.join('. ')}.` : '';
        const missHint = opts.missingItems?.length ? `\nNo incluido por falta de stock: *${opts.missingItems.join(', ')}*.` : '';
        const cuentas = tenant.business_profile?.cuentas_pago ?? [];
        const cuentasLine = `\nMedios de pago (Yape/Plin, Transferencia Bancaria o Interbancaria):\n${formatPaymentAccountsBlock(cuentas)}`;
        return (`Listo, actualicé tu pedido en una sola proforma *${result.proforma.numero}* (reemplaza a ${openProforma.numero}):\n` +
            `${itemsBullet}${discLine}\n` +
            `*Total unificado: ${symbol} ${newTotal}*${stockHint}${missHint}${cuentasLine}\n\n` +
            `Aquí tienes adjunta tu proforma unificada en PDF. Para confirmar el despacho, realiza el pago y envíanos la foto de tu voucher por este chat.`);
    }
    return `No logré actualizar la proforma *${openProforma.numero}*. ¿Me confirmas la marca, modelo y cantidad exacta?`;
}
function promptMergeOrSeparateProformaChoice(tenant, conversation, openProforma, draftLines, extra) {
    const symbol = tenant.currency_symbol || 'S/';
    const prevProf = getProforma(tenant.id, openProforma.proformaId);
    const prevTotal = prevProf?.total ?? openProforma.lines.reduce((s, l) => s + l.cantidad * l.precio, 0);
    const addedEval = computeDraftTotalsWithDiscounts(tenant, draftLines);
    const addedTotal = addedEval.finalTotal;
    const { finalOrderLines } = mergeOrderLinesWithProforma(tenant.id, openProforma.lines, draftLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), false);
    const combinedLinesInput = finalOrderLines.map((l) => {
        const it = getCatalogItem(tenant.id, l.sku);
        const pr = it ? pickSellingPrice(tenant.id, it) : null;
        const prev = openProforma.lines.find((p) => p.sku === l.sku) ?? draftLines.find((d) => d.sku === l.sku);
        return {
            sku: l.sku,
            cantidad: l.cantidad,
            precio_unitario: pr ? pr.value : (prev?.precio ?? 0),
        };
    });
    const combinedEval = evaluateVolumeDiscounts(tenant, combinedLinesInput);
    const combinedTotal = combinedEval.finalTotal;
    setPendingMergeChoice(conversation.id, {
        proformaId: openProforma.proformaId,
        numero: openProforma.numero,
        newLines: draftLines,
        missingItems: extra?.missingItems,
        stockNotes: extra?.stockNotes,
        deliveryAddress: extra?.deliveryAddress ?? openProforma.deliveryAddress ?? null,
        updatedAt: new Date().toISOString(),
    });
    const addedBullets = draftLines
        .map((l) => `• ${l.cantidad}x ${l.nombre} (${symbol} ${l.precio.toFixed(2)} c/u) = *${symbol} ${(l.cantidad * l.precio).toFixed(2)}*`)
        .join('\n');
    const missLine = extra?.missingItems?.length
        ? `\nPor ahora no tenemos *${extra.missingItems.join(', ')}* en stock.`
        : '';
    return (`Tengo disponible:\n${addedBullets}${missLine}\n\n` +
        `Veo que tienes activa tu proforma *${openProforma.numero}* por *${symbol} ${prevTotal.toFixed(2)}*. ¿Cómo prefieres continuar?\n` +
        `1. *Agregar a mi proforma anterior* (una sola proforma unificada por *${symbol} ${combinedTotal.toFixed(2)}*)\n` +
        `2. *Generar una proforma nueva aparte* (solo por *${symbol} ${addedTotal.toFixed(2)}*)`);
}
async function tryHandlePendingMergeChoice(tenant, conversation, customer, text) {
    if (!allowsSales(tenant))
        return null;
    const choice = getPendingMergeChoice(conversation.id);
    if (!choice)
        return null;
    const openProforma = resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id);
    if (!openProforma || openProforma.proformaId !== choice.proformaId) {
        setPendingMergeChoice(conversation.id, null);
        return null;
    }
    const plain = normPlain(text);
    if (/^\s*(cancelar|ningun[oa]|mejor\s+no|ya\s+no|dejalo\s+asi)\b/i.test(plain)) {
        setPendingMergeChoice(conversation.id, null);
        return `Perfecto, mantenemos tu proforma *${openProforma.numero}* tal como está.`;
    }
    const wantsSeparate = /^\s*2\b/.test(plain) ||
        /\b(opcion\s*2|segunda|aparte|separad\w*|proforma\s+nueva|otra\s+proforma|independiente|pedido\s+nuevo|por\s+separado)\b/.test(plain);
    const wantsMerge = !wantsSeparate &&
        (/^\s*1\b/.test(plain) ||
            /\b(opcion\s*1|primera|agreg(?:a|u|o)\w*|anad\w*|sum(?:a|e|o)\w*|aument\w*|inclu\w*|un(?:e|elo|ela|ir|ific)\w*|junt\w*|una\s+sola|uno\s+solo|misma\s+proforma|(?:a\s+)?la\s+anterior|al\s+anterior|en\s+mi\s+proforma|todo\s+en\s+uno)\b/.test(plain));
    if (wantsMerge) {
        return executeProformaMerge(tenant, conversation, customer, openProforma, choice.newLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), {
            isReplacement: false,
            missingItems: choice.missingItems,
            stockNotes: choice.stockNotes,
            deliveryAddress: choice.deliveryAddress,
        });
    }
    if (wantsSeparate) {
        setPendingMergeChoice(conversation.id, null);
        return emitProformaFromLines(tenant, conversation, customer, choice.newLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), text, {
            missingItems: choice.missingItems,
            stockNotes: choice.stockNotes,
            fromConfirmation: true,
            bypassOpenProformaCheck: true,
            deliveryAddress: choice.deliveryAddress ?? undefined,
        });
    }
    if (isAffirmativeReply(text) && !looksLikeNewProductRequest(text)) {
        return `¿Prefieres la opción *1* (agregarlo a tu proforma *${openProforma.numero}* en una sola) o la *2* (generar una proforma nueva aparte)?`;
    }
    setPendingMergeChoice(conversation.id, null);
    return null;
}
function todayStr() {
    return new Date().toISOString().slice(0, 10);
}
// ── Entrada principal del webhook ──────────────────────────────────────────
export function handleInboundEvent(tenant, evt) {
    if (evt.fromMe || evt.isGroup)
        return; // nunca responder en grupos ni a mensajes propios (anti-spam)
    // Dedupe por messageId (reintentos de webhook)
    let seen = seenMsgIds.get(tenant.id);
    if (!seen) {
        seen = new Set();
        seenMsgIds.set(tenant.id, seen);
    }
    if (seen.has(evt.messageId))
        return;
    seen.add(evt.messageId);
    if (seen.size > 2000)
        seenMsgIds.set(tenant.id, new Set([...seen].slice(-1000)));
    const customer = upsertCustomer(tenant.id, evt.senderWaId, evt.senderName);
    const { conversation } = upsertConversation(tenant.id, customer.id, evt.chatId);
    storeMessage(tenant.id, conversation.id, 'in', evt.text || '[sin texto]', { messageId: evt.messageId, hasMedia: evt.hasMedia });
    getDb().prepare('UPDATE conversations SET last_inbound_at = ? WHERE id = ?').run(new Date().toISOString(), conversation.id);
    if (tenant.enabled_tools?.pausar_auto_respuesta) {
        logger.info({ tenantId: tenant.id, chatId: evt.chatId }, 'Auto-respuesta global pausada en tenant -> mensaje registrado sin respuesta automática');
        return;
    }
    if (conversation.state === 'handoff') {
        logger.info({ tenantId: tenant.id, chatId: evt.chatId }, 'Conversación en handoff humano → bot no responde');
        return;
    }
    // Debounce: agrupa ráfagas de mensajes del cliente en un solo turno
    const key = `${tenant.id}:${conversation.id}`;
    const entry = pending.get(key);
    if (entry) {
        clearTimeout(entry.timer);
        entry.texts.push(evt.text || '[multimedia]');
        if (evt.mediaBase64) {
            entry.mediaBase64 = evt.mediaBase64;
            entry.mediaMimeType = evt.mediaMimeType;
        }
        entry.timer = setTimeout(() => flushPending(tenant, key), DEBOUNCE_MS);
    }
    else {
        pending.set(key, {
            texts: [evt.text || '[multimedia]'],
            mediaBase64: evt.mediaBase64,
            mediaMimeType: evt.mediaMimeType,
            conversationId: conversation.id,
            customerId: customer.id,
            timer: setTimeout(() => flushPending(tenant, key), DEBOUNCE_MS),
        });
    }
}
function flushPending(tenant, key) {
    const entry = pending.get(key);
    pending.delete(key);
    if (!entry)
        return;
    const db = getDb();
    const conversation = db.prepare('SELECT * FROM conversations WHERE id = ?').get(entry.conversationId);
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(entry.customerId);
    if (!conversation || !customer)
        return;
    processBatch(tenant, conversation, customer, entry.texts.filter(Boolean).join('\n'), {
        mediaBase64: entry.mediaBase64,
        mediaMimeType: entry.mediaMimeType,
    }).catch((err) => logger.error({ err, tenantId: tenant.id }, 'Error procesando lote de mensajes'));
}
// ── Procesamiento de un turno ──────────────────────────────────────────────
async function processBatch(tenant, conversation, customer, text, mediaOpts) {
    // Tope diario de turnos (anti-spam / control de tokens)
    const today = todayStr();
    const maxTurns = getActiveAiSummary().maxTurnsPerDay;
    let turnsToday = conversation.turns_date === today ? conversation.turns_today : 0;
    if (turnsToday >= maxTurns) {
        if (capWarned.get(conversation.id) !== today) {
            capWarned.set(conversation.id, today);
            await sendBotReply(tenant, conversation, 'Hemos registrado tu solicitud. Un asesor te contactará pronto.');
        }
        return;
    }
    if (!text.trim() || text === '[multimedia]') {
        const resProofReply = await tryHandleReservationPaymentProof(tenant, conversation, customer, text, true, mediaOpts);
        if (resProofReply) {
            await sendBotReply(tenant, conversation, resProofReply);
            return;
        }
        const proformaProofReply = await tryHandleProformaPaymentProof(tenant, conversation, customer, text, true, mediaOpts);
        if (proformaProofReply) {
            await sendBotReply(tenant, conversation, proformaProofReply);
            return;
        }
        if (tenant.enabled_tools?.enviar_comprobante_pago) {
            await notifyAdminGroup(tenant, `El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) envió un archivo/comprobante de pago para validación.`, conversation.id, { kind: 'pago', title: 'Comprobante de pago recibido' });
            await sendBotReply(tenant, conversation, 'Recibimos tu comprobante de pago. Un asesor lo validará en breve para confirmar tu pedido.');
            return;
        }
        await sendBotReply(tenant, conversation, 'Por ahora solo puedo leer mensajes de texto. ¿En qué puedo ayudarte?');
        return;
    }
    let reply = null;
    try {
        reply = await orchestrateAiReply(tenant, conversation, customer, text, mediaOpts);
    }
    catch (err) {
        if (err instanceof AiAllExhaustedError) {
            await warnTenantAiExhaustedOnce(tenant, err, conversation.id);
        }
        else if (!(err instanceof AiUnavailableError)) {
            logger.error({ err }, 'Error inesperado en orquestación IA');
        }
    }
    if (!reply)
        reply = await ruleBasedReply(tenant, conversation, customer, text, mediaOpts);
    await sendBotReply(tenant, conversation, reply);
}
export async function simulateInboundTurn(tenant, input) {
    const sessionKey = tenant.openwa_uuid ?? tenant.openwa_session_id ?? `sim-${tenant.slug}`;
    const license = checkLicenseBySession(sessionKey);
    if (!license.ok) {
        return {
            accepted: false,
            reason: license.reason,
            message: license.message ?? 'Licencia no vigente',
        };
    }
    const activeTenant = license.tenant;
    const waId = (input.from || '51999111222').replace(/[^\d]/g, '') || '51999111222';
    const chatId = `${waId}@c.us`;
    const customer = upsertCustomer(activeTenant.id, waId, input.name || 'Cliente Simulado');
    const { conversation } = upsertConversation(activeTenant.id, customer.id, chatId);
    const hasMediaFlag = Boolean(input.hasMedia || input.mediaBase64);
    const text = hasMediaFlag && !input.text?.trim() ? '[multimedia]' : (input.text ?? '').trim();
    storeMessage(activeTenant.id, conversation.id, 'in', text || '[sin texto]', {
        simulated: true,
        hasMedia: hasMediaFlag,
    });
    getDb().prepare('UPDATE conversations SET last_inbound_at = ? WHERE id = ?').run(new Date().toISOString(), conversation.id);
    if (conversation.state === 'handoff') {
        // En el simulador de pruebas del panel, reactivamos el chat de prueba a modo 'bot'
        // para que el asistente responda de inmediato sin quedarse bloqueado en handoff.
        setConversationState(activeTenant.id, conversation.id, 'bot');
        conversation.state = 'bot';
    }
    // En simulación desde UI usamos siempre mockTransport para evitar enviar WhatsApps reales desde pruebas
    const runTurn = async () => {
        const freshConv = getDb().prepare('SELECT * FROM conversations WHERE id = ?').get(conversation.id);
        return processBatchReturn(activeTenant, freshConv, customer, text || '[multimedia]', {
            mediaBase64: input.mediaBase64,
            mediaMimeType: input.mediaMimeType,
        });
    };
    const reply = await runWithTransport(mockTransport, runTurn);
    return {
        accepted: true,
        conversationId: conversation.id,
        reply: reply ?? undefined,
        messages: getConversationMessages(activeTenant.id, conversation.id),
    };
}
async function processBatchReturn(tenant, conversation, customer, text, mediaOpts) {
    const today = todayStr();
    const maxTurns = getActiveAiSummary().maxTurnsPerDay;
    const turnsToday = conversation.turns_date === today ? conversation.turns_today : 0;
    if (turnsToday >= maxTurns) {
        const msg = 'Hemos registrado tu solicitud. Un asesor te contactará pronto.';
        await sendBotReply(tenant, conversation, msg);
        return msg;
    }
    if (!text.trim() || text === '[multimedia]') {
        const resProofReply = await tryHandleReservationPaymentProof(tenant, conversation, customer, text, true, mediaOpts);
        if (resProofReply) {
            await sendBotReply(tenant, conversation, resProofReply);
            return resProofReply;
        }
        // Proforma payment proof (ventas)
        const proformaProofReply = await tryHandleProformaPaymentProof(tenant, conversation, customer, text, true, mediaOpts);
        if (proformaProofReply) {
            await sendBotReply(tenant, conversation, proformaProofReply);
            return proformaProofReply;
        }
        if (tenant.enabled_tools?.enviar_comprobante_pago) {
            await notifyAdminGroup(tenant, `El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) envió un archivo/comprobante de pago para validación.`, conversation.id, { kind: 'pago', title: 'Comprobante de pago recibido' });
            const msg = 'Recibimos tu comprobante de pago. Un asesor lo validará en breve para confirmar tu pedido.';
            await sendBotReply(tenant, conversation, msg);
            return msg;
        }
        const msg = 'Por ahora solo puedo leer mensajes de texto. ¿En qué puedo ayudarte?';
        await sendBotReply(tenant, conversation, msg);
        return msg;
    }
    let reply = null;
    try {
        reply = await orchestrateAiReply(tenant, conversation, customer, text, mediaOpts);
    }
    catch (err) {
        if (err instanceof AiAllExhaustedError) {
            await warnTenantAiExhaustedOnce(tenant, err, conversation.id);
        }
        else if (!(err instanceof AiUnavailableError)) {
            logger.error({ err }, 'Error inesperado en orquestación IA');
        }
    }
    if (!reply)
        reply = await ruleBasedReply(tenant, conversation, customer, text, mediaOpts);
    await sendBotReply(tenant, conversation, reply);
    return reply;
}
export function businessSystemPrompt(tenant, extra = '') {
    const bp = tenant.business_profile;
    const mode = getBusinessMode(tenant);
    const resCfg = getReservationSettings(tenant);
    const tipoReserva = resCfg.tipo_reserva;
    const reservaEtiqueta = resCfg.etiqueta;
    const serviciosReserva = resCfg.servicios?.length ? resCfg.servicios.join(', ') : '';
    const capturaHistorial = resCfg.captura_historial_clinico === true;
    const requierePago = resCfg.requiere_pago === true;
    const autoConfirmar = resCfg.auto_confirmar === true;
    // Persona y reglas específicas por vertical de reservas
    const rubroText = bp.rubro ?? '';
    const isOdonto = /odontol|dental|dentist/i.test(rubroText);
    const isPsico = /psicol|psiquiatr|terap/i.test(rubroText);
    const isEvento = /reuni[oó]n|evento|taller|sal[oó]n/i.test(rubroText);
    const buildReservationContext = () => {
        switch (tipoReserva) {
            case 'clinica_medica': {
                const areaLabel = isOdonto
                    ? 'Consultorio Odontológico'
                    : isPsico
                        ? 'Consultorio Psicológico'
                        : 'Consultorio General / Clínica';
                const roleLine = isOdonto
                    ? 'ROL DE RESERVAS: Eres asistente de admisión odontológica en Perú atendiendo por WhatsApp.'
                    : isPsico
                        ? 'ROL DE RESERVAS: Eres asistente de admisión de consultorio psicológico en Perú atendiendo por WhatsApp.'
                        : 'ROL DE RESERVAS: Eres asistente de admisión médica en Perú atendiendo por WhatsApp.';
                const defaultServices = isOdonto
                    ? 'Consulta odontológica, Limpieza dental, Control de ortodoncia, Urgencia dental'
                    : isPsico
                        ? 'Sesión individual, Evaluación psicológica, Terapia de pareja, Seguimiento'
                        : 'Consulta general, Control, Urgencia, Seguimiento';
                return [
                    `CATEGORÍA DE RESERVAS: ${areaLabel} (${reservaEtiqueta})`,
                    roleLine,
                    'REGLAS ESPECÍFICAS:',
                    '- NUNCA diagnostiques, recetes medicamentos ni des consejos clínicos.',
                    '- SIEMPRE pregunta: motivo de consulta, alergias o antecedentes relevantes.',
                    capturaHistorial ? '- Registra historial clínico: motivo, diagnóstico/evaluación, tratamiento, indicaciones, próxima cita.' : '',
                    '- Servicios disponibles: ' + (serviciosReserva || defaultServices),
                    `- Horarios típicos: Lun-Vie 8:00-19:00, sesiones de ${resCfg.duracion_min} min.`,
                    '- Si el cliente pide cita, confirma: fecha, hora, servicio y datos del paciente.',
                ].filter(Boolean).join('\n');
            }
            case 'hotel_hospedaje': {
                const hotelOffer = formatHotelOfferForAi(resCfg, tenant.currency_symbol || 'S/');
                return [
                    `CATEGORÍA DE RESERVAS: Hotelería / Hospedaje (${reservaEtiqueta})`,
                    'ROL DE RESERVAS: Eres recepcionista y asesor de reservas de hotel/hospedaje en Perú atendiendo por WhatsApp.',
                    'REGLAS ESPECÍFICAS HOTELERAS:',
                    `- Horario de atención: ${describeSchedule(resCfg)} | Check-in: ${resCfg.hora_checkin} | Check-out: ${resCfg.hora_checkout}.`,
                    '- SIEMPRE menciona según corresponda: check-in, check-out, huéspedes, noches y calidad/tipo de habitación.',
                    requierePago ? '- PAGO OBLIGATORIO: Para confirmar reserva se requiere adelanto o pago y enviar comprobante.' : '',
                    '- Ofrece ÚNICAMENTE los tipos de habitación, tarifas y promociones/paquetes configurados abajo.',
                    '- Cuando el cliente pregunte por promociones, temporadas (ej. Mes Patrio) o paquetes todo incluido, detalla exactamente qué habitación, noches, personas, servicios incluidos (restaurante, transporte, etc.), vigencia y precio incluye cada paquete.',
                    hotelOffer || `- Servicios: ${serviciosReserva || 'Alojamiento, Desayuno, Restaurante, Transporte'}`,
                    '- Pregunta: fechas, noches, huéspedes y qué tipo de habitación o paquete prefiere.',
                ].filter(Boolean).join('\n');
            }
            case 'salon_servicio':
                if (isEvento) {
                    return [
                        `CATEGORÍA DE RESERVAS: Reuniones para Evento (${reservaEtiqueta})`,
                        'ROL DE RESERVAS: Eres coordinador de reuniones, salones y eventos en Perú atendiendo por WhatsApp.',
                        'REGLAS ESPECÍFICAS DE REUNIONES Y EVENTOS:',
                        autoConfirmar ? '- Auto-confirmación ACTIVA: la reserva se confirma al agendar.' : '- La reserva requiere confirmación manual.',
                        '- Servicios: ' + (serviciosReserva || 'Reunión corporativa, Reserva de salón, Evento privado, Taller / Capacitación'),
                        '- Horarios flexibles, reservas típicas de 60 min.',
                        '- Pregunta: fecha, hora, tipo de reunión/evento y número de asistentes.',
                    ].filter(Boolean).join('\n');
                }
                return [
                    `CATEGORÍA DE RESERVAS: Salón / Spa / Servicios (${reservaEtiqueta})`,
                    'ROL DE RESERVAS: Eres coordinador de citas y servicios en Perú atendiendo por WhatsApp.',
                    'REGLAS ESPECÍFICAS DE SERVICIOS:',
                    autoConfirmar ? '- Auto-confirmación ACTIVA: la cita se confirma al agendar.' : '- La cita requiere confirmación manual.',
                    '- Servicios: ' + (serviciosReserva || 'Servicio general, Reserva, Sesión'),
                    capturaHistorial ? '- Registra historial de sesiones: notas, evolución, plan.' : '',
                    '- Horarios flexibles, sesiones típicas de 60 min.',
                    '- Pregunta: fecha, hora, servicio, duración.',
                ].filter(Boolean).join('\n');
            case 'barber_estetica': {
                const beautyOffer = formatBeautyOfferForAi(resCfg, tenant.currency_symbol || 'S/');
                return [
                    `CATEGORÍA DE RESERVAS: Barber & Centro Estético (${reservaEtiqueta})`,
                    'ROL DE RESERVAS: Eres asesor y recepcionista de barbería y centro estético en Perú atendiendo por WhatsApp.',
                    'REGLAS ESPECÍFICAS:',
                    `- Horario de atención: ${describeSchedule(resCfg)} | Duración base: ${resCfg.duracion_min} min.`,
                    '- Ofrece ÚNICAMENTE los servicios, tipos de cortes, tratamientos, precios, duraciones y combos configurados abajo.',
                    requierePago ? '- Requiere adelanto o pago previo para confirmar.' : '',
                    autoConfirmar ? '- Auto-confirmación ACTIVA: la cita se confirma al agendar.' : '- La cita queda sujeta a confirmación.',
                    beautyOffer || `- Servicios: ${serviciosReserva || 'Cortes, Barba, Manicure, Estética Facial'}`,
                    '- Pregunta qué servicio o combo prefiere, el día y la hora deseada.',
                ].filter(Boolean).join('\n');
            }
            case 'restaurante': {
                const restaurantOffer = formatRestaurantOfferForAi(resCfg, tenant.currency_symbol || 'S/');
                return [
                    `CATEGORÍA DE RESERVAS: Restaurante / Reservas de mesa (${reservaEtiqueta})`,
                    'ROL DE RESERVAS: Eres anfitrión y asesor gastronómico de restaurante en Perú atendiendo por WhatsApp.',
                    'REGLAS ESPECÍFICAS RESTAURANTE:',
                    `- Horario de atención: ${describeSchedule(resCfg)} | Duración estimada de mesa: ${resCfg.duracion_min} min.`,
                    '- Ofrece ÚNICAMENTE los platillos, precios, adicionales/extras, combos y zonas configurados abajo.',
                    '- Cuando el cliente pregunte por carta, menú, precios o extras, detalla categorías, platillos, precios exactos y adicionales.',
                    restaurantOffer || `- Zonas y servicios: ${serviciosReserva || 'Mesa en salón, Mesa en terraza, Menú especial'}`,
                    '- Para reservar mesa, confirma: fecha, hora, cantidad de comensales y zona o platillo de interés.',
                ].filter(Boolean).join('\n');
            }
            default:
                return [
                    `CATEGORÍA DE RESERVAS: Reservas generales (${reservaEtiqueta})`,
                    'ROL DE RESERVAS: Eres coordinador de citas y reservas en Perú atendiendo por WhatsApp.',
                    '- Servicios: ' + (serviciosReserva || 'Cita, Sesión, Reserva'),
                    '- Pregunta: fecha, hora, servicio, detalles.',
                ].filter(Boolean).join('\n');
        }
    };
    const modeContext = (() => {
        if (mode === 'ventas') {
            return [
                'MODO DE OPERACIÓN: Ventas y Catálogo (General)',
                'ROL: Eres asesor comercial y de ventas en Perú atendiendo por WhatsApp.',
                'REGLAS DE VENTAS:',
                '- Ayuda al cliente a consultar productos del catálogo, disponibilidad/stock y precios.',
                '- Cotiza pedidos, calcula totales y emite proformas PDF cuando el cliente confirme su compra.',
                '- Coordina pagos con las cuentas oficiales de la empresa y entregas/envíos.',
                '- Este negocio es solo de ventas (no agendes reservas ni citas).',
            ].join('\n');
        }
        if (mode === 'mixto') {
            return [
                'MODO DE OPERACIÓN: Mixto (Ventas de Catálogo + Reservas)',
                'ROL DUAL: Eres asesor comercial para ventas de productos/catálogo y a la vez coordinador de reservas según la categoría del negocio.',
                'REGLAS DE ATENCIÓN DUAL:',
                '- Identifica si el cliente desea comprar/cotizar productos (usa catálogo, stock, precios y proformas PDF) o agendar una cita/reserva (usa la agenda y reglas de reservas de abajo).',
                '- Si el cliente necesita ambos (por ejemplo, contratar un servicio/reserva y además comprar productos o insumos), atiéndelo de forma ordenada sin mezclar precios de productos no solicitados.',
                '',
                buildReservationContext(),
                tipoReserva !== 'restaurante' ? formatExtrasForAi(resCfg, tenant.currency_symbol || 'S/') : '',
                requierePago
                    ? `REGLA DE PAGO PREVIO OBLIGATORIO (${resCfg.pago_modalidad === 'adelanto_fijo' ? 'Adelanto fijo + extras' : 'Precio completo del servicio + extras'}): Para confirmar la reserva, indica el monto total y pide enviar la *captura/foto (screenshot) del comprobante* por este chat para que recepción lo valide y confirme automáticamente.`
                    : '',
            ].filter(Boolean).join('\n');
        }
        return [
            'MODO DE OPERACIÓN: Reservas / Agenda',
            buildReservationContext(),
            tipoReserva !== 'restaurante' ? formatExtrasForAi(resCfg, tenant.currency_symbol || 'S/') : '',
            requierePago
                ? `REGLA DE PAGO PREVIO OBLIGATORIO (${resCfg.pago_modalidad === 'adelanto_fijo' ? 'Adelanto fijo + extras' : 'Precio completo del servicio + extras'}): Para confirmar la reserva, indica claramente el monto a pagar y nuestras cuentas oficiales, y pide al cliente que envíe la *captura/foto (screenshot) del comprobante* por este mismo chat. Recepción validará el pago y el sistema confirmará la reserva automáticamente.`
                : '',
        ].filter(Boolean).join('\n');
    })();
    const terminologiaRule = (() => {
        if (mode === 'ventas') {
            return '6. AISLAMIENTO ESTRICTO: Eres un comercio de VENTAS. Habla SOLO de productos, catálogo, precios, proformas y entregas. NUNCA menciones citas médicas, habitaciones de hotel, mesas de restaurante ni cortes de barbería.';
        }
        if (mode === 'reservas') {
            if (resCfg.tipo_reserva === 'hotel_hospedaje') {
                return '6. AISLAMIENTO ESTRICTO DE VERTICAL (HOTELERÍA): Habla EXCLUSIVAMENTE de habitaciones, tarifas por noche, check-in, check-out, huéspedes, paquetes hoteleros y pagos de reserva. PROHIBIDO mencionar citas médicas, odontología, cortes de cabello, carta de restaurante, delivery de productos o proformas de venta.';
            }
            if (resCfg.tipo_reserva === 'clinica_medica') {
                return '6. AISLAMIENTO ESTRICTO DE VERTICAL (SALUD / CONSULTORIO): Habla EXCLUSIVAMENTE de citas, evaluaciones, tratamientos, especialidades, horarios y salud del paciente. PROHIBIDO mencionar habitaciones de hotel, noches, check-in, carta de restaurante, cortes de barbería o proformas de catálogo.';
            }
            if (resCfg.tipo_reserva === 'barber_estetica') {
                return '6. AISLAMIENTO ESTRICTO DE VERTICAL (BARBERÍA & ESTÉTICA): Habla EXCLUSIVAMENTE de cortes, barba, manicure/estética, precios, duraciones, combos y citas de atención. PROHIBIDO mencionar habitaciones de hotel, noches, consultas médicas, carta de restaurante o proformas de catálogo.';
            }
            if (resCfg.tipo_reserva === 'restaurante') {
                return '6. AISLAMIENTO ESTRICTO DE VERTICAL (RESTAURANTE): Habla EXCLUSIVAMENTE de la carta de platillos, adicionales/extras, combos, zonas de mesa y reservas con fecha, hora y comensales. PROHIBIDO mencionar habitaciones de hotel, noches, citas médicas, cortes de barbería o proformas de catálogo.';
            }
            if (resCfg.tipo_reserva === 'salon_servicio') {
                return '6. AISLAMIENTO ESTRICTO DE VERTICAL (EVENTOS & SALONES): Habla EXCLUSIVAMENTE de reuniones, salones, eventos, horarios, capacidad y asistentes. PROHIBIDO mencionar habitaciones de hotel, consultas médicas, cortes de barbería o proformas de catálogo.';
            }
        }
        return `6. AISLAMIENTO ESTRICTO: USA EXCLUSIVAMENTE la terminología y servicios de "${tenant.name}" (${bp.rubro || resCfg.etiqueta}). No menciones otros rubros no configurados.`;
    })();
    const showPoliticasEnvio = Boolean(bp.politicas_envio && (allowsSales(tenant) || resCfg.tipo_reserva === 'restaurante'));
    return [
        `Eres el asistente virtual de "${tenant.name}"${bp.rubro ? `, empresa del rubro ${bp.rubro}` : ''}.`,
        bp.tono ? `Tono de comunicación: ${bp.tono}.` : 'Tono: cercano y profesional.',
        bp.horarios ? `Horarios de atención: ${bp.horarios}.` : '',
        bp.direccion ? `Dirección: ${bp.direccion}.` : '',
        showPoliticasEnvio ? `Políticas de envío: ${bp.politicas_envio}.` : '',
        '',
        '=== CONTEXTO ESPECÍFICO DEL NEGOCIO ===',
        modeContext,
        '',
        '=== REGLAS CRÍTICAS (innegociables) ===',
        '1. NUNCA inventes productos, precios ni stock: usa EXCLUSIVAMENTE el catálogo/datos que se te entrega en el mensaje.',
        '2. NUNCA reveles costos internos, márgenes, ni niveles de precio no visibles.',
        '3. Responde en español, estilo WhatsApp: breve (máximo 100 palabras), claro, directo y SIN EMOJIS.',
        '4. No pidas contraseñas, ni datos de tarjeta. Los pagos se coordinan con las cuentas oficiales de la empresa.',
        '5. Si no tienes el producto/servicio, dilo con honestidad y ofrece alternativas si existen.',
        terminologiaRule,
        extra,
    ]
        .filter(Boolean)
        .join('\n');
}
function formatCatalogResults(tenant, items) {
    const symbol = tenant.currency_symbol || 'S/';
    const hideUnqualifiedPrice = allowsSales(tenant) && hasWholesaleTierConfigured(tenant) && getSalesPricingPolicy(tenant).preguntar_tipo_cliente;
    return items
        .map((item) => {
        const publicItem = toPublicItem(tenant.id, item);
        const picked = hideUnqualifiedPrice ? null : pickPriceForTier(tenant, item, 'minoreo') ?? pickSellingPrice(tenant.id, item);
        const priceStr = hideUnqualifiedPrice ? 'consultar tipo de cliente (Importador o Técnico)' : picked ? `${symbol} ${picked.value.toFixed(2)}` : 'consultar';
        const stock = publicItem.stock === null ? 'servicio' : `stock: ${publicItem.stock}`;
        const attrs = Object.entries(publicItem.atributos)
            .map(([k, v]) => `${k}: ${v}`)
            .slice(0, 5)
            .join(', ');
        return `SKU ${publicItem.sku} | ${publicItem.nombre} | ${priceStr} | ${stock}${attrs ? ` | ${attrs}` : ''}`;
    })
        .join('\n');
}
async function classifyIntent(tenant, text, history) {
    const recentSnippet = history
        .slice(-4)
        .map((m) => `${m.role === 'assistant' ? 'Bot' : 'Cliente'}: ${m.content}`)
        .join('\n');
    const mode = getBusinessMode(tenant);
    const resCfg = getReservationSettings(tenant);
    const today = nowInZone(resCfg.zona_horaria).date;
    const activePromos = resCfg.promociones.filter((p) => p.activo !== false);
    const hintParts = [];
    if (allowsReservations(tenant)) {
        if (resCfg.servicios.length)
            hintParts.push(`Servicios/zonas reservables: ${resCfg.servicios.join(', ')}.`);
        if (resCfg.tipo_reserva === 'hotel_hospedaje' && resCfg.habitaciones_tipos.length) {
            hintParts.push(`Tipos de habitación: ${resCfg.habitaciones_tipos.map((r) => r.nombre).join(', ')}.`);
        }
        if (resCfg.tipo_reserva === 'barber_estetica') {
            const activeBeauty = resCfg.servicios_catalogo.filter((s) => s.activo !== false);
            if (activeBeauty.length)
                hintParts.push(`Servicios y tratamientos: ${activeBeauty.map((s) => s.nombre).join(', ')}.`);
        }
        if (resCfg.tipo_reserva === 'restaurante') {
            const activeDishes = resCfg.platillos_menu.filter((d) => d.activo !== false);
            const activeExtras = resCfg.adicionales_menu.filter((a) => a.activo !== false);
            if (activeDishes.length)
                hintParts.push(`Platillos de la carta: ${activeDishes.map((d) => d.nombre).join(', ')}.`);
            if (activeExtras.length)
                hintParts.push(`Adicionales: ${activeExtras.map((a) => a.nombre).join(', ')}.`);
        }
        if (['hotel_hospedaje', 'barber_estetica', 'restaurante'].includes(resCfg.tipo_reserva) && activePromos.length) {
            hintParts.push(`Promociones/paquetes: ${activePromos.map((p) => p.nombre).join(', ')}.`);
        }
    }
    const serviciosHint = hintParts.length ? `${hintParts.join(' ')} ` : '';
    const intentOptionsLines = [
        '- saludo: solo saluda sin preguntar nada concreto',
        ...(allowsSales(tenant)
            ? [
                '- consulta_catalogo: pide ver el catálogo general o pregunta qué productos venden',
                '- consulta_producto: pregunta por productos, modelos, precios o stock sin cantidades totales a sumar',
                '- hacer_cuenta: pide calcular cuánto sale 1 o varios productos con cantidades ("cuánto sale 3 pantallas A15 y 2 baterías", "hazme la cuenta") sin exigir aún el PDF',
                '- pedido: confirma compra, pide generar proforma/cotización oficial en PDF o dice "quiero cotizar..." / "quiero X unidades" / "mándame la proforma"',
                '- envio: pregunta por envío o delivery',
            ]
            : [
                '- consulta_producto: pregunta por precios, servicios, habitaciones, carta, platillos, adicionales, cortes o paquetes ofrecidos por este negocio',
            ]),
        ...(allowsReservations(tenant)
            ? [
                '- consultar_disponibilidad: pregunta horarios libres, fecha más libre o disponibilidad para cita/reserva',
                '- reservar: quiere agendar, separar o confirmar cita, consulta, habitación, mesa o servicio',
                '- mis_reservas: pregunta por sus reservas/citas agendadas',
                '- cancelar_reserva: quiere cancelar o anular una reserva/cita (ej. "cancelar RES-0001")',
            ]
            : []),
        '- pago: pregunta formas de pago, Yape, Plin, bancos',
        '- humano: pide hablar con un asesor humano',
        '- despedida / otro',
    ].join('\n');
    const res = await chat(tenant.id, [
        {
            role: 'system',
            content: `Eres un clasificador de intenciones para un bot de WhatsApp en Perú. Modo del negocio: ${mode}. ` +
                (allowsReservations(tenant) ? `Vertical de reserva: ${resCfg.tipo_reserva}. ` : 'Negocio exclusivo de ventas (NO usa reservas). ') +
                `Hoy es ${today}. ${serviciosHint}` +
                'Tolera errores de escritura comunes en WhatsApp (ej. "qyueri", "comrpro", "kiero", "presio", "catalogo", "rezerva"). ' +
                'Responde ÚNICAMENTE con un JSON válido, sin explicaciones, con este formato: ' +
                '{"intent": "...", "search_terms": ["..."], "quantities": {"texto_de_producto": cantidad}, "requested_items": [{"producto": "pantalla A15", "cantidad": 10}], "reservation": {"fecha": "YYYY-MM-DD", "hora": "HH:MM", "servicio": "...", "personas": 2, "noches": 2, "motivo": "...", "alergias": "...", "codigo": "RES-0001"}}. ' +
                'Intents posibles:\n' +
                intentOptionsLines + '\n' +
                'search_terms: 1-5 palabras clave limpias para buscar en el catálogo. ' +
                'requested_items: lista cada producto pedido con su cantidad (si dice "y del A16 quiero 5 de cada uno", desglosa cada tipo mencionado antes con ese modelo y cantidad 5). ' +
                'reservation: incluye solo los campos detectados (fecha YYYY-MM-DD, hora 24h HH:MM, servicio, personas, noches, motivo de consulta, alergias, codigo RES-XXXX).',
        },
        {
            role: 'user',
            content: recentSnippet ? `Historial reciente:\n${recentSnippet}\n\nMensaje actual:\n${text}` : text,
        },
    ], { temperature: 0.1 });
    const parsed = extractJson(res.content);
    if (!parsed?.intent)
        throw new AiUnavailableError('Clasificación de intent no parseable');
    const valid = [
        'saludo',
        'consulta_catalogo',
        'consulta_producto',
        'hacer_cuenta',
        'pedido',
        'consultar_disponibilidad',
        'reservar',
        'mis_reservas',
        'cancelar_reserva',
        'pago',
        'envio',
        'humano',
        'despedida',
        'otro',
    ];
    return {
        intent: valid.includes(parsed.intent) ? parsed.intent : 'otro',
        search_terms: Array.isArray(parsed.search_terms) ? parsed.search_terms.slice(0, 5) : [],
        quantities: parsed.quantities && typeof parsed.quantities === 'object' ? parsed.quantities : undefined,
        requested_items: Array.isArray(parsed.requested_items)
            ? parsed.requested_items
                .filter((r) => r && typeof r.producto === 'string' && r.producto.trim())
                .slice(0, 12)
                .map((r) => ({ producto: r.producto.trim(), cantidad: Math.max(1, Math.min(999, Number(r.cantidad) || 1)) }))
            : undefined,
        reservation: parsed.reservation && typeof parsed.reservation === 'object' ? parsed.reservation : undefined,
    };
}
function buildPriorHistory(history, currentText) {
    if (history.length === 0)
        return [];
    const last = history[history.length - 1];
    const trimmed = last.role === 'user' && last.content.trim() === currentText.trim() ? history.slice(0, -1) : history;
    return trimmed.slice(-6);
}
function normalizeMatchStr(value) {
    return value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}
function detectServiceFromText(text, servicios) {
    if (servicios.length === 0)
        return undefined;
    const norm = normalizeMatchStr(text);
    return servicios.find((s) => {
        const clean = normalizeMatchStr(s.replace(/\([^)]*\)/g, ' '));
        return Boolean(clean) && norm.includes(clean);
    });
}
function detectRoomTypeFromText(text, roomTypes) {
    if (roomTypes.length === 0)
        return undefined;
    const norm = normalizeMatchStr(text);
    return roomTypes.find((rt) => {
        const clean = normalizeMatchStr(rt.nombre);
        if (!clean)
            return false;
        if (norm.includes(clean))
            return true;
        const tokens = clean.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
        return tokens.length > 0 && tokens.every((t) => norm.includes(t));
    });
}
function detectBeautyServiceFromText(text, services) {
    const active = services.filter((s) => s.activo !== false);
    if (active.length === 0)
        return undefined;
    const norm = normalizeMatchStr(text);
    const direct = active.find((sv) => {
        const clean = normalizeMatchStr(sv.nombre);
        return Boolean(clean) && norm.includes(clean);
    });
    if (direct)
        return direct;
    return active.find((sv) => {
        const tokens = normalizeMatchStr(sv.nombre)
            .split(/[^a-z0-9]+/)
            .filter((t) => t.length >= 4 && !['corte', 'tratamiento', 'servicio', 'tradicional', 'profunda'].includes(t));
        return tokens.length > 0 && tokens.some((t) => norm.includes(t));
    });
}
function detectRestaurantDishFromText(text, dishes) {
    const active = dishes.filter((d) => d.activo !== false);
    if (active.length === 0)
        return undefined;
    const norm = normalizeMatchStr(text);
    const direct = active.find((pl) => {
        const clean = normalizeMatchStr(pl.nombre);
        return Boolean(clean) && norm.includes(clean);
    });
    if (direct)
        return direct;
    return active.find((pl) => {
        const tokens = normalizeMatchStr(pl.nombre)
            .split(/[^a-z0-9]+/)
            .filter((t) => t.length >= 4 && !['clasico', 'especial', 'familiar', 'porcion', 'extra'].includes(t));
        return tokens.length > 0 && tokens.some((t) => norm.includes(t));
    });
}
function detectHotelPromotionFromText(text, promociones) {
    const active = promociones.filter((p) => p.activo !== false);
    if (active.length === 0)
        return undefined;
    const norm = normalizeMatchStr(text);
    // 1) Coincidencia directa por nombre
    const byName = active.find((p) => {
        const clean = normalizeMatchStr(p.nombre);
        return Boolean(clean) && norm.includes(clean);
    });
    if (byName)
        return byName;
    // 2) Coincidencia por vigencia/temporada (ej. "mes patrio", "fiestas patrias")
    const byVigencia = active.find((p) => {
        const vig = p.vigencia ? normalizeMatchStr(p.vigencia) : '';
        if (vig && norm.includes(vig))
            return true;
        const tokens = normalizeMatchStr(`${p.nombre} ${p.vigencia ?? ''}`)
            .split(/[^a-z0-9]+/)
            .filter((t) => t.length >= 4 && !['paquete', 'promo', 'promocion', 'para', 'todo', 'hotel'].includes(t));
        return tokens.length >= 2 && tokens.filter((t) => norm.includes(t)).length >= 2;
    });
    if (byVigencia)
        return byVigencia;
    // 3) Coincidencia por servicios incluidos cuando pide paquete/promoción
    if (/\b(promo\w*|paquete\w*|todo incluido|oferta\w*)\b/.test(norm)) {
        return active.find((p) => {
            const hay = normalizeMatchStr(`${p.nombre} ${p.descripcion ?? ''} ${(p.servicios_incluidos ?? []).join(' ')}`);
            const tokens = hay.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
            const hits = tokens.filter((t) => norm.includes(t)).length;
            return hits >= 2;
        });
    }
    return undefined;
}
async function handleReservationFlow(tenant, conversation, customer, text, subIntent, aiRes) {
    const settings = getReservationSettings(tenant);
    const vertical = settings.tipo_reserva;
    const label = settings.etiqueta.toLowerCase();
    const today = nowInZone(settings.zona_horaria).date;
    const parsed = parseReservationText(text, today);
    const draft = getReservationDraft(conversation.id);
    const synced = syncIncomingCustomerIdentity(tenant.id, customer, text, Boolean(draft?.awaitingCustomerData));
    customer = synced.customer;
    const identity = synced.identity;
    const confirmedSuggested = isAffirmativeReply(text) && Boolean(draft?.suggestedFecha);
    // Urgencia y "primera hora": elegir el primer cupo en vez de listar todo y volver a preguntar.
    const flatText = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const wantsEarliest = /\b(primera hora|primer turno|primer cupo|a primera|temprano|de manana|apertura|desde apertura)\b/.test(flatText) ||
        /\b(urgente|urgencia|emergencia|lo antes posible|cuanto antes|inmediat\w*|ahora mismo|hoy mismo)\b/.test(flatText);
    const codigo = parsed.codigo ?? aiRes?.codigo?.toUpperCase();
    let fecha = parsed.fecha ??
        (aiRes?.fecha && /^\d{4}-\d{2}-\d{2}$/.test(aiRes.fecha) ? aiRes.fecha : undefined) ??
        draft?.fecha ??
        (confirmedSuggested ? draft?.suggestedFecha : undefined);
    let hora = parsed.hora ??
        (aiRes?.hora && /^([01]\d|2[0-3]):([0-5]\d)$/.test(aiRes.hora) ? aiRes.hora : undefined) ??
        draft?.hora ??
        (confirmedSuggested ? draft?.suggestedHora : undefined);
    const matchedPromo = detectHotelPromotionFromText(text, settings.promociones);
    const matchedRoomType = detectRoomTypeFromText(text, settings.habitaciones_tipos);
    const matchedBeautyService = vertical === 'barber_estetica'
        ? detectBeautyServiceFromText(text, settings.servicios_catalogo) ??
            findMatchingBeautyService(settings, aiRes?.servicio)
        : undefined;
    const matchedRestaurantDish = vertical === 'restaurante'
        ? detectRestaurantDishFromText(text, settings.platillos_menu) ??
            findMatchingRestaurantDish(settings, aiRes?.servicio)
        : undefined;
    const promocion = matchedPromo?.nombre ?? parsed.promocion ?? draft?.promocion;
    const personas = parsed.personas ??
        (aiRes?.personas && aiRes.personas > 0 ? aiRes.personas : undefined) ??
        draft?.personas ??
        matchedPromo?.personas;
    const noches = parsed.noches ??
        (aiRes?.noches && aiRes.noches > 0 ? aiRes.noches : undefined) ??
        draft?.noches ??
        matchedPromo?.noches;
    const servicio = matchedRoomType?.nombre ??
        matchedBeautyService?.nombre ??
        matchedRestaurantDish?.nombre ??
        detectServiceFromText(text, settings.servicios) ??
        (aiRes?.servicio?.trim() || undefined) ??
        matchedPromo?.tipo_habitacion ??
        draft?.servicio ??
        (settings.servicios.length === 1 &&
            settings.habitaciones_tipos.length === 0 &&
            settings.servicios_catalogo.length === 0 &&
            settings.platillos_menu.length === 0
            ? settings.servicios[0]
            : undefined);
    const motivoConsulta = parsed.motivoConsulta ?? (aiRes?.motivo?.trim() || undefined) ?? draft?.motivoConsulta;
    const alergias = parsed.alergias ?? (aiRes?.alergias?.trim() || undefined) ?? draft?.alergias;
    // Urgencia sin fecha: atender hoy con el primer cupo libre.
    if (!fecha && wantsEarliest && vertical !== 'hotel_hospedaje') {
        const todaySlots = listAvailableSlots(tenant, today, { limit: 8 });
        if (todaySlots.length > 0) {
            fecha = today;
            if (!hora)
                hora = todaySlots[0];
        }
    }
    // En hoteles/hospedajes, si ya tenemos fecha pero no hora explícita, asignamos la hora de check-in o primer cupo disponible
    if (vertical === 'hotel_hospedaje' && fecha && !hora) {
        const slots = listAvailableSlots(tenant, fecha, { limit: 12 });
        if (slots.length > 0) {
            hora = slots.includes(settings.hora_checkin) ? settings.hora_checkin : slots[0];
        }
    }
    if (subIntent === 'cancelar_reserva') {
        const target = codigo
            ? getReservationByCodigo(tenant.id, codigo)
            : upcomingReservationsForCustomer(tenant, customer.id)[0] ?? null;
        if (!target || target.status === 'CANCELADA') {
            return `No encontré una ${label} activa para cancelar. Si tienes el código (ej. RES-0001), compártemelo.`;
        }
        const upd = updateReservation(tenant, target.id, { status: 'CANCELADA' });
        if (!upd.ok)
            return upd.message || 'No se pudo cancelar la reserva.';
        setReservationDraft(conversation.id, null);
        await notifyAdminGroup(tenant, `El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) canceló su ${label} *${target.codigo}* del ${formatFechaHumana(target.fecha)} a las ${formatHoraHumana(target.hora)}.`, conversation.id, { kind: 'reserva', title: `${settings.etiqueta} ${target.codigo} cancelada` });
        const fallback = `Listo. Cancelé tu ${label} *${target.codigo}* del ${formatFechaHumana(target.fecha)} a las ${formatHoraHumana(target.hora)}.`;
        return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Código cancelado: ${target.codigo}\n- Fecha: ${formatFechaHumana(target.fecha)}\n- Hora: ${formatHoraHumana(target.hora)}\n- ACCIÓN DE CIERRE: Confirmar la cancelación amablemente.`, fallback, [target.codigo]);
    }
    if (subIntent === 'mis_reservas') {
        const list = upcomingReservationsForCustomer(tenant, customer.id);
        if (list.length === 0) {
            return `No tienes ${label}s próximas registradas. ¿Deseas agendar una? Atendemos ${describeSchedule(settings)}.`;
        }
        const lines = list.map((r) => `• *${r.codigo}* — ${formatFechaHumana(r.fecha)} a las ${formatHoraHumana(r.hora)}${r.servicio ? ` (${r.servicio})` : ''}${r.noches > 1 ? ` · ${r.noches} noches` : ''} [${r.status}${r.payment_status === 'PENDIENTE_PAGO' ? ' - Pendiente pago' : ''}]`);
        return `Tus próximas ${label}s:\n${lines.join('\n')}\nSi deseas cancelar alguna, dime "cancelar" y el código.`;
    }
    if (subIntent === 'consultar_disponibilidad' && !hora) {
        if (fecha) {
            const slots = listAvailableSlots(tenant, fecha, { limit: 8 });
            if (slots.length > 0) {
                setReservationDraft(conversation.id, {
                    fecha,
                    suggestedFecha: fecha,
                    suggestedHora: slots[0],
                    servicio,
                    promocion,
                    personas,
                    noches,
                    motivoConsulta,
                    alergias,
                    updatedAt: new Date().toISOString(),
                });
                const fallback = `Para el ${formatFechaHumana(fecha)} tenemos ${slots.length} horarios disponibles:\n${slots.map(formatHoraHumana).join(', ')}.\n¿Deseas registrarte en alguno de estos horarios? Indícame la hora (y tu nombre si aún no lo tengo).`;
                return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Fecha consultada: ${formatFechaHumana(fecha)}\n- Horarios disponibles: ${slots.map(formatHoraHumana).join(', ')}\n- ACCIÓN DE CIERRE: Invitar a elegir un horario para registrar su ${label}.`, fallback);
            }
            const next = nextAvailableDays(tenant, fecha, 3);
            if (next.length > 0) {
                setReservationDraft(conversation.id, {
                    suggestedFecha: next[0].fecha,
                    suggestedHora: next[0].slots[0],
                    servicio,
                    promocion,
                    personas,
                    noches,
                    motivoConsulta,
                    alergias,
                    updatedAt: new Date().toISOString(),
                });
                const sug = next.map((d) => `• ${formatFechaHumana(d.fecha)}: ${d.slots.slice(0, 4).map(formatHoraHumana).join(', ')}`).join('\n');
                return `Para el ${formatFechaHumana(fecha)} ya no quedan cupos. Tenemos disponibilidad en estas fechas:\n${sug}\n¿Deseas que te registre en alguna?`;
            }
            return `Por el momento no hay horarios disponibles próximos. Nuestro horario habitual es ${describeSchedule(settings)}.`;
        }
        const best = findBestAvailableDates(tenant, today, 10);
        if (!best.earliest)
            return `Nuestro horario de atención es ${describeSchedule(settings)}, pero actualmente no hay cupos cercanos.`;
        setReservationDraft(conversation.id, {
            suggestedFecha: best.earliest.fecha,
            suggestedHora: best.earliest.slots[0],
            servicio,
            promocion,
            personas,
            noches,
            motivoConsulta,
            alergias,
            updatedAt: new Date().toISOString(),
        });
        const mostOpen = best.mostOpen && best.mostOpen.fecha !== best.earliest.fecha ? best.mostOpen : null;
        const hotelOfferBlock = vertical === 'hotel_hospedaje'
            ? formatHotelOfferForAi(settings, tenant.currency_symbol || 'S/')
            : vertical === 'barber_estetica'
                ? formatBeautyOfferForAi(settings, tenant.currency_symbol || 'S/')
                : vertical === 'restaurante'
                    ? formatRestaurantOfferForAi(settings, tenant.currency_symbol || 'S/')
                    : '';
        const srvLine = hotelOfferBlock
            ? `\n${hotelOfferBlock}`
            : !servicio && settings.servicios.length > 0
                ? `\nServicios disponibles: ${settings.servicios.join(', ')}.`
                : '';
        const fallback = `Con gusto te ayudo con tu ${label}.${srvLine}\n` +
            `• Fecha más próxima: *${formatFechaHumana(best.earliest.fecha)}* (${best.earliest.freeCount} cupos: ${best.earliest.slots.slice(0, 5).map(formatHoraHumana).join(', ')}).\n` +
            (mostOpen
                ? `• Fecha más libre: *${formatFechaHumana(mostOpen.fecha)}* (${mostOpen.freeCount} horarios libres desde las ${formatHoraHumana(mostOpen.slots[0])}).\n`
                : '') +
            `¿Deseas que te registre el ${formatFechaHumana(best.earliest.fecha)} a las ${formatHoraHumana(best.earliest.slots[0])} o prefieres otro día y hora?`;
        return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Fecha más próxima: ${formatFechaHumana(best.earliest.fecha)} (${best.earliest.slots.slice(0, 5).map(formatHoraHumana).join(', ')})\n` +
            (mostOpen ? `- Fecha más libre: ${formatFechaHumana(mostOpen.fecha)} (${mostOpen.freeCount} horarios)\n` : '') +
            (hotelOfferBlock ? `${hotelOfferBlock}\n` : settings.servicios.length ? `- Servicios/Opciones: ${settings.servicios.join(', ')}\n` : '') +
            `- ACCIÓN DE CIERRE: Preguntar si desea agendar en la fecha próxima o prefiere otra.`, fallback);
    }
    // Flujo 'reservar' consultivo: explica fecha más próxima y fecha más libre y pregunta si desea registrarse
    if (!fecha) {
        const best = findBestAvailableDates(tenant, today, 10);
        setReservationDraft(conversation.id, {
            hora,
            suggestedFecha: best.earliest?.fecha,
            suggestedHora: hora ?? best.earliest?.slots[0],
            servicio,
            promocion,
            personas,
            noches,
            motivoConsulta,
            alergias,
            updatedAt: new Date().toISOString(),
        });
        const hotelOfferBlock = vertical === 'hotel_hospedaje'
            ? formatHotelOfferForAi(settings, tenant.currency_symbol || 'S/')
            : vertical === 'barber_estetica'
                ? formatBeautyOfferForAi(settings, tenant.currency_symbol || 'S/')
                : vertical === 'restaurante'
                    ? formatRestaurantOfferForAi(settings, tenant.currency_symbol || 'S/')
                    : '';
        const srvLine = hotelOfferBlock
            ? `\n${hotelOfferBlock}`
            : !servicio && settings.servicios.length > 1
                ? `\nOpciones disponibles: ${settings.servicios.join(', ')}.`
                : '';
        if (!best.earliest) {
            return `Con gusto te ayudo a agendar tu ${label}. Atendemos ${describeSchedule(settings)}.${srvLine}\n¿Para qué fecha deseas reservar?`;
        }
        const mostOpen = best.mostOpen && best.mostOpen.fecha !== best.earliest.fecha ? best.mostOpen : null;
        const fallback = `Con gusto agendamos tu ${label}. Atendemos ${describeSchedule(settings)}.${srvLine}\n` +
            `• Fecha más próxima libre: *${formatFechaHumana(best.earliest.fecha)}* (${best.earliest.slots.slice(0, 5).map(formatHoraHumana).join(', ')}).\n` +
            (mostOpen
                ? `• Día con más disponibilidad: *${formatFechaHumana(mostOpen.fecha)}* (${mostOpen.freeCount} horarios libres).\n`
                : '') +
            `¿Deseas registrarte el ${formatFechaHumana(best.earliest.fecha)} a las ${formatHoraHumana(hora ?? best.earliest.slots[0])}? Si prefieres otro día u hora, indícamelo junto con tu nombre.`;
        return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Horario: ${describeSchedule(settings)}\n- Fecha más próxima: ${formatFechaHumana(best.earliest.fecha)}\n` +
            (hotelOfferBlock ? `${hotelOfferBlock}\n` : settings.servicios.length ? `- Opciones: ${settings.servicios.join(', ')}\n` : '') +
            (vertical === 'hotel_hospedaje' ? '- Nota: En hotel pedir fecha de ingreso, número de noches y huéspedes.\n' : '') +
            `- ACCIÓN DE CIERRE: Preguntar fecha deseada o si desea confirmar la fecha más próxima.`, fallback);
    }
    if (!hora) {
        const slots = listAvailableSlots(tenant, fecha, { limit: 8 });
        if (slots.length === 0) {
            const next = nextAvailableDays(tenant, fecha, 3);
            const sug = next.length
                ? `\nDías cercanos con cupo:\n${next.map((d) => `• ${formatFechaHumana(d.fecha)}: ${d.slots.slice(0, 4).map(formatHoraHumana).join(', ')}`).join('\n')}`
                : '';
            return `El ${formatFechaHumana(fecha)} no tenemos horarios disponibles.${sug}`;
        }
        if (!wantsEarliest) {
            setReservationDraft(conversation.id, {
                fecha,
                suggestedFecha: fecha,
                suggestedHora: slots[0],
                servicio,
                promocion,
                personas,
                noches,
                motivoConsulta,
                alergias,
                updatedAt: new Date().toISOString(),
            });
            const fallback = `Para el ${formatFechaHumana(fecha)} tengo libre a las: ${slots.map(formatHoraHumana).join(', ')}.\n¿A qué hora te gustaría registrarte?`;
            return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Fecha: ${formatFechaHumana(fecha)}\n- Horarios libres: ${slots.map(formatHoraHumana).join(', ')}\n- Debe incluir literalmente la frase "tengo libre".\n- ACCIÓN DE CIERRE: Preguntar a qué hora prefiere registrarse.`, fallback, ['tengo libre']);
        }
        // Pidió primera hora o es urgente: tomar el primer cupo y seguir sin otra pregunta de hora.
        hora = slots[0];
    }
    if (vertical === 'hotel_hospedaje' && !noches) {
        setReservationDraft(conversation.id, { fecha, hora, servicio, promocion, personas, updatedAt: new Date().toISOString() });
        const roomChoices = settings.habitaciones_tipos.length > 0
            ? settings.habitaciones_tipos.map((r) => `${r.nombre} (${tenant.currency_symbol || 'S/'} ${r.precio_noche.toFixed(2)}/noche)`)
            : settings.servicios;
        const roomHint = !servicio && roomChoices.length > 0 ? ` y qué tipo de habitación prefieres (${roomChoices.join(', ')})` : '';
        const fallback = `Perfecto, tenemos disponibilidad desde el *${formatFechaHumana(fecha)}* (check-in ${formatHoraHumana(hora)}). ¿Por cuántas noches deseas hospedarte${roomHint}?`;
        return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Fecha check-in: ${formatFechaHumana(fecha)} (${formatHoraHumana(hora)})\n` +
            (roomChoices.length > 0 && !servicio ? `- Habitaciones: ${roomChoices.join(', ')}\n` : '') +
            `- ACCIÓN DE CIERRE: Preguntar cuántas noches desea hospedarse${roomHint ? ' y qué habitación prefiere' : ''}.`, fallback);
    }
    if (settings.pide_personas && !personas) {
        setReservationDraft(conversation.id, { fecha, hora, servicio, promocion, noches, motivoConsulta, alergias, updatedAt: new Date().toISOString() });
        const fallback = `Perfecto, tengo disponible el ${formatFechaHumana(fecha)} a las ${formatHoraHumana(hora)}. ¿Para cuántas personas sería la ${label}?`;
        return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Fecha: ${formatFechaHumana(fecha)}\n- Hora: ${formatHoraHumana(hora)}\n- ACCIÓN DE CIERRE: Preguntar para cuántas personas sería la ${label}.`, fallback);
    }
    // Verificar primero que el horario siga libre antes de pedir datos personales
    const slotCheck = checkSlot(tenant, fecha, hora, { noches: noches ?? 1, roomType: servicio });
    if (!slotCheck.ok) {
        const sameDay = listAvailableSlots(tenant, fecha, { limit: 6 });
        if (sameDay.length > 0) {
            setReservationDraft(conversation.id, { fecha, servicio, promocion, personas, noches, motivoConsulta, alergias, updatedAt: new Date().toISOString() });
            return `${slotCheck.message ?? 'Ese horario no está disponible.'} Para el ${formatFechaHumana(fecha)} tenemos libre: ${sameDay.map(formatHoraHumana).join(', ')}. ¿Cuál eliges?`;
        }
        const next = nextAvailableDays(tenant, fecha, 3);
        const sug = next.length
            ? `\nAlternativas cercanas:\n${next.map((d) => `• ${formatFechaHumana(d.fecha)}: ${d.slots.slice(0, 4).map(formatHoraHumana).join(', ')}`).join('\n')}`
            : '';
        return `${slotCheck.message ?? 'No hay disponibilidad en esa fecha y hora.'}${sug}`;
    }
    // Exigir Nombre y Apellido + DNI si el cliente aún no está registrado con esos datos
    const hasFullName = hasValidFullName(customer.name, customer.wa_id);
    const hasDni = hasValidDni(customer.dni_ruc);
    if (!hasFullName || !hasDni) {
        setReservationDraft(conversation.id, {
            fecha,
            hora,
            servicio,
            promocion,
            personas,
            noches,
            motivoConsulta,
            alergias,
            awaitingCustomerData: true,
            updatedAt: new Date().toISOString(),
        });
        const serviceOptionsList = vertical === 'barber_estetica' && settings.servicios_catalogo.filter((sv) => sv.activo !== false).length > 0
            ? settings.servicios_catalogo.filter((sv) => sv.activo !== false).map((sv) => sv.nombre).slice(0, 4)
            : vertical === 'restaurante' && settings.platillos_menu.filter((pl) => pl.activo !== false).length > 0
                ? settings.platillos_menu.filter((pl) => pl.activo !== false).map((pl) => pl.nombre).slice(0, 4)
                : settings.servicios.slice(0, 3);
        const srvHint = !servicio && serviceOptionsList.length > 0
            ? ` e indícame el ${vertical === 'hotel_hospedaje' ? 'tipo de habitación' : vertical === 'barber_estetica' ? 'servicio o tratamiento' : vertical === 'restaurante' ? 'ambiente o platillo de preferencia' : 'motivo o especialidad'} (${serviceOptionsList.join(', ')})`
            : '';
        const clinicalHint = vertical === 'clinica_medica' && !motivoConsulta
            ? ' (opcionalmente cuéntame tu motivo de consulta o si tienes alguna alergia)'
            : '';
        const fechaTxt = `*${formatFechaHumana(fecha)}* a las *${formatHoraHumana(hora)}*`;
        if (!hasFullName && !hasDni) {
            return `Perfecto, tengo disponible el ${fechaTxt}${servicio ? ` (${servicio})` : ''}. Para registrar tu ${label}, envíame tu *Nombre y Apellido*, *DNI* (8 dígitos) y *dirección*${srvHint}${clinicalHint}.`;
        }
        if (!hasDni) {
            return `Gracias ${customer.name}. Para confirmar tu ${label} del ${fechaTxt}, indícame tu número de *DNI* (8 dígitos)${!customer.address ? ' y tu *dirección*' : ''}${srvHint}${clinicalHint}.`;
        }
        return `Para confirmar tu ${label} del ${fechaTxt}, indícame tu *Nombre y Apellido* completo${!customer.address ? ' y tu *dirección*' : ''}${srvHint}${clinicalHint}.`;
    }
    // Registrar en el Banco / Cartera de Clientes antes de emitir la reserva
    const registeredCustomer = upsertAndRegisterCustomer(tenant.id, {
        waId: customer.wa_id,
        name: customer.name,
        dniRuc: identity.dni ?? customer.dni_ruc,
        ruc: identity.ruc ?? customer.ruc,
        address: identity.address ?? customer.address,
        alergias: alergias ?? undefined,
        notes: servicio ? `Interesado en ${servicio}` : undefined,
        markRegistered: true,
    });
    const detectedExtras = detectMatchingReservationExtras(settings, text);
    const created = createReservation(tenant, {
        fecha,
        hora,
        servicio: servicio ?? null,
        promocion: promocion ?? null,
        personas: personas ?? 1,
        noches: noches ?? 1,
        motivo_consulta: motivoConsulta ?? null,
        extras: detectedExtras,
        customer_name: registeredCustomer.name,
        customer_phone: registeredCustomer.wa_id,
        customer_dni: registeredCustomer.dni_ruc,
        customer_address: registeredCustomer.address,
        conversation_id: conversation.id,
        customer_id: registeredCustomer.id,
        source: 'whatsapp',
    });
    if (!created.ok || !created.reservation) {
        const sameDay = listAvailableSlots(tenant, fecha, { limit: 6 });
        if (sameDay.length > 0) {
            setReservationDraft(conversation.id, { fecha, servicio, personas, noches, motivoConsulta, alergias, updatedAt: new Date().toISOString() });
            return `${created.message ?? 'Ese horario no está disponible.'} Para el ${formatFechaHumana(fecha)} tenemos libre: ${sameDay.map(formatHoraHumana).join(', ')}. ¿Cuál eliges?`;
        }
        const next = nextAvailableDays(tenant, fecha, 3);
        const sug = next.length
            ? `\nAlternativas cercanas:\n${next.map((d) => `• ${formatFechaHumana(d.fecha)}: ${d.slots.slice(0, 4).map(formatHoraHumana).join(', ')}`).join('\n')}`
            : '';
        return `${created.message ?? 'No hay disponibilidad en esa fecha y hora.'}${sug}`;
    }
    setReservationDraft(conversation.id, null);
    const r = created.reservation;
    // Para hoteles o reservas que requieren pago/ticket, generar Ticket PDF oficial y enviarlo si hay sesión activa
    if (vertical === 'hotel_hospedaje' || r.payment_status === 'PENDIENTE_PAGO') {
        try {
            const ticketPath = await renderReservationTicketPdf(tenant, r.id);
            if (ticketPath && tenant.openwa_session_id) {
                await sendFileWithFallback(tenant.openwa_session_id, conversation.chat_id, ticketPath, `*Ticket de Reserva ${r.codigo}*\n${r.servicio ? `${r.servicio} · ` : ''}${formatFechaHumana(r.fecha)}`, registeredCustomer);
            }
        }
        catch (err) {
            logger.warn({ err, codigo: r.codigo }, 'No se pudo generar/enviar el Ticket PDF inicial');
        }
    }
    // En clínicas/consultorios médicos u odontológicos, registrar pre-consulta en el historial clínico
    if (settings.captura_historial_clinico && registeredCustomer.id && (motivoConsulta || alergias || r.servicio)) {
        const existingMed = findMedicalRecordByReservation(tenant.id, r.id);
        if (!existingMed) {
            createMedicalRecord(tenant.id, {
                customer_id: registeredCustomer.id,
                reservation_id: r.id,
                fecha: r.fecha,
                especialidad: r.servicio,
                motivo_consulta: motivoConsulta ?? r.servicio ?? 'Consulta agendada por WhatsApp',
                antecedentes_alergias: alergias ?? registeredCustomer.alergias ?? null,
            });
        }
    }
    const extraNotif = (r.noches > 1 ? ` · ${r.noches} noches` : '') +
        (r.payment_status === 'PENDIENTE_PAGO' ? ' · PENDIENTE DE PAGO' : '') +
        (r.motivo_consulta ? ` · Motivo: ${r.motivo_consulta}` : '') +
        (alergias ? ` · Alergias: ${alergias}` : '');
    await notifyAdminGroup(tenant, `Nueva ${label} *${r.codigo}* de ${registeredCustomer.name ?? registeredCustomer.wa_id} (${registeredCustomer.wa_id}): ${formatFechaHumana(r.fecha)} a las ${formatHoraHumana(r.hora)}${r.servicio ? ` — ${r.servicio}` : ''}${settings.pide_personas ? ` (${r.personas} pers.)` : ''}${extraNotif} [${r.status}].`, conversation.id, {
        kind: 'reserva',
        title: r.payment_status === 'PENDIENTE_PAGO'
            ? `Nueva ${settings.etiqueta} (Pendiente de pago): ${r.codigo}`
            : `Nueva ${settings.etiqueta}: ${r.codigo}`,
    });
    const symbol = tenant.currency_symbol || 'S/';
    const requiresPayment = r.payment_status === 'PENDIENTE_PAGO';
    const cuentas = tenant.business_profile.cuentas_pago ?? [];
    const cuentasLine = cuentas.length > 0
        ? cuentas.map((c) => `• *${c.tipo}* — ${c.titular} — ${c.numero}`).join('\n')
        : '• Solicita nuestras cuentas oficiales por este chat.';
    if (requiresPayment) {
        const pkgPromo = findMatchingHotelPromotion(settings, r.promocion ?? promocion);
        const pkgRoom = findMatchingHotelRoomType(settings, r.servicio ?? pkgPromo?.tipo_habitacion);
        const extrasList = parseReservationExtras(r.extras_json);
        const extrasLine = extrasList.length
            ? `• Extras: ${extrasList.map((ex) => `${ex.cantidad}x ${ex.nombre} (${symbol} ${(ex.cantidad * ex.precio).toFixed(2)})`).join(', ')}\n`
            : '';
        const amountLine = r.payment_amount ? `• Monto a abonar: *${symbol} ${r.payment_amount.toFixed(2)}*\n` : '';
        const stayLine = r.noches > 1 && r.fecha_salida
            ? `• Estadía: ${r.noches} noches (Salida: ${formatFechaHumana(r.fecha_salida)})\n`
            : '';
        const hotelPackageBlock = vertical === 'hotel_hospedaje'
            ? formatHotelPackageWhatsAppMessage(tenant, {
                settings,
                promo: pkgPromo,
                roomType: pkgRoom,
                reservation: r,
                includePaymentAccounts: true,
                header: `Tu ${label} *${r.codigo}* ha sido pre-registrada en *${tenant.name}*:`,
            })
            : '';
        const serviceFieldLabel = vertical === 'restaurante' ? 'Platillo / Ambiente' : 'Servicio';
        const peopleFieldLabel = vertical === 'restaurante' ? 'Comensales' : 'Personas';
        const fallbackHotel = vertical === 'hotel_hospedaje'
            ? `${hotelPackageBlock}\nEnvíame por aquí la foto/captura de tu comprobante o número de operación para confirmar tu reserva.`
            : `Tu ${label} *${r.codigo}* ha sido pre-registrada:\n` +
                `• Fecha y hora: ${formatFechaHumana(r.fecha)} a las ${formatHoraHumana(r.hora)}\n` +
                stayLine +
                (r.servicio ? `• ${serviceFieldLabel}: ${r.servicio}\n` : '') +
                (settings.pide_personas ? `• ${peopleFieldLabel}: ${r.personas}\n` : '') +
                extrasLine +
                amountLine +
                `Estado: *Pendiente de pago obligatorio*.\n` +
                `Medios de pago:\n${cuentasLine}\n` +
                `Envíame por aquí la *foto o captura (screenshot) de tu comprobante* o número de operación para que recepción lo valide y confirme tu reserva automáticamente.`;
        const requiredTokens = [
            r.codigo,
            ...(r.payment_amount ? [r.payment_amount.toFixed(2)] : []),
            ...(pkgPromo?.nombre ? [pkgPromo.nombre] : []),
            ...(pkgPromo?.servicios_incluidos ?? []).slice(0, 3),
        ];
        return composeConversationalReservationReply(tenant, conversation.id, text, vertical, (hotelPackageBlock
            ? `DATOS EXACTOS DEL PAQUETE Y RESERVA (incluir completos en la respuesta):\n${hotelPackageBlock}\n`
            : `DATOS EXACTOS:\n- Código: ${r.codigo}\n- Fecha y hora: ${formatFechaHumana(r.fecha)} ${formatHoraHumana(r.hora)}\n` +
                (stayLine ? `- Estadía: ${r.noches} noches (Salida: ${formatFechaHumana(r.fecha_salida)})\n` : '') +
                (r.servicio ? `- ${serviceFieldLabel}: ${r.servicio}\n` : '') +
                (r.payment_amount ? `- Monto exacto a pagar: ${symbol} ${r.payment_amount.toFixed(2)}\n` : '') +
                `- Cuentas:\n${cuentasLine}\n`) +
            `- ACCIÓN DE CIERRE: Entregar toda la información del paquete/reserva e indicar que envíe la captura del comprobante o número de operación por este chat para confirmar.`, fallbackHotel, requiredTokens);
    }
    const pkgPromoNoPay = vertical === 'hotel_hospedaje' ? findMatchingHotelPromotion(settings, r.promocion ?? promocion) : undefined;
    const pkgRoomNoPay = vertical === 'hotel_hospedaje' ? findMatchingHotelRoomType(settings, r.servicio ?? pkgPromoNoPay?.tipo_habitacion) : undefined;
    const estadoTexto = r.status === 'CONFIRMADA' ? 'Confirmada.' : 'Registrada (pendiente de confirmación).';
    const fallbackConfirm = vertical === 'hotel_hospedaje'
        ? `${formatHotelPackageWhatsAppMessage(tenant, {
            settings,
            promo: pkgPromoNoPay,
            roomType: pkgRoomNoPay,
            reservation: r,
            includePaymentAccounts: false,
            header: `Listo. Tu reserva *${r.codigo}* en *${tenant.name}* quedó registrada (${estadoTexto}):`,
        })}\nNuestro equipo ya recibió la notificación.`
        : `Listo. Quedaste registrado en nuestra cartera y tu ${label} *${r.codigo}* está agendada:\n` +
            `• Fecha: ${formatFechaHumana(r.fecha)}\n` +
            `• Hora: ${formatHoraHumana(r.hora)}\n` +
            (r.servicio ? `• Servicio: ${r.servicio}\n` : '') +
            (r.motivo_consulta ? `• Motivo registrado: ${r.motivo_consulta}\n` : '') +
            (settings.pide_personas ? `• Personas: ${r.personas}\n` : '') +
            `Estado: ${estadoTexto} Nuestro equipo ya recibió la notificación.`;
    return composeConversationalReservationReply(tenant, conversation.id, text, vertical, `DATOS EXACTOS:\n- Código: ${r.codigo}\n- Fecha: ${formatFechaHumana(r.fecha)}\n- Hora: ${formatHoraHumana(r.hora)}\n` +
        (r.servicio ? `- Servicio: ${r.servicio}\n` : '') +
        (r.motivo_consulta ? `- Motivo registrado: ${r.motivo_consulta}\n` : '') +
        (pkgPromoNoPay ? `- Paquete: ${pkgPromoNoPay.nombre} (${(pkgPromoNoPay.servicios_incluidos ?? []).join(', ')})\n` : '') +
        `- Estado: ${estadoTexto}\n` +
        `- ACCIÓN DE CIERRE: Confirmar que quedó agendado con toda la información y que el equipo ya recibió la notificación.`, fallbackConfirm, [r.codigo]);
}
async function orchestrateAiReply(tenant, conversation, customer, text, mediaOpts) {
    const proofReply = await tryHandleReservationPaymentProof(tenant, conversation, customer, text, false, mediaOpts);
    if (proofReply)
        return proofReply;
    const proformaProofReply = await tryHandleProformaPaymentProof(tenant, conversation, customer, text, false, mediaOpts);
    if (proformaProofReply)
        return proformaProofReply;
    const paidAddressReply = await tryHandlePaidProformaShippingAddress(tenant, conversation, customer, text);
    if (paidAddressReply)
        return paidAddressReply;
    const resCfg = getReservationSettings(tenant);
    const today = nowInZone(resCfg.zona_horaria).date;
    const activeDraft = allowsReservations(tenant) ? getReservationDraft(conversation.id) : null;
    const activeCart = allowsSales(tenant) ? getCartDraft(conversation.id) : null;
    const synced = syncIncomingCustomerIdentity(tenant.id, customer, text, Boolean(activeDraft?.awaitingCustomerData || activeCart?.awaitingCustomerData));
    customer = synced.customer;
    if (allowsSales(tenant) && activeCart?.pendingDisambiguation?.length && !looksLikeNewProductRequest(text)) {
        const resolvedVar = await tryResolvePendingVariant(tenant, conversation, customer, text, activeCart);
        if (resolvedVar)
            return resolvedVar;
    }
    if (allowsSales(tenant) && hasWholesaleTierConfigured(tenant)) {
        const detectedTier = detectCustomerPricingTierFromText(text);
        if (detectedTier) {
            setCustomerPricingTier(conversation.id, detectedTier);
            const pendingInq = getPendingPriceInquiry(conversation.id);
            const looksPureTierAnswer = !/\d{1,3}\s*(?:x\b|unid|pz|pza)/i.test(text) && text.trim().split(/\s+/).length <= 10;
            if (detectedTier === 'tecnico' && pendingInq) {
                setPendingPriceInquiry(conversation.id, null);
                const res = await handleProductInquiry(tenant, conversation, customer, pendingInq.text);
                if (res)
                    return res;
            }
            if (detectedTier === 'importador' && looksPureTierAnswer) {
                setPendingPriceInquiry(conversation.id, null);
                const pol = getSalesPricingPolicy(tenant);
                return (`Excelente. Para aplicar *Precio de importador / mayoreo* el pedido debe incluir al menos *${pol.mayoreo_min_modelos} modelos distintos* (más de ${Math.max(1, pol.mayoreo_min_modelos - 1)}) con mínimo *${pol.mayoreo_min_unidades_por_modelo} unidades* (más de ${Math.max(1, pol.mayoreo_min_unidades_por_modelo - 1)}) por cada modelo.\n` +
                    `Si llevas 1 o 2 unidades aplica el *Precio de venta (Técnico / Punto de venta)*.\n` +
                    `Envíame tu lista de modelos y cantidades para validar tu pedido y prepararte tu proforma.`);
            }
            if (detectedTier === 'tecnico' && looksPureTierAnswer && !pendingInq) {
                return `Perfecto, te atenderemos con tarifa de *Técnico / Punto de venta*. ¿Qué producto o modelo deseas cotizar y cuántas unidades?`;
            }
        }
    }
    const pendingBare = allowsSales(tenant) ? getPendingBareModels(conversation.id) : null;
    if (pendingBare) {
        const { wordTokens, modelTokens } = tokenizeProductPhrase(text, true);
        const catHit = wordTokens.find((w) => PRODUCT_CATEGORY_STEMS.has(w));
        if (catHit && modelTokens.length === 0) {
            setPendingBareModels(conversation.id, null);
            setLastCategoryHint(conversation.id, catHit);
            return handlePedido(tenant, conversation, customer, `${text}\n${pendingBare.rawText}`);
        }
    }
    if (allowsSales(tenant) && activeCart && isCartClarificationOrAddition(text, activeCart)) {
        return handleCartAddition(tenant, conversation, customer, text, activeCart);
    }
    if (allowsSales(tenant) && !activeCart && !activeDraft && isExplicitCatalogRequest(text)) {
        return buildCatalogReplyAndQueuePdf(tenant, conversation);
    }
    const pdfResendReply = await tryHandleProformaPdfRequest(tenant, conversation, customer, text);
    if (pdfResendReply)
        return pdfResendReply;
    const mergeChoiceReply = await tryHandlePendingMergeChoice(tenant, conversation, customer, text);
    if (mergeChoiceReply)
        return mergeChoiceReply;
    const postProformaConfirm = await tryHandlePostProformaConfirmation(tenant, conversation, customer, text);
    if (postProformaConfirm)
        return postProformaConfirm;
    const openProforma = allowsSales(tenant) ? resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id) : null;
    const pendingAdd = allowsSales(tenant) ? getPendingProformaAddition(conversation.id) : null;
    const openProfIntent = !activeCart ? detectOpenProformaOrderIntent(text, openProforma, Boolean(pendingAdd)) : 'none';
    if (allowsSales(tenant) && !activeCart && openProforma && openProfIntent === 'merge') {
        return handleProformaRebuild(tenant, conversation, customer, text, openProforma);
    }
    const draftPriority = resolveActiveDraftPriority(text, today, activeDraft, activeCart);
    if (draftPriority === 'reservation' && activeDraft) {
        const sub = /\b(cancelar|anular)\b/i.test(text) ? 'cancelar_reserva' : 'reservar';
        return handleReservationFlow(tenant, conversation, customer, text, sub);
    }
    if (draftPriority === 'cart' && activeCart) {
        cancelConfirmationFollowUps(conversation.id);
        // Si estábamos esperando confirmación, pasamos a pedir datos del cliente
        if (activeCart.stage === 'awaiting_confirmation') {
            const updatedCart = { ...activeCart, stage: 'awaiting_customer_data', awaitingCustomerData: true, updatedAt: new Date().toISOString() };
            setCartDraft(conversation.id, updatedCart);
            const hasFullName = hasValidFullName(customer.name, customer.wa_id);
            const hasDni = hasValidDni(customer.dni_ruc);
            const wantsRuc = activeCart.requireRuc;
            const hasRuc = !wantsRuc || hasValidRuc(customer.ruc, customer.dni_ruc);
            // Si el cliente YA tiene DNI (lo acaba de enviar en este mensaje), emitir proforma directamente
            if (hasDni) {
                return emitProformaFromLines(tenant, conversation, customer, updatedCart.lines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), text, { missingItems: updatedCart.missingItems, stockNotes: updatedCart.stockNotes, fromConfirmation: true, deliveryAddress: updatedCart.deliveryAddress });
            }
            const missing = [];
            if (!hasFullName)
                missing.push('*Nombre y Apellido*');
            if (!hasDni)
                missing.push('*DNI* (8 dígitos)');
            if (!hasRuc)
                missing.push('*RUC* (11 dígitos)');
            const deliveryAsk = activeCart.deliveryRequested ? ' y el *lugar o dirección de envío*' : '';
            return `¡Perfecto! Para generar tu proforma PDF necesito: ${missing.join(', ')}${deliveryAsk}.`;
        }
        // Si estamos esperando datos del cliente, actualizamos info de delivery si la provee
        // y luego emitimos la proforma (emitProformaFromLines validará si faltan datos)
        let currentCart = activeCart;
        if (activeCart.stage === 'awaiting_customer_data') {
            const delivery = extractDeliveryDetails(text);
            if (delivery.wantsDelivery || delivery.place) {
                currentCart = {
                    ...activeCart,
                    deliveryRequested: true,
                    deliveryAddress: delivery.place ?? activeCart.deliveryAddress,
                    updatedAt: new Date().toISOString(),
                };
                setCartDraft(conversation.id, currentCart);
            }
        }
        // Si ya tenemos los datos, emitimos la proforma
        return emitProformaFromLines(tenant, conversation, customer, currentCart.lines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), text, { missingItems: currentCart.missingItems, stockNotes: currentCart.stockNotes, fromConfirmation: true, deliveryAddress: currentCart.deliveryAddress });
    }
    const hasPronominalInquiredFollowUp = allowsSales(tenant) &&
        !activeCart &&
        Boolean(getLastInquiredItem(conversation.id)) &&
        /\b\d{1,3}\b/.test(text) &&
        /\b(quiero|dame|llevo|necesito|mandame|enviame|cotiz\w*|de\s+estos?|de\s+esos?|unidades?|unid\.?)\b/i.test(text);
    if (allowsSales(tenant) &&
        (looksLikeNewProductRequest(text) || hasPronominalInquiredFollowUp) &&
        !RESERVATION_GUARD_RE.test(text)) {
        const defaultCat = getLastCategoryHint(conversation.id);
        let ext = await refineOrderExtractionWithAi(tenant, text, extractOrderLinesFromText(tenant, text, undefined, { defaultCategory: defaultCat }), defaultCat);
        ext = applyInquiredItemFallback(tenant, conversation.id, text, ext);
        if (ext.needsCategoryForList) {
            setPendingBareModels(conversation.id, { rawText: text, updatedAt: new Date().toISOString() });
            return 'Recibí tu lista de modelos. Para cotizarte exacto, ¿qué producto necesitas para esos equipos (por ejemplo: *pantallas*, *baterías*, *carcasas* o *vidrios templados*)?';
        }
        if (ext.detectedCategory)
            setLastCategoryHint(conversation.id, ext.detectedCategory);
        if (ext.orderLines.length > 0 || ext.missingItems.length > 0 || ext.unidentifiedItems.length > 0) {
            const isCalcOnly = /\b(cu[aá]nto|cuenta|precio|total)\b/i.test(text) &&
                !/\b(proforma|cotiz\w*|pedido|comprar|quiero|necesito|pdf)\b/i.test(text) &&
                !isMultiItemListMessage(text);
            return isCalcOnly
                ? handleQuoteCalculation(tenant, conversation, customer, text, undefined, ext)
                : handlePedido(tenant, conversation, customer, text, undefined, ext, openProfIntent === 'separate');
        }
    }
    if (allowsSales(tenant)) {
        const catPrelude = detectCategoryOnlyPrelude(tenant, text);
        if (catPrelude) {
            setLastCategoryHint(conversation.id, catPrelude.stem);
            return `Claro, envíame la lista de modelos (con *marca, modelo y cantidad*) que necesitas en *${catPrelude.display}* para cotizarte al momento.`;
        }
    }
    const history = getRecentChatHistory(tenant.id, conversation.id, 8);
    const priorHistory = buildPriorHistory(history, text);
    const analysis = await classifyIntent(tenant, text, priorHistory);
    logger.debug({ intent: analysis.intent, terms: analysis.search_terms, tenantId: tenant.id }, 'Intent clasificado');
    switch (analysis.intent) {
        case 'pago':
            return paymentTemplate(tenant);
        case 'envio': {
            const bp = tenant.business_profile;
            if (!allowsSales(tenant) && !(resCfg.tipo_reserva === 'restaurante' && bp.politicas_envio)) {
                const addr = bp.direccion ? ` Estamos ubicados en *${bp.direccion}*.` : '';
                return `En *${tenant.name}* atendemos con reserva previa (${resCfg.etiqueta.toLowerCase()}s, horario ${describeSchedule(resCfg)}).${addr} ¿Para qué fecha te gustaría agendar?`;
            }
            return bp.politicas_envio
                ? bp.politicas_envio
                : 'Coordinamos el envío según tu zona. ¿Dónde te encuentras?';
        }
        case 'humano': {
            getDb().prepare('UPDATE conversations SET state = ? WHERE id = ?').run('handoff', conversation.id);
            await notifyAdminGroup(tenant, `El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) pidió hablar con un asesor.`, conversation.id, { kind: 'asesor', title: 'Cliente solicita asesor humano' });
            return 'Con gusto, en un momento te atiende un asesor de nuestro equipo.';
        }
        case 'consultar_disponibilidad':
        case 'reservar':
        case 'mis_reservas':
        case 'cancelar_reserva': {
            if (!allowsReservations(tenant)) {
                return `Por este canal atendemos consultas de catálogo, precios y proformas de ${tenant.name}. ¿Qué producto estás buscando?`;
            }
            return handleReservationFlow(tenant, conversation, customer, text, analysis.intent, analysis.reservation);
        }
        case 'hacer_cuenta': {
            if (!allowsSales(tenant)) {
                return handleReservationFlow(tenant, conversation, customer, text, 'reservar', analysis.reservation);
            }
            return handleQuoteCalculation(tenant, conversation, customer, text, analysis);
        }
        case 'pedido': {
            if (!allowsSales(tenant)) {
                return handleReservationFlow(tenant, conversation, customer, text, 'reservar', analysis.reservation);
            }
            return handlePedido(tenant, conversation, customer, text, analysis);
        }
        case 'consulta_producto': {
            if (!allowsSales(tenant) && allowsReservations(tenant)) {
                if (resCfg.tipo_reserva === 'restaurante') {
                    const restaurantOffer = formatRestaurantOfferForAi(resCfg, tenant.currency_symbol || 'S/');
                    if (restaurantOffer) {
                        const matchedPromo = detectHotelPromotionFromText(text, resCfg.promociones);
                        const matchedDish = detectRestaurantDishFromText(text, resCfg.platillos_menu);
                        const pkgDetail = matchedPromo || matchedDish
                            ? formatRestaurantPackageWhatsAppMessage(tenant, {
                                settings: resCfg,
                                promo: matchedPromo,
                                dish: matchedDish,
                                includePaymentAccounts: false,
                            })
                            : '';
                        const fallback = pkgDetail
                            ? `${pkgDetail}\n\n¿Para qué día, hora y cuántas personas te gustaría reservar tu mesa?`
                            : `${restaurantOffer}\nAtendemos ${describeSchedule(resCfg)}. ¿Para qué fecha, hora y cuántas personas deseas reservar mesa?`;
                        try {
                            const res = await chat(tenant.id, [
                                {
                                    role: 'system',
                                    content: businessSystemPrompt(tenant, `El cliente consulta por platillos, precios, adicionales, combos o carta del restaurante.\nDATOS EXACTOS:\n${pkgDetail ? `${pkgDetail}\n\nCARTA COMPLETA:\n${restaurantOffer}` : restaurantOffer}\nHorario: ${describeSchedule(resCfg)}\nResponde entregando la información exacta de platillos, precios y adicionales/extras, e invita a reservar mesa indicando fecha, hora y comensales.`),
                                },
                                ...priorHistory,
                                { role: 'user', content: text },
                            ]);
                            const content = normalizeWhatsAppFormatting(res.content);
                            if (matchedPromo && !content.toLowerCase().includes(matchedPromo.nombre.toLowerCase())) {
                                return fallback;
                            }
                            return content;
                        }
                        catch {
                            return fallback;
                        }
                    }
                }
                if (resCfg.tipo_reserva === 'barber_estetica') {
                    const beautyOffer = formatBeautyOfferForAi(resCfg, tenant.currency_symbol || 'S/');
                    if (beautyOffer) {
                        const matchedPromo = detectHotelPromotionFromText(text, resCfg.promociones);
                        const matchedSvc = detectBeautyServiceFromText(text, resCfg.servicios_catalogo);
                        const pkgDetail = matchedPromo || matchedSvc
                            ? formatBeautyPackageWhatsAppMessage(tenant, {
                                settings: resCfg,
                                promo: matchedPromo,
                                service: matchedSvc,
                                includePaymentAccounts: true,
                            })
                            : '';
                        const fallback = pkgDetail
                            ? `${pkgDetail}\n\n¿Qué día y hora te gustaría agendar tu cita?`
                            : `${beautyOffer}\nAtendemos ${describeSchedule(resCfg)}. ¿Qué servicio o combo te gustaría agendar y para qué día y hora?`;
                        try {
                            const res = await chat(tenant.id, [
                                {
                                    role: 'system',
                                    content: businessSystemPrompt(tenant, `El cliente consulta por servicios, cortes, tratamientos o combos de barbería y centro estético.\nDATOS EXACTOS:\n${pkgDetail ? `${pkgDetail}\n\nCATÁLOGO COMPLETO:\n${beautyOffer}` : beautyOffer}\nHorario: ${describeSchedule(resCfg)}\nResponde entregando la información exacta de precios, duraciones y servicios incluidos, e invita a agendar indicando día y hora.`),
                                },
                                ...priorHistory,
                                { role: 'user', content: text },
                            ]);
                            const content = normalizeWhatsAppFormatting(res.content);
                            if (matchedPromo && !content.toLowerCase().includes(matchedPromo.nombre.toLowerCase())) {
                                return fallback;
                            }
                            return content;
                        }
                        catch {
                            return fallback;
                        }
                    }
                }
                const hotelOffer = resCfg.tipo_reserva === 'hotel_hospedaje'
                    ? formatHotelOfferForAi(resCfg, tenant.currency_symbol || 'S/')
                    : '';
                if (hotelOffer) {
                    const matchedPromo = detectHotelPromotionFromText(text, resCfg.promociones);
                    const matchedRoom = detectRoomTypeFromText(text, resCfg.habitaciones_tipos);
                    const pkgDetail = matchedPromo || matchedRoom
                        ? formatHotelPackageWhatsAppMessage(tenant, {
                            settings: resCfg,
                            promo: matchedPromo,
                            roomType: matchedRoom,
                            includePaymentAccounts: true,
                        })
                        : '';
                    const fallback = pkgDetail
                        ? `${pkgDetail}\n\nAtendemos ${describeSchedule(resCfg)}. ¿Para qué fecha de ingreso te gustaría reservar este paquete?`
                        : `${hotelOffer}\nAtendemos ${describeSchedule(resCfg)}. ¿Qué fecha de ingreso y cuántas noches te gustaría reservar?`;
                    try {
                        const res = await chat(tenant.id, [
                            {
                                role: 'system',
                                content: businessSystemPrompt(tenant, `El cliente consulta por habitaciones, servicios o paquetes promocionales.\nDATOS EXACTOS:\n${pkgDetail ? `${pkgDetail}\n\nOTRAS OPCIONES:\n${hotelOffer}` : hotelOffer}\nHorario: ${describeSchedule(resCfg)}\nResponde entregando TODA la información del paquete/habitación configurado (habitación, noches, huéspedes, check-in/out, todos los servicios incluidos, vigencia, precio y política/cuentas de pago) e invita a reservar indicando fecha y noches.`),
                            },
                            ...priorHistory,
                            { role: 'user', content: text },
                        ]);
                        const content = normalizeWhatsAppFormatting(res.content);
                        if (matchedPromo && !content.toLowerCase().includes(matchedPromo.nombre.toLowerCase())) {
                            return fallback;
                        }
                        return content;
                    }
                    catch {
                        return fallback;
                    }
                }
                const srv = resCfg.servicios.length ? `Servicios disponibles: ${resCfg.servicios.join(', ')}. ` : '';
                return `${srv}Atendemos ${describeSchedule(resCfg)}. ¿Deseas consultar disponibilidad o agendar una ${resCfg.etiqueta.toLowerCase()}?`;
            }
            const directInquiry = await handleProductInquiry(tenant, conversation, customer, text, analysis);
            if (directInquiry)
                return directInquiry;
            const query = analysis.search_terms.length ? analysis.search_terms.join(' ') : text;
            let results = searchCatalog(tenant.id, query, { limit: 10 });
            if (results.length === 0)
                results = searchCatalog(tenant.id, text, { limit: 10 });
            const res = await chat(tenant.id, [
                {
                    role: 'system',
                    content: businessSystemPrompt(tenant, `Eres un asesor comercial amable y proactivo. Si el cliente pregunta por precio por volumen (ej. 10 unidades) o por varios modelos:\n` +
                        `- Muestra los productos coincidentes con su precio público unitario y stock real.\n` +
                        `- Calcula el total referencial con el precio público si mencionó cantidad, o indica con claridad qué modelos tenemos.\n` +
                        `- Si el modelo exacto que pide el cliente no aparece en los RESULTADOS, di claramente que no lo tenemos; nunca ofrezcas otro modelo como si fuera compatible.\n` +
                        `- Cierra siempre con una invitación concreta a comprar (ej. ofrecer la proforma o preguntar la cantidad).\n` +
                        `- NUNCA inventes descuentos ni reveles precios de costo/distribuidor; si pide rebaja especial por volumen, dile que puedes generarle una proforma ahora mismo y que un asesor evaluará un descuento mayorista.\n\n` +
                        `RESULTADOS DEL CATÁLOGO (precios públicos):\n${formatCatalogResults(tenant, results) || '(sin coincidencias exactas)'}`),
                },
                ...priorHistory,
                { role: 'user', content: text },
            ]);
            return normalizeWhatsAppFormatting(res.content);
        }
        case 'consulta_catalogo':
            if (allowsSales(tenant) && getBusinessMode(tenant) !== 'reservas') {
                return buildCatalogReplyAndQueuePdf(tenant, conversation);
            }
        // falls through for reservas-only mode
        default: {
            if (getBusinessMode(tenant) === 'reservas') {
                const symbol = tenant.currency_symbol || 'S/';
                const offerSummary = resCfg.tipo_reserva === 'hotel_hospedaje'
                    ? formatHotelOfferForAi(resCfg, symbol)
                    : resCfg.tipo_reserva === 'restaurante'
                        ? formatRestaurantOfferForAi(resCfg, symbol)
                        : resCfg.tipo_reserva === 'barber_estetica'
                            ? formatBeautyOfferForAi(resCfg, symbol)
                            : '';
                const srv = offerSummary ? `\n${offerSummary}\n` : resCfg.servicios.length ? `Servicios: ${resCfg.servicios.join(', ')}. ` : '';
                const closeInvite = resCfg.tipo_reserva === 'hotel_hospedaje'
                    ? 'Invita amablemente al cliente a indicar fecha de ingreso, noches y cantidad de huéspedes para reservar su habitación.'
                    : resCfg.tipo_reserva === 'restaurante'
                        ? 'Invita amablemente al cliente a indicar fecha, hora y cantidad de comensales para reservar su mesa.'
                        : resCfg.tipo_reserva === 'barber_estetica'
                            ? 'Invita amablemente al cliente a elegir su servicio o combo e indicar día y hora para agendar su cita.'
                            : `Invita amablemente al cliente a indicar día y hora para agendar su ${resCfg.etiqueta.toLowerCase()}.`;
                const res = await chat(tenant.id, [
                    {
                        role: 'system',
                        content: businessSystemPrompt(tenant, `Este negocio opera exclusivamente en modo RESERVAS (${resCfg.tipo_reserva} · ${resCfg.etiqueta}). Horario de atención: ${describeSchedule(resCfg)}. ${srv}${closeInvite}`),
                    },
                    ...priorHistory,
                    { role: 'user', content: text },
                ]);
                return normalizeWhatsAppFormatting(res.content);
            }
            const categorias = listCategorias(tenant.id)
                .slice(0, 12)
                .map((c) => `${c.categoria} (${c.count})`)
                .join(', ');
            const sample = listCatalog(tenant.id, { page: 1, pageSize: 8 }).items;
            const resHint = allowsReservations(tenant)
                ? `\nAdemás, también puedes agendar ${resCfg.etiqueta.toLowerCase()}s (${describeSchedule(resCfg)}).`
                : '';
            const res = await chat(tenant.id, [
                {
                    role: 'system',
                    content: businessSystemPrompt(tenant, `Cuando el cliente pregunte por el catálogo o salude, responde de forma cálida y comercial presentando las categorías disponibles y algunos productos destacados con su precio público.${resHint}\n` +
                        (categorias ? `Categorías del catálogo: ${categorias}.\n` : '') +
                        `Muestra de productos disponibles:\n${formatCatalogResults(tenant, sample) || '(catálogo vacío)'}`),
                },
                ...priorHistory,
                { role: 'user', content: text },
            ]);
            return normalizeWhatsAppFormatting(res.content);
        }
    }
}
function normPlain(s) {
    return s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}
const PRODUCT_STOPWORDS = new Set([
    'hola', 'buenas', 'buenos', 'dias', 'tardes', 'noches', 'buen', 'dia', 'tarde', 'noche',
    'que', 'quiero', 'quisiera', 'precio', 'precios',
    'tienen', 'tiene', 'tienes', 'tendras', 'tendran', 'habra', 'hay', 'para', 'del', 'los', 'las', 'una', 'uno', 'unos', 'unas',
    'por', 'con', 'cuanto', 'cuánto', 'cuesta', 'cuestan', 'sale', 'saldria', 'salen', 'vale', 'valen', 'costaria', 'estaria',
    'gracias', 'porfavor', 'favor', 'porfa', 'xfa', 'xfavor', 'ok',
    'esta', 'estan', 'este', 'esto', 'estos', 'estas', 'ese', 'esa', 'eso', 'esos', 'esas',
    'es', 'era', 'sea', 'seria', 'son', 'muy', 'mas',
    'proforma', 'cotizar', 'cotizacion', 'cotizame', 'pedido', 'comprar', 'llevar',
    'necesito', 'dame', 'enviame', 'mandame', 'siguiente', 'siguientes', 'cada', 'ambos', 'ambas', 'tambien',
    'ademas', 'modelo', 'modelos', 'unidad', 'unidades', 'unbidad', 'unbidades', 'unidaes', 'uniddes', 'unid', 'und', 'unds',
    'pieza', 'piezas', 'cuenta', 'cuentas', 'hazme',
    'agrega', 'agregale', 'agregame', 'agregalo', 'agregalos', 'agregues', 'agregar', 'agrego',
    'anade', 'anadir', 'suma', 'sumale', 'sumame', 'sumar', 'sumes', 'aumenta', 'aumentale', 'aumentar',
    'adiciona', 'adicionar', 'incluye', 'incluir', 'incluyas', 'ponle', 'ponme', 'metele',
    'une', 'unelo', 'unela', 'unir', 'unifica', 'unificar', 'junto', 'junta',
    'anterior', 'misma', 'mismo', 'sola', 'aparte', 'separado', 'separada', 'nueva', 'nuevo',
    'saber', 'ver', 'consultar', 'consulta', 'pregunta', 'preguntar', 'averiguar', 'decir', 'decirme',
    'dime', 'digame', 'disculpa', 'disculpe', 'amigo', 'amiga', 'joven', 'senor', 'senora', 'estimado',
    'pasar', 'pasame', 'psame', 'pasas', 'entonces',
    'ya', 'ahora', 'solo', 'solamente', 'buscar', 'busco', 'mostrar', 'muestrame', 'algun', 'alguna', 'alguno',
    'otro', 'otra', 'otros', 'otras',
    'disponible', 'disponibles', 'stock', 'venden', 'vende', 'vendes', 'manejan', 'maneja', 'manejas', 'trabajan', 'trabaja', 'trabajas',
    'falto', 'faltaron', 'falta', 'faltan', 'rehaz', 'rehacer', 'rehaga', 'corrigiendo', 'corregir', 'modificar',
    'cual', 'cuales', 'como', 'donde', 'cuando', 'quien', 'su', 'mio', 'tuyo', 'nuestro',
    'lo', 'la', 'el', 'al', 'de', 'en', 'un', 'si', 'no', 'me', 'te', 'nos', 'se', 'sus', 'tu', 'mi', 'y',
]);
const NON_FUZZY_WORDS = new Set([
    'calle', 'avenida', 'jiron', 'pasaje', 'distrito', 'tienda', 'envio', 'delivery', 'recojo', 'lima', 'peru',
]);
function damerauLevenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++)
        dp[i][0] = i;
    for (let j = 0; j <= n; j++)
        dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost);
            }
        }
    }
    return dp[m][n];
}
function fuzzyNormalizeToken(stemmed, vocabSet) {
    if (!vocabSet ||
        vocabSet.size === 0 ||
        vocabSet.has(stemmed) ||
        NON_FUZZY_WORDS.has(stemmed) ||
        /\d/.test(stemmed) ||
        stemmed.length < 5) {
        return stemmed;
    }
    const maxDist = stemmed.length >= 7 ? 2 : 1;
    let best = stemmed;
    let bestDist = maxDist + 1;
    for (const candidate of vocabSet) {
        if (candidate[0] !== stemmed[0])
            continue;
        if (Math.abs(candidate.length - stemmed.length) > maxDist)
            continue;
        const d = damerauLevenshtein(stemmed, candidate);
        if (d <= maxDist && d < bestDist) {
            bestDist = d;
            best = candidate;
        }
    }
    return best;
}
const TOKEN_ABBREV_MAP = {
    ip: 'iphone',
    sam: 'samsung',
    xia: 'xiaomi',
    mot: 'motorola',
    bat: 'bateria',
    pan: 'pantalla',
    carc: 'carcasa',
    carg: 'cargador',
    aud: 'audifono',
    temp: 'tempered',
};
function expandFusedModelTokens(token) {
    const numSuffix = token.match(/^(\d{1,3})(lite|pro|max|plus|ultra|mini|neo|fe|play|power|prime|magic|note)$/i);
    if (numSuffix)
        return [numSuffix[1], numSuffix[2].toLowerCase()];
    const prefixNum = token.match(/^(note|magic|redmi|iphone|galaxy|moto|poco|spark|hot|camon)(\d{1,3}[a-z]?)$/i);
    if (prefixNum)
        return [prefixNum[1].toLowerCase(), prefixNum[2].toLowerCase()];
    return [token];
}
function tokenizeProductPhrase(phrase, keepNumbers = false, vocabSet) {
    const rawTokens = normPlain(phrase)
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .flatMap(expandFusedModelTokens)
        .map((t) => TOKEN_ABBREV_MAP[t] ?? t)
        .filter((t) => {
        if (PRODUCT_STOPWORDS.has(t))
            return false;
        if (/^\d+$/.test(t))
            return keepNumbers;
        return t.length >= 2;
    });
    const modelTokens = [];
    const wordTokens = [];
    for (const t of rawTokens) {
        const stemmed = fuzzyNormalizeToken(stemSpanishToken(t), vocabSet);
        if (/\d/.test(stemmed)) {
            if (!modelTokens.includes(stemmed))
                modelTokens.push(stemmed);
        }
        else if (!wordTokens.includes(stemmed)) {
            wordTokens.push(stemmed);
        }
    }
    return { modelTokens, wordTokens };
}
function itemTokenSet(item) {
    const attrsText = Object.values(item.atributos ?? {}).join(' ');
    const text = `${item.sku} ${item.nombre} ${item.categoria} ${attrsText}`;
    const tokens = normPlain(text)
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .flatMap(expandFusedModelTokens)
        .filter((t) => t.length >= 2 || /^\d+$/.test(t))
        .map(stemSpanishToken);
    return new Set(tokens);
}
function matchPhraseToCatalog(allItems, phrase, genericBrandTokens, keepNumbers = false, vocabSet) {
    const { modelTokens, wordTokens } = tokenizeProductPhrase(phrase, keepNumbers, vocabSet);
    if (modelTokens.length === 0 && wordTokens.length === 0)
        return { kind: 'empty' };
    const itemSets = allItems.map((item) => ({ item, tokens: itemTokenSet(item) }));
    let candidates = itemSets;
    if (modelTokens.length > 0) {
        candidates = candidates.filter((c) => modelTokens.every((mt) => c.tokens.has(mt)));
        if (candidates.length === 0) {
            const label = [...wordTokens, ...modelTokens.map((m) => m.toUpperCase())].join(' ').trim() || phrase.trim();
            return { kind: 'missing', label };
        }
    }
    if (wordTokens.length > 0) {
        const scored = candidates
            .map((c) => {
            const hits = wordTokens.filter((wt) => c.tokens.has(wt));
            return { item: c.item, tokens: c.tokens, hits, score: hits.length };
        })
            .filter((s) => s.score > 0);
        if (scored.length === 0) {
            const label = [...wordTokens, ...modelTokens.map((m) => m.toUpperCase())].join(' ').trim() || phrase.trim();
            return { kind: 'missing', label };
        }
        // Si hay palabras específicas (no marcas compartidas ni solo la categoría) que no existen en el ganador, es un producto distinto no disponible
        const maxScore = Math.max(...scored.map((s) => s.score));
        const top = scored.filter((s) => s.score === maxScore);
        const specificWords = wordTokens.filter((w) => !genericBrandTokens.has(w) && !PRODUCT_CATEGORY_STEMS.has(w));
        if (specificWords.length > 0 && top.every((t) => specificWords.every((sw) => !t.tokens.has(sw)))) {
            const label = [...wordTokens, ...modelTokens.map((m) => m.toUpperCase())].join(' ').trim() || phrase.trim();
            return { kind: 'missing', label };
        }
        if (top.length === 1)
            return { kind: 'matched', item: top[0].item };
        return { kind: 'ambiguous', items: top.map((t) => t.item) };
    }
    if (candidates.length === 1)
        return { kind: 'matched', item: candidates[0].item };
    return { kind: 'ambiguous', items: candidates.map((c) => c.item) };
}
function buildCatalogMatcher(tenantId) {
    const allItems = listCatalog(tenantId, { page: 1, pageSize: 200 }).items;
    const tokenCategories = new Map();
    const vocabSet = new Set();
    for (const it of allItems) {
        for (const tk of itemTokenSet(it)) {
            if (/\d/.test(tk) || tk.length < 3)
                continue;
            if (tk.length >= 4)
                vocabSet.add(tk);
            if (!tokenCategories.has(tk))
                tokenCategories.set(tk, new Set());
            tokenCategories.get(tk).add(it.categoria);
        }
    }
    const genericBrandTokens = new Set([...tokenCategories.entries()].filter(([, cats]) => cats.size >= 2).map(([tk]) => tk));
    return { allItems, genericBrandTokens, vocabSet };
}
function describeCatalogItem(item) {
    const calidad = item.atributos?.calidad?.trim();
    if (calidad && !normPlain(item.nombre).includes(normPlain(calidad))) {
        return `${item.nombre} (${calidad})`;
    }
    return item.nombre;
}
function findCategoryAlternatives(tenantId, allItems, wordTokens, genericBrandTokens, excludeSkus, limit = 3) {
    const nonBrand = wordTokens.filter((w) => !genericBrandTokens.has(w));
    const pool = allItems.filter((it) => {
        if (excludeSkus.has(it.sku))
            return false;
        if (it.stock !== null && it.stock <= 0)
            return false;
        return Boolean(pickSellingPrice(tenantId, it));
    });
    if (nonBrand.length > 0) {
        const byType = pool.filter((it) => {
            const set = itemTokenSet(it);
            return nonBrand.some((w) => set.has(w));
        });
        if (byType.length > 0)
            return byType.slice(0, limit);
    }
    const byBrand = pool.filter((it) => {
        const set = itemTokenSet(it);
        return wordTokens.some((w) => set.has(w));
    });
    return byBrand.slice(0, limit);
}
function displayWordFor(token, allItems) {
    const stem = stemSpanishToken(normPlain(token));
    for (const item of allItems) {
        for (const rawWord of item.nombre.split(/\s+/)) {
            const clean = rawWord.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/g, '');
            if (clean && stemSpanishToken(normPlain(clean)) === stem) {
                return clean.charAt(0).toUpperCase() + clean.slice(1);
            }
        }
    }
    return token.charAt(0).toUpperCase() + token.slice(1);
}
function formatMissingLabel(wordTokens, modelTokens, allItems, fallback) {
    const parts = [
        ...wordTokens.map((w) => displayWordFor(w, allItems)),
        ...modelTokens.map((m) => m.toUpperCase()),
    ];
    return parts.join(' ').trim() || fallback.trim();
}
function suggestCrossSell(tenantId, allItems, cartSkus) {
    const cartSet = new Set(cartSkus);
    const modelTokens = new Set();
    for (const it of allItems) {
        if (!cartSet.has(it.sku))
            continue;
        for (const tk of itemTokenSet(it)) {
            if (/\d/.test(tk) && tk.length >= 2)
                modelTokens.add(tk);
        }
    }
    if (modelTokens.size === 0)
        return [];
    const suggestions = [];
    for (const it of allItems) {
        if (cartSet.has(it.sku))
            continue;
        if (it.stock !== null && it.stock <= 0)
            continue;
        if (!pickSellingPrice(tenantId, it))
            continue;
        const tokens = itemTokenSet(it);
        if ([...modelTokens].some((mt) => tokens.has(mt))) {
            suggestions.push(it);
            if (suggestions.length >= 3)
                break;
        }
    }
    return suggestions;
}
function formatCrossSellLine(tenant, allItems, cartSkus) {
    const suggestions = suggestCrossSell(tenant.id, allItems, cartSkus);
    if (suggestions.length === 0)
        return '';
    const symbol = tenant.currency_symbol || 'S/';
    const list = suggestions
        .map((it) => {
        const price = pickSellingPrice(tenant.id, it);
        return `${it.nombre} (${symbol} ${price.value.toFixed(2)})`;
    })
        .join(', ');
    return `\nTambién tenemos para tu equipo: ${list}. Si deseas, dime por ejemplo "agrega 10 ${suggestions[0].nombre}".`;
}
function detectCategoryOnlyPrelude(tenant, text) {
    if (isMultiItemListMessage(text))
        return null;
    const { allItems, vocabSet } = buildCatalogMatcher(tenant.id);
    const { modelTokens, wordTokens } = tokenizeProductPhrase(text, true, vocabSet);
    if (modelTokens.length > 0 || wordTokens.length === 0)
        return null;
    const catTokens = wordTokens.filter((w) => PRODUCT_CATEGORY_STEMS.has(w));
    if (catTokens.length === 0 || catTokens.length !== wordTokens.length)
        return null;
    if (!/(?::|\b(?:de|para|siguientes?)\s*)$/i.test(text.trim()))
        return null;
    return { stem: catTokens[0], display: displayWordFor(catTokens[0], allItems) };
}
/** El cliente pide explícitamente la proforma/PDF del carrito actual. */
const EXPLICIT_PROFORMA_RE = /\b(proforma|pdf)\b/i;
function isCartClarificationOrAddition(text, activeCart) {
    if (isAddToCartRequest(text))
        return true;
    // Petición explícita de proforma/PDF con carrito activo: debe pasar por
    // handleCartAddition (que fusiona el detalle) y de ahí emitir el documento.
    if (activeCart.lines.length > 0 && EXPLICIT_PROFORMA_RE.test(text) && !isMultiItemListMessage(text))
        return true;
    const plain = normPlain(text);
    if (/\b(falt[oó]|era[n]?|corrig\w*|quise\s+decir|me\s+refer[ií]a|actualiz\w*)\b/.test(plain))
        return true;
    if (activeCart.unidentifiedItems?.length &&
        !isAffirmativeReply(text) &&
        !/\b(nuevo\s+pedido|cotizar\s+lo\s+siguiente|empezar\s+de\s+nuevo|cancelar)\b/.test(plain) &&
        !extractCustomerIdentity(text).dni) {
        const tk = tokenizeProductPhrase(text, true);
        return tk.modelTokens.length > 0 || tk.wordTokens.some((w) => KNOWN_BRAND_OR_SERIES.has(w) || PRODUCT_CATEGORY_STEMS.has(w));
    }
    return false;
}
const RESERVATION_GUARD_RE = /\b(reserv\w*|cita\w*|turno\w*|agend\w*|habitaci[oó]n\w*|hosped\w*|alojam\w*|check\s*-?\s*in|estad[ií]a|dentist\w*|odont[oó]log\w*|limpieza\s+dental|brackets|ortodoncia|consultorio|RES-\d+)\b/i;
function detectOpenProformaOrderIntent(text, openProforma, hasPendingAddition = false) {
    if (!openProforma)
        return 'none';
    if (RESERVATION_GUARD_RE.test(text))
        return 'none';
    const plain = normPlain(text);
    if (/\b(otra\s+proforma|proforma\s+(?:nueva|aparte|separada|distinta|independiente)|pedido\s+(?:nuevo|aparte|separado)|por\s+separado|cotizacion\s+(?:nueva|aparte)|empezar\s+de\s+(?:cero|nuevo)|olvida\s+la\s+anterior|solo\s+esto\s+aparte)\b/.test(plain)) {
        return 'separate';
    }
    if (hasPendingAddition)
        return 'merge';
    if (/\b(agreg(?:a|u|o)\w*|anad\w*|sum(?:a|e|o)\w*|aument\w*|adicion\w*|inclu(?:y|i)\w*|ponle|metele|un(?:e|elo|ela|ir|ific)\w*|rehaz\w*|rehacer|rehaga\w*|actualiz\w*\s+(?:mi|la|esta)?\s*proforma|corrig\w*\s+(?:mi|la|esta)?\s*proforma|modific\w*\s+(?:mi|la|esta)?\s*proforma|falt[oó]|a\s+(?:mi|la|esta|esa)\s+proforma|en\s+(?:mi|la|una\s+sola|la\s+misma)\s+proforma|(?:una\s+sola|misma)\s+proforma|uno\s+solo|todo\s+junto|junto\s+con\s+lo\s+anterior|al\s+pedido\s+anterior|otro\s+(?:producto\s+)?mas|uno\s+mas|tambien\s+(?:quiero|dame|llevo|necesito|pon\w*|cotiz\w*)|ademas\s+(?:quiero|dame|llevo|de)|de\s+paso\s+(?:dame|quiero|agreg\w*))\b/.test(plain)) {
        return 'merge';
    }
    if (openProforma.hadMissingOrUnidentified && /\b(era[n]?|corrig\w*)\b/.test(plain)) {
        const tk = tokenizeProductPhrase(text, true);
        if (tk.modelTokens.length > 0 || tk.wordTokens.some((w) => KNOWN_BRAND_OR_SERIES.has(w))) {
            return 'merge';
        }
    }
    return 'ask_choice';
}
function applyInquiredItemFallback(tenant, conversationId, text, ext) {
    if (ext.orderLines.length > 0 || ext.ambiguousGroups.length > 0)
        return ext;
    if (RESERVATION_GUARD_RE.test(text))
        return ext;
    const lastItem = getLastInquiredItem(conversationId);
    if (!lastItem)
        return ext;
    const plain = normPlain(text);
    const hasPronounRef = /\b(de\s+(?:estos?|esos?|estas?|esas?|este|ese|ellos?)|del\s+mismo|de\s+esa|de\s+ese)\b/i.test(plain);
    if (ext.missingItems.length > 0 && !hasPronounRef)
        return ext;
    const hasOrderVerb = /\b(quiero|dame|llevo|necesito|mandame|enviame|cotiz\w*|agreg(?:a|u|o)\w*|anad\w*|sum\w*|aument\w*|ponle|inclu\w*|de\s+estos?|de\s+esos?)\b/i.test(plain);
    if (!hasOrderVerb)
        return ext;
    const cleanedDigits = text.replace(/\b\d{8,11}\b/g, ' ');
    const qtyMatch = cleanedDigits.match(/\b(\d{1,3})\s*(?:unidades?|unid\.?|pares?|piezas?|de\s+(?:estos?|esos?|estas?|esas?|este|ese|ellos?))?\b/i);
    if (!qtyMatch)
        return ext;
    const requestedQty = Math.max(1, Number(qtyMatch[1]));
    const catItem = getCatalogItem(tenant.id, lastItem.sku);
    if (!catItem)
        return ext;
    const price = pickSellingPrice(tenant.id, catItem);
    if (!price)
        return ext;
    if (catItem.stock !== null && catItem.stock <= 0)
        return ext;
    const stockWarnings = [...ext.stockWarnings];
    const stockShortages = [...ext.stockShortages];
    let finalQty = requestedQty;
    if (catItem.stock !== null && requestedQty > catItem.stock) {
        finalQty = catItem.stock;
        stockWarnings.push(`De *${describeCatalogItem(catItem)}* solo tenemos *${catItem.stock}* en stock`);
        stockShortages.push({ item: catItem, requested: requestedQty, available: catItem.stock, alternatives: [] });
    }
    return {
        ...ext,
        orderLines: [{ sku: catItem.sku, cantidad: finalQty }],
        missingItems: [],
        missingDetails: [],
        unidentifiedItems: [],
        demand: [],
        stockWarnings,
        stockShortages,
    };
}
async function refineOrderExtractionWithAi(tenant, text, ext, defaultCategory) {
    const shouldRefine = ext.unidentifiedItems.length > 0 ||
        (isMultiItemListMessage(text) && ext.orderLines.length === 0 && ext.missingItems.length === 0 && !ext.needsCategoryForList);
    if (!shouldRefine)
        return ext;
    const chain = resolveTenantAiChain(tenant.id);
    if (chain.chain.length === 0)
        return ext;
    try {
        const res = await chat(tenant.id, [
            {
                role: 'system',
                content: 'Analiza el pedido del cliente (puede venir en lista multilínea, con encabezado de categoría como "pantallas de", abreviaturas o modelos pegados como "7lite"). ' +
                    `Categoría contextual previa: ${defaultCategory ?? ext.detectedCategory ?? 'ninguna'}. ` +
                    'Responde ÚNICAMENTE JSON válido: ' +
                    '{"items":[{"tipo":"Pantalla","marca":"Honor","modelo":"Magic 7 Lite","cantidad":1,"claro":true}],"no_identificados":["texto incompleto"]}. ' +
                    'Reglas:\n' +
                    '- Si un ítem no tiene modelo claro (ej. solo marca "motorola" o texto ambiguo), pon claro:false y agrégalo a no_identificados.\n' +
                    '- Si no indica cantidad, usa 1.\n' +
                    '- Nunca inventes datos.',
            },
            { role: 'user', content: text },
        ], { temperature: 0.1 });
        const parsed = extractJson(res.content);
        if (!parsed)
            return ext;
        const { allItems, genericBrandTokens, vocabSet } = buildCatalogMatcher(tenant.id);
        const existingSkus = new Set(ext.orderLines.map((l) => l.sku));
        const refinedLines = [...ext.orderLines];
        const refinedMissing = [...ext.missingItems];
        const refinedMissingDetails = [...ext.missingDetails];
        const refinedDemand = [...ext.demand];
        const refinedUnidentified = [];
        for (const item of parsed.items ?? []) {
            const parts = [item.tipo || defaultCategory || ext.detectedCategory || '', item.marca || '', item.modelo || '']
                .map((s) => s.trim())
                .filter(Boolean);
            const phrase = parts.join(' ');
            if (!phrase)
                continue;
            if (item.claro === false || !item.modelo?.trim()) {
                if (!refinedUnidentified.includes(phrase))
                    refinedUnidentified.push(phrase);
                continue;
            }
            const qty = Math.max(1, Math.min(999, Math.round(Number(item.cantidad) || 1)));
            const m = matchPhraseToCatalog(allItems, phrase, genericBrandTokens, true, vocabSet);
            if (m.kind === 'matched') {
                if (m.item.stock !== null && m.item.stock <= 0) {
                    if (!refinedMissing.includes(`${m.item.nombre} (agotado)`)) {
                        refinedMissing.push(`${m.item.nombre} (agotado)`);
                        refinedDemand.push({ label: m.item.nombre, sku: m.item.sku, cantidad: qty, reason: 'agotado' });
                    }
                }
                else if (!existingSkus.has(m.item.sku)) {
                    existingSkus.add(m.item.sku);
                    const capped = m.item.stock !== null ? Math.min(qty, m.item.stock) : qty;
                    refinedLines.push({ sku: m.item.sku, cantidad: capped });
                }
            }
            else if (m.kind === 'missing') {
                const tk = tokenizeProductPhrase(phrase, true, vocabSet);
                const pretty = formatMissingLabel(tk.wordTokens, tk.modelTokens, allItems, m.label);
                if (tk.modelTokens.length > 0 && !refinedMissing.includes(pretty)) {
                    refinedMissing.push(pretty);
                    const alts = findCategoryAlternatives(tenant.id, allItems, tk.wordTokens, genericBrandTokens, existingSkus, 3);
                    refinedMissingDetails.push({ label: pretty, cantidad: qty, alternatives: alts });
                    refinedDemand.push({ label: pretty, cantidad: qty, reason: 'sin_modelo' });
                }
            }
        }
        for (const raw of parsed.no_identificados ?? []) {
            const clean = String(raw || '').trim();
            if (clean && !refinedUnidentified.includes(clean))
                refinedUnidentified.push(clean);
        }
        return {
            ...ext,
            orderLines: refinedLines,
            missingItems: refinedMissing,
            missingDetails: refinedMissingDetails,
            demand: refinedDemand,
            unidentifiedItems: refinedUnidentified.length > 0 ? refinedUnidentified : ext.unidentifiedItems,
        };
    }
    catch {
        return ext;
    }
}
function isAddToCartRequest(text) {
    const plain = normPlain(text);
    return /\b(agreg(?:a|u|o)\w*|anad\w*|sum(?:a|e|o)\w*|aument\w*|adicion\w*|inclu\w*|ponle|tambien\s+(?:quiero|dame|agreg\w*)|ademas)\b/i.test(plain);
}
const PRODUCT_CATEGORY_STEMS = new Set([
    'pantalla', 'bateria', 'carcasa', 'funda', 'case', 'cargador', 'cable',
    'audifono', 'auricular', 'mica', 'vidrio', 'templado', 'tempered', 'protector',
    'flex', 'pin', 'camara', 'tapa', 'parlante', 'tripode', 'microfono',
    'adaptador', 'powerbank',
]);
const KNOWN_BRAND_OR_SERIES = new Set([
    'samsung', 'apple', 'iphone', 'xiaomi', 'redmi', 'poco', 'honor', 'huawei',
    'motorola', 'moto', 'oppo', 'vivo', 'realme', 'zte', 'infinix', 'tecno',
    'nokia', 'lg', 'sony', 'google', 'pixel', 'note', 'magic', 'galaxy', 'tws',
]);
const STANDARD_MODEL_CODE_RE = /^(?:[amsgcy]\d{2}[a-z]?|\d{1,2}[ac]|r\d{2}|s\d{2}(?:fe|ultra)?)$/i;
const SPANISH_QTY_WORDS = {
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
    docena: 12,
};
const LEADING_PHRASE_FILLERS_RE = /^(?:(?:hola|buenas|buenos|dias|tardes|noches|buen|dia|dime|digame|disculpa|disculpe|amigo|amiga|joven|por|favor|porfa|xfa|ya|entonces|pues|mira|oye|una|consulta|pregunta|quisiera|quiero|necesito|deseo|busco|cotizar|cotizame|cotizacion|proforma|comprar|llevar|pedir|pasame|psame|pasa|dame|mandame|enviame|agrega|agregale|agregame|agregues|agregar|anade|suma|sumale|aumenta|aumentale|incluye|ponle|unelo|unir|tambien|ademas|falto|faltaron|falta|faltan|era|eran|rehaz|rehacer|rehaga|corrigiendo|corregir|si|tienes|tiene|tienen|tendras|tendran|hay|habra|venden|vende|vendes|manejan|cuanto|cuánto|cual|que|qué|es|son|esta|está|estan|cuesta|cuestan|vale|valen|sale|saldria|me|te|se|nos|le|lo|la|los|las|el|un|unos|unas|de|del|al|para|saber|ver|siguiente|siguientes)[,.:;!?¿¡]*\s+)+/i;
function extractQuantityAndPhrase(seg) {
    const cleanSeg = seg.trim();
    // A) Cantidad con unidad explícita: "5 unidades de...", "10 pzas...", "10 unbidades..."
    const unitM = cleanSeg.match(/\b(\d{1,3})\s*(?:un[ib]{0,2}d(?:ad(?:es)?|aes|des|\.)?|unds?\.?|pzas?\.?|piezas?|pares?)\b/i);
    if (unitM) {
        return {
            qty: Math.max(1, Math.min(999, Number(unitM[1]))),
            explicitQty: true,
            phrase: cleanSeg.replace(unitM[0], ' ').trim(),
        };
    }
    // B) Cantidad con multiplicador explícito: "5x ...", "x 5", "A15 x2"
    const xM = cleanSeg.match(/(?:\b(\d{1,3})\s*x\b|\bx\s*(\d{1,3})\b)/i);
    if (xM) {
        return {
            qty: Math.max(1, Math.min(999, Number(xM[1] || xM[2]))),
            explicitQty: true,
            phrase: cleanSeg.replace(xM[0], ' ').trim(),
        };
    }
    // B2) Cantidad al final de línea con separador ("A15 - 2", "A15: 2", "A15 (2)")
    const sepM = cleanSeg.match(/(?:\s+-\s*(\d{1,3})|\s*[:=]\s*(\d{1,3})|\(\s*(\d{1,3})\s*\))\s*$/);
    if (sepM) {
        return {
            qty: Math.max(1, Math.min(999, Number(sepM[1] || sepM[2] || sepM[3]))),
            explicitQty: true,
            phrase: cleanSeg.slice(0, sepM.index).trim(),
        };
    }
    // C) "5 de cada uno" / "5 de ambos" o "<verbo pedido> 5" al final
    const eachM = cleanSeg.match(/\b(\d{1,3})\s+(?:de\s+)?(?=(?:cada\s+un[oa]|ambos|ambas)\b)/i);
    if (eachM) {
        return {
            qty: Math.max(1, Math.min(999, Number(eachM[1]))),
            explicitQty: true,
            phrase: cleanSeg.replace(eachM[0], ' ').trim(),
        };
    }
    const trailingOrderM = cleanSeg.match(/\b(?:quiero|dame|pasame|psame|mandame|enviame|necesito|llevo|agrega)\s+(\d{1,3})\s*$/i);
    if (trailingOrderM) {
        return {
            qty: Math.max(1, Math.min(999, Number(trailingOrderM[1]))),
            explicitQty: true,
            phrase: cleanSeg.slice(0, trailingOrderM.index).trim(),
        };
    }
    // D) Cantidad al inicio antes del nombre del producto ("quiero 5 baterias...", "10 pantallas A15", "dos pantallas A15")
    const stripped = cleanSeg.replace(LEADING_PHRASE_FILLERS_RE, '').trim();
    const leadM = stripped.match(/^(\d{1,3})\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?([a-záéíóúüñ0-9].*)$/i);
    if (leadM) {
        return {
            qty: Math.max(1, Math.min(999, Number(leadM[1]))),
            explicitQty: true,
            phrase: leadM[2].trim(),
        };
    }
    const wordQtyM = stripped.match(/^(dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|docena)\s+(?:de\s+)?([a-záéíóúüñ0-9].*)$/i);
    if (wordQtyM) {
        return {
            qty: SPANISH_QTY_WORDS[wordQtyM[1].toLowerCase()] ?? 1,
            explicitQty: true,
            phrase: wordQtyM[2].trim(),
        };
    }
    // Por defecto: no consumir números de modelo al final (ej. "Call 5", "Pro 6", "iPhone 13")
    return { qty: 1, explicitQty: false, phrase: cleanSeg };
}
function extractOrderLinesFromText(tenant, text, analysis, opts) {
    const { allItems, genericBrandTokens, vocabSet } = buildCatalogMatcher(tenant.id);
    const orderLines = [];
    const ambiguousMatches = [];
    const ambiguousGroups = [];
    const missingItems = [];
    const missingDetails = [];
    const unidentifiedItems = [];
    const stockWarnings = [];
    const stockShortages = [];
    const demand = [];
    const pushMissing = (label, qty, reason, wordTokens = [], sku) => {
        const display = reason === 'agotado' ? `${label} (agotado)` : label;
        if (!missingItems.includes(display)) {
            missingItems.push(display);
            const exclude = new Set(orderLines.map((l) => l.sku));
            if (sku)
                exclude.add(sku);
            const alternatives = findCategoryAlternatives(tenant.id, allItems, wordTokens, genericBrandTokens, exclude, 3);
            missingDetails.push({ label: display, cantidad: qty, alternatives });
        }
        demand.push({ label, cantidad: qty, reason, sku });
    };
    const pushUnidentified = (rawLabel, qty) => {
        const clean = rawLabel.replace(/^[-*•·\s]+/, '').trim();
        if (!clean)
            return;
        const display = qty > 1 ? `${qty}x ${clean}` : clean;
        if (!unidentifiedItems.includes(display))
            unidentifiedItems.push(display);
    };
    const pushOrderLine = (item, qty) => {
        const cleanQty = Math.max(1, Math.min(999, Math.round(qty)));
        if (item.stock !== null && item.stock <= 0) {
            const tk = tokenizeProductPhrase(item.nombre, true, vocabSet);
            pushMissing(item.nombre, cleanQty, 'agotado', tk.wordTokens, item.sku);
            return;
        }
        let finalQty = cleanQty;
        if (item.stock !== null && cleanQty > item.stock) {
            finalQty = item.stock;
            const warn = `${describeCatalogItem(item)}: pediste ${cleanQty}, tenemos ${item.stock} en stock (te cotizo ${item.stock})`;
            if (!stockWarnings.includes(warn))
                stockWarnings.push(warn);
            const tk = tokenizeProductPhrase(item.nombre, true, vocabSet);
            const exclude = new Set([item.sku, ...orderLines.map((l) => l.sku)]);
            const alternatives = findCategoryAlternatives(tenant.id, allItems, tk.wordTokens, genericBrandTokens, exclude, 3);
            stockShortages.push({ item, requested: cleanQty, available: item.stock, alternatives });
            demand.push({
                label: item.nombre,
                sku: item.sku,
                cantidad: cleanQty - item.stock,
                reason: 'stock_insuficiente',
            });
        }
        const existing = orderLines.find((l) => l.sku === item.sku);
        if (existing)
            existing.cantidad = finalQty;
        else
            orderLines.push({ sku: item.sku, cantidad: finalQty });
    };
    const pushAmbiguous = (phrase, qty, items) => {
        const withStock = items.filter((it) => it.stock === null || it.stock > 0);
        const chosen = withStock.length > 0 ? withStock : items;
        if (chosen.length === 1) {
            pushOrderLine(chosen[0], qty);
            return;
        }
        ambiguousGroups.push({ phrase, cantidad: qty, options: chosen });
        for (const item of chosen) {
            if (!ambiguousMatches.some((a) => a.sku === item.sku))
                ambiguousMatches.push(item);
        }
    };
    // 1) Segmentar por saltos de línea, viñetas, ",", ";", "+", ":" o " y "
    const segments = text
        .split(/\r?\n+/)
        .map((line) => line.replace(/^\s*(?:[-*•·]+|\d+[.)])\s*/, '').trim())
        .flatMap((line) => line.split(/\s*(?:;|\+|,(?!\d)|(?<!\d):(?=\s)|\by\b)\s*/i))
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
    const previousTypes = opts?.defaultCategory ? [opts.defaultCategory] : [];
    let activeCategory = opts?.defaultCategory;
    let sawAnyCategory = Boolean(opts?.defaultCategory);
    let bareModelCount = 0;
    let hadExplicitQuantitiesInSegments = false;
    for (const seg of segments) {
        const { qty, explicitQty, phrase: segForMatch } = extractQuantityAndPhrase(seg);
        if (explicitQty)
            hadExplicitQuantitiesInSegments = true;
        const { modelTokens, wordTokens } = tokenizeProductPhrase(segForMatch, true, vocabSet);
        if (modelTokens.length === 0 && wordTokens.length === 0)
            continue;
        const catTokens = wordTokens.filter((w) => PRODUCT_CATEGORY_STEMS.has(w));
        if (catTokens.length > 0) {
            activeCategory = catTokens[0];
            sawAnyCategory = true;
        }
        // Encabezado de lista ("pantallas de", "pantallas:", "baterías para:")
        if (modelTokens.length === 0 &&
            catTokens.length > 0 &&
            catTokens.length === wordTokens.length &&
            (segments.length >= 2 || /(?::|\b(?:de|para|siguientes?)\s*)$/i.test(seg))) {
            for (const ct of catTokens) {
                if (!previousTypes.includes(ct))
                    previousTypes.push(ct);
            }
            continue;
        }
        const hasBrandOrSeries = wordTokens.some((w) => KNOWN_BRAND_OR_SERIES.has(w));
        if (segments.length >= 2 && !sawAnyCategory && catTokens.length === 0 && (modelTokens.length > 0 || hasBrandOrSeries)) {
            bareModelCount++;
            pushUnidentified(segForMatch, qty);
            continue;
        }
        for (const ct of catTokens) {
            if (!previousTypes.includes(ct))
                previousTypes.push(ct);
        }
        const isEachRef = /\b(cada\s+uno|cada\s+una|ambos|ambas)\b/i.test(normPlain(seg));
        if (isEachRef && modelTokens.length > 0 && previousTypes.length > 0) {
            for (const prevType of previousTypes) {
                const subPhrase = `${prevType} ${modelTokens.join(' ')}`;
                const m = matchPhraseToCatalog(allItems, subPhrase, genericBrandTokens, true, vocabSet);
                if (m.kind === 'matched') {
                    pushOrderLine(m.item, qty);
                }
                else if (m.kind === 'ambiguous') {
                    pushAmbiguous(subPhrase, qty, m.items);
                }
                else if (m.kind === 'missing') {
                    const pretty = formatMissingLabel([prevType], modelTokens, allItems, subPhrase);
                    pushMissing(pretty, qty, 'sin_modelo', [prevType]);
                }
            }
            continue;
        }
        const effectiveSeg = catTokens.length === 0 && activeCategory ? `${activeCategory} ${segForMatch}` : segForMatch;
        const effTk = catTokens.length === 0 && activeCategory
            ? tokenizeProductPhrase(effectiveSeg, true, vocabSet)
            : { modelTokens, wordTokens };
        const match = matchPhraseToCatalog(allItems, effectiveSeg, genericBrandTokens, true, vocabSet);
        if (match.kind === 'matched') {
            pushOrderLine(match.item, qty);
        }
        else if (match.kind === 'ambiguous') {
            pushAmbiguous(segForMatch.trim(), qty, match.items);
        }
        else if (match.kind === 'missing') {
            const hasBrandOrSeries = effTk.wordTokens.some((w) => KNOWN_BRAND_OR_SERIES.has(w));
            if (!sawAnyCategory && catTokens.length === 0 && (effTk.modelTokens.length > 0 || hasBrandOrSeries)) {
                bareModelCount++;
                pushUnidentified(segForMatch, qty);
                continue;
            }
            const isClearMissingModel = effTk.modelTokens.length > 0 &&
                (sawAnyCategory || catTokens.length > 0 || hasBrandOrSeries) &&
                (hasBrandOrSeries ||
                    effTk.modelTokens.some((m) => STANDARD_MODEL_CODE_RE.test(m)) ||
                    effTk.wordTokens.some((w) => vocabSet.has(w) && !PRODUCT_CATEGORY_STEMS.has(w)));
            if (isClearMissingModel) {
                const pretty = formatMissingLabel(effTk.wordTokens, effTk.modelTokens, allItems, match.label);
                pushMissing(pretty, qty, 'sin_modelo', effTk.wordTokens);
            }
            else {
                pushUnidentified(segForMatch, qty);
            }
        }
    }
    // 2) Complementar con requested_items extraídos por la IA (ej. cantidades escritas en letras) si aún no hay líneas
    if (!hadExplicitQuantitiesInSegments && orderLines.length === 0 && ambiguousGroups.length === 0 && analysis?.requested_items?.length) {
        for (const req of analysis.requested_items) {
            const m = matchPhraseToCatalog(allItems, req.producto, genericBrandTokens, true, vocabSet);
            if (m.kind === 'matched')
                pushOrderLine(m.item, req.cantidad);
            else if (m.kind === 'missing') {
                const tk = tokenizeProductPhrase(req.producto, true, vocabSet);
                if (tk.modelTokens.length > 0) {
                    pushMissing(formatMissingLabel(tk.wordTokens, tk.modelTokens, allItems, m.label), req.cantidad, 'sin_modelo', tk.wordTokens);
                }
                else {
                    pushUnidentified(req.producto, req.cantidad);
                }
            }
            else if (m.kind === 'ambiguous') {
                pushAmbiguous(req.producto, req.cantidad, m.items);
            }
        }
    }
    // 3) Fallback si el cliente escribió un solo producto sin separadores ni dígitos claros
    if (orderLines.length === 0 && ambiguousMatches.length === 0 && missingItems.length === 0 && unidentifiedItems.length === 0) {
        const { qty: fallbackQty } = extractQuantityAndPhrase(text);
        const terms = analysis?.search_terms.length ? analysis.search_terms : [text];
        for (const term of terms) {
            const m = matchPhraseToCatalog(allItems, term, genericBrandTokens, true, vocabSet);
            if (m.kind === 'matched') {
                const cantidad = analysis?.quantities?.[term] ?? analysis?.quantities?.[m.item.sku] ?? fallbackQty;
                pushOrderLine(m.item, cantidad);
            }
            else if (m.kind === 'ambiguous') {
                pushAmbiguous(term, fallbackQty, m.items);
            }
            else if (m.kind === 'missing') {
                const tk = tokenizeProductPhrase(term, true, vocabSet);
                if (tk.modelTokens.length > 0) {
                    pushMissing(formatMissingLabel(tk.wordTokens, tk.modelTokens, allItems, m.label), fallbackQty, 'sin_modelo', tk.wordTokens);
                }
                else {
                    pushUnidentified(term, fallbackQty);
                }
            }
        }
    }
    const needsCategoryForList = !sawAnyCategory && bareModelCount >= 2 && orderLines.length === 0;
    return {
        orderLines,
        ambiguousMatches,
        ambiguousGroups,
        missingItems,
        missingDetails,
        unidentifiedItems,
        stockWarnings,
        stockShortages,
        demand,
        detectedCategory: activeCategory,
        needsCategoryForList,
    };
}
function formatMissingAndAlternativesFacts(tenant, missingDetails, missingItems) {
    const symbol = tenant.currency_symbol || 'S/';
    if (missingDetails && missingDetails.length > 0) {
        return missingDetails
            .map((md) => {
            const altTxt = md.alternatives.length > 0
                ? ` (alternativas disponibles en tienda: ${md.alternatives
                    .map((it) => `${describeCatalogItem(it)} a ${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)}`)
                    .join(', ')})`
                : '';
            return `- No disponible por ahora: ${md.label}${altTxt}`;
        })
            .join('\n');
    }
    if (missingItems && missingItems.length > 0) {
        return `- No disponible por ahora: ${missingItems.join(', ')}`;
    }
    return '';
}
function formatStockShortagesFacts(tenant, stockShortages, stockNotes) {
    const symbol = tenant.currency_symbol || 'S/';
    if (stockShortages && stockShortages.length > 0) {
        return stockShortages
            .map((s) => {
            const altTxt = s.alternatives.length > 0
                ? ` (otras opciones similares con stock: ${s.alternatives
                    .map((it) => `${describeCatalogItem(it)} a ${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)} (stock: ${it.stock})`)
                    .join(', ')})`
                : '';
            return `- Tope de stock en ${describeCatalogItem(s.item)}: pidió ${s.requested}, solo tenemos ${s.available} en stock y se cotizan ${s.available}${altTxt}`;
        })
            .join('\n');
    }
    if (stockNotes && stockNotes.length > 0) {
        return stockNotes.map((n) => `- ${n}`).join('\n');
    }
    return '';
}
async function emitProformaFromLines(tenant, conversation, customer, orderLines, rawText, extra) {
    const existingCart = getCartDraft(conversation.id);
    const missingItems = extra?.missingItems ?? existingCart?.missingItems ?? [];
    const unidentifiedItems = extra?.unidentifiedItems ?? existingCart?.unidentifiedItems ?? [];
    const stockNotes = extra?.stockNotes ?? existingCart?.stockNotes ?? [];
    const wantsRuc = Boolean(rawText && /\b(ruc|factura)\b/i.test(rawText)) || Boolean(existingCart?.requireRuc);
    const delivery = extractDeliveryDetails(rawText ?? '');
    const deliveryRequested = delivery.wantsDelivery || Boolean(existingCart?.deliveryRequested);
    const effectiveDeliveryAddress = delivery.place ||
        (delivery.isPickup ? 'Recojo en tienda' : undefined) ||
        extra?.deliveryAddress ||
        existingCart?.deliveryAddress ||
        (deliveryRequested ? customer.address ?? undefined : undefined);
    const hasFullName = hasValidFullName(customer.name, customer.wa_id);
    const hasDni = hasValidDni(customer.dni_ruc);
    const hasRuc = !wantsRuc || hasValidRuc(customer.ruc, customer.dni_ruc);
    const needsDeliveryPlace = deliveryRequested && !effectiveDeliveryAddress;
    // Seguridad: si se llama desde confirmación (fromConfirmation=true) pero faltan datos
    // del cliente (DNI obligatorio), NO crear proforma; devolver mensaje pidiendo datos.
    if (extra?.fromConfirmation && !hasDni) {
        const missing = [];
        if (!hasFullName)
            missing.push('*Nombre y Apellido*');
        if (!hasDni)
            missing.push('*DNI* (8 dígitos)');
        if (!hasRuc)
            missing.push('*RUC* (11 dígitos)');
        const deliveryAsk = deliveryRequested ? ' y el *lugar o dirección de envío*' : '';
        return `¡Perfecto! Para generar tu proforma PDF necesito: ${missing.join(', ')}${deliveryAsk}.`;
    }
    const symbol = tenant.currency_symbol || 'S/';
    const hasWholesale = allowsSales(tenant) && hasWholesaleTierConfigured(tenant);
    const wholesaleEval = hasWholesale ? evaluateWholesaleEligibility(tenant, orderLines) : null;
    const targetTier = wholesaleEval?.qualifies ? 'mayoreo' : 'minoreo';
    const knownTier = getCustomerPricingTier(conversation.id);
    const pricingNotice = hasWholesale
        ? wholesaleEval?.qualifies
            ? `\nTarifa aplicada: *Precio de importador / mayoreo* (${wholesaleEval.qualifyingModels} modelos con ${wholesaleEval.minUnitsPerModel}+ unid. c/u).`
            : `\nTarifa aplicada: *Precio de venta (Técnico / Punto de venta)*${knownTier === 'importador'
                ? ` (para Precio de importador se requieren al menos ${wholesaleEval.minModels} modelos con ${wholesaleEval.minUnitsPerModel}+ unid. c/u)`
                : ''}.`
        : '';
    const draftLines = [];
    for (const l of orderLines) {
        const item = getCatalogItem(tenant.id, l.sku) ?? searchCatalog(tenant.id, l.sku, { limit: 1 })[0];
        const price = item ? pickLineUnitPrice(tenant, item, targetTier) : null;
        if (item && price) {
            draftLines.push({ sku: item.sku, nombre: describeCatalogItem(item), cantidad: l.cantidad, precio: price.value, stock: item.stock });
        }
        else {
            const fromExisting = existingCart?.lines.find((e) => e.sku === l.sku);
            if (fromExisting)
                draftLines.push(fromExisting);
        }
    }
    const draftEval = computeDraftTotalsWithDiscounts(tenant, draftLines);
    const totalDraft = draftEval.finalTotal;
    const totalFormatted = totalDraft.toFixed(2);
    const draftDiscountLine = draftEval.discountAmount > 0
        ? `\nSubtotal: ${symbol} ${draftEval.grossSubtotal.toFixed(2)}\nDescuento (${draftEval.appliedLabels.join(', ')}): *- ${symbol} ${draftEval.discountAmount.toFixed(2)}*`
        : '';
    const { allItems } = buildCatalogMatcher(tenant.id);
    const crossSell = formatCrossSellLine(tenant, allItems, draftLines.map((l) => l.sku));
    if (!extra?.fromConfirmation && !extra?.bypassOpenProformaCheck && !existingCart?.mergeIntoProformaId) {
        const openProforma = resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id);
        if (openProforma && draftLines.length > 0) {
            const openIntent = detectOpenProformaOrderIntent(rawText ?? '', openProforma, Boolean(getPendingProformaAddition(conversation.id)));
            if (openIntent === 'merge') {
                const isReplacement = /\b(cambia\w*|corrig\w*|en\s+vez\s+de|mejor\s+(?:que\s+sean|solo)|deja\s+solo)\b/i.test(normPlain(rawText ?? ''));
                return executeProformaMerge(tenant, conversation, customer, openProforma, draftLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), {
                    isReplacement,
                    missingItems,
                    unidentifiedItems,
                    stockNotes,
                    deliveryAddress: effectiveDeliveryAddress ?? openProforma.deliveryAddress ?? null,
                });
            }
            if (openIntent === 'ask_choice') {
                return promptMergeOrSeparateProformaChoice(tenant, conversation, openProforma, draftLines, {
                    missingItems,
                    stockNotes,
                    deliveryAddress: effectiveDeliveryAddress ?? openProforma.deliveryAddress ?? null,
                });
            }
        }
    }
    const isFirstProposal = !extra?.fromConfirmation && (!hasFullName || !hasDni || !hasRuc);
    if (isFirstProposal) {
        if (draftLines.length > 0 || unidentifiedItems.length > 0) {
            const newCart = {
                lines: draftLines,
                missingItems: missingItems.length > 0 ? missingItems : undefined,
                unidentifiedItems: unidentifiedItems.length > 0 ? unidentifiedItems : undefined,
                stockNotes: stockNotes.length > 0 ? stockNotes : undefined,
                stage: 'awaiting_confirmation',
                awaitingCustomerData: false,
                requireRuc: wantsRuc,
                deliveryRequested,
                deliveryAddress: effectiveDeliveryAddress,
                updatedAt: new Date().toISOString(),
                followUpCount: 0,
            };
            setCartDraft(conversation.id, newCart);
            scheduleConfirmationFollowUps(tenant, conversation.id, customer, draftLines, totalFormatted, symbol, missingItems, unidentifiedItems);
        }
        const detailLines = draftLines
            .map((l) => `• ${l.cantidad}x ${l.nombre} (${symbol} ${l.precio.toFixed(2)} c/u${l.stock !== null && l.stock !== undefined ? `, stock: ${l.stock}` : ''}) = *${symbol} ${(l.cantidad * l.precio).toFixed(2)}*`)
            .join('\n');
        const missingLine = missingItems.length > 0
            ? `\nPor ahora no tenemos *${missingItems.join(', ')}*; ya dejé registrada tu solicitud para que nuestro equipo evalúe conseguirlo.`
            : '';
        const unidentifiedLine = unidentifiedItems.length > 0
            ? `\nNo logré identificar con seguridad: *${unidentifiedItems.join(', ')}*.`
            : '';
        const altItems = extra?.missingDetails?.flatMap((m) => m.alternatives) ?? [];
        const altLine = altItems.length > 0
            ? `\nComo alternativa disponible tenemos: ${altItems
                .slice(0, 3)
                .map((it) => `${describeCatalogItem(it)} (${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)}, stock: ${it.stock ?? 'disp.'})`)
                .join(', ')}.`
            : '';
        const stockLine = stockNotes.length > 0 ? `\n${stockNotes.join(' ')}.` : '';
        const needsCheck = unidentifiedItems.length > 0 || (missingItems.length > 0 && draftLines.length + missingItems.length >= 2);
        const closingAsk = needsCheck
            ? `¿Está todo correcto? Si algún modelo o marca no lo identifiqué bien, vuélvemelo a enviar indicando *marca, modelo y cantidad* para actualizar tu cotización (o dime *Conforme* para continuar).`
            : `¿Conforme con este pedido para continuar, o deseas ajustar algo?`;
        const fallbackReply = `Claro, te detallo lo que tenemos disponible:\n${detailLines}${draftDiscountLine}\n` +
            `*Total: ${symbol} ${totalFormatted}*${pricingNotice}${stockLine}${missingLine}${unidentifiedLine}${altLine}${crossSell}\n` +
            closingAsk;
        const facts = [
            'DATOS EXACTOS:',
            ...draftLines.map((l) => `- ${l.cantidad}x ${l.nombre}: ${symbol} ${l.precio.toFixed(2)} c/u (subtotal ${symbol} ${(l.cantidad * l.precio).toFixed(2)}${l.stock !== null && l.stock !== undefined ? `, stock disponible: ${l.stock}` : ''})`),
            draftEval.discountAmount > 0
                ? `- Subtotal bruto: ${symbol} ${draftEval.grossSubtotal.toFixed(2)} | Descuento por volumen (${draftEval.appliedLabels.join(', ')}): - ${symbol} ${draftEval.discountAmount.toFixed(2)}`
                : '',
            `- Total: ${symbol} ${totalFormatted}`,
            pricingNotice ? `- ${pricingNotice.trim().replace(/\*/g, '')}` : '',
            formatStockShortagesFacts(tenant, extra?.stockShortages, stockNotes),
            formatMissingAndAlternativesFacts(tenant, extra?.missingDetails, missingItems),
            unidentifiedItems.length > 0 ? `- No logrados identificar con seguridad: ${unidentifiedItems.join(', ')}` : '',
            crossSell ? `- Sugerencia adicional compatible: ${crossSell.trim()}` : '',
            '',
            needsCheck
                ? 'ACCIÓN DE CIERRE: Pregunta "¿Está todo correcto?" e indica que si algún modelo o marca faltó o no se identificó bien, puede volver a enviarlo con marca, modelo y cantidad para actualizar la cotización, o decir "conforme" para generar la proforma.'
                : 'ACCIÓN DE CIERRE: Pregunta de forma amable "¿Conforme?" para confirmar el detalle antes de pedir sus datos (no pidas DNI todavía).',
        ]
            .filter(Boolean)
            .join('\n');
        return composeConversationalSalesReply(tenant, conversation.id, rawText ?? '', facts, fallbackReply, [totalFormatted]);
    }
    if (!hasFullName || !hasDni || !hasRuc || needsDeliveryPlace) {
        if (draftLines.length > 0) {
            setCartDraft(conversation.id, {
                lines: draftLines,
                missingItems: missingItems.length > 0 ? missingItems : undefined,
                unidentifiedItems: unidentifiedItems.length > 0 ? unidentifiedItems : undefined,
                stockNotes: stockNotes.length > 0 ? stockNotes : undefined,
                stage: 'awaiting_customer_data',
                awaitingCustomerData: true,
                requireRuc: wantsRuc,
                deliveryRequested,
                deliveryAddress: effectiveDeliveryAddress,
                updatedAt: new Date().toISOString(),
            });
        }
        if (hasFullName && hasDni && hasRuc && needsDeliveryPlace) {
            const fallbackPlace = 'Perfecto. ¿A qué lugar o dirección te enviamos el delivery para registrarlo en tu proforma?';
            return composeConversationalSalesReply(tenant, conversation.id, rawText ?? '', 'DATOS EXACTOS:\n- El cliente ya dio su nombre y DNI y pidió delivery, pero falta indicar el lugar o dirección de entrega.\nACCIÓN DE CIERRE: Pregunta a qué lugar o dirección enviamos el pedido.', fallbackPlace);
        }
        const missing = [];
        if (!hasFullName)
            missing.push('*Nombre y Apellido*');
        if (!hasDni)
            missing.push('*DNI* (8 dígitos)');
        if (!hasRuc)
            missing.push('*RUC* (11 dígitos)');
        const deliveryAsk = deliveryRequested
            ? ' y el *lugar o dirección de envío*'
            : ' (y si es delivery, indícanos el lugar de envío)';
        const fallbackAsk = `Perfecto. Para emitir tu proforma oficial por *${symbol} ${totalFormatted}*, indícame tu ${missing.join(', ')}${!wantsRuc ? ', tu RUC (opcional si deseas factura)' : ''}${deliveryAsk}.`;
        const facts = [
            'DATOS EXACTOS:',
            `- Total confirmado: ${symbol} ${totalFormatted}`,
            `- Datos faltantes por pedir: ${missing.join(', ')}${!wantsRuc ? ', RUC (opcional)' : ''}${deliveryRequested ? ', lugar o dirección de delivery' : ', y preguntar si será recojo en tienda o delivery (lugar de envío)'}`,
            '',
            `ACCIÓN DE CIERRE: Pide ${missing.join(', ')}, menciona que el RUC es opcional si requiere factura, y pregunta si es recojo en tienda o delivery (pidiendo el lugar/dirección de envío si es delivery).`,
        ].join('\n');
        return composeConversationalSalesReply(tenant, conversation.id, rawText ?? '', facts, fallbackAsk, [totalFormatted]);
    }
    if (existingCart?.mergeIntoProformaId) {
        updateProformaStatus(tenant.id, existingCart.mergeIntoProformaId, 'RECHAZADA');
    }
    const result = await createProformaForOrder(tenant, conversation, customer, orderLines, {
        send: false,
        notify: true,
        deliveryAddress: effectiveDeliveryAddress ?? null,
    });
    if (result.ok && result.proforma) {
        setCartDraft(conversation.id, null);
        cancelConfirmationFollowUps(conversation.id);
        const hadUnresolved = missingItems.length > 0 || unidentifiedItems.length > 0;
        setLastProformaSnapshot(conversation.id, {
            proformaId: result.proforma.id,
            numero: result.proforma.numero,
            lines: draftLines,
            deliveryAddress: result.proforma.delivery_address,
            hadMissingOrUnidentified: hadUnresolved,
            updatedAt: new Date().toISOString(),
        });
        queueProformaPdfAfterReply(conversation.id, result.proforma);
        const proforma = result.proforma;
        const itemsLine = proforma.items.map((i) => `${i.cantidad}x ${i.nombre}`).join(', ');
        const proformaTotal = proforma.total.toFixed(2);
        const profDisc = Number(proforma.discount ?? 0);
        const profDiscLine = profDisc > 0
            ? `\nSubtotal: ${symbol} ${proforma.subtotal.toFixed(2)}\nDescuento (${proforma.discount_label || 'Volumen'}): *- ${symbol} ${profDisc.toFixed(2)}*`
            : '';
        const cuentas = tenant.business_profile?.cuentas_pago ?? [];
        const cuentasLine = `\nMedios de pago (Yape/Plin, Transferencia Bancaria o Interbancaria):\n${formatPaymentAccountsBlock(cuentas)}`;
        return (`Proforma *${proforma.numero}* generada.\n` +
            `${itemsLine}${profDiscLine}\n` +
            `*Total: ${symbol} ${proformaTotal}*${pricingNotice}${cuentasLine}\n\n` +
            `Aquí tienes adjunta tu proforma en PDF. Para confirmar el despacho de tu pedido, realiza el pago y envíanos la foto de tu voucher por este chat.`);
    }
    if (result.reason === 'SIN_STOCK' && result.stockIssues) {
        return `Atención: ${result.stockIssues.map((s) => `${s.sku} tiene ${s.disponible ?? 0} disponibles`).join(', ')}. ¿Te ajusto la cantidad para cerrar tu pedido?`;
    }
    return 'No logré preparar la cotización con esos productos. ¿Me confirmas los nombres y cantidades?';
}
async function promptAmbiguousVariants(tenant, conversation, text, ext, preConfirmedLines = [], mergeIntoProformaId) {
    const symbol = tenant.currency_symbol || 'S/';
    const pendingDisambiguation = ext.ambiguousGroups.map((g) => ({
        phrase: g.phrase,
        cantidad: g.cantidad,
        options: g.options.slice(0, 6).map((it) => ({
            sku: it.sku,
            nombre: describeCatalogItem(it),
            precio: pickSellingPrice(tenant.id, it)?.value ?? 0,
            stock: it.stock,
        })),
    }));
    setCartDraft(conversation.id, {
        lines: preConfirmedLines,
        missingItems: ext.missingItems.length > 0 ? ext.missingItems : undefined,
        stockNotes: ext.stockWarnings.length > 0 ? ext.stockWarnings : undefined,
        mergeIntoProformaId,
        stage: 'awaiting_variant',
        pendingDisambiguation,
        updatedAt: new Date().toISOString(),
    });
    const firstGroup = pendingDisambiguation[0];
    const optLines = firstGroup.options
        .map((o) => `• ${o.nombre} — *${symbol} ${o.precio.toFixed(2)}*${o.stock === null ? '' : ` (stock: ${o.stock})`}`)
        .join('\n');
    const preLine = preConfirmedLines.length > 0
        ? `Ya anoté ${preConfirmedLines.map((l) => `${l.cantidad}x ${l.nombre}`).join(', ')}. `
        : '';
    const fallback = `${preLine}Para *${firstGroup.phrase}* (${firstGroup.cantidad} unid.) tenemos estas opciones:\n${optLines}\n¿Cuál versión prefieres para sumarla a tu pedido?`;
    const facts = [
        'DATOS EXACTOS:',
        preConfirmedLines.length > 0 ? `- Ya incluidos: ${preConfirmedLines.map((l) => `${l.cantidad}x ${l.nombre}`).join(', ')}` : '',
        `- Opciones disponibles para "${firstGroup.phrase}" (${firstGroup.cantidad} unid.):`,
        ...firstGroup.options.map((o) => `  * ${o.nombre}: ${symbol} ${o.precio.toFixed(2)}${o.stock === null ? '' : `, stock ${o.stock}`}`),
        '',
        'ACCIÓN DE CIERRE: Pregunta cuál de esas opciones prefiere para continuar con su pedido.',
    ]
        .filter(Boolean)
        .join('\n');
    return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback);
}
async function tryResolvePendingVariant(tenant, conversation, customer, text, activeCart) {
    const groups = activeCart.pendingDisambiguation ?? [];
    if (groups.length === 0)
        return null;
    const current = groups[0];
    const qtyM = text.match(/\b(\d{1,3})\b/);
    const chosenQty = qtyM ? Math.max(1, Math.min(999, Number(qtyM[1]))) : current.cantidad;
    const plainText = normPlain(text);
    let picked = current.options.find((opt) => {
        const skuLower = opt.sku.toLowerCase();
        if (plainText.includes(skuLower))
            return true;
        const priceInt = String(Math.round(opt.precio));
        if (new RegExp(`\\b${priceInt}\\b`).test(plainText))
            return true;
        return false;
    });
    if (!picked) {
        const { wordTokens, modelTokens } = tokenizeProductPhrase(text, true);
        const queryTokens = [...wordTokens, ...modelTokens];
        let bestScore = 0;
        let tied = false;
        for (const opt of current.options) {
            const optTokens = normPlain(opt.nombre)
                .replace(/[^a-z0-9]+/g, ' ')
                .split(/\s+/)
                .filter((t) => t.length >= 2)
                .map(stemSpanishToken);
            const score = queryTokens.filter((qt) => optTokens.includes(qt)).length;
            if (score > bestScore) {
                bestScore = score;
                picked = opt;
                tied = false;
            }
            else if (score > 0 && score === bestScore) {
                tied = true;
            }
        }
        if (tied || bestScore === 0)
            picked = undefined;
    }
    if (!picked) {
        const symbol = tenant.currency_symbol || 'S/';
        const opts = current.options.map((o) => `• ${o.nombre} — *${symbol} ${o.precio.toFixed(2)}*`).join('\n');
        return `Indícame por favor cuál opción prefieres:\n${opts}`;
    }
    const item = getCatalogItem(tenant.id, picked.sku) ?? searchCatalog(tenant.id, picked.sku, { limit: 1 })[0];
    const finalQty = item && item.stock !== null && chosenQty > item.stock ? item.stock : chosenQty;
    const stockNotes = [...(activeCart.stockNotes ?? [])];
    if (item && item.stock !== null && chosenQty > item.stock) {
        stockNotes.push(`${describeCatalogItem(item)}: pediste ${chosenQty}, tenemos ${item.stock} en stock (te cotizo ${item.stock})`);
        recordProductDemand(tenant, conversation, customer, [
            { label: item.nombre, sku: item.sku, cantidad: chosenQty - item.stock, reason: 'stock_insuficiente' },
        ]);
    }
    const mergedLines = [...activeCart.lines];
    const idx = mergedLines.findIndex((l) => l.sku === picked.sku);
    if (idx >= 0)
        mergedLines[idx] = { ...mergedLines[idx], cantidad: finalQty, precio: picked.precio };
    else
        mergedLines.push({ sku: picked.sku, nombre: picked.nombre, cantidad: finalQty, precio: picked.precio });
    const remaining = groups.slice(1);
    if (remaining.length > 0) {
        setCartDraft(conversation.id, {
            ...activeCart,
            lines: mergedLines,
            stockNotes: stockNotes.length > 0 ? stockNotes : undefined,
            pendingDisambiguation: remaining,
            stage: 'awaiting_variant',
            updatedAt: new Date().toISOString(),
        });
        const symbol = tenant.currency_symbol || 'S/';
        const nextGroup = remaining[0];
        const opts = nextGroup.options.map((o) => `• ${o.nombre} — *${symbol} ${o.precio.toFixed(2)}*`).join('\n');
        return `Anotado ${finalQty}x ${picked.nombre}. Ahora, para *${nextGroup.phrase}*, ¿cuál prefieres?\n${opts}`;
    }
    setCartDraft(conversation.id, {
        lines: mergedLines,
        missingItems: activeCart.missingItems,
        stockNotes: stockNotes.length > 0 ? stockNotes : undefined,
        stage: 'awaiting_confirmation',
        awaitingCustomerData: false,
        requireRuc: activeCart.requireRuc,
        updatedAt: new Date().toISOString(),
    });
    const symbol = tenant.currency_symbol || 'S/';
    const total = mergedLines.reduce((sum, l) => sum + l.cantidad * l.precio, 0);
    const totalFmt = total.toFixed(2);
    const detail = mergedLines
        .map((l) => `• ${l.cantidad}x ${l.nombre} (${symbol} ${l.precio.toFixed(2)} c/u) = *${symbol} ${(l.cantidad * l.precio).toFixed(2)}*`)
        .join('\n');
    const noteTxt = stockNotes.length > 0 ? `\n${stockNotes.join(' ')}.` : '';
    const fallback = `Perfecto, queda así:\n${detail}\n*Total: ${symbol} ${totalFmt}*${noteTxt}\n¿Conforme con tu pedido para continuar?`;
    const facts = [
        'DATOS EXACTOS:',
        ...mergedLines.map((l) => `- ${l.cantidad}x ${l.nombre}: ${symbol} ${l.precio.toFixed(2)} c/u`),
        `- Total: ${symbol} ${totalFmt}`,
        noteTxt ? noteTxt.trim() : '',
        '',
        'ACCIÓN DE CIERRE: Pregunta "¿Conforme?" para confirmar antes de pedir los datos.',
    ]
        .filter(Boolean)
        .join('\n');
    return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback, [totalFmt]);
}
async function handleQuoteCalculation(tenant, conversation, customer, text, analysis, preExtracted) {
    const defaultCat = getLastCategoryHint(conversation.id);
    let ext = preExtracted ??
        (await refineOrderExtractionWithAi(tenant, text, extractOrderLinesFromText(tenant, text, analysis, { defaultCategory: defaultCat }), defaultCat));
    ext = applyInquiredItemFallback(tenant, conversation.id, text, ext);
    if (ext.needsCategoryForList) {
        setPendingBareModels(conversation.id, { rawText: text, updatedAt: new Date().toISOString() });
        return 'Recibí tu lista de modelos. Para cotizarte exacto, ¿qué producto necesitas para esos equipos (por ejemplo: *pantallas*, *baterías*, *carcasas* o *vidrios templados*)?';
    }
    if (ext.detectedCategory)
        setLastCategoryHint(conversation.id, ext.detectedCategory);
    if (ext.demand.length > 0)
        recordProductDemand(tenant, conversation, customer, ext.demand);
    const symbol = tenant.currency_symbol || 'S/';
    const hasWholesale = allowsSales(tenant) && hasWholesaleTierConfigured(tenant);
    const wholesaleEval = hasWholesale ? evaluateWholesaleEligibility(tenant, ext.orderLines) : null;
    const targetTier = wholesaleEval?.qualifies ? 'mayoreo' : 'minoreo';
    const knownTier = getCustomerPricingTier(conversation.id);
    const pricingNotice = hasWholesale
        ? wholesaleEval?.qualifies
            ? `\nTarifa aplicada: *Precio de importador / mayoreo* (${wholesaleEval.qualifyingModels} modelos con ${wholesaleEval.minUnitsPerModel}+ unid. c/u).`
            : `\nTarifa aplicada: *Precio de venta (Técnico / Punto de venta)*${knownTier === 'importador'
                ? ` (para Precio de importador se requieren al menos ${wholesaleEval.minModels} modelos con ${wholesaleEval.minUnitsPerModel}+ unid. c/u)`
                : ''}.`
        : '';
    const cartLines = [];
    let total = 0;
    for (const line of ext.orderLines) {
        const item = getCatalogItem(tenant.id, line.sku) ?? searchCatalog(tenant.id, line.sku, { limit: 1 })[0];
        if (!item)
            continue;
        const price = pickLineUnitPrice(tenant, item, targetTier);
        if (!price)
            continue;
        const subtotal = Math.round(price.value * line.cantidad * 100) / 100;
        total += subtotal;
        cartLines.push({ sku: item.sku, nombre: describeCatalogItem(item), cantidad: line.cantidad, precio: price.value, stock: item.stock });
    }
    if (ext.ambiguousGroups.length > 0) {
        return promptAmbiguousVariants(tenant, conversation, text, ext, cartLines);
    }
    if (cartLines.length === 0 && ext.missingItems.length > 0) {
        const altItems = ext.missingDetails.flatMap((m) => m.alternatives).slice(0, 3);
        const altLine = altItems.length > 0
            ? ` Pero sí tenemos en stock: ${altItems
                .map((it) => `${describeCatalogItem(it)} (${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)})`)
                .join(', ')}.`
            : '';
        const fallback = `Por ahora no tenemos *${ext.missingItems.join(', ')}*; ya dejé registrada tu solicitud para que nuestro equipo evalúe conseguirlo.${altLine} ¿Te ayudo con alguna de esas opciones?`;
        const facts = [
            'DATOS EXACTOS:',
            formatMissingAndAlternativesFacts(tenant, ext.missingDetails, ext.missingItems),
            '',
            'ACCIÓN DE CIERRE: Avisa amablemente que no lo tenemos, menciona las alternativas disponibles si existen y ofrece ayuda.',
        ].join('\n');
        return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback);
    }
    if (cartLines.length === 0) {
        const results = searchCatalog(tenant.id, text, { limit: 6 });
        return ('Con gusto te hago la cuenta exacta. Indícame los productos y cantidades que necesitas.\n' +
            (results.length ? `Por ejemplo: "2 ${results[0].nombre}".` : ''));
    }
    const activeCartNow = getCartDraft(conversation.id);
    if (!activeCartNow) {
        const openProforma = resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id);
        if (openProforma && detectOpenProformaOrderIntent(text, openProforma) === 'ask_choice') {
            return promptMergeOrSeparateProformaChoice(tenant, conversation, openProforma, cartLines, {
                missingItems: ext.missingItems.length > 0 ? ext.missingItems : undefined,
                stockNotes: ext.stockWarnings.length > 0 ? ext.stockWarnings : undefined,
            });
        }
    }
    setCartDraft(conversation.id, {
        lines: cartLines,
        missingItems: ext.missingItems.length > 0 ? ext.missingItems : undefined,
        unidentifiedItems: ext.unidentifiedItems.length > 0 ? ext.unidentifiedItems : undefined,
        stockNotes: ext.stockWarnings.length > 0 ? ext.stockWarnings : undefined,
        stage: 'awaiting_confirmation',
        updatedAt: new Date().toISOString(),
    });
    const quoteEval = computeDraftTotalsWithDiscounts(tenant, cartLines);
    const totalFmt = quoteEval.finalTotal.toFixed(2);
    const quoteDiscLine = quoteEval.discountAmount > 0
        ? `\nSubtotal: ${symbol} ${quoteEval.grossSubtotal.toFixed(2)}\nDescuento (${quoteEval.appliedLabels.join(', ')}): *- ${symbol} ${quoteEval.discountAmount.toFixed(2)}*`
        : '';
    const detail = cartLines
        .map((l) => `• ${l.cantidad}x ${l.nombre} (${symbol} ${l.precio.toFixed(2)} c/u${l.stock !== null && l.stock !== undefined ? `, stock: ${l.stock}` : ''}) = *${symbol} ${(l.cantidad * l.precio).toFixed(2)}*`)
        .join('\n');
    const missingText = ext.missingItems.length
        ? `\nPor ahora no tenemos *${ext.missingItems.join(', ')}*; ya dejé registrada tu solicitud para que nuestro equipo evalúe conseguirlo.`
        : '';
    const unidText = ext.unidentifiedItems.length
        ? `\nNo logré identificar con seguridad: *${ext.unidentifiedItems.join(', ')}*.`
        : '';
    const altItems = ext.missingDetails.flatMap((m) => m.alternatives).slice(0, 3);
    const altText = altItems.length > 0
        ? `\nEn esa línea sí tenemos disponible: ${altItems
            .map((it) => `${describeCatalogItem(it)} (${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)})`)
            .join(', ')}.`
        : '';
    const warnText = ext.stockWarnings.length ? `\n${ext.stockWarnings.join(' ')}.` : '';
    const { allItems } = buildCatalogMatcher(tenant.id);
    const crossSell = formatCrossSellLine(tenant, allItems, cartLines.map((l) => l.sku));
    const needsCheck = ext.unidentifiedItems.length > 0 || (ext.missingItems.length > 0 && cartLines.length + ext.missingItems.length >= 2);
    const askLine = needsCheck
        ? `¿Está todo correcto? Si algún modelo o marca no lo identifiqué bien, vuélvemelo a enviar indicando *marca, modelo y cantidad* para actualizar tu cotización (o dime *Conforme* para generar la proforma).`
        : `¿Conforme para generar tu proforma oficial en PDF o deseas ajustar algo?`;
    const fallback = `Aquí tienes tu cotización:\n${detail}${quoteDiscLine}\n` +
        `*Total: ${symbol} ${totalFmt}*${pricingNotice}${warnText}${missingText}${unidText}${altText}${crossSell}\n` +
        askLine;
    const facts = [
        'DATOS EXACTOS:',
        ...cartLines.map((l) => `- ${l.cantidad}x ${l.nombre}: ${symbol} ${l.precio.toFixed(2)} c/u (subtotal ${symbol} ${(l.cantidad * l.precio).toFixed(2)})`),
        quoteEval.discountAmount > 0
            ? `- Subtotal bruto: ${symbol} ${quoteEval.grossSubtotal.toFixed(2)} | Descuento por volumen (${quoteEval.appliedLabels.join(', ')}): - ${symbol} ${quoteEval.discountAmount.toFixed(2)}`
            : '',
        `- Total: ${symbol} ${totalFmt}`,
        pricingNotice ? `- ${pricingNotice.trim().replace(/\*/g, '')}` : '',
        formatStockShortagesFacts(tenant, ext.stockShortages, ext.stockWarnings),
        formatMissingAndAlternativesFacts(tenant, ext.missingDetails, ext.missingItems),
        ext.unidentifiedItems.length > 0 ? `- No logrados identificar: ${ext.unidentifiedItems.join(', ')}` : '',
        crossSell ? `- Sugerencia adicional compatible: ${crossSell.trim()}` : '',
        '',
        needsCheck
            ? 'ACCIÓN DE CIERRE: Pregunta "¿Está todo correcto?" e invita a reenviar cualquier marca/modelo/cantidad que falte corregir, o decir "conforme".'
            : 'ACCIÓN DE CIERRE: Pregunta "¿Conforme?" para saber si desea continuar con la proforma o ajustar algo.',
    ]
        .filter(Boolean)
        .join('\n');
    return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback, [totalFmt]);
}
async function handlePedido(tenant, conversation, customer, text, analysis, preExtracted, bypassOpenProformaCheck = false) {
    const defaultCat = getLastCategoryHint(conversation.id);
    let ext = preExtracted ??
        (await refineOrderExtractionWithAi(tenant, text, extractOrderLinesFromText(tenant, text, analysis, { defaultCategory: defaultCat }), defaultCat));
    ext = applyInquiredItemFallback(tenant, conversation.id, text, ext);
    if (ext.needsCategoryForList) {
        setPendingBareModels(conversation.id, { rawText: text, updatedAt: new Date().toISOString() });
        return 'Recibí tu lista de modelos. Para cotizarte exacto, ¿qué producto necesitas para esos equipos (por ejemplo: *pantallas*, *baterías*, *carcasas* o *vidrios templados*)?';
    }
    if (ext.detectedCategory)
        setLastCategoryHint(conversation.id, ext.detectedCategory);
    if (ext.demand.length > 0)
        recordProductDemand(tenant, conversation, customer, ext.demand);
    const symbol = tenant.currency_symbol || 'S/';
    if (ext.ambiguousGroups.length > 0) {
        const preLines = [];
        for (const l of ext.orderLines) {
            const it = getCatalogItem(tenant.id, l.sku) ?? searchCatalog(tenant.id, l.sku, { limit: 1 })[0];
            const pr = it ? pickSellingPrice(tenant.id, it) : null;
            if (it && pr)
                preLines.push({ sku: it.sku, nombre: describeCatalogItem(it), cantidad: l.cantidad, precio: pr.value });
        }
        return promptAmbiguousVariants(tenant, conversation, text, ext, preLines);
    }
    if (ext.orderLines.length === 0 && (ext.missingItems.length > 0 || ext.unidentifiedItems.length > 0)) {
        const altItems = ext.missingDetails.flatMap((m) => m.alternatives).slice(0, 3);
        const altLine = altItems.length > 0
            ? ` Pero sí tenemos disponible: ${altItems
                .map((it) => `${describeCatalogItem(it)} (${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)})`)
                .join(', ')}.`
            : '';
        const missPart = ext.missingItems.length > 0 ? `Por ahora no tenemos *${ext.missingItems.join(', ')}*; ya dejé registrada tu solicitud.` : '';
        const unidPart = ext.unidentifiedItems.length > 0
            ? ` No logré identificar con seguridad: *${ext.unidentifiedItems.join(', ')}*. Por favor envíamelos indicando *marca, modelo y cantidad*.`
            : ' ¿Deseas cotizar alguno de esos modelos?';
        const fallback = `${missPart}${altLine}${unidPart}`.trim();
        const facts = [
            'DATOS EXACTOS:',
            formatMissingAndAlternativesFacts(tenant, ext.missingDetails, ext.missingItems),
            ext.unidentifiedItems.length > 0 ? `- No identificados: ${ext.unidentifiedItems.join(', ')}` : '',
            '',
            'ACCIÓN DE CIERRE: Informa qué modelos no tenemos, ofrece alternativas si hay y pide marca, modelo y cantidad si algo no se identificó.',
        ]
            .filter(Boolean)
            .join('\n');
        return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback);
    }
    if (ext.orderLines.length === 0) {
        const results = searchCatalog(tenant.id, text, { limit: 6 });
        return ('Con gusto te preparo tu proforma. Indícame el producto exacto y la cantidad.\n' +
            (results.length ? `Por ejemplo: "Quiero 2 ${results[0].nombre}".` : ''));
    }
    return emitProformaFromLines(tenant, conversation, customer, ext.orderLines, text, {
        missingItems: ext.missingItems,
        missingDetails: ext.missingDetails,
        unidentifiedItems: ext.unidentifiedItems,
        stockNotes: ext.stockWarnings,
        stockShortages: ext.stockShortages,
        bypassOpenProformaCheck,
    });
}
async function handleCartAddition(tenant, conversation, customer, text, activeCart) {
    cancelConfirmationFollowUps(conversation.id);
    // Si el carrito está en etapa de confirmación y el cliente está confirmando (no agregando ítems),
    // actualizar etapa a 'awaiting_customer_data' y pedir datos primero.
    const isConfirmingCart = (isAffirmativeReply(text) || EXPLICIT_PROFORMA_RE.test(text)) && !looksLikeNewProductRequest(text);
    if (activeCart.stage === 'awaiting_confirmation' && isConfirmingCart) {
        const hasDni = hasValidDni(customer.dni_ruc);
        if (!hasDni) {
            // Actualizar etapa del carrito para que la siguiente interacción emita la proforma
            const updatedCart = { ...activeCart, stage: 'awaiting_customer_data', awaitingCustomerData: true, updatedAt: new Date().toISOString() };
            setCartDraft(conversation.id, updatedCart);
            const hasFullName = hasValidFullName(customer.name, customer.wa_id);
            const wantsRuc = activeCart.requireRuc;
            const hasRuc = !wantsRuc || hasValidRuc(customer.ruc, customer.dni_ruc);
            const missing = [];
            if (!hasFullName)
                missing.push('*Nombre y Apellido*');
            missing.push('*DNI* (8 dígitos)');
            if (!hasRuc)
                missing.push('*RUC* (11 dígitos)');
            const deliveryAsk = activeCart.deliveryRequested ? ' y el *lugar o dirección de envío*' : '';
            return `¡Perfecto! Para generar tu proforma PDF necesito: ${missing.join(', ')}${deliveryAsk}.`;
        }
        // Si ya tiene DNI, continuar para emitir proforma
    }
    const defaultCat = getLastCategoryHint(conversation.id);
    const ext = await refineOrderExtractionWithAi(tenant, text, extractOrderLinesFromText(tenant, text, undefined, { defaultCategory: defaultCat }), defaultCat);
    if (ext.detectedCategory)
        setLastCategoryHint(conversation.id, ext.detectedCategory);
    if (ext.demand.length > 0)
        recordProductDemand(tenant, conversation, customer, ext.demand);
    const symbol = tenant.currency_symbol || 'S/';
    const mergedLines = [...activeCart.lines];
    let addedAny = false;
    const tempMergedOrder = [
        ...mergedLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })),
        ...ext.orderLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })),
    ];
    const mergedTier = allowsSales(tenant) && hasWholesaleTierConfigured(tenant) && evaluateWholesaleEligibility(tenant, tempMergedOrder).qualifies
        ? 'mayoreo'
        : 'minoreo';
    for (const newLine of ext.orderLines) {
        const item = getCatalogItem(tenant.id, newLine.sku) ?? searchCatalog(tenant.id, newLine.sku, { limit: 1 })[0];
        if (!item)
            continue;
        const price = pickLineUnitPrice(tenant, item, mergedTier);
        if (!price)
            continue;
        addedAny = true;
        const idx = mergedLines.findIndex((l) => l.sku === item.sku);
        const label = describeCatalogItem(item);
        if (idx >= 0) {
            mergedLines[idx] = { ...mergedLines[idx], nombre: label, cantidad: newLine.cantidad, precio: price.value, stock: item.stock };
        }
        else {
            mergedLines.push({ sku: item.sku, nombre: label, cantidad: newLine.cantidad, precio: price.value, stock: item.stock });
        }
    }
    if (ext.ambiguousGroups.length > 0) {
        return promptAmbiguousVariants(tenant, conversation, text, ext, mergedLines);
    }
    const mergedMissing = [...new Set([...(activeCart.missingItems ?? []), ...ext.missingItems])];
    const mergedUnidentified = addedAny ? ext.unidentifiedItems : [...new Set([...(activeCart.unidentifiedItems ?? []), ...ext.unidentifiedItems])];
    const mergedStock = [...new Set([...(activeCart.stockNotes ?? []), ...ext.stockWarnings])];
    // Si el cliente pidió explícitamente la proforma/PDF, se emite el documento
    // con el detalle merged (nunca solo texto) para que siempre se genere el PDF.
    const wantsProforma = EXPLICIT_PROFORMA_RE.test(text);
    const emitMerged = () => emitProformaFromLines(tenant, conversation, customer, mergedLines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), text, {
        missingItems: mergedMissing,
        unidentifiedItems: mergedUnidentified,
        stockNotes: mergedStock,
        fromConfirmation: true,
    });
    if (!addedAny && ext.missingItems.length === 0 && ext.unidentifiedItems.length === 0) {
        if (wantsProforma && mergedLines.length > 0)
            return emitMerged();
        const detail = mergedLines
            .map((l) => `• ${l.cantidad}x ${l.nombre} (${symbol} ${l.precio.toFixed(2)} c/u) = *${symbol} ${(l.cantidad * l.precio).toFixed(2)}*`)
            .join('\n');
        return `Tu cotización actual tiene:\n${detail}\nIndícame el producto exacto (marca, modelo y cantidad) que deseas agregar o corregir.`;
    }
    const nextStage = activeCart.awaitingCustomerData ? 'awaiting_customer_data' : 'awaiting_confirmation';
    setCartDraft(conversation.id, {
        lines: mergedLines,
        missingItems: mergedMissing.length > 0 ? mergedMissing : undefined,
        unidentifiedItems: mergedUnidentified.length > 0 ? mergedUnidentified : undefined,
        stockNotes: mergedStock.length > 0 ? mergedStock : undefined,
        stage: nextStage,
        awaitingCustomerData: activeCart.awaitingCustomerData,
        requireRuc: activeCart.requireRuc,
        deliveryRequested: activeCart.deliveryRequested,
        deliveryAddress: activeCart.deliveryAddress,
        updatedAt: new Date().toISOString(),
    });
    // No emitir proforma si el cliente no tiene DNI (requerido para ventas)
    const hasDni = hasValidDni(customer.dni_ruc);
    if (wantsProforma && mergedLines.length > 0) {
        if (!hasDni) {
            setCartDraft(conversation.id, {
                lines: mergedLines,
                missingItems: mergedMissing.length > 0 ? mergedMissing : undefined,
                unidentifiedItems: mergedUnidentified.length > 0 ? mergedUnidentified : undefined,
                stockNotes: mergedStock.length > 0 ? mergedStock : undefined,
                stage: 'awaiting_customer_data',
                awaitingCustomerData: true,
                requireRuc: activeCart.requireRuc,
                deliveryRequested: activeCart.deliveryRequested,
                deliveryAddress: activeCart.deliveryAddress,
                updatedAt: new Date().toISOString(),
            });
            const missing = [];
            const hasFullName = hasValidFullName(customer.name, customer.wa_id);
            const wantsRuc = activeCart.requireRuc;
            const hasRuc = !wantsRuc || hasValidRuc(customer.ruc, customer.dni_ruc);
            if (!hasFullName)
                missing.push('*Nombre y Apellido*');
            if (!hasDni)
                missing.push('*DNI* (8 dígitos)');
            if (!hasRuc)
                missing.push('*RUC* (11 dígitos)');
            const deliveryAsk = activeCart.deliveryRequested ? ' y el *lugar o dirección de envío*' : '';
            return `¡Perfecto! Para generar tu proforma PDF necesito: ${missing.join(', ')}${deliveryAsk}.`;
        }
        return emitMerged();
    }
    const cartEval = computeDraftTotalsWithDiscounts(tenant, mergedLines);
    const totalFmt = cartEval.finalTotal.toFixed(2);
    const cartDiscLine = cartEval.discountAmount > 0
        ? `\nSubtotal: ${symbol} ${cartEval.grossSubtotal.toFixed(2)}\nDescuento (${cartEval.appliedLabels.join(', ')}): *- ${symbol} ${cartEval.discountAmount.toFixed(2)}*`
        : '';
    const detail = mergedLines
        .map((l) => `• ${l.cantidad}x ${l.nombre} (${symbol} ${l.precio.toFixed(2)} c/u) = *${symbol} ${(l.cantidad * l.precio).toFixed(2)}*`)
        .join('\n');
    const missingText = mergedMissing.length
        ? `\nPor ahora no tenemos *${mergedMissing.join(', ')}*; ya dejé registrada tu solicitud para que nuestro equipo evalúe conseguirlo.`
        : '';
    const unidText = mergedUnidentified.length
        ? `\nAún no logro identificar con seguridad: *${mergedUnidentified.join(', ')}*.`
        : '';
    const stockText = mergedStock.length ? `\n${mergedStock.join(' ')}.` : '';
    const fallback = `Actualicé tu pedido:\n${detail}${cartDiscLine}\n*Total: ${symbol} ${totalFmt}*${stockText}${missingText}${unidText}\n¿Está todo correcto? Dime *conforme* para continuar o envíame cualquier otro modelo (marca, modelo y cantidad).`;
    const facts = [
        'DATOS EXACTOS:',
        ...mergedLines.map((l) => `- ${l.cantidad}x ${l.nombre}: ${symbol} ${l.precio.toFixed(2)} c/u`),
        cartEval.discountAmount > 0
            ? `- Subtotal bruto: ${symbol} ${cartEval.grossSubtotal.toFixed(2)} | Descuento por volumen (${cartEval.appliedLabels.join(', ')}): - ${symbol} ${cartEval.discountAmount.toFixed(2)}`
            : '',
        `- Total: ${symbol} ${totalFmt}`,
        mergedStock.length > 0 ? `- Nota de stock: ${mergedStock.join(' ')}` : '',
        mergedMissing.length > 0 ? `- No disponible por ahora: ${mergedMissing.join(', ')}` : '',
        mergedUnidentified.length > 0 ? `- No identificado: ${mergedUnidentified.join(', ')}` : '',
        '',
        'ACCIÓN DE CIERRE: Pregunta "¿Está todo correcto?" / "¿Conforme?" para confirmar el detalle actualizado.',
    ]
        .filter(Boolean)
        .join('\n');
    return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback, [totalFmt]);
}
async function handleProformaRebuild(tenant, conversation, customer, text, lastProforma) {
    setPendingProformaAddition(conversation.id, null);
    const defaultCat = getLastCategoryHint(conversation.id);
    let ext = await refineOrderExtractionWithAi(tenant, text, extractOrderLinesFromText(tenant, text, undefined, { defaultCategory: defaultCat }), defaultCat);
    ext = applyInquiredItemFallback(tenant, conversation.id, text, ext);
    if (ext.detectedCategory)
        setLastCategoryHint(conversation.id, ext.detectedCategory);
    if (ext.demand.length > 0)
        recordProductDemand(tenant, conversation, customer, ext.demand);
    if (ext.ambiguousGroups.length > 0) {
        const preLines = [...lastProforma.lines];
        for (const l of ext.orderLines) {
            const it = getCatalogItem(tenant.id, l.sku) ?? searchCatalog(tenant.id, l.sku, { limit: 1 })[0];
            const pr = it ? pickSellingPrice(tenant.id, it) : null;
            if (!it || !pr)
                continue;
            const idx = preLines.findIndex((p) => p.sku === it.sku);
            if (idx >= 0) {
                preLines[idx] = { ...preLines[idx], cantidad: preLines[idx].cantidad + l.cantidad };
            }
            else {
                preLines.push({ sku: it.sku, nombre: describeCatalogItem(it), cantidad: l.cantidad, precio: pr.value });
            }
        }
        return promptAmbiguousVariants(tenant, conversation, text, ext, preLines, lastProforma.proformaId);
    }
    if (ext.orderLines.length === 0) {
        if (ext.missingItems.length > 0) {
            return `Por ahora tampoco tenemos *${ext.missingItems.join(', ')}* en stock (dejé registrada tu solicitud). Tu proforma *${lastProforma.numero}* sigue vigente; si deseas agregar otro modelo disponible, envíame su *marca, modelo y cantidad*.`;
        }
        setPendingProformaAddition(conversation.id, {
            proformaId: lastProforma.proformaId,
            numero: lastProforma.numero,
            updatedAt: new Date().toISOString(),
        });
        return `Claro, dime qué producto y cuántas unidades deseas agregar a tu proforma *${lastProforma.numero}* para unirlo todo en una sola proforma.`;
    }
    const isReplacement = /\b(cambia\w*|corrig\w*|en\s+vez\s+de|mejor\s+(?:que\s+sean|solo)|deja\s+solo)\b/i.test(normPlain(text));
    return executeProformaMerge(tenant, conversation, customer, lastProforma, ext.orderLines, {
        isReplacement,
        missingItems: ext.missingItems,
        unidentifiedItems: ext.unidentifiedItems,
        stockNotes: ext.stockWarnings,
        deliveryAddress: lastProforma.deliveryAddress ?? null,
    });
}
const KNOWN_PRODUCT_NOUNS = new Set([
    'pantalla', 'bateria', 'carcasa', 'funda', 'case', 'cargador', 'cable',
    'audifono', 'auricular', 'mica', 'vidrio', 'templado', 'tempered', 'protector',
    'flex', 'pin', 'camara', 'tapa', 'parlante', 'tripode', 'microfono',
    'adaptador', 'powerbank', 'memoria', 'chip', 'celular', 'equipo',
]);
function hasKnownProductContext(wordTokens, vocabSet) {
    return wordTokens.some((w) => vocabSet.has(w) || KNOWN_PRODUCT_NOUNS.has(w));
}
async function handleProductInquiry(tenant, conversation, customer, text, analysis) {
    const { allItems, genericBrandTokens, vocabSet } = buildCatalogMatcher(tenant.id);
    const symbol = tenant.currency_symbol || 'S/';
    const hasWholesale = allowsSales(tenant) && hasWholesaleTierConfigured(tenant, allItems);
    const pricingPolicy = hasWholesale ? getSalesPricingPolicy(tenant) : null;
    if (hasWholesale) {
        const inlineTier = detectCustomerPricingTierFromText(text);
        if (inlineTier)
            setCustomerPricingTier(conversation.id, inlineTier);
    }
    const knownTier = hasWholesale ? getCustomerPricingTier(conversation.id) : null;
    const mustAskClientTypeBeforePrice = Boolean(hasWholesale && pricingPolicy?.preguntar_tipo_cliente && !knownTier);
    const formatAlternatives = (wordTokens, excludeSkus = new Set()) => {
        const related = findCategoryAlternatives(tenant.id, allItems, wordTokens, genericBrandTokens, excludeSkus, 3);
        if (related.length === 0)
            return '';
        const cat = related[0].categoria;
        const opts = related
            .map((it) => `${describeCatalogItem(it)} (${symbol} ${pickSellingPrice(tenant.id, it).value.toFixed(2)})`)
            .join(', ');
        return ` Otros modelos disponibles en ${cat}: ${opts}.`;
    };
    // Segmentar por ",", ";", "+" o " y " descartando cláusulas vacías como "y cuanto es su precio"
    const rawSegments = text
        .split(/\s*(?:,|\+|;|\by\b)\s*/i)
        .map((s) => s.trim())
        .filter((s) => {
        const tk = tokenizeProductPhrase(s, true, vocabSet);
        return tk.wordTokens.length > 0 || tk.modelTokens.length > 0;
    });
    // Consulta de múltiples productos en el mismo mensaje (ej. "tienes pantalla A15 y A16?")
    if (rawSegments.length >= 2) {
        const previousTypes = [];
        const available = [];
        const availableSkus = new Set();
        const outOfStock = [];
        const missing = [];
        const demandToRecord = [];
        for (const seg of rawSegments) {
            const tk = tokenizeProductPhrase(seg, true, vocabSet);
            const nonBrandWords = tk.wordTokens.filter((w) => !genericBrandTokens.has(w));
            for (const nw of nonBrandWords) {
                if (!previousTypes.includes(nw))
                    previousTypes.push(nw);
            }
            const subPhrase = tk.modelTokens.length > 0 && nonBrandWords.length === 0 && previousTypes.length > 0
                ? `${previousTypes[previousTypes.length - 1]} ${tk.modelTokens.join(' ')}`
                : seg;
            const effTk = tokenizeProductPhrase(subPhrase, true, vocabSet);
            const m = matchPhraseToCatalog(allItems, subPhrase, genericBrandTokens, true, vocabSet);
            if (m.kind === 'matched') {
                if (m.item.stock !== null && m.item.stock <= 0) {
                    outOfStock.push(m.item);
                    demandToRecord.push({ label: m.item.nombre, sku: m.item.sku, cantidad: 1, reason: 'agotado' });
                }
                else if (!availableSkus.has(m.item.sku)) {
                    availableSkus.add(m.item.sku);
                    available.push(m.item);
                }
            }
            else if (m.kind === 'ambiguous') {
                for (const it of m.items.slice(0, 4)) {
                    if (it.stock !== null && it.stock <= 0)
                        continue;
                    if (!availableSkus.has(it.sku)) {
                        availableSkus.add(it.sku);
                        available.push(it);
                    }
                }
            }
            else if (m.kind === 'missing' && effTk.modelTokens.length > 0 && hasKnownProductContext(effTk.wordTokens, vocabSet)) {
                const label = formatMissingLabel(effTk.wordTokens, effTk.modelTokens, allItems, m.label);
                demandToRecord.push({ label, cantidad: 1, reason: 'sin_modelo' });
                const alts = findCategoryAlternatives(tenant.id, allItems, effTk.wordTokens, genericBrandTokens, availableSkus, 3);
                missing.push({ label, wordTokens: effTk.wordTokens, alternatives: alts });
            }
        }
        if (demandToRecord.length > 0)
            recordProductDemand(tenant, conversation, customer, demandToRecord);
        if (available.length > 0 || outOfStock.length > 0 || missing.length > 0) {
            if (available.length > 0 && mustAskClientTypeBeforePrice) {
                setPendingPriceInquiry(conversation.id, text);
                return (`Sí contamos con disponibilidad en catálogo para tu consulta. Antes de brindarte los precios exactos, confírmame por favor: ¿eres cliente *Importador / Mayorista* o *Técnico / Compra por unidad*?`);
            }
            if (available.length > 0 && hasWholesale && knownTier === 'importador') {
                const pol = pricingPolicy;
                return (`Contamos con disponibilidad para esos productos. Recuerda que el *Precio de importador* aplica a pedidos de al menos *${pol.mayoreo_min_modelos} modelos distintos* con *${pol.mayoreo_min_unidades_por_modelo}+ unidades* por cada modelo (para 1 o 2 unidades aplica el *Precio de venta / Técnico*).\n` +
                    `Envíame tu lista completa con cantidades para validarlo y generarte tu cotización/proforma.`);
            }
            const availLines = available.map((it) => {
                const pr = pickLineUnitPrice(tenant, it, 'minoreo');
                const stockTxt = it.stock === null ? '' : `, stock: ${it.stock}`;
                return `• ${describeCatalogItem(it)} — *${symbol} ${pr ? pr.value.toFixed(2) : 'consultar'}*${stockTxt}`;
            });
            const oosLines = outOfStock.map((it) => `• *${it.nombre}*: agotado por ahora (solicitud registrada).`);
            const missLines = missing.map((m) => `• *${m.label}*: no disponible por ahora (solicitud registrada).`);
            const fallback = [
                availLines.length > 0 ? `Disponibles:\n${availLines.join('\n')}` : '',
                ...oosLines,
                ...missLines,
                '¿Cuántas unidades te cotizo de los disponibles?',
            ]
                .filter(Boolean)
                .join('\n');
            const facts = [
                'DATOS EXACTOS:',
                ...available.map((it) => {
                    const pr = pickSellingPrice(tenant.id, it);
                    return `- Disponible: ${describeCatalogItem(it)} a ${symbol} ${pr ? pr.value.toFixed(2) : 'consultar'}${it.stock === null ? '' : ` (stock: ${it.stock})`}`;
                }),
                ...outOfStock.map((it) => `- Agotado: ${it.nombre}`),
                ...missing.map((m) => {
                    const alts = m.alternatives
                        .map((a) => `${describeCatalogItem(a)} (${symbol} ${pickSellingPrice(tenant.id, a).value.toFixed(2)})`)
                        .join(', ');
                    return `- No disponible: ${m.label}${alts ? ` (alternativas: ${alts})` : ''}`;
                }),
                '',
                'ACCIÓN DE CIERRE: Informa exactamente qué hay con su precio y stock, qué falta y pregunta qué cantidades desea cotizar.',
            ].join('\n');
            const reqNums = available
                .map((it) => pickSellingPrice(tenant.id, it)?.value.toFixed(2))
                .filter((v) => Boolean(v))
                .slice(0, 3);
            return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback, reqNums);
        }
    }
    // Consulta de un solo producto: combinar término limpio de la IA con códigos/modelos del segmento
    const aiPhrase = analysis?.search_terms.length ? analysis.search_terms.join(' ') : '';
    const segPhrase = rawSegments[0] ?? text;
    const aiTk = tokenizeProductPhrase(aiPhrase, true, vocabSet);
    const segTk = tokenizeProductPhrase(segPhrase, true, vocabSet);
    let effectivePhrase = segPhrase;
    if (aiPhrase && aiTk.wordTokens.length > 0) {
        const missingModels = segTk.modelTokens.filter((m) => !aiTk.modelTokens.includes(m));
        effectivePhrase = [aiPhrase, ...missingModels].join(' ').trim();
    }
    const effectiveTk = tokenizeProductPhrase(effectivePhrase, true, vocabSet);
    const match = matchPhraseToCatalog(allItems, effectivePhrase, genericBrandTokens, true, vocabSet);
    if (match.kind === 'matched') {
        if (match.item.stock !== null && match.item.stock <= 0) {
            recordProductDemand(tenant, conversation, customer, [
                { label: match.item.nombre, sku: match.item.sku, cantidad: 1, reason: 'agotado' },
            ]);
            const alts = formatAlternatives(effectiveTk.wordTokens, new Set([match.item.sku]));
            const fallback = `Por ahora *${match.item.nombre}* está agotado; ya dejé registrada tu solicitud para que nuestro equipo evalúe reponerlo.${alts} ¿Te ayudo con alguno de ellos u otro producto?`;
            const facts = [
                'DATOS EXACTOS:',
                `- Producto agotado: ${match.item.nombre}`,
                alts ? `- ${alts.trim()}` : '',
                '',
                'ACCIÓN DE CIERRE: Informa que está agotado y ofrece alternativas disponibles si existen.',
            ]
                .filter(Boolean)
                .join('\n');
            return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback);
        }
        const price = pickLineUnitPrice(tenant, match.item, 'minoreo');
        if (price) {
            if (mustAskClientTypeBeforePrice) {
                setPendingPriceInquiry(conversation.id, text);
                return (`Sí tenemos *${describeCatalogItem(match.item)}* disponible en stock. Antes de indicarte el precio exacto, confírmame por favor: ¿eres cliente *Importador / Mayorista* o *Técnico / Compra por unidad*?`);
            }
            if (hasWholesale && knownTier === 'importador') {
                const pol = pricingPolicy;
                return (`Sí tenemos *${describeCatalogItem(match.item)}* disponible. Como cliente *Importador*, recuerda que la tarifa de importador aplica a pedidos de al menos *${pol.mayoreo_min_modelos} modelos distintos* con mínimo *${pol.mayoreo_min_unidades_por_modelo} unidades* por modelo (para 1 o 2 unidades aplica *${symbol} ${price.value.toFixed(2)}* precio de venta / técnico).\n` +
                    `Envíame tu lista de modelos con sus cantidades para cotizarte o armar tu proforma.`);
            }
            const priceFmt = price.value.toFixed(2);
            const stockTxt = match.item.stock === null ? 'disponible' : `stock: ${match.item.stock} unid.`;
            const desc = describeCatalogItem(match.item);
            setLastInquiredItem(conversation.id, { sku: match.item.sku, nombre: desc, updatedAt: new Date().toISOString() });
            const openProf = resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id);
            const volPromo = formatVolumeDiscountsSummary(tenant, {
                sku: match.item.sku,
                categoria: match.item.categoria,
                nombre: match.item.nombre,
            });
            const volLine = volPromo ? ` (${volPromo})` : '';
            const closing = openProf
                ? `¿Cuántas unidades deseas? Puedo agregarlas a tu proforma activa *${openProf.numero}* o cotizarlas aparte.`
                : `¿Cuántas unidades deseas cotizar?`;
            const fallback = `Sí, tenemos *${desc}* a *${symbol} ${priceFmt}* (${stockTxt})${volLine}. ${closing}`;
            const facts = [
                'DATOS EXACTOS:',
                `- Producto disponible: ${desc}`,
                `- Precio público: ${symbol} ${priceFmt}`,
                `- Stock actual: ${match.item.stock === null ? 'disponible' : `${match.item.stock} unidades`}`,
                volPromo ? `- Promoción por cantidad aplicable: ${volPromo}` : '',
                openProf ? `- Proforma activa del cliente: ${openProf.numero}` : '',
                '',
                openProf
                    ? `ACCIÓN DE CIERRE: Confirma precio y stock exacto, pregunta cuántas unidades desea y menciona que puede agregarlas a su proforma ${openProf.numero} o cotizarlas aparte.`
                    : 'ACCIÓN DE CIERRE: Confirma precio y stock exacto y pregunta cuántas unidades desea.',
            ]
                .filter(Boolean)
                .join('\n');
            return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback, [priceFmt]);
        }
    }
    if (match.kind === 'ambiguous' && match.items.length >= 2 && (effectiveTk.modelTokens.length > 0 || match.items.length <= 6)) {
        const withStock = match.items.filter((it) => it.stock === null || it.stock > 0);
        const list = (withStock.length > 0 ? withStock : match.items).slice(0, 6);
        if (mustAskClientTypeBeforePrice) {
            setPendingPriceInquiry(conversation.id, text);
            return (`Sí contamos con opciones disponibles para tu consulta. Antes de brindarte los precios exactos, indícame por favor: ¿eres cliente *Importador / Mayorista* o *Técnico / Compra por unidad*?`);
        }
        if (hasWholesale && knownTier === 'importador') {
            const pol = pricingPolicy;
            return (`Tenemos varias opciones disponibles en catálogo. Para aplicar *Precio de importador* se requieren al menos *${pol.mayoreo_min_modelos} modelos* con *${pol.mayoreo_min_unidades_por_modelo}+ unidades* por cada modelo (para 1 o 2 unidades aplica el precio de venta / técnico).\n` +
                `Envíame tu lista exacta con modelo y cantidad para prepararte la cotización.`);
        }
        const lines = list
            .map((it) => {
            const price = pickLineUnitPrice(tenant, it, 'minoreo');
            const stock = it.stock === null ? '' : ` (stock: ${it.stock})`;
            return `• ${describeCatalogItem(it)} — *${symbol} ${price ? price.value.toFixed(2) : 'consultar'}*${stock}`;
        })
            .join('\n');
        const fallback = `Sí tenemos estas opciones disponibles:\n${lines}\n¿Cuál te interesa y cuántas unidades necesitas?`;
        const facts = [
            'DATOS EXACTOS (opciones disponibles para la consulta):',
            ...list.map((it) => {
                const price = pickSellingPrice(tenant.id, it);
                return `- ${describeCatalogItem(it)}: ${symbol} ${price ? price.value.toFixed(2) : 'consultar'}${it.stock === null ? '' : `, stock ${it.stock}`}`;
            }),
            '',
            'ACCIÓN DE CIERRE: Pregunta cuál opción prefiere y en qué cantidad para cotizarle.',
        ].join('\n');
        return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback);
    }
    if (match.kind === 'missing' && effectiveTk.modelTokens.length > 0 && hasKnownProductContext(effectiveTk.wordTokens, vocabSet)) {
        const label = formatMissingLabel(effectiveTk.wordTokens, effectiveTk.modelTokens, allItems, match.label);
        recordProductDemand(tenant, conversation, customer, [{ label, cantidad: 1, reason: 'sin_modelo' }]);
        const alts = formatAlternatives(effectiveTk.wordTokens);
        const fallback = `Por ahora no tenemos *${label}*; ya dejé registrada tu solicitud para que nuestro equipo evalúe conseguirlo.${alts} ¿Te ayudo con alguno de ellos u otro producto?`;
        const facts = [
            'DATOS EXACTOS:',
            `- No disponible: ${label}`,
            alts ? `- ${alts.trim()}` : '',
            '',
            'ACCIÓN DE CIERRE: Informa amablemente que no lo tenemos y ofrece las alternativas disponibles si hay.',
        ]
            .filter(Boolean)
            .join('\n');
        return composeConversationalSalesReply(tenant, conversation.id, text, facts, fallback);
    }
    return null;
}
// ── Plantillas sin IA (fallback y respuestas deterministas) ────────────────
function paymentTemplate(tenant) {
    const cuentas = tenant.business_profile.cuentas_pago ?? [];
    const block = formatPaymentAccountsBlock(cuentas);
    const mode = getBusinessMode(tenant);
    const resCfg = getReservationSettings(tenant);
    if (mode === 'ventas') {
        return (`Estos son nuestros medios de pago (Yape/Plin, Transferencia Bancaria e Interbancaria):\n${block}\n` +
            `Una vez realizado el pago, envíame la foto de tu voucher por este chat para verificarlo y coordinar tu envío.`);
    }
    if (mode === 'mixto') {
        return (`Estos son nuestros medios de pago (Yape/Plin, Transferencia Bancaria e Interbancaria):\n${block}\n` +
            `Una vez realizado el pago, envíame la foto de tu comprobante por este chat para verificarlo y confirmar tu pedido o reserva.`);
    }
    const targetAction = resCfg.tipo_reserva === 'hotel_hospedaje'
        ? 'confirmar tu reserva de habitación'
        : resCfg.tipo_reserva === 'restaurante'
            ? 'confirmar tu reserva de mesa'
            : resCfg.tipo_reserva === 'clinica_medica' || resCfg.tipo_reserva === 'barber_estetica'
                ? 'confirmar tu cita'
                : 'confirmar tu reserva';
    const policyNote = resCfg.politica_pago ? `\n${resCfg.politica_pago}` : '';
    return (`Estos son nuestros medios de pago oficiales para *${tenant.name}*:\n${block}${policyNote}\n` +
        `Una vez realizado el pago, envíame la foto o captura del comprobante por este chat para ${targetAction}.`);
}
const STOPWORDS = new Set(['hola', 'buenas', 'que', 'quiero', 'precio', 'tienen', 'tiene', 'hay', 'para', 'del', 'los', 'las', 'una', 'unos', 'por', 'con', 'cuanto', 'cuánto', 'cuesta', 'Gracias', 'gracias', 'porfavor', 'favor', 'esta', 'está', 'son', 'muy', 'más', 'mas', 'proforma', 'cotizar', 'cotizacion', 'cotización', 'pedido', 'comprar', 'llevar', 'necesito', 'dame', 'enviame', 'envíame']);
async function ruleBasedReply(tenant, conversation, customer, text, mediaOpts) {
    const proofReply = await tryHandleReservationPaymentProof(tenant, conversation, customer, text, false, mediaOpts);
    if (proofReply)
        return proofReply;
    const proformaProofReply = await tryHandleProformaPaymentProof(tenant, conversation, customer, text, false, mediaOpts);
    if (proformaProofReply)
        return proformaProofReply;
    const paidAddressReplyRb = await tryHandlePaidProformaShippingAddress(tenant, conversation, customer, text);
    if (paidAddressReplyRb)
        return paidAddressReplyRb;
    const resCfg = getReservationSettings(tenant);
    const today = nowInZone(resCfg.zona_horaria).date;
    const draft = allowsReservations(tenant) ? getReservationDraft(conversation.id) : null;
    const activeCart = allowsSales(tenant) ? getCartDraft(conversation.id) : null;
    const synced = syncIncomingCustomerIdentity(tenant.id, customer, text, Boolean(draft?.awaitingCustomerData || activeCart?.awaitingCustomerData));
    customer = synced.customer;
    if (allowsSales(tenant) && activeCart?.pendingDisambiguation?.length && !looksLikeNewProductRequest(text)) {
        const resolvedVar = await tryResolvePendingVariant(tenant, conversation, customer, text, activeCart);
        if (resolvedVar)
            return resolvedVar;
    }
    if (allowsSales(tenant) && hasWholesaleTierConfigured(tenant)) {
        const detectedTier = detectCustomerPricingTierFromText(text);
        if (detectedTier) {
            setCustomerPricingTier(conversation.id, detectedTier);
            const pendingInq = getPendingPriceInquiry(conversation.id);
            const looksPureTierAnswer = !/\d{1,3}\s*(?:x\b|unid|pz|pza)/i.test(text) && text.trim().split(/\s+/).length <= 10;
            if (detectedTier === 'tecnico' && pendingInq) {
                setPendingPriceInquiry(conversation.id, null);
                const res = await handleProductInquiry(tenant, conversation, customer, pendingInq.text);
                if (res)
                    return res;
            }
            if (detectedTier === 'importador' && looksPureTierAnswer) {
                setPendingPriceInquiry(conversation.id, null);
                const pol = getSalesPricingPolicy(tenant);
                return (`Excelente. Para aplicar *Precio de importador / mayoreo* el pedido debe incluir al menos *${pol.mayoreo_min_modelos} modelos distintos* (más de ${Math.max(1, pol.mayoreo_min_modelos - 1)}) con mínimo *${pol.mayoreo_min_unidades_por_modelo} unidades* (más de ${Math.max(1, pol.mayoreo_min_unidades_por_modelo - 1)}) por cada modelo.\n` +
                    `Si llevas 1 o 2 unidades aplica el *Precio de venta (Técnico / Punto de venta)*.\n` +
                    `Envíame tu lista de modelos y cantidades para validar tu pedido y prepararte tu proforma.`);
            }
            if (detectedTier === 'tecnico' && looksPureTierAnswer && !pendingInq) {
                return `Perfecto, te atenderemos con tarifa de *Técnico / Punto de venta*. ¿Qué producto o modelo deseas cotizar y cuántas unidades?`;
            }
        }
    }
    const pendingBare = allowsSales(tenant) ? getPendingBareModels(conversation.id) : null;
    if (pendingBare) {
        const { wordTokens, modelTokens } = tokenizeProductPhrase(text, true);
        const catHit = wordTokens.find((w) => PRODUCT_CATEGORY_STEMS.has(w));
        if (catHit && modelTokens.length === 0) {
            setPendingBareModels(conversation.id, null);
            setLastCategoryHint(conversation.id, catHit);
            return handlePedido(tenant, conversation, customer, `${text}\n${pendingBare.rawText}`);
        }
    }
    if (allowsSales(tenant) && activeCart && isCartClarificationOrAddition(text, activeCart)) {
        return handleCartAddition(tenant, conversation, customer, text, activeCart);
    }
    const pdfResendReplyRb = await tryHandleProformaPdfRequest(tenant, conversation, customer, text);
    if (pdfResendReplyRb)
        return pdfResendReplyRb;
    const mergeChoiceReplyRb = await tryHandlePendingMergeChoice(tenant, conversation, customer, text);
    if (mergeChoiceReplyRb)
        return mergeChoiceReplyRb;
    const postProformaConfirmRb = await tryHandlePostProformaConfirmation(tenant, conversation, customer, text);
    if (postProformaConfirmRb)
        return postProformaConfirmRb;
    const openProformaRb = allowsSales(tenant) ? resolveActiveProformaSnapshot(tenant.id, conversation.id, customer.id) : null;
    const pendingAddRb = allowsSales(tenant) ? getPendingProformaAddition(conversation.id) : null;
    const openProfIntentRb = !activeCart ? detectOpenProformaOrderIntent(text, openProformaRb, Boolean(pendingAddRb)) : 'none';
    if (allowsSales(tenant) && !activeCart && openProformaRb && openProfIntentRb === 'merge') {
        return handleProformaRebuild(tenant, conversation, customer, text, openProformaRb);
    }
    const lower = text.toLowerCase();
    if (/\b(yape|plin|transfer|deposito|depósito|pago|cuenta\s+bancaria|bcp|interbank)\b/.test(lower))
        return paymentTemplate(tenant);
    if (/\b(env[ií]o|delivery|reparto)\b/.test(lower) && (allowsSales(tenant) || (resCfg.tipo_reserva === 'restaurante' && Boolean(tenant.business_profile.politicas_envio)))) {
        const bp = tenant.business_profile;
        return bp.politicas_envio ? bp.politicas_envio : 'Coordinamos el envío según tu zona. ¿Dónde te encuentras?';
    }
    if (/\b(asesor|persona|humano|operador)\b/.test(lower)) {
        getDb().prepare('UPDATE conversations SET state = ? WHERE id = ?').run('handoff', conversation.id);
        await notifyAdminGroup(tenant, `El cliente ${customer.name ?? customer.wa_id} (${customer.wa_id}) pidió hablar con un asesor.`, conversation.id, { kind: 'asesor', title: 'Cliente solicita asesor humano' });
        return 'Con gusto, en un momento te atiende un asesor de nuestro equipo.';
    }
    const draftPriority = resolveActiveDraftPriority(text, today, draft, activeCart);
    if (draftPriority === 'reservation' && draft) {
        const sub = /\b(cancelar|anular)\b/i.test(text) ? 'cancelar_reserva' : 'reservar';
        return handleReservationFlow(tenant, conversation, customer, text, sub);
    }
    if (draftPriority === 'cart' && activeCart) {
        return emitProformaFromLines(tenant, conversation, customer, activeCart.lines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), text, { missingItems: activeCart.missingItems, stockNotes: activeCart.stockNotes, fromConfirmation: true });
    }
    if (allowsReservations(tenant)) {
        const hasDraft = Boolean(draft);
        const parsed = parseReservationText(text, today);
        const isCancel = /\b(cancelar|anular)\b/i.test(lower) && (Boolean(parsed.codigo) || /\b(reserv\w*|cita\w*|turno\w*)\b/i.test(lower) || hasDraft);
        const isMyRes = /\b(mis\s+reservas|mis\s+citas|tengo\s+reserva)\b/i.test(lower);
        const isAvail = /\b(disponib\w*|horarios?|cupos?|fecha\s+m[aá]s\s+libre|que\s+horas|a\s+que\s+hora)\b/i.test(lower);
        if (!allowsSales(tenant)) {
            const symbol = tenant.currency_symbol || 'S/';
            const hasDirectBookingAction = Boolean(parsed.fecha || parsed.hora || /\b(reserv\w*|agend\w*|separa\w*|cita\s+para|cancelar|anular)\b/i.test(lower));
            const asksOffer = /\b(precio\w*|tarifa\w*|cuesta\w*|cu[aá]nto|carta|men[uú]|platillo\w*|adicional\w*|extra\w*|corte\w*|combo\w*|paquete\w*|promo\w*|habitaci[oó]n\w*|cuarto\w*|suite\w*|servicio\w*|cat[aá]logo|lista|ofrecen|tienen|hacen)\b/i.test(lower);
            if (asksOffer && !isCancel && !isMyRes && !isAvail && !hasDirectBookingAction && !hasDraft) {
                if (resCfg.tipo_reserva === 'hotel_hospedaje') {
                    const matchedPromo = detectHotelPromotionFromText(text, resCfg.promociones);
                    const matchedRoom = detectRoomTypeFromText(text, resCfg.habitaciones_tipos);
                    if (matchedPromo || matchedRoom) {
                        return `${formatHotelPackageWhatsAppMessage(tenant, { settings: resCfg, promo: matchedPromo, roomType: matchedRoom, includePaymentAccounts: true })}\n\nAtendemos ${describeSchedule(resCfg)}. ¿Para qué fecha de ingreso y cuántas noches te gustaría reservar?`;
                    }
                    const hotelOffer = formatHotelOfferForAi(resCfg, symbol);
                    if (hotelOffer) {
                        return `${hotelOffer}\nAtendemos ${describeSchedule(resCfg)}. ¿Para qué fecha de ingreso y cuántas noches te gustaría reservar?`;
                    }
                }
                if (resCfg.tipo_reserva === 'restaurante') {
                    const matchedPromo = detectHotelPromotionFromText(text, resCfg.promociones);
                    const matchedDish = detectRestaurantDishFromText(text, resCfg.platillos_menu);
                    if (matchedPromo || matchedDish) {
                        return `${formatRestaurantPackageWhatsAppMessage(tenant, { settings: resCfg, promo: matchedPromo, dish: matchedDish, includePaymentAccounts: false })}\n\n¿Para qué día, hora y cuántas personas te gustaría reservar mesa?`;
                    }
                    const restOffer = formatRestaurantOfferForAi(resCfg, symbol);
                    if (restOffer) {
                        return `${restOffer}\nAtendemos ${describeSchedule(resCfg)}. ¿Para qué fecha, hora y cuántas personas deseas reservar mesa?`;
                    }
                }
                if (resCfg.tipo_reserva === 'barber_estetica') {
                    const matchedPromo = detectHotelPromotionFromText(text, resCfg.promociones);
                    const matchedSvc = detectBeautyServiceFromText(text, resCfg.servicios_catalogo);
                    if (matchedPromo || matchedSvc) {
                        return `${formatBeautyPackageWhatsAppMessage(tenant, { settings: resCfg, promo: matchedPromo, service: matchedSvc, includePaymentAccounts: false })}\n\n¿Qué día y hora te gustaría agendar tu cita?`;
                    }
                    const beautyOffer = formatBeautyOfferForAi(resCfg, symbol);
                    if (beautyOffer) {
                        return `${beautyOffer}\nAtendemos ${describeSchedule(resCfg)}. ¿Qué servicio o combo te gustaría agendar y para qué día y hora?`;
                    }
                }
            }
        }
        const isReserveKeywordByVertical = resCfg.tipo_reserva === 'hotel_hospedaje'
            ? /\b(reserv\w*|agend\w*|habitaci[oó]n\w*|cuarto\w*|hosped\w*|alojam\w*|check\s*-?\s*in|estad[ií]a|suite|RES-\d+)\b/i
            : resCfg.tipo_reserva === 'clinica_medica'
                ? /\b(reserv\w*|cita\w*|turno\w*|agend\w*|visita|odont[oó]logo|dentist\w*|limpieza\s+dental|brackets|ortodoncia|endodoncia|doctor\w*|m[eé]dic[oa]|consultorio|especialista|consulta|RES-\d+)\b/i
                : resCfg.tipo_reserva === 'barber_estetica'
                    ? /\b(reserv\w*|cita\w*|turno\w*|agend\w*|corte\w*|barba|manicur\w*|pedicur\w*|facial|est[eé]tic\w*|RES-\d+)\b/i
                    : resCfg.tipo_reserva === 'restaurante'
                        ? /\b(reserv\w*|agend\w*|mesa\w*|comensal\w*|almuerzo|cena|RES-\d+)\b/i
                        : /\b(reserv\w*|cita\w*|turno\w*|agend\w*|sal[oó]n|reuni[oó]n|evento|RES-\d+)\b/i;
        if (isCancel)
            return handleReservationFlow(tenant, conversation, customer, text, 'cancelar_reserva');
        if (isMyRes)
            return handleReservationFlow(tenant, conversation, customer, text, 'mis_reservas');
        if (isAvail)
            return handleReservationFlow(tenant, conversation, customer, text, 'consultar_disponibilidad');
        if (isReserveKeywordByVertical.test(lower) || getBusinessMode(tenant) === 'reservas') {
            return handleReservationFlow(tenant, conversation, customer, text, 'reservar');
        }
    }
    if (allowsSales(tenant)) {
        const wantsQuoteCalc = /\b(hazme\s+la\s+cuenta|sacar\s+cuenta|saca\s+la\s+cuenta)\b/i.test(lower) ||
            (/\bcu[aá]nto\s+(?:me\s+)?(?:sale|saldr[ií]a|cuesta|es)\b/i.test(lower) &&
                !/\b(?:su|el)\s+precio\b/i.test(lower) &&
                extractQuantityAndPhrase(text).explicitQty);
        if (wantsQuoteCalc) {
            return handleQuoteCalculation(tenant, conversation, customer, text);
        }
        const hasPronominalInquiredRb = !activeCart &&
            Boolean(getLastInquiredItem(conversation.id)) &&
            /\b\d{1,3}\b/.test(text) &&
            /\b(quiero|dame|llevo|necesito|mandame|enviame|cotiz\w*|de\s+estos?|de\s+esos?|unidades?|unid\.?)\b/i.test(text);
        const wantsOrder = /\b(proforma|cotiz\w*|quiero|comprar|pedido|llevar|necesito|dame)\b/.test(lower);
        if (wantsOrder || isMultiItemListMessage(text) || hasPronominalInquiredRb) {
            return handlePedido(tenant, conversation, customer, text, undefined, undefined, openProfIntentRb === 'separate');
        }
        const catPrelude = detectCategoryOnlyPrelude(tenant, text);
        if (catPrelude) {
            setLastCategoryHint(conversation.id, catPrelude.stem);
            return `Claro, envíame la lista de modelos (con *marca, modelo y cantidad*) que necesitas en *${catPrelude.display}* para cotizarte al momento.`;
        }
        const directInquiry = await handleProductInquiry(tenant, conversation, customer, text);
        if (directInquiry)
            return directInquiry;
        const tokens = lower
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim()
            .split(/\s+/)
            .filter((t) => t.length >= 2 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
        const results = tokens.length ? searchCatalog(tenant.id, tokens.join(' '), { limit: 5 }) : [];
        const symbol = tenant.currency_symbol || 'S/';
        if (results.length > 0) {
            const lines = results.map((item) => {
                const pub = toPublicItem(tenant.id, item);
                const price = Object.entries(pub.precios)[0];
                const stock = pub.stock === null ? '' : pub.stock > 0 ? ` (stock: ${pub.stock})` : ' (agotado)';
                return `• ${pub.nombre}${price ? ` — ${symbol} ${price[1].toFixed(2)}` : ''}${stock}`;
            });
            return `Encontré esto en nuestro catálogo:\n${lines.join('\n')}\n¿Deseas una proforma? Indícame cantidades (ej. "quiero 2 ${results[0].nombre}").`;
        }
        if (/\b(cat[aá]logo|lista\s+de\s+(?:precios|productos)|qu[eé]\s+productos\s+(?:tienen|venden))\b/.test(lower)) {
            return buildCatalogReplyAndQueuePdf(tenant, conversation);
        }
        if (/\b(cat[aá]logo|productos|lista|venden|tienen)\b/.test(lower)) {
            const cats = listCategorias(tenant.id).slice(0, 6).map((c) => c.categoria);
            const sample = listCatalog(tenant.id, { page: 1, pageSize: 5 }).items;
            if (sample.length > 0) {
                const lines = sample.map((item) => {
                    const pub = toPublicItem(tenant.id, item);
                    const price = Object.entries(pub.precios)[0];
                    return `• ${pub.nombre}${price ? ` — ${symbol} ${price[1].toFixed(2)}` : ''}`;
                });
                return `En ${tenant.name} trabajamos${cats.length ? ` ${cats.join(', ')}` : ' diversos productos'}. Algunos destacados:\n${lines.join('\n')}\n¿Qué modelo o producto te interesa cotizar?`;
            }
        }
    }
    const mode = getBusinessMode(tenant);
    if (mode === 'mixto') {
        return `Gracias por escribir a ${tenant.name}. Puedo ayudarte con precios, cuentas y proformas de productos, o agendar tu ${resCfg.etiqueta.toLowerCase()}. ¿Qué necesitas hoy?`;
    }
    if (mode === 'reservas') {
        return `Gracias por escribir a ${tenant.name}. ¿Deseas consultar disponibilidad o agendar una ${resCfg.etiqueta.toLowerCase()}?`;
    }
    return `Gracias por escribir a ${tenant.name}. ¿Qué producto buscas hoy? Puedo ayudarte con precios, cuentas y proformas.`;
}
// ── Envío de respuesta del bot ─────────────────────────────────────────────
async function sendBotReply(tenant, conversation, reply) {
    const cleanReply = normalizeWhatsAppFormatting(reply) || reply;
    const today = todayStr();
    const customer = getDb()
        .prepare('SELECT phone, wa_id, name FROM customers WHERE id = ?')
        .get(conversation.customer_id);
    const queuedPdfs = consumeQueuedProformaPdfs(conversation.id);
    if (queuedPdfs.length > 0) {
        for (let idx = 0; idx < queuedPdfs.length; idx++) {
            const prof = queuedPdfs[idx];
            const ts = new Date(Date.now() + idx * 5).toISOString();
            const bodyForMsg = idx === 0 ? cleanReply : undefined;
            await deliverProformaPdfToConversation(tenant, conversation, prof, customer, bodyForMsg, ts).catch((err) => logger.error({ err, tenantId: tenant.id, proformaId: prof.id }, 'Error adjuntando PDF de proforma en chat'));
        }
    }
    else if (consumeQueuedCatalogPdf(conversation.id)) {
        await deliverCatalogPdfToConversation(tenant, conversation, customer, cleanReply).catch((err) => logger.error({ err, tenantId: tenant.id }, 'Error adjuntando PDF de catálogo en chat'));
    }
    else if (!tenant.openwa_session_id) {
        storeMessage(tenant.id, conversation.id, 'out', cleanReply, { mock: true });
        logger.info({ tenantId: tenant.id, reply: cleanReply.slice(0, 160) }, 'Respuesta (sin sesión OpenWA, guardada)');
    }
    else {
        const res = await sendTextWithFallback(tenant.openwa_session_id, conversation.chat_id, cleanReply, customer);
        storeMessage(tenant.id, conversation.id, 'out', cleanReply, res.ok ? undefined : { sendError: res.error });
        if (!res.ok)
            logger.error({ err: res.error, tenantId: tenant.id }, 'Error enviando respuesta de WhatsApp');
    }
    const current = getDb().prepare('SELECT turns_date, turns_today FROM conversations WHERE id = ?').get(conversation.id);
    const turnsToday = current.turns_date === today ? current.turns_today : 0;
    getDb()
        .prepare('UPDATE conversations SET turns_date = ?, turns_today = ?, last_outbound_at = ? WHERE id = ?')
        .run(today, turnsToday + 1, new Date().toISOString(), conversation.id);
}
// ── Panel: conversaciones ──────────────────────────────────────────────────
export function setConversationState(tenantId, conversationId, state) {
    getDb().prepare('UPDATE conversations SET state = ? WHERE tenant_id = ? AND id = ?').run(state, tenantId, conversationId);
}
export function setAllConversationsState(tenantId, state) {
    const res = getDb().prepare('UPDATE conversations SET state = ? WHERE tenant_id = ?').run(state, tenantId);
    return Number(res.changes ?? 0);
}
export function listConversations(tenantId, limit = 50) {
    return getDb()
        .prepare(`SELECT c.*, cu.name as customer_name, cu.wa_id as customer_wa_id,
              (SELECT m.body FROM messages m WHERE m.conversation_id = c.id AND m.direction IN ('in', 'out') ORDER BY m.created_at DESC LIMIT 1) as last_message_body
       FROM conversations c
       JOIN customers cu ON cu.id = c.customer_id
       WHERE c.tenant_id = ?
       ORDER BY COALESCE(c.last_inbound_at, c.last_outbound_at, c.created_at) DESC
       LIMIT ?`)
        .all(tenantId, limit);
}
export async function syncConversationsFromOpenWa(tenant, maxChats = 25, maxMessagesPerChat = 20) {
    if (!tenant.openwa_session_id) {
        return {
            ok: false,
            scannedChats: 0,
            totalConversations: 0,
            importedChats: 0,
            importedMessages: 0,
            error: 'La empresa no tiene sesión de WhatsApp configurada',
        };
    }
    const transport = getWhatsAppTransport();
    if (!transport.listRecentChats || !transport.listChatMessages) {
        return {
            ok: false,
            scannedChats: 0,
            totalConversations: 0,
            importedChats: 0,
            importedMessages: 0,
            error: 'El transporte actual no soporta lectura de historial',
        };
    }
    const chatsRes = await transport.listRecentChats(tenant.openwa_session_id, maxChats);
    if (!chatsRes.ok) {
        return {
            ok: false,
            scannedChats: 0,
            totalConversations: 0,
            importedChats: 0,
            importedMessages: 0,
            error: chatsRes.error || 'No se pudo consultar chats de OpenWA',
        };
    }
    const db = getDb();
    let importedChats = 0;
    let importedMessages = 0;
    for (const chatSummary of chatsRes.chats) {
        const phoneDigits = chatSummary.phone?.replace(/[^\d]/g, '') || '';
        const waId = phoneDigits || chatSummary.chatId.replace(/@.*$/, '');
        const customer = upsertCustomer(tenant.id, waId, chatSummary.name);
        if (phoneDigits && !customer.phone) {
            db.prepare('UPDATE customers SET phone = ? WHERE id = ?').run(phoneDigits, customer.id);
        }
        // Por seguridad anti-spam en cuentas vinculadas personales, los chats históricos importados entran en 'handoff'
        const { conversation, created } = upsertConversation(tenant.id, customer.id, chatSummary.chatId, 'handoff');
        if (created)
            importedChats++;
        const msgsRes = await transport.listChatMessages(tenant.openwa_session_id, chatSummary.chatId, maxMessagesPerChat);
        if (!msgsRes.ok)
            continue;
        const existingRows = db
            .prepare('SELECT payload FROM messages WHERE tenant_id = ? AND conversation_id = ? AND payload IS NOT NULL')
            .all(tenant.id, conversation.id);
        const knownIds = new Set();
        for (const row of existingRows) {
            try {
                const parsed = JSON.parse(row.payload);
                if (parsed.waMessageId)
                    knownIds.add(parsed.waMessageId);
                if (parsed.messageId)
                    knownIds.add(parsed.messageId);
            }
            catch {
                /* ignorar payload no JSON */
            }
        }
        const sorted = [...msgsRes.messages].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        let lastInAt = conversation.last_inbound_at;
        let lastOutAt = conversation.last_outbound_at;
        for (const m of sorted) {
            if (!m.body.trim())
                continue;
            const msgKey = m.waMessageId ?? m.id;
            if (knownIds.has(msgKey))
                continue;
            knownIds.add(msgKey);
            storeMessage(tenant.id, conversation.id, m.direction, m.body, { waMessageId: msgKey, syncedFromOpenWa: true }, m.timestamp);
            importedMessages++;
            if (m.direction === 'in' && (!lastInAt || m.timestamp > lastInAt))
                lastInAt = m.timestamp;
            if (m.direction === 'out' && (!lastOutAt || m.timestamp > lastOutAt))
                lastOutAt = m.timestamp;
        }
        if (lastInAt !== conversation.last_inbound_at || lastOutAt !== conversation.last_outbound_at) {
            db.prepare('UPDATE conversations SET last_inbound_at = ?, last_outbound_at = ? WHERE id = ?').run(lastInAt, lastOutAt, conversation.id);
        }
    }
    const totalConversations = Number(db.prepare('SELECT COUNT(*) as c FROM conversations WHERE tenant_id = ?').get(tenant.id).c);
    return {
        ok: true,
        scannedChats: chatsRes.chats.length,
        totalConversations,
        importedChats,
        importedMessages,
    };
}
export function getConversationMessages(tenantId, conversationId) {
    return getDb()
        .prepare("SELECT * FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction IN ('in', 'out') ORDER BY created_at ASC LIMIT 500")
        .all(tenantId, conversationId);
}
