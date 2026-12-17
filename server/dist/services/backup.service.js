import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { dbFeatures } from '../db/schema.js';
import { createZipBuffer, extractZipBuffer } from '../lib/zip.js';
import { buildSearchText } from '../adapters/datasource/normalize.js';
import { listTenants, getTenant } from './tenants.service.js';
import { closeDatabase } from '../db/connection.js';
import { openDatabase } from '../db/index.js';
export function getTenantBackupSummary(tenantId) {
    const db = getDb();
    const count = (sql) => Number(db.prepare(sql).get(tenantId).c);
    return {
        customers: count('SELECT COUNT(*) as c FROM customers WHERE tenant_id = ?'),
        catalog_items: count('SELECT COUNT(*) as c FROM catalog_cache WHERE tenant_id = ?'),
        proformas: count('SELECT COUNT(*) as c FROM proformas WHERE tenant_id = ?'),
        reservations: count('SELECT COUNT(*) as c FROM reservations WHERE tenant_id = ?'),
        tickets_hotel: count("SELECT COUNT(*) as c FROM reservations WHERE tenant_id = ? AND (ticket_numero IS NOT NULL OR voucher_path IS NOT NULL)"),
        medical_records: count('SELECT COUNT(*) as c FROM medical_records WHERE tenant_id = ?'),
        medical_treatments: count('SELECT COUNT(*) as c FROM medical_treatments WHERE tenant_id = ?'),
        conversations: count('SELECT COUNT(*) as c FROM conversations WHERE tenant_id = ?'),
        messages: count('SELECT COUNT(*) as c FROM messages WHERE tenant_id = ?'),
        product_demand: count('SELECT COUNT(*) as c FROM product_demand WHERE tenant_id = ?'),
    };
}
export function exportTenantDataPayload(tenant) {
    const db = getDb();
    const all = (sql) => db.prepare(sql).all(tenant.id);
    const metaRow = db.prepare('SELECT * FROM catalog_meta WHERE tenant_id = ?').get(tenant.id);
    return {
        tenant_meta: {
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            ruc: tenant.ruc,
            phone: tenant.phone,
            email: tenant.email,
            currency_symbol: tenant.currency_symbol,
            igv_enabled: tenant.igv_enabled,
            igv_rate: tenant.igv_rate,
            business_profile: tenant.business_profile,
        },
        catalog_meta: metaRow ?? null,
        catalog_cache: all('SELECT * FROM catalog_cache WHERE tenant_id = ?'),
        customers: all('SELECT * FROM customers WHERE tenant_id = ?'),
        proformas: all('SELECT * FROM proformas WHERE tenant_id = ? ORDER BY created_at ASC'),
        reservations: all('SELECT * FROM reservations WHERE tenant_id = ? ORDER BY fecha ASC, hora ASC'),
        medical_treatments: all('SELECT * FROM medical_treatments WHERE tenant_id = ? ORDER BY created_at ASC'),
        medical_records: all('SELECT * FROM medical_records WHERE tenant_id = ? ORDER BY fecha ASC, created_at ASC'),
        conversations: all('SELECT * FROM conversations WHERE tenant_id = ? ORDER BY created_at ASC'),
        messages: all('SELECT * FROM messages WHERE tenant_id = ? ORDER BY created_at ASC'),
        panel_notifications: all('SELECT * FROM panel_notifications WHERE tenant_id = ? ORDER BY created_at ASC'),
        product_demand: all('SELECT * FROM product_demand WHERE tenant_id = ? ORDER BY created_at ASC'),
        ai_usage: all('SELECT * FROM ai_usage WHERE tenant_id = ? ORDER BY day ASC'),
    };
}
export async function buildTenantExcelBuffer(tenant) {
    const data = exportTenantDataPayload(tenant);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ARM Scroll';
    wb.created = new Date();
    const custById = new Map();
    for (const c of data.customers) {
        custById.set(String(c.id), c);
    }
    // 1. Clientes
    const wsCust = wb.addWorksheet('Clientes');
    wsCust.addRow(['Nombre', 'DNI', 'RUC', 'Teléfono / WhatsApp', 'Dirección', 'Email', 'Alergias', 'Antecedentes', 'Fecha Registro']);
    for (const c of data.customers) {
        wsCust.addRow([
            c.name ?? '',
            c.dni_ruc ?? '',
            c.ruc ?? '',
            c.phone || c.wa_id || '',
            c.address ?? '',
            c.email ?? '',
            c.alergias ?? '',
            c.antecedentes_medicos ?? '',
            c.registered_at ?? c.created_at ?? '',
        ]);
    }
    // 2. Inventario / Catálogo
    const wsCat = wb.addWorksheet('Inventario_Catalogo');
    wsCat.addRow(['SKU', 'Nombre', 'Categoría', 'Stock', 'Precios', 'Atributos']);
    for (const item of data.catalog_cache) {
        wsCat.addRow([
            item.sku ?? '',
            item.nombre ?? '',
            item.categoria ?? '',
            item.stock ?? 'Servicio',
            item.precios ?? '{}',
            item.atributos ?? '{}',
        ]);
    }
    // 3. Proformas / Ventas
    const wsProf = wb.addWorksheet('Proformas_Ventas');
    wsProf.addRow(['Número', 'Fecha', 'Cliente', 'DNI', 'RUC', 'Subtotal', 'IGV', 'Total', 'Estado', 'Dirección Entrega']);
    for (const p of data.proformas) {
        wsProf.addRow([
            p.numero ?? '',
            String(p.created_at ?? '').slice(0, 10),
            p.customer_name ?? '',
            p.customer_dni ?? '',
            p.customer_ruc ?? '',
            p.subtotal ?? 0,
            p.tax ?? 0,
            p.total ?? 0,
            p.status ?? '',
            p.delivery_address ?? '',
        ]);
    }
    // 4. Reservas y Tickets
    const wsRes = wb.addWorksheet('Reservas_Tickets');
    wsRes.addRow([
        'Código',
        'Ticket',
        'Fecha Ingreso',
        'Hora',
        'Noches',
        'Fecha Salida',
        'Cliente',
        'DNI',
        'Teléfono',
        'Servicio',
        'Cuarto / Unidad',
        'Promoción',
        'Personas',
        'Estado Reserva',
        'Estado Pago',
        'Monto Pago',
        'Ref. Pago',
    ]);
    for (const r of data.reservations) {
        wsRes.addRow([
            r.codigo ?? '',
            r.ticket_numero ?? '',
            r.fecha ?? '',
            r.hora ?? '',
            r.noches ?? 1,
            r.fecha_salida ?? '',
            r.customer_name ?? '',
            r.customer_dni ?? '',
            r.customer_phone ?? '',
            r.servicio ?? '',
            r.habitacion_unidad ?? '',
            r.tipo_promocion ?? r.promocion ?? '',
            r.personas ?? 1,
            r.status ?? '',
            r.payment_status ?? 'NO_REQUIERE',
            r.payment_amount ?? '',
            r.payment_ref ?? '',
        ]);
    }
    // 5. Historiales Médicos
    const wsMed = wb.addWorksheet('Historiales_Medicos');
    wsMed.addRow([
        'Fecha',
        'Paciente',
        'DNI',
        'Especialidad',
        'Profesional',
        'Motivo Consulta',
        'Signos Vitales / Pieza',
        'Diagnóstico',
        'Tratamiento',
        'Receta Médica',
        'Indicaciones',
        'Próxima Cita',
    ]);
    for (const m of data.medical_records) {
        const cust = custById.get(String(m.customer_id));
        wsMed.addRow([
            m.fecha ?? '',
            cust?.name ?? '',
            cust?.dni_ruc ?? '',
            m.especialidad ?? '',
            m.profesional ?? '',
            m.motivo_consulta ?? '',
            m.signos_vitales ?? '',
            m.diagnostico ?? '',
            m.tratamiento ?? '',
            m.receta_medica ?? '',
            m.indicaciones ?? '',
            m.proxima_cita ?? '',
        ]);
    }
    // 6. Planes de Tratamiento
    const wsTreat = wb.addWorksheet('Planes_Tratamiento');
    wsTreat.addRow([
        'Paciente',
        'DNI',
        'Tratamiento',
        'Especialidad',
        'Profesional',
        'Sesiones Realizadas',
        'Sesiones Totales',
        'Costo Total',
        'Monto Abonado',
        'Saldo',
        'Estado',
        'Fecha Inicio',
    ]);
    for (const t of data.medical_treatments) {
        const cust = custById.get(String(t.customer_id));
        const costo = Number(t.costo_total ?? 0);
        const abonado = Number(t.monto_abonado ?? 0);
        wsTreat.addRow([
            cust?.name ?? '',
            cust?.dni_ruc ?? '',
            t.nombre ?? '',
            t.especialidad ?? '',
            t.profesional ?? '',
            t.sesiones_realizadas ?? 0,
            t.sesiones_totales ?? 1,
            costo,
            abonado,
            Math.max(0, Number((costo - abonado).toFixed(2))),
            t.estado ?? '',
            t.fecha_inicio ?? '',
        ]);
    }
    const ab = await wb.xlsx.writeBuffer();
    return Buffer.from(ab);
}
function collectDirFiles(dirPath, zipPrefix, maxBytes) {
    const out = [];
    if (!fs.existsSync(dirPath))
        return out;
    let total = 0;
    for (const name of fs.readdirSync(dirPath)) {
        const full = path.join(dirPath, name);
        try {
            const st = fs.statSync(full);
            if (!st.isFile())
                continue;
            if (total + st.size > maxBytes)
                continue;
            out.push({ name: `${zipPrefix}/${name}`, data: fs.readFileSync(full) });
            total += st.size;
        }
        catch {
            /* omitir archivo ilegible */
        }
    }
    return out;
}
export async function buildTenantBackupZip(tenant) {
    const createdAt = new Date().toISOString();
    const counts = getTenantBackupSummary(tenant.id);
    const data = exportTenantDataPayload(tenant);
    const excelBuf = await buildTenantExcelBuffer(tenant);
    const manifest = {
        kind: 'arm-scroll-tenant-backup',
        version: 1,
        createdAt,
        tenantId: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        counts,
    };
    const entries = [
        { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
        { name: 'data.json', data: JSON.stringify(data, null, 2) },
        { name: `resumen-${tenant.slug}.xlsx`, data: excelBuf },
        ...collectDirFiles(path.join(config.paths.proformas, tenant.id), 'archivos/proformas', 20 * 1024 * 1024),
        ...collectDirFiles(path.join(config.paths.tickets, tenant.id), 'archivos/tickets', 20 * 1024 * 1024),
        ...collectDirFiles(path.join(config.paths.vouchers, tenant.id), 'archivos/vouchers', 20 * 1024 * 1024),
        ...collectDirFiles(path.join(config.paths.medical_attachments, tenant.id), 'archivos/medical_attachments', 20 * 1024 * 1024),
    ];
    const stamp = createdAt.slice(0, 19).replace(/[:T]/g, '-');
    const filename = `backup-${tenant.slug}-${stamp}.zip`;
    return { filename, buffer: createZipBuffer(entries), counts };
}
export function restoreTenantBackup(source, input) {
    let tenant;
    let fileBuffer;
    if (typeof source === 'string') {
        tenant = getTenant(source);
        if (!tenant)
            return { ok: false, restored: {}, error: 'Tenant no encontrado' };
    }
    else {
        tenant = source;
    }
    if (input instanceof Buffer) {
        fileBuffer = input;
    }
    else {
        const payload = input && typeof input === 'object' && 'data' in input
            ? input.data
            : input;
        fileBuffer = Buffer.from(JSON.stringify(payload ?? {}), 'utf8');
    }
    return restoreTenantBackupBuffer(tenant, fileBuffer);
}
function restoreTenantBackupBuffer(tenant, fileBuffer) {
    let data;
    let extractedFiles = null;
    let manifestKind;
    try {
        const isZip = fileBuffer.length >= 4 && fileBuffer[0] === 0x50 && fileBuffer[1] === 0x4b;
        if (isZip) {
            extractedFiles = extractZipBuffer(fileBuffer);
            const manifestRaw = extractedFiles.get('manifest.json');
            if (manifestRaw) {
                const parsedManifest = JSON.parse(manifestRaw.toString('utf8'));
                manifestKind = parsedManifest.kind;
            }
            if (manifestKind === 'arm-scroll-platform-backup') {
                return {
                    ok: false,
                    restored: {},
                    error: 'Este archivo es un backup global de plataforma (backup-global-*.zip). Restáuralo desde Super Administrador > Herramientas / Copias de Seguridad > Restaurar Backup Global.',
                };
            }
            const dataBuf = extractedFiles.get('data.json');
            if (!dataBuf)
                return { ok: false, restored: {}, error: 'El ZIP no contiene data.json válido' };
            data = JSON.parse(dataBuf.toString('utf8'));
        }
        else {
            const parsed = JSON.parse(fileBuffer.toString('utf8'));
            if (parsed.manifest?.kind === 'arm-scroll-platform-backup') {
                return { ok: false, restored: {}, error: 'El JSON pertenece a un backup global.' };
            }
            data = (parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed);
        }
    }
    catch (err) {
        return { ok: false, restored: {}, error: `Archivo de respaldo inválido: ${err.message}` };
    }
    const db = getDb();
    const restored = {
        customers: 0,
        catalog_cache: 0,
        proformas: 0,
        reservations: 0,
        medical_treatments: 0,
        medical_records: 0,
        conversations: 0,
        messages: 0,
        product_demand: 0,
        archivos: 0,
    };
    // Escribir archivos adjuntos primero en los directorios propios del tenant
    const profDir = path.join(config.paths.proformas, tenant.id);
    const tktDir = path.join(config.paths.tickets, tenant.id);
    const vchDir = path.join(config.paths.vouchers, tenant.id);
    if (extractedFiles) {
        for (const [entryPath, buf] of extractedFiles.entries()) {
            const base = path.basename(entryPath);
            if (!base)
                continue;
            if (entryPath.startsWith('archivos/proformas/')) {
                fs.mkdirSync(profDir, { recursive: true });
                fs.writeFileSync(path.join(profDir, base), buf);
                restored.archivos += 1;
            }
            else if (entryPath.startsWith('archivos/tickets/')) {
                fs.mkdirSync(tktDir, { recursive: true });
                fs.writeFileSync(path.join(tktDir, base), buf);
                restored.archivos += 1;
            }
            else if (entryPath.startsWith('archivos/vouchers/')) {
                fs.mkdirSync(vchDir, { recursive: true });
                fs.writeFileSync(path.join(vchDir, base), buf);
                restored.archivos += 1;
            }
            else if (entryPath.startsWith('archivos/medical_attachments/')) {
                const medDir = path.join(config.paths.medical_attachments, tenant.id);
                fs.mkdirSync(medDir, { recursive: true });
                fs.writeFileSync(path.join(medDir, base), buf);
                restored.archivos += 1;
            }
        }
    }
    const arr = (k) => Array.isArray(data[k]) ? data[k] : [];
    db.exec('BEGIN');
    try {
        // 1. Clientes
        const insCust = db.prepare(`INSERT INTO customers (id, tenant_id, wa_id, name, phone, dni_ruc, ruc, address, email, notes, alergias, antecedentes_medicos, fecha_nacimiento, grupo_sanguineo, registered_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(tenant_id, wa_id) DO UPDATE SET
         name = COALESCE(excluded.name, customers.name),
         phone = COALESCE(excluded.phone, customers.phone),
         dni_ruc = COALESCE(excluded.dni_ruc, customers.dni_ruc),
         ruc = COALESCE(excluded.ruc, customers.ruc),
         address = COALESCE(excluded.address, customers.address),
         email = COALESCE(excluded.email, customers.email),
         notes = COALESCE(excluded.notes, customers.notes),
         alergias = COALESCE(excluded.alergias, customers.alergias),
         antecedentes_medicos = COALESCE(excluded.antecedentes_medicos, customers.antecedentes_medicos),
         fecha_nacimiento = COALESCE(excluded.fecha_nacimiento, customers.fecha_nacimiento),
         grupo_sanguineo = COALESCE(excluded.grupo_sanguineo, customers.grupo_sanguineo),
         registered_at = COALESCE(customers.registered_at, excluded.registered_at),
         updated_at = excluded.updated_at`);
        const customerIdMap = new Map();
        for (const c of arr('customers')) {
            const oldId = String(c.id ?? '');
            const waId = String(c.wa_id ?? '').trim();
            if (!oldId || !waId)
                continue;
            insCust.run(oldId, tenant.id, waId, c.name ?? null, c.phone ?? null, c.dni_ruc ?? null, c.ruc ?? null, c.address ?? null, c.email ?? null, c.notes ?? null, c.alergias ?? null, c.antecedentes_medicos ?? null, c.fecha_nacimiento ?? null, c.grupo_sanguineo ?? null, c.registered_at ?? null, c.created_at ?? new Date().toISOString(), c.updated_at ?? new Date().toISOString());
            const actual = db.prepare('SELECT id FROM customers WHERE tenant_id = ? AND wa_id = ?').get(tenant.id, waId);
            customerIdMap.set(oldId, actual.id);
            restored.customers += 1;
        }
        // 2. Catálogo
        const catRows = arr('catalog_cache');
        if (catRows.length > 0) {
            const insCat = db.prepare(`INSERT INTO catalog_cache (tenant_id, sku, nombre, categoria, stock, precios, atributos, search_text)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(tenant_id, sku) DO UPDATE SET
           nombre = excluded.nombre,
           categoria = excluded.categoria,
           stock = excluded.stock,
           precios = excluded.precios,
           atributos = excluded.atributos,
           search_text = excluded.search_text`);
            for (const item of catRows) {
                const sku = String(item.sku ?? '').trim();
                if (!sku)
                    continue;
                let preciosObj = {};
                let attrsObj = {};
                try {
                    preciosObj = typeof item.precios === 'string' ? JSON.parse(item.precios) : item.precios ?? {};
                }
                catch {
                    preciosObj = {};
                }
                try {
                    attrsObj = typeof item.atributos === 'string' ? JSON.parse(item.atributos) : item.atributos ?? {};
                }
                catch {
                    attrsObj = {};
                }
                const catalogItem = {
                    sku,
                    nombre: String(item.nombre ?? sku),
                    categoria: String(item.categoria ?? 'General'),
                    stock: item.stock === null || item.stock === undefined ? null : Number(item.stock),
                    precios: preciosObj,
                    atributos: attrsObj,
                };
                const searchText = String(item.search_text ?? '') || buildSearchText(catalogItem);
                insCat.run(tenant.id, sku, catalogItem.nombre, catalogItem.categoria, catalogItem.stock, JSON.stringify(preciosObj), JSON.stringify(attrsObj), searchText);
                restored.catalog_cache += 1;
            }
            if (dbFeatures().fts5) {
                db.prepare('DELETE FROM catalog_fts WHERE tenant_id = ?').run(tenant.id);
                const insFts = db.prepare('INSERT INTO catalog_fts (tenant_id, sku, nombre, categoria, atributos_text) VALUES (?,?,?,?,?)');
                const allCat = db.prepare('SELECT sku, nombre, categoria, search_text FROM catalog_cache WHERE tenant_id = ?').all(tenant.id);
                for (const r of allCat) {
                    insFts.run(tenant.id, r.sku, r.nombre, r.categoria, r.search_text ?? '');
                }
            }
        }
        if (data.catalog_meta && typeof data.catalog_meta === 'object') {
            const cm = data.catalog_meta;
            db.prepare(`INSERT INTO catalog_meta (tenant_id, last_sync_at, items_count, price_visibility, sync_error)
         VALUES (?,?,?,?,?)
         ON CONFLICT(tenant_id) DO UPDATE SET
           last_sync_at = excluded.last_sync_at,
           items_count = excluded.items_count,
           price_visibility = excluded.price_visibility,
           sync_error = excluded.sync_error`).run(tenant.id, cm.last_sync_at ?? null, Number(cm.items_count ?? restored.catalog_cache), cm.price_visibility ?? '{}', cm.sync_error ?? null);
        }
        // 3. Conversaciones & Mensajes
        const insConv = db.prepare(`INSERT OR IGNORE INTO conversations (id, tenant_id, customer_id, chat_id, state, turns_date, turns_today, last_inbound_at, last_outbound_at, context, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
        const validConvIds = new Set();
        for (const cv of arr('conversations')) {
            const id = String(cv.id ?? '');
            const custId = customerIdMap.get(String(cv.customer_id ?? '')) ?? String(cv.customer_id ?? '');
            if (!id || !custId)
                continue;
            insConv.run(id, tenant.id, custId, cv.chat_id ?? `${custId}@c.us`, cv.state === 'handoff' ? 'handoff' : 'bot', cv.turns_date ?? null, Number(cv.turns_today ?? 0), cv.last_inbound_at ?? null, cv.last_outbound_at ?? null, cv.context ?? '{}', cv.created_at ?? new Date().toISOString());
            validConvIds.add(id);
            restored.conversations += 1;
        }
        const insMsg = db.prepare(`INSERT OR IGNORE INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at)
       VALUES (?,?,?,?,?,?,?,?)`);
        for (const m of arr('messages')) {
            const id = String(m.id ?? '');
            const convId = String(m.conversation_id ?? '');
            if (!id || !validConvIds.has(convId))
                continue;
            insMsg.run(id, tenant.id, convId, m.direction ?? 'in', m.kind ?? 'text', m.body ?? null, m.payload ?? null, m.created_at ?? new Date().toISOString());
            restored.messages += 1;
        }
        // 4. Proformas
        const insProf = db.prepare(`INSERT OR IGNORE INTO proformas (id, tenant_id, conversation_id, customer_id, numero, customer_name, customer_phone, customer_dni, customer_ruc, delivery_address, stock_deducted, sold_at, items, subtotal, tax, total, currency_symbol, status, pdf_path, valid_until, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        for (const p of arr('proformas')) {
            const id = String(p.id ?? '');
            const numero = String(p.numero ?? '');
            if (!id || !numero)
                continue;
            const mappedCust = p.customer_id ? customerIdMap.get(String(p.customer_id)) ?? null : null;
            const oldPdf = p.pdf_path ? path.join(profDir, path.basename(String(p.pdf_path))) : null;
            const pdfPath = oldPdf && fs.existsSync(oldPdf) ? oldPdf : null;
            insProf.run(id, tenant.id, p.conversation_id && validConvIds.has(String(p.conversation_id)) ? p.conversation_id : null, mappedCust, numero, p.customer_name ?? null, p.customer_phone ?? null, p.customer_dni ?? null, p.customer_ruc ?? null, p.delivery_address ?? null, Number(p.stock_deducted ?? 0), p.sold_at ?? null, typeof p.items === 'string' ? p.items : JSON.stringify(p.items ?? []), Number(p.subtotal ?? 0), Number(p.tax ?? 0), Number(p.total ?? 0), p.currency_symbol ?? tenant.currency_symbol ?? 'S/', p.status ?? 'ENVIADA', pdfPath, p.valid_until ?? null, p.created_at ?? new Date().toISOString(), p.updated_at ?? new Date().toISOString());
            restored.proformas += 1;
        }
        // 5. Reservas & Tickets
        const insRes = db.prepare(`INSERT OR IGNORE INTO reservations (id, tenant_id, conversation_id, customer_id, codigo, customer_name, customer_phone, customer_dni, customer_address, reminded_at, servicio, fecha, hora, duracion_min, personas, noches, fecha_salida, payment_status, payment_amount, payment_ref, promocion, ticket_numero, habitacion_unidad, tipo_promocion, voucher_path, voucher_mime, ticket_pdf_path, motivo_consulta, notas, status, source, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        for (const r of arr('reservations')) {
            const id = String(r.id ?? '');
            const codigo = String(r.codigo ?? '');
            if (!id || !codigo)
                continue;
            const mappedCust = r.customer_id ? customerIdMap.get(String(r.customer_id)) ?? null : null;
            const oldVoucher = r.voucher_path ? path.join(vchDir, path.basename(String(r.voucher_path))) : null;
            const voucherPath = oldVoucher && fs.existsSync(oldVoucher) ? oldVoucher : null;
            const oldTicket = r.ticket_pdf_path ? path.join(tktDir, path.basename(String(r.ticket_pdf_path))) : null;
            const ticketPdfPath = oldTicket && fs.existsSync(oldTicket) ? oldTicket : null;
            insRes.run(id, tenant.id, r.conversation_id && validConvIds.has(String(r.conversation_id)) ? r.conversation_id : null, mappedCust, codigo, r.customer_name ?? null, r.customer_phone ?? null, r.customer_dni ?? null, r.customer_address ?? null, r.reminded_at ?? null, r.servicio ?? null, r.fecha, r.hora, Number(r.duracion_min ?? 60), Number(r.personas ?? 1), Number(r.noches ?? 1), r.fecha_salida ?? null, r.payment_status ?? 'NO_REQUIERE', r.payment_amount ?? null, r.payment_ref ?? null, r.promocion ?? null, r.ticket_numero ?? null, r.habitacion_unidad ?? null, r.tipo_promocion ?? null, voucherPath, r.voucher_mime ?? null, ticketPdfPath, r.motivo_consulta ?? null, r.notas ?? null, r.status ?? 'PENDIENTE', r.source ?? 'whatsapp', r.created_at ?? new Date().toISOString(), r.updated_at ?? new Date().toISOString());
            restored.reservations += 1;
        }
        // 6. Planes de Tratamiento & Historiales Médicos
        const insTreat = db.prepare(`INSERT OR IGNORE INTO medical_treatments (id, tenant_id, customer_id, nombre, especialidad, profesional, diagnostico_base, plan_detalle, sesiones_totales, sesiones_realizadas, costo_total, monto_abonado, estado, fecha_inicio, fecha_fin_estimada, notas, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        for (const t of arr('medical_treatments')) {
            const id = String(t.id ?? '');
            const mappedCust = customerIdMap.get(String(t.customer_id ?? ''));
            if (!id || !mappedCust)
                continue;
            insTreat.run(id, tenant.id, mappedCust, t.nombre ?? 'Tratamiento', t.especialidad ?? null, t.profesional ?? null, t.diagnostico_base ?? null, t.plan_detalle ?? null, Number(t.sesiones_totales ?? 1), Number(t.sesiones_realizadas ?? 0), Number(t.costo_total ?? 0), Number(t.monto_abonado ?? 0), t.estado ?? 'EN_CURSO', t.fecha_inicio ?? new Date().toISOString().slice(0, 10), t.fecha_fin_estimada ?? null, t.notas ?? null, t.created_at ?? new Date().toISOString(), t.updated_at ?? new Date().toISOString());
            restored.medical_treatments += 1;
        }
        const insMed = db.prepare(`INSERT OR IGNORE INTO medical_records (id, tenant_id, customer_id, reservation_id, treatment_id, fecha, especialidad, motivo_consulta, antecedentes_alergias, signos_vitales, diagnostico, tratamiento, receta_medica, indicaciones, proxima_cita, profesional, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        for (const m of arr('medical_records')) {
            const id = String(m.id ?? '');
            const mappedCust = customerIdMap.get(String(m.customer_id ?? ''));
            if (!id || !mappedCust)
                continue;
            insMed.run(id, tenant.id, mappedCust, m.reservation_id ?? null, m.treatment_id ?? null, m.fecha ?? new Date().toISOString().slice(0, 10), m.especialidad ?? null, m.motivo_consulta ?? null, m.antecedentes_alergias ?? null, m.signos_vitales ?? null, m.diagnostico ?? null, m.tratamiento ?? null, m.receta_medica ?? null, m.indicaciones ?? null, m.proxima_cita ?? null, m.profesional ?? null, m.created_at ?? new Date().toISOString(), m.updated_at ?? new Date().toISOString());
            restored.medical_records += 1;
        }
        // 7. Demanda sin stock
        const insDem = db.prepare(`INSERT OR IGNORE INTO product_demand (id, tenant_id, conversation_id, customer_id, customer_name, customer_phone, label, label_key, sku, cantidad, reason, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        for (const d of arr('product_demand')) {
            const id = String(d.id ?? '');
            if (!id)
                continue;
            insDem.run(id, tenant.id, d.conversation_id ?? null, d.customer_id ? customerIdMap.get(String(d.customer_id)) ?? null : null, d.customer_name ?? null, d.customer_phone ?? null, d.label ?? 'Producto', d.label_key ?? 'producto', d.sku ?? null, Number(d.cantidad ?? 1), d.reason ?? 'sin_modelo', d.status ?? 'pendiente', d.created_at ?? new Date().toISOString(), d.updated_at ?? new Date().toISOString());
            restored.product_demand += 1;
        }
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        return { ok: false, restored, error: `Error restaurando respaldo: ${err.message}` };
    }
    return { ok: true, restored };
}
function collectRecursiveFiles(rootDir, zipPrefix, maxBytes) {
    const out = [];
    if (!fs.existsSync(rootDir))
        return out;
    let total = 0;
    const walk = (dir, rel) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
                if (entry.name === 'backups')
                    continue;
                walk(full, nextRel);
            }
            else if (entry.isFile()) {
                try {
                    const st = fs.statSync(full);
                    if (total + st.size > maxBytes)
                        continue;
                    out.push({ name: `${zipPrefix}/${nextRel}`, data: fs.readFileSync(full) });
                    total += st.size;
                }
                catch {
                    /* ignorar */
                }
            }
        }
    };
    walk(rootDir, '');
    return out;
}
export async function buildPlatformBackupZip() {
    const createdAt = new Date().toISOString();
    const db = getDb();
    const tenants = listTenants();
    // Snapshot consistente de SQLite
    fs.mkdirSync(config.paths.backups, { recursive: true });
    const tmpSnap = path.join(config.paths.backups, `_tmp_snap_${Date.now()}.db`);
    let dbBuffer;
    try {
        try {
            const escaped = tmpSnap.replace(/'/g, "''");
            db.exec(`VACUUM INTO '${escaped}'`);
            dbBuffer = fs.readFileSync(tmpSnap);
        }
        catch {
            try {
                db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
            }
            catch {
                /* continuar */
            }
            dbBuffer = fs.readFileSync(config.paths.sqlite);
        }
    }
    finally {
        if (fs.existsSync(tmpSnap))
            fs.unlinkSync(tmpSnap);
    }
    // Excel resumen global
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Empresas');
    ws.addRow([
        'ID',
        'Empresa',
        'Slug',
        'RUC',
        'Plan',
        'Estado',
        'Modo',
        'Vence',
        'Clientes',
        'Catálogo',
        'Proformas',
        'Reservas',
        'Historias Médicas',
        'Tratamientos',
    ]);
    const tenantEntries = [];
    for (const t of tenants) {
        const sum = getTenantBackupSummary(t.id);
        ws.addRow([
            t.id,
            t.name,
            t.slug,
            t.ruc ?? '',
            t.plan,
            t.status,
            t.business_profile?.modo_negocio ?? 'ventas',
            t.valid_until ?? '',
            sum.customers,
            sum.catalog_items,
            sum.proformas,
            sum.reservations,
            sum.medical_records,
            sum.medical_treatments,
        ]);
        tenantEntries.push({
            name: `empresas/${t.slug}-data.json`,
            data: JSON.stringify(exportTenantDataPayload(t), null, 2),
        });
    }
    const globalExcel = Buffer.from(await wb.xlsx.writeBuffer());
    const manifest = {
        kind: 'arm-scroll-platform-backup',
        version: 1,
        createdAt,
        tenantsCount: tenants.length,
    };
    const entries = [
        { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
        { name: 'database/plataforma.db', data: dbBuffer },
        { name: 'resumen-global-empresas.xlsx', data: globalExcel },
        ...tenantEntries,
        ...collectRecursiveFiles(config.paths.uploads, 'archivos/uploads', 25 * 1024 * 1024),
        ...collectRecursiveFiles(config.paths.proformas, 'archivos/proformas', 25 * 1024 * 1024),
        ...collectRecursiveFiles(config.paths.tickets, 'archivos/tickets', 25 * 1024 * 1024),
        ...collectRecursiveFiles(config.paths.vouchers, 'archivos/vouchers', 25 * 1024 * 1024),
        ...collectRecursiveFiles(config.paths.medical_attachments, 'archivos/medical_attachments', 25 * 1024 * 1024),
    ];
    const stamp = createdAt.slice(0, 19).replace(/[:T]/g, '-');
    const filename = `backup-global-armscroll-${stamp}.zip`;
    return { filename, buffer: createZipBuffer(entries), manifest };
}
export async function saveBackupSnapshot(opts) {
    if (opts.scope === 'global') {
        const { filename, buffer } = await buildPlatformBackupZip();
        const outPath = path.join(config.paths.backups, filename);
        fs.writeFileSync(outPath, buffer);
        return {
            filename,
            sizeBytes: buffer.length,
            createdAt: new Date().toISOString(),
            kind: 'GLOBAL',
        };
    }
    const { filename, buffer } = await buildTenantBackupZip(opts.tenant);
    const outPath = path.join(config.paths.backups, filename);
    fs.writeFileSync(outPath, buffer);
    return {
        filename,
        sizeBytes: buffer.length,
        createdAt: new Date().toISOString(),
        kind: 'EMPRESA',
    };
}
export function listSavedBackups() {
    if (!fs.existsSync(config.paths.backups))
        return [];
    const files = fs
        .readdirSync(config.paths.backups)
        .filter((f) => /^[a-zA-Z0-9._-]+\.zip$/.test(f))
        .map((filename) => {
        const st = fs.statSync(path.join(config.paths.backups, filename));
        return {
            filename,
            sizeBytes: st.size,
            createdAt: st.mtime.toISOString(),
            kind: (filename.startsWith('backup-global-') ? 'GLOBAL' : 'EMPRESA'),
        };
    });
    return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function resolveSavedBackupPath(filename) {
    if (!/^[a-zA-Z0-9._-]+\.zip$/.test(filename))
        return null;
    const full = path.join(config.paths.backups, filename);
    if (!fs.existsSync(full))
        return null;
    return full;
}
export function deleteSavedBackup(filename) {
    const full = resolveSavedBackupPath(filename);
    if (!full)
        return false;
    fs.unlinkSync(full);
    return true;
}
/** Exporta los datos completos de una empresa por su id, en formato { tenant, data }. */
export function exportTenantBackup(tenantId) {
    const tenant = getTenant(tenantId);
    if (!tenant)
        return null;
    return {
        tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
        data: exportTenantDataPayload(tenant),
    };
}
/** Construye el ZIP completo de respaldo de una empresa por su id. */
export async function buildTenantBackupZipById(tenantId) {
    const tenant = getTenant(tenantId);
    if (!tenant)
        return null;
    return buildTenantBackupZip(tenant);
}
// ── Backup global de la base SQLite (super admin) ──────────────────────────
/** Crea un snapshot .db consistente (VACUUM INTO) y devuelve su ruta. */
export function createPlatformSqliteBackupFile() {
    const db = getDb();
    fs.mkdirSync(config.paths.backups, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const outPath = path.join(config.paths.backups, `plataforma-${stamp}.db`);
    const escaped = outPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
    return outPath;
}
const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'utf8');
async function createPreRestoreSafetyBackup() {
    if (!fs.existsSync(config.paths.sqlite))
        return null;
    try {
        const { buffer } = await buildPlatformBackupZip();
        const stamp = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${Math.random().toString(16).slice(2, 6)}`;
        const filename = `backup-global-pre-restore-${stamp}.zip`;
        fs.mkdirSync(config.paths.backups, { recursive: true });
        fs.writeFileSync(path.join(config.paths.backups, filename), buffer);
        return filename;
    }
    catch {
        return null;
    }
}
function dbHasTable(db, table) {
    const row = db
        .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
    return Boolean(row?.ok);
}
function dbTableColumns(db, table) {
    if (!dbHasTable(db, table))
        return [];
    const rows = db.prepare(`PRAGMA table_info(${table})`).all();
    return rows.map((r) => r.name);
}
function safeCopyZipEntries(zipFiles, overwriteExisting) {
    if (!zipFiles)
        return 0;
    let restoredFiles = 0;
    const dirTargets = [
        ['archivos/uploads/', config.paths.uploads],
        ['archivos/proformas/', config.paths.proformas],
        ['archivos/tickets/', config.paths.tickets],
        ['archivos/vouchers/', config.paths.vouchers],
        ['archivos/medical_attachments/', config.paths.medical_attachments],
    ];
    for (const [entryPath, buf] of zipFiles.entries()) {
        for (const [prefix, destRoot] of dirTargets) {
            if (!entryPath.startsWith(prefix))
                continue;
            const rel = entryPath.slice(prefix.length);
            if (!rel || rel.endsWith('/'))
                continue;
            const rootResolved = path.resolve(destRoot);
            const destFile = path.resolve(rootResolved, rel);
            if (!destFile.startsWith(rootResolved + path.sep))
                continue;
            if (!overwriteExisting && fs.existsSync(destFile))
                break;
            fs.mkdirSync(path.dirname(destFile), { recursive: true });
            fs.writeFileSync(destFile, buf);
            restoredFiles += 1;
            break;
        }
    }
    return restoredFiles;
}
/**
 * Restaura la plataforma desde un archivo .zip de backup global
 * (`backup-global-armscroll-*.zip`) o directamente desde un .db / .sqlite.
 *
 * Por defecto (`mode = 'merge'`) fusiona de forma no destructiva:
 * - Crea primero una copia de seguridad automática (`backup-global-pre-restore-*.zip`).
 * - Conserva intactas las empresas y datos ya existentes en la base viva.
 * - Solo agrega empresas y registros del respaldo que no existan aún.
 */
export async function restorePlatformSqliteBackupBuffer(fileBuffer, options = {}) {
    const mode = options.mode === 'replace' ? 'replace' : 'merge';
    const isZip = fileBuffer.length >= 4 && fileBuffer[0] === 0x50 && fileBuffer[1] === 0x4b;
    let sqliteBuffer = fileBuffer;
    let zipFiles = null;
    if (isZip) {
        try {
            zipFiles = extractZipBuffer(fileBuffer);
        }
        catch (err) {
            throw new Error(`El archivo ZIP está dañado o es inválido: ${err.message}`);
        }
        const manifestRaw = zipFiles.get('manifest.json');
        if (manifestRaw) {
            try {
                const parsed = JSON.parse(manifestRaw.toString('utf8'));
                if (parsed.kind === 'arm-scroll-tenant-backup') {
                    throw new Error('Este ZIP corresponde al backup de una sola empresa, no a un backup global. Restáuralo desde el panel de esa empresa.');
                }
            }
            catch (err) {
                if (err.message.includes('sola empresa'))
                    throw err;
            }
        }
        const dbEntry = zipFiles.get('database/plataforma.db') ??
            Array.from(zipFiles.entries()).find(([entryName]) => /(?:^|\/)[^/]+\.(?:db|sqlite|sqlite3)$/i.test(entryName))?.[1];
        if (!dbEntry) {
            throw new Error('El archivo ZIP no contiene una base de datos SQLite válida (database/plataforma.db).');
        }
        sqliteBuffer = dbEntry;
    }
    if (sqliteBuffer.length < 100 || !sqliteBuffer.subarray(0, 16).equals(SQLITE_HEADER)) {
        throw new Error('El archivo no es una base de datos SQLite válida (.zip global o .db)');
    }
    // Verificar integridad antes de tocar nada: abrir la copia temporal con SQLite.
    fs.mkdirSync(path.dirname(config.paths.sqlite), { recursive: true });
    const tmpPath = `${config.paths.sqlite}.restore-${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, sqliteBuffer);
    try {
        const check = openDatabase(tmpPath, { independent: true });
        const integrity = check.prepare('PRAGMA integrity_check').get();
        if (integrity?.integrity_check !== 'ok') {
            check.close();
            throw new Error('La base de datos subida está corrupta (integrity_check falló)');
        }
        check.close();
    }
    catch (err) {
        if (fs.existsSync(tmpPath))
            fs.unlinkSync(tmpPath);
        if (err.message.includes('integrity_check'))
            throw err;
        throw new Error(`Base de datos inválida: ${err.message}`);
    }
    // Siempre guardar copia automática previa antes de restaurar
    const preRestoreBackup = await createPreRestoreSafetyBackup();
    if (mode === 'replace') {
        closeDatabase();
        const walPath = `${config.paths.sqlite}-wal`;
        const shmPath = `${config.paths.sqlite}-shm`;
        for (const p of [walPath, shmPath]) {
            if (fs.existsSync(p)) {
                try {
                    fs.unlinkSync(p);
                }
                catch {
                    /* continuar */
                }
            }
        }
        try {
            fs.renameSync(tmpPath, config.paths.sqlite);
        }
        catch {
            fs.copyFileSync(tmpPath, config.paths.sqlite);
            if (fs.existsSync(tmpPath))
                fs.unlinkSync(tmpPath);
        }
        const restoredFiles = safeCopyZipEntries(zipFiles, true);
        const db = getDb();
        let tenantsCount = 0;
        try {
            tenantsCount = Number(db.prepare('SELECT COUNT(*) as c FROM tenants').get()?.c ?? 0);
        }
        catch {
            tenantsCount = 0;
        }
        return {
            ok: true,
            mode,
            path: config.paths.sqlite,
            format: isZip ? 'zip' : 'db',
            restoredFiles,
            tenantsCount,
            addedTenants: tenantsCount,
            preservedTenants: 0,
            preRestoreBackup,
        };
    }
    // Modo 'merge' (no destructivo): conserva empresas y registros existentes, agrega los faltantes.
    const liveDb = getDb();
    const backupDb = openDatabase(tmpPath, { independent: true });
    let addedTenants = 0;
    let preservedTenants = 0;
    try {
        const tenantIdMap = new Map();
        const customerIdMap = new Map();
        liveDb.exec('BEGIN');
        try {
            // 1. Empresas (tenants)
            if (dbHasTable(backupDb, 'tenants')) {
                const liveTenantCols = new Set(dbTableColumns(liveDb, 'tenants'));
                const backupTenantCols = dbTableColumns(backupDb, 'tenants').filter((c) => liveTenantCols.has(c));
                const liveUsedSessions = new Set(liveDb.prepare('SELECT openwa_session_id FROM tenants WHERE openwa_session_id IS NOT NULL').all().map((r) => r.openwa_session_id));
                const insTenantStmt = liveDb.prepare(`INSERT OR IGNORE INTO tenants (${backupTenantCols.join(', ')}) VALUES (${backupTenantCols.map(() => '?').join(', ')})`);
                const backupTenants = backupDb.prepare('SELECT * FROM tenants').all();
                for (const bt of backupTenants) {
                    const bId = String(bt.id ?? '');
                    const bSlug = String(bt.slug ?? '');
                    if (!bId || !bSlug)
                        continue;
                    const existing = liveDb
                        .prepare('SELECT id FROM tenants WHERE id = ? OR lower(slug) = lower(?) LIMIT 1')
                        .get(bId, bSlug);
                    if (existing) {
                        tenantIdMap.set(bId, existing.id);
                        preservedTenants += 1;
                        continue;
                    }
                    const rowCopy = { ...bt };
                    if (typeof rowCopy.openwa_session_id === 'string' && liveUsedSessions.has(rowCopy.openwa_session_id)) {
                        rowCopy.openwa_session_id = null;
                    }
                    else if (typeof rowCopy.openwa_session_id === 'string' && rowCopy.openwa_session_id) {
                        liveUsedSessions.add(rowCopy.openwa_session_id);
                    }
                    const res = insTenantStmt.run(...backupTenantCols.map((c) => rowCopy[c] ?? null));
                    if (Number(res.changes) > 0) {
                        tenantIdMap.set(bId, bId);
                        addedTenants += 1;
                    }
                }
            }
            // 2. Clientes (customers)
            if (dbHasTable(backupDb, 'customers') && tenantIdMap.size > 0) {
                const liveCols = new Set(dbTableColumns(liveDb, 'customers'));
                const cols = dbTableColumns(backupDb, 'customers').filter((c) => liveCols.has(c));
                const insCust = liveDb.prepare(`INSERT OR IGNORE INTO customers (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare('SELECT * FROM customers').all();
                for (const r of rows) {
                    const oldTid = String(r.tenant_id ?? '');
                    const liveTid = tenantIdMap.get(oldTid);
                    const oldCid = String(r.id ?? '');
                    const waId = String(r.wa_id ?? '').trim();
                    if (!liveTid || !oldCid || !waId)
                        continue;
                    const existingCust = liveDb
                        .prepare('SELECT id FROM customers WHERE tenant_id = ? AND wa_id = ?')
                        .get(liveTid, waId);
                    if (existingCust) {
                        customerIdMap.set(`${oldTid}::${oldCid}`, existingCust.id);
                        continue;
                    }
                    const copy = { ...r, tenant_id: liveTid };
                    insCust.run(...cols.map((c) => copy[c] ?? null));
                    const inserted = liveDb
                        .prepare('SELECT id FROM customers WHERE tenant_id = ? AND wa_id = ?')
                        .get(liveTid, waId);
                    if (inserted) {
                        customerIdMap.set(`${oldTid}::${oldCid}`, inserted.id);
                    }
                }
            }
            const validConvIds = new Set(liveDb.prepare('SELECT id FROM conversations').all().map((r) => r.id));
            // 3. Conversaciones
            if (dbHasTable(backupDb, 'conversations') && tenantIdMap.size > 0) {
                const liveCols = new Set(dbTableColumns(liveDb, 'conversations'));
                const cols = dbTableColumns(backupDb, 'conversations').filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO conversations (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare('SELECT * FROM conversations').all();
                for (const r of rows) {
                    const oldTid = String(r.tenant_id ?? '');
                    const liveTid = tenantIdMap.get(oldTid);
                    const oldCid = String(r.customer_id ?? '');
                    const mappedCid = customerIdMap.get(`${oldTid}::${oldCid}`);
                    const convId = String(r.id ?? '');
                    if (!liveTid || !mappedCid || !convId)
                        continue;
                    const copy = { ...r, tenant_id: liveTid, customer_id: mappedCid };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                    const liveConv = liveDb.prepare('SELECT id FROM conversations WHERE id = ?').get(convId);
                    if (liveConv)
                        validConvIds.add(liveConv.id);
                }
            }
            // 4. Mensajes
            if (dbHasTable(backupDb, 'messages') && tenantIdMap.size > 0) {
                const liveCols = new Set(dbTableColumns(liveDb, 'messages'));
                const cols = dbTableColumns(backupDb, 'messages').filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO messages (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare('SELECT * FROM messages').all();
                for (const r of rows) {
                    const liveTid = tenantIdMap.get(String(r.tenant_id ?? ''));
                    const convId = String(r.conversation_id ?? '');
                    if (!liveTid || !convId || !validConvIds.has(convId))
                        continue;
                    const copy = { ...r, tenant_id: liveTid };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                }
            }
            // 5. Proformas & Reservas (FK nullable a conversation_id y customer_id)
            for (const tableName of ['proformas', 'reservations']) {
                if (!dbHasTable(backupDb, tableName) || tenantIdMap.size === 0)
                    continue;
                const liveCols = new Set(dbTableColumns(liveDb, tableName));
                const cols = dbTableColumns(backupDb, tableName).filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO ${tableName} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare(`SELECT * FROM ${tableName}`).all();
                for (const r of rows) {
                    const oldTid = String(r.tenant_id ?? '');
                    const liveTid = tenantIdMap.get(oldTid);
                    if (!liveTid)
                        continue;
                    const mappedCust = r.customer_id ? customerIdMap.get(`${oldTid}::${String(r.customer_id)}`) ?? null : null;
                    const mappedConv = r.conversation_id && validConvIds.has(String(r.conversation_id)) ? r.conversation_id : null;
                    const copy = { ...r, tenant_id: liveTid, customer_id: mappedCust, conversation_id: mappedConv };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                }
            }
            // 6. Catálogo & Meta
            for (const tableName of ['catalog_cache', 'catalog_meta', 'panel_notifications', 'ai_usage']) {
                if (!dbHasTable(backupDb, tableName) || tenantIdMap.size === 0)
                    continue;
                const liveCols = new Set(dbTableColumns(liveDb, tableName));
                const cols = dbTableColumns(backupDb, tableName).filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO ${tableName} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare(`SELECT * FROM ${tableName}`).all();
                for (const r of rows) {
                    const liveTid = tenantIdMap.get(String(r.tenant_id ?? ''));
                    if (!liveTid)
                        continue;
                    const copy = { ...r, tenant_id: liveTid };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                }
            }
            // 7. Demanda sin stock
            if (dbHasTable(backupDb, 'product_demand') && tenantIdMap.size > 0) {
                const liveCols = new Set(dbTableColumns(liveDb, 'product_demand'));
                const cols = dbTableColumns(backupDb, 'product_demand').filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO product_demand (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare('SELECT * FROM product_demand').all();
                for (const r of rows) {
                    const oldTid = String(r.tenant_id ?? '');
                    const liveTid = tenantIdMap.get(oldTid);
                    if (!liveTid)
                        continue;
                    const mappedCust = r.customer_id ? customerIdMap.get(`${oldTid}::${String(r.customer_id)}`) ?? null : null;
                    const copy = { ...r, tenant_id: liveTid, customer_id: mappedCust };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                }
            }
            // 8. Tratamientos e historiales clínicos
            for (const tableName of ['medical_treatments', 'medical_records']) {
                if (!dbHasTable(backupDb, tableName) || tenantIdMap.size === 0)
                    continue;
                const liveCols = new Set(dbTableColumns(liveDb, tableName));
                const cols = dbTableColumns(backupDb, tableName).filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO ${tableName} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const rows = backupDb.prepare(`SELECT * FROM ${tableName}`).all();
                for (const r of rows) {
                    const oldTid = String(r.tenant_id ?? '');
                    const liveTid = tenantIdMap.get(oldTid);
                    const mappedCust = customerIdMap.get(`${oldTid}::${String(r.customer_id ?? '')}`);
                    if (!liveTid || !mappedCust)
                        continue;
                    const copy = { ...r, tenant_id: liveTid, customer_id: mappedCust };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                }
            }
            if (dbHasTable(backupDb, 'medical_record_attachments') && tenantIdMap.size > 0) {
                const liveCols = new Set(dbTableColumns(liveDb, 'medical_record_attachments'));
                const cols = dbTableColumns(backupDb, 'medical_record_attachments').filter((c) => liveCols.has(c));
                const insStmt = liveDb.prepare(`INSERT OR IGNORE INTO medical_record_attachments (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                const validRecIds = new Set(liveDb.prepare('SELECT id FROM medical_records').all().map((r) => r.id));
                const rows = backupDb.prepare('SELECT * FROM medical_record_attachments').all();
                for (const r of rows) {
                    const oldTid = String(r.tenant_id ?? '');
                    const liveTid = tenantIdMap.get(oldTid);
                    const mappedCust = customerIdMap.get(`${oldTid}::${String(r.customer_id ?? '')}`);
                    const recId = String(r.medical_record_id ?? '');
                    if (!liveTid || !mappedCust || !recId || !validRecIds.has(recId))
                        continue;
                    const copy = { ...r, tenant_id: liveTid, customer_id: mappedCust };
                    insStmt.run(...cols.map((c) => copy[c] ?? null));
                }
            }
            // 9. Ajustes de plataforma faltantes (sin sobreescribir los actuales)
            if (dbHasTable(backupDb, 'platform_settings')) {
                const insSet = liveDb.prepare('INSERT OR IGNORE INTO platform_settings (key, value_enc, updated_at) VALUES (?, ?, ?)');
                const rows = backupDb.prepare('SELECT key, value_enc, updated_at FROM platform_settings').all();
                for (const r of rows) {
                    insSet.run(r.key, r.value_enc, r.updated_at);
                }
            }
            // 10. Sincronizar índice FTS5 para tenants agregados/fusionados
            if (dbFeatures().fts5 && tenantIdMap.size > 0) {
                const delFts = liveDb.prepare('DELETE FROM catalog_fts WHERE tenant_id = ?');
                const insFts = liveDb.prepare('INSERT INTO catalog_fts (tenant_id, sku, nombre, categoria, atributos_text) VALUES (?,?,?,?,?)');
                const getCat = liveDb.prepare('SELECT sku, nombre, categoria, search_text FROM catalog_cache WHERE tenant_id = ?');
                for (const liveTid of new Set(tenantIdMap.values())) {
                    delFts.run(liveTid);
                    const catRows = getCat.all(liveTid);
                    for (const cr of catRows) {
                        insFts.run(liveTid, cr.sku, cr.nombre, cr.categoria, cr.search_text ?? '');
                    }
                }
            }
            liveDb.exec('COMMIT');
        }
        catch (err) {
            liveDb.exec('ROLLBACK');
            throw err;
        }
    }
    finally {
        try {
            backupDb.close();
        }
        catch {
            /* ignorar */
        }
        if (fs.existsSync(tmpPath)) {
            try {
                fs.unlinkSync(tmpPath);
            }
            catch {
                /* ignorar */
            }
        }
    }
    // Copiar solo archivos faltantes sin sobrescribir logos o adjuntos vigentes
    const restoredFiles = safeCopyZipEntries(zipFiles, false);
    const tenantsCount = Number(liveDb.prepare('SELECT COUNT(*) as c FROM tenants').get()?.c ?? 0);
    return {
        ok: true,
        mode,
        path: config.paths.sqlite,
        format: isZip ? 'zip' : 'db',
        restoredFiles,
        tenantsCount,
        addedTenants,
        preservedTenants,
        preRestoreBackup,
    };
}
/**
 * Vacía los datos operativos de una empresa (clientes, catálogo, proformas, reservas,
 * conversaciones, historiales médicos, demanda, notificaciones y archivos operativos)
 * creando antes un respaldo automático de seguridad y manteniendo intacta su cuenta,
 * credenciales, licencia, logo, configuración del negocio y sesión de WhatsApp.
 */
export async function clearTenantOperationalData(tenantId) {
    const tenant = getTenant(tenantId);
    if (!tenant)
        throw new Error('Empresa no encontrada');
    const safety = await saveBackupSnapshot({ scope: 'tenant', tenant });
    const db = getDb();
    const cleared = {};
    const tablesByTenant = [
        'messages',
        'conversations',
        'proformas',
        'reservations',
        'medical_record_attachments',
        'medical_records',
        'medical_treatments',
        'customers',
        'catalog_cache',
        'catalog_meta',
        'panel_notifications',
        'product_demand',
        'ai_usage',
    ];
    db.exec('BEGIN');
    try {
        for (const table of tablesByTenant) {
            const res = db.prepare(`DELETE FROM ${table} WHERE tenant_id = ?`).run(tenantId);
            cleared[table] = Number(res.changes ?? 0);
        }
        if (dbFeatures().fts5) {
            db.prepare('DELETE FROM catalog_fts WHERE tenant_id = ?').run(tenantId);
        }
        if (tenant.openwa_session_id) {
            db.prepare('DELETE FROM webhook_events WHERE session_id = ?').run(tenant.openwa_session_id);
        }
        if (tenant.openwa_uuid) {
            db.prepare('DELETE FROM webhook_events WHERE session_id = ?').run(tenant.openwa_uuid);
        }
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    // Limpiar archivos operativos en disco, preservando siempre el logo de la empresa
    for (const dir of [
        path.join(config.paths.proformas, tenantId),
        path.join(config.paths.tickets, tenantId),
        path.join(config.paths.vouchers, tenantId),
        path.join(config.paths.medical_attachments, tenantId),
    ]) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    const uploadsTenantDir = path.join(config.paths.uploads, tenantId);
    if (fs.existsSync(uploadsTenantDir)) {
        for (const entry of fs.readdirSync(uploadsTenantDir, { withFileTypes: true })) {
            if (entry.isFile() && /^logo-/i.test(entry.name))
                continue;
            fs.rmSync(path.join(uploadsTenantDir, entry.name), { recursive: true, force: true });
        }
    }
    return {
        ok: true,
        tenantId,
        tenantName: tenant.name,
        safetyBackup: safety.filename,
        cleared,
    };
}
// ── Backups guardados filtrados por empresa (panel) ────────────────────────
export function backupBelongsToTenant(slug, filename) {
    return filename.startsWith(`backup-${slug}-`);
}
export function listSavedBackupsForTenant(slug) {
    return listSavedBackups().filter((b) => backupBelongsToTenant(slug, b.filename));
}
export function resolveSavedBackupPathForTenant(slug, filename) {
    if (!backupBelongsToTenant(slug, filename))
        return null;
    return resolveSavedBackupPath(filename);
}
