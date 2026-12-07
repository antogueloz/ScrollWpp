import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import type {
  CustomerRow,
  MedicalRecordRow,
  MedicalTreatmentRow,
  Proforma,
  ReservationRow,
  ReservationSettings,
  Tenant,
} from '../../types.js';
import { resolveUploadPath } from '../datasource/files.js';
import { getCatalogPdfConfig, listCategorizedCatalogForPdf } from '../../services/catalog.service.js';
import type { ArmPdfSpec, PdfCatalogColumn, PdfProformaSpec } from './vector-pdf.js';

function escapeHtml(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatCompanyMeta(parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(' · ');
}

function serializeSpecScript(spec: ArmPdfSpec): string {
  const safeJson = JSON.stringify(spec).replace(/<\/script>/gi, '<\\/script>');
  return `<script type="application/json" id="arm-pdf-spec">${safeJson}</script>`;
}

function money(n: number, symbol: string): string {
  return `${symbol} ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Convierte el logo en un data URI para que funcione con Gotenberg y con puppeteer. */
async function logoDataUri(logoUrl: string | null): Promise<string | null> {
  if (!logoUrl) return null;
  try {
    if (logoUrl.startsWith('/files/')) {
      const local = resolveUploadPath(logoUrl.replace(/^\/files\//, ''));
      if (!fs.existsSync(local)) return null;
      const ext = path.extname(local).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.svg' ? 'image/svg+xml' : 'application/octet-stream';
      return `data:${mime};base64,${fs.readFileSync(local).toString('base64')}`;
    }
    if (/^https?:\/\//.test(logoUrl)) {
      const res = await fetch(logoUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      const mime = res.headers.get('content-type') ?? 'image/png';
      const buf = Buffer.from(await res.arrayBuffer());
      return `data:${mime};base64,${buf.toString('base64')}`;
    }
  } catch {
    return null;
  }
  return null;
}

export interface RenderProformaInput {
  tenant: Tenant;
  proforma: Proforma;
  customerName: string;
  customerPhone: string;
}

/** Plantilla HTML de proforma con la marca de cada empresa (SPEC §1.5). */
export async function renderProformaHtml(input: RenderProformaInput): Promise<string> {
  const { tenant, proforma, customerName, customerPhone } = input;
  const symbol = tenant.currency_symbol || 'S/';
  const logo = await logoDataUri(tenant.logo_url);
  const bp = tenant.business_profile;
  const cuentas = bp.cuentas_pago ?? [];

  const rows = proforma.items
    .map(
      (item, i) => `
      <tr>
        <td class="c">${i + 1}</td>
        <td><span class="sku">${escapeHtml(item.sku)}</span> ${escapeHtml(item.nombre)}</td>
        <td class="c">${item.cantidad}</td>
        <td class="r">${money(item.precio_unitario, symbol)}</td>
        <td class="r">${money(item.precio_unitario * item.cantidad, symbol)}</td>
      </tr>`,
    )
    .join('');

  // Iniciales de la empresa como marca visual cuando aún no hay logo cargado
  const initials = tenant.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const discountAmount = Number(proforma.discount ?? 0);
  const discountRows =
    discountAmount > 0
      ? `<div class="tr"><span>Subtotal</span><span>${money(proforma.subtotal, symbol)}</span></div>
         <div class="tr" style="color:#15803d;font-weight:600;"><span>Descuento${proforma.discount_label ? ` (${escapeHtml(proforma.discount_label)})` : ''}</span><span>- ${money(discountAmount, symbol)}</span></div>`
      : '';

  const igvRows =
    proforma.tax > 0
      ? `<div class="tr"><span>Base imponible</span><span>${money(proforma.total - proforma.tax, symbol)}</span></div>
         <div class="tr"><span>IGV (${Math.round(tenant.igv_rate * 100)}%)</span><span>${money(proforma.tax, symbol)}</span></div>`
      : '';

  const cuentasHtml = `<div class="pagos">
         <h3>Formas de pago (Yape / Plin / Transferencia Bancaria / Interbancaria)</h3>
         ${
           cuentas.length
             ? cuentas
                 .map((c) => {
                   const banco = c.banco && !c.tipo.toLowerCase().includes(c.banco.toLowerCase()) ? ` (${escapeHtml(c.banco)})` : '';
                   const cci = c.cci?.trim() ? ` · CCI: ${escapeHtml(c.cci.trim())}` : '';
                   return `<div class="cuenta"><b>${escapeHtml(c.tipo)}${banco}</b> — Titular: ${escapeHtml(c.titular)} — ${escapeHtml(c.numero)}${cci}</div>`;
                 })
                 .join('')
             : '<div class="cuenta">Yape/Plin, transferencia bancaria o interbancaria (CCI) — consultar medios de pago con un asesor.</div>'
         }
         <div class="cuenta" style="margin-top:6px;color:#475569;font-size:11px;">Una vez realizado el pago, envía la foto de tu voucher por WhatsApp para confirmar y preparar tu envío.</div>
       </div>`;

  const metaLine = formatCompanyMeta([
    tenant.ruc ? `RUC: ${tenant.ruc}` : null,
    tenant.phone ? `Tel: ${tenant.phone}` : null,
    tenant.email || null,
    bp.direccion || null,
  ]);

  const proformaSpec: PdfProformaSpec = {
    kind: 'proforma',
    companyName: tenant.name,
    initials: initials || 'AR',
    metaLine,
    logoDataUri: logo,
    numero: proforma.numero,
    statusLabel: proforma.status,
    createdAt: proforma.created_at.slice(0, 10),
    validUntil: proforma.valid_until ?? '-',
    currencySymbol: symbol,
    customer: {
      name: customerName || 'Cliente',
      dni: proforma.customer_dni,
      ruc: proforma.customer_ruc,
      phone: customerPhone,
      address: proforma.delivery_address,
    },
    items: proforma.items.map((item, i) => ({
      index: i + 1,
      sku: item.sku,
      nombre: item.nombre,
      cantidad: item.cantidad,
      unitPrice: money(item.precio_unitario, symbol),
      lineTotal: money(item.precio_unitario * item.cantidad, symbol),
    })),
    totals: {
      ...(discountAmount > 0
        ? {
            subtotal: money(proforma.subtotal, symbol),
            discountLabel: `Descuento${proforma.discount_label ? ` (${proforma.discount_label})` : ''}`,
            discountAmount: money(discountAmount, symbol),
          }
        : {}),
      ...(proforma.tax > 0
        ? {
            baseImponible: money(proforma.total - proforma.tax, symbol),
            igvLabel: `IGV (${Math.round(tenant.igv_rate * 100)}%)`,
            igvAmount: money(proforma.tax, symbol),
          }
        : {}),
      total: money(proforma.total, symbol),
    },
    paymentAccounts: cuentas.map((c) => {
      const banco = c.banco && !c.tipo.toLowerCase().includes(c.banco.toLowerCase()) ? ` (${c.banco})` : '';
      const cci = c.cci?.trim() ? ` · CCI: ${c.cci.trim()}` : '';
      return { title: `${c.tipo}${banco}`, detail: `Titular: ${c.titular} — ${c.numero}${cci}` };
    }),
    paymentHint: 'Una vez realizado el pago, envía la foto de tu voucher por WhatsApp para confirmar y preparar tu envío.',
    footerNote: bp.notas_adicionales || 'Gracias por su preferencia.',
  };

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #0f172a; font-size: 13px; padding: 28px 32px; background: #fff; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #2563eb; padding-bottom: 16px; }
  .brand img { max-height: 60px; max-width: 210px; margin-bottom: 4px; }
  .brand h1 { font-size: 20px; color: #1e3a8a; }
  .brand .mono { display: inline-flex; align-items: center; justify-content: center; width: 52px; height: 52px; border-radius: 12px; background: #2563eb; color: #fff; font-size: 20px; font-weight: 700; letter-spacing: 1px; margin-bottom: 6px; }
  .brand .meta { color: #64748b; font-size: 11px; margin-top: 4px; }
  .doc { text-align: right; background: #eff6ff; border: 1px solid #93c5fd; border-radius: 8px; padding: 10px 14px; }
  .doc .titulo { font-size: 14px; font-weight: 700; letter-spacing: 0.8px; color: #0f172a; }
  .doc .numero { font-size: 16px; color: #2563eb; font-weight: 700; margin-top: 2px; }
  .doc .validez { font-size: 11px; color: #475569; margin-top: 4px; }
  .cliente { margin-top: 18px; display: flex; justify-content: space-between; gap: 20px; font-size: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; }
  .cliente b { color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 18px; border: 1px solid #e2e8f0; }
  th { background: #0f172a; color: #fff; text-align: left; padding: 8px 10px; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.5px; }
  td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-size: 12px; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  td.c { text-align: center; } td.r { text-align: right; }
  .sku { color: #64748b; font-size: 10px; display: block; font-family: Consolas, monospace; }
  .totales { margin-top: 16px; margin-left: auto; width: 270px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
  .tr { display: flex; justify-content: space-between; padding: 7px 12px; color: #334155; border-bottom: 1px solid #f1f5f9; }
  .tr.total { background: #1e3a8a; color: #fff; border-bottom: none; padding: 10px 12px; font-size: 15px; font-weight: 700; }
  .pagos { margin-top: 22px; border: 1px solid #bfdbfe; background: #eff6ff; border-radius: 8px; padding: 14px 16px; }
  .pagos h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #1e3a8a; margin-bottom: 8px; }
  .cuenta { font-size: 12px; padding: 3px 0; color: #1e293b; }
  .pie { margin-top: 24px; border-top: 1px solid #e2e8f0; padding-top: 10px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  ${serializeSpecScript(proformaSpec)}
  <div class="header">
    <div class="brand">
      ${logo ? `<img src="${logo}" alt="logo" />` : `<div class="mono">${escapeHtml(initials)}</div>`}
      <h1>${escapeHtml(tenant.name)}</h1>
      <div class="meta">${escapeHtml(metaLine)}</div>
    </div>
    <div class="doc">
      <div class="titulo">PROFORMA COMERCIAL</div>
      <div class="numero">${escapeHtml(proforma.numero)}</div>
      <div class="validez">Válida hasta: ${escapeHtml(proforma.valid_until ?? '-')}</div>
    </div>
  </div>

  <div class="cliente">
    <div>
      <b>Cliente:</b> ${escapeHtml(customerName)}<br />
      ${proforma.customer_dni ? `<b>DNI:</b> ${escapeHtml(proforma.customer_dni)}<br />` : ''}
      ${proforma.customer_ruc ? `<b>RUC:</b> ${escapeHtml(proforma.customer_ruc)}<br />` : ''}
      ${proforma.delivery_address ? `<b>Entrega / Envío:</b> ${escapeHtml(proforma.delivery_address)}<br />` : ''}
      <b>WhatsApp:</b> ${escapeHtml(customerPhone)}
    </div>
    <div><b>Fecha:</b> ${escapeHtml(proforma.created_at.slice(0, 10))}</div>
  </div>

  <table>
    <thead>
      <tr><th style="width:30px">#</th><th>Producto</th><th style="width:60px">Cant.</th><th style="width:110px">P.Unit</th><th style="width:120px">Importe</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="totales">
    ${discountRows}
    ${igvRows}
    <div class="tr total"><span>TOTAL</span><span>${money(proforma.total, symbol)}</span></div>
  </div>

  ${cuentasHtml}

  <div class="pie">
    <span>${bp.notas_adicionales ? escapeHtml(bp.notas_adicionales) : 'Gracias por su preferencia.'}</span>
    <span>${escapeHtml(tenant.name)}</span>
  </div>
</body>
</html>`;
}

function fileDataUri(filePath?: string | null, mimeHint?: string | null): string | null {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const ext = path.extname(filePath).toLowerCase();
    const mime =
      mimeHint ||
      (ext === '.png'
        ? 'image/png'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.gif'
              ? 'image/gif'
              : 'application/octet-stream');
    if (!mime.startsWith('image/')) return null;
    return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
  } catch {
    return null;
  }
}

/** Plantilla HTML del Ticket Oficial de Reserva de Hotel con voucher adjunto. */
export async function renderHotelTicketHtml(input: {
  tenant: Tenant;
  reservation: ReservationRow;
  settings: Required<ReservationSettings>;
}): Promise<string> {
  const { tenant, reservation: r, settings } = input;
  const symbol = tenant.currency_symbol || 'S/';
  const logo = await logoDataUri(tenant.logo_url);
  const bp = tenant.business_profile;
  const voucherUri = fileDataUri(r.voucher_path, r.voucher_mime);
  const cuentas = bp.cuentas_pago ?? [];

  const paymentLabel =
    r.payment_status === 'PAGADO'
      ? 'PAGADO Y CONFIRMADO'
      : r.payment_status === 'COMPROBANTE_RECIBIDO'
        ? 'COMPROBANTE EN VALIDACIÓN'
        : r.payment_status === 'PENDIENTE_PAGO'
          ? 'PENDIENTE DE PAGO'
          : r.status;

  const badgeBg =
    r.payment_status === 'PAGADO' ? '#dcfce7' : r.payment_status === 'COMPROBANTE_RECIBIDO' ? '#dbeafe' : '#fef3c7';
  const badgeColor =
    r.payment_status === 'PAGADO' ? '#166534' : r.payment_status === 'COMPROBANTE_RECIBIDO' ? '#1e40af' : '#92400e';

  const voucherSection = voucherUri
    ? `<div class="box">
         <h3>Comprobante / Voucher de Pago Adjunto</h3>
         <p class="muted">Referencia: ${escapeHtml(r.payment_ref || 'Imagen adjunta')}</p>
         <div style="margin-top:8px;"><img src="${voucherUri}" alt="Voucher de pago" style="max-height:240px; max-width:100%; border:1px solid #cbd5e1; border-radius:6px;" /></div>
       </div>`
    : r.voucher_path && fs.existsSync(r.voucher_path)
      ? `<div class="box">
           <h3>Comprobante / Voucher Adjunto</h3>
           <p>Archivo adjunto: <b>${escapeHtml(path.basename(r.voucher_path))}</b> · Ref: ${escapeHtml(r.payment_ref || '-')}</p>
         </div>`
      : r.payment_ref
        ? `<div class="box">
             <h3>Referencia de Pago</h3>
             <p>${escapeHtml(r.payment_ref)}</p>
           </div>`
        : cuentas.length > 0 && r.payment_status === 'PENDIENTE_PAGO'
          ? `<div class="box">
               <h3>Cuentas Oficiales para Pago</h3>
               ${cuentas.map((c) => `<div><b>${escapeHtml(c.tipo)}</b> — ${escapeHtml(c.titular)} — ${escapeHtml(c.numero)}</div>`).join('')}
             </div>`
          : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #0f172a; font-size: 13px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #1e3a8a; padding-bottom: 14px; }
  .brand img { max-height: 56px; max-width: 200px; }
  .brand h1 { font-size: 19px; color: #1e3a8a; }
  .meta { font-size: 11px; color: #475569; margin-top: 4px; }
  .doc { text-align: right; }
  .doc .titulo { font-size: 20px; font-weight: 700; color: #0f172a; }
  .doc .numero { font-size: 15px; font-weight: 700; color: #1d4ed8; margin-top: 3px; }
  .badge { display: inline-block; margin-top: 6px; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: ${badgeBg}; color: ${badgeColor}; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 18px; }
  .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; margin-top: 14px; background: #ffffff; }
  .box h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #1e3a8a; margin-bottom: 6px; }
  .row { margin: 4px 0; font-size: 12px; }
  .muted { color: #64748b; font-size: 11px; }
  .total { margin-top: 8px; font-size: 15px; font-weight: 700; color: #0f172a; }
  .pie { margin-top: 24px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 10px; }
</style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${logo ? `<img src="${logo}" alt="logo" />` : `<h1>${escapeHtml(tenant.name)}</h1>`}
      ${logo ? `<h1>${escapeHtml(tenant.name)}</h1>` : ''}
      <div class="meta">
        ${tenant.ruc ? `RUC: ${escapeHtml(tenant.ruc)}` : ''} ${tenant.phone ? `· Tel: ${escapeHtml(tenant.phone)}` : ''}
        ${bp.direccion ? `· ${escapeHtml(bp.direccion)}` : ''}
      </div>
    </div>
    <div class="doc">
      <div class="titulo">TICKET DE RESERVA</div>
      <div class="numero">${escapeHtml(r.ticket_numero || r.codigo)}</div>
      <div class="muted">Código reserva: ${escapeHtml(r.codigo)}</div>
      <span class="badge">${escapeHtml(paymentLabel)}</span>
    </div>
  </div>

  <div class="grid">
    <div class="box" style="margin-top:0;">
      <h3>Datos del Huésped</h3>
      <div class="row"><b>Titular:</b> ${escapeHtml(r.customer_name || '-')}</div>
      <div class="row"><b>DNI:</b> ${escapeHtml(r.customer_dni || '-')}</div>
      <div class="row"><b>WhatsApp:</b> ${escapeHtml(r.customer_phone || '-')}</div>
      <div class="row"><b>Dirección:</b> ${escapeHtml(r.customer_address || '-')}</div>
      <div class="row"><b>Huéspedes:</b> ${r.personas} persona(s)</div>
    </div>
    <div class="box" style="margin-top:0;">
      <h3>Detalle de Estadía y Cuarto</h3>
      <div class="row"><b>Cuarto / Unidad:</b> ${escapeHtml(r.habitacion_unidad || 'Por asignar en recepción')}</div>
      <div class="row"><b>Habitación / Servicio:</b> ${escapeHtml(r.servicio || settings.etiqueta)}</div>
      <div class="row"><b>Promoción / Paquete:</b> ${escapeHtml(r.tipo_promocion || r.promocion || 'Tarifa estándar')}</div>
      <div class="row"><b>Check-in:</b> ${escapeHtml(r.fecha)} · ${escapeHtml(r.hora)}</div>
      <div class="row"><b>Check-out:</b> ${escapeHtml(r.fecha_salida || r.fecha)} · ${escapeHtml(settings.hora_checkout)} (${r.noches || 1} noche(s))</div>
      <div class="total">Monto total / adelanto: ${r.payment_amount !== null && r.payment_amount !== undefined ? money(r.payment_amount, symbol) : 'Por confirmar'}</div>
    </div>
  </div>

  ${voucherSection}

  ${r.notas ? `<div class="box"><h3>Observaciones</h3><p>${escapeHtml(r.notas)}</p></div>` : ''}

  <div class="pie">
    <span>Presenta este ticket en recepción al momento del check-in.</span>
    <span>${escapeHtml(tenant.name)}</span>
  </div>
</body>
</html>`;
}

/** Plantilla HTML de Historia Clínica y Planes de Tratamiento del paciente. */
export async function renderClinicalHistoryHtml(input: {
  tenant: Tenant;
  customer: CustomerRow;
  treatments: MedicalTreatmentRow[];
  records: MedicalRecordRow[];
}): Promise<string> {
  const { tenant, customer, treatments, records } = input;
  const symbol = tenant.currency_symbol || 'S/';
  const logo = await logoDataUri(tenant.logo_url);
  const bp = tenant.business_profile;

  const treatRows = treatments
    .map(
      (t) => `
      <tr>
        <td><b>${escapeHtml(t.nombre)}</b>${t.especialidad ? `<br/><span class="muted">${escapeHtml(t.especialidad)}</span>` : ''}</td>
        <td>${escapeHtml(t.profesional || '-')}</td>
        <td class="c">${t.sesiones_realizadas} / ${t.sesiones_totales}</td>
        <td class="r">${money(t.costo_total, symbol)}</td>
        <td class="r">${money(t.monto_abonado, symbol)}</td>
        <td class="c">${escapeHtml(t.estado)}</td>
      </tr>`,
    )
    .join('');

  const recBlocks = records
    .map(
      (rec) => `
      <div class="rec">
        <div class="rec-head">
          <span><b>${escapeHtml(rec.fecha)}</b> ${rec.especialidad ? `· ${escapeHtml(rec.especialidad)}` : ''}</span>
          <span class="muted">${escapeHtml(rec.profesional || 'Profesional asignado')}</span>
        </div>
        ${rec.signos_vitales ? `<div class="rec-line"><b>Signos vitales / Pieza:</b> ${escapeHtml(rec.signos_vitales)}</div>` : ''}
        ${rec.motivo_consulta ? `<div class="rec-line"><b>Motivo:</b> ${escapeHtml(rec.motivo_consulta)}</div>` : ''}
        ${rec.diagnostico ? `<div class="rec-line"><b>Diagnóstico:</b> ${escapeHtml(rec.diagnostico)}</div>` : ''}
        ${rec.tratamiento ? `<div class="rec-line"><b>Tratamiento / Procedimiento:</b> ${escapeHtml(rec.tratamiento)}</div>` : ''}
        ${rec.receta_medica ? `<div class="rec-line"><b>Receta médica:</b> ${escapeHtml(rec.receta_medica)}</div>` : ''}
        ${rec.indicaciones ? `<div class="rec-line"><b>Indicaciones:</b> ${escapeHtml(rec.indicaciones)}</div>` : ''}
        ${rec.proxima_cita ? `<div class="rec-line"><b>Próximo control:</b> ${escapeHtml(rec.proxima_cita)}</div>` : ''}
      </div>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #0f172a; font-size: 12px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0f766e; padding-bottom: 12px; }
  .brand img { max-height: 52px; max-width: 190px; }
  .brand h1 { font-size: 18px; color: #0f766e; }
  .meta { font-size: 11px; color: #475569; margin-top: 3px; }
  .doc { text-align: right; }
  .doc .titulo { font-size: 18px; font-weight: 700; color: #0f172a; }
  .muted { color: #64748b; font-size: 11px; }
  .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 11px 14px; margin-top: 14px; }
  .box h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #0f766e; margin-bottom: 6px; }
  .alergia { margin-top: 8px; padding: 6px 10px; border-radius: 5px; background: #ffe4e6; color: #9f1239; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #0f766e; color: #fff; padding: 6px 8px; font-size: 11px; text-align: left; }
  td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-size: 11px; }
  td.c { text-align: center; } td.r { text-align: right; }
  .rec { border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; margin-top: 10px; page-break-inside: avoid; }
  .rec-head { display: flex; justify-content: space-between; border-bottom: 1px solid #f1f5f9; padding-bottom: 4px; margin-bottom: 6px; }
  .rec-line { margin: 3px 0; font-size: 11.5px; }
  .pie { margin-top: 22px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${logo ? `<img src="${logo}" alt="logo" />` : `<h1>${escapeHtml(tenant.name)}</h1>`}
      ${logo ? `<h1>${escapeHtml(tenant.name)}</h1>` : ''}
      <div class="meta">
        ${tenant.ruc ? `RUC: ${escapeHtml(tenant.ruc)}` : ''} ${tenant.phone ? `· Tel: ${escapeHtml(tenant.phone)}` : ''}
        ${bp.direccion ? `· ${escapeHtml(bp.direccion)}` : ''}
      </div>
    </div>
    <div class="doc">
      <div class="titulo">HISTORIA CLÍNICA</div>
      <div class="muted">Emitido: ${new Date().toISOString().slice(0, 10)}</div>
    </div>
  </div>

  <div class="box">
    <h3>Datos del Paciente</h3>
    <div><b>Nombre:</b> ${escapeHtml(customer.name || customer.wa_id)} · <b>DNI:</b> ${escapeHtml(customer.dni_ruc || '-')} · <b>Teléfono:</b> ${escapeHtml(customer.phone || customer.wa_id)}</div>
    <div style="margin-top:4px;"><b>Fecha Nac.:</b> ${escapeHtml(customer.fecha_nacimiento || '-')} · <b>Grupo Sanguíneo:</b> ${escapeHtml(customer.grupo_sanguineo || '-')} · <b>Dirección:</b> ${escapeHtml(customer.address || '-')}</div>
    ${customer.antecedentes_medicos ? `<div style="margin-top:4px;"><b>Antecedentes:</b> ${escapeHtml(customer.antecedentes_medicos)}</div>` : ''}
    ${customer.alergias ? `<div class="alergia">Alergias registradas: ${escapeHtml(customer.alergias)}</div>` : ''}
  </div>

  <div class="box">
    <h3>Planes de Tratamiento (${treatments.length})</h3>
    ${
      treatments.length === 0
        ? '<p class="muted">Sin planes de tratamiento registrados.</p>'
        : `<table>
             <thead><tr><th>Tratamiento</th><th>Profesional</th><th>Sesiones</th><th>Costo</th><th>Abonado</th><th>Estado</th></tr></thead>
             <tbody>${treatRows}</tbody>
           </table>`
    }
  </div>

  <div class="box">
    <h3>Evoluciones y Consultas (${records.length})</h3>
    ${records.length === 0 ? '<p class="muted">Sin evoluciones registradas.</p>' : recBlocks}
  </div>

  <div class="pie">
    <span>Documento clínico confidencial.</span>
    <span>${escapeHtml(tenant.name)}</span>
  </div>
</body>
</html>`;
}

/** Plantilla HTML del Catálogo de Productos por categorías según columnas configuradas por la empresa. */
export async function renderCatalogHtml(tenant: Tenant): Promise<{ html: string; totalItems: number; categoriesCount: number }> {
  const cfg = getCatalogPdfConfig(tenant);
  const { categories, totalItems } = listCategorizedCatalogForPdf(tenant);
  const symbol = tenant.currency_symbol || 'S/';
  const logo = await logoDataUri(tenant.logo_url);
  const bp = tenant.business_profile;

  const initials = tenant.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  // Garantiza al menos una columna descriptiva visible
  const showMarca = cfg.mostrar_marca;
  const showModelo = cfg.mostrar_modelo || (!cfg.mostrar_marca && !cfg.mostrar_nombre && !cfg.mostrar_sku);
  const showCalidad = cfg.mostrar_calidad;
  const showNombre = cfg.mostrar_nombre;
  const showSku = cfg.mostrar_sku;
  const showStock = cfg.mostrar_stock;
  const showPrecio = cfg.mostrar_precio;

  const headers: string[] = [];
  const specColumns: PdfCatalogColumn[] = [];
  if (showSku) {
    headers.push('<th style="width:95px">Código</th>');
    specColumns.push({ key: 'sku', label: 'Código', align: 'left', weight: 1.5 });
  }
  if (showMarca) {
    headers.push('<th>Marca</th>');
    specColumns.push({ key: 'marca', label: 'Marca', align: 'left', weight: 1.4 });
  }
  if (showModelo) {
    headers.push('<th>Modelo</th>');
    specColumns.push({ key: 'modelo', label: 'Modelo', align: 'left', weight: 3.4 });
  }
  if (showCalidad) {
    headers.push('<th>Calidad</th>');
    specColumns.push({ key: 'calidad', label: 'Calidad', align: 'center', weight: 1.45 });
  }
  if (showNombre) {
    headers.push('<th>Producto</th>');
    specColumns.push({ key: 'nombre', label: 'Producto', align: 'left', weight: 2.8 });
  }
  if (showStock) {
    headers.push('<th style="width:75px;text-align:right">Stock</th>');
    specColumns.push({ key: 'stock', label: 'Stock', align: 'center', weight: 0.95 });
  }
  if (showPrecio) {
    headers.push('<th style="width:105px;text-align:right">Precio</th>');
    specColumns.push({ key: 'precio', label: 'Precio', align: 'right', weight: 1.35 });
  }

  const activeRules = (bp.reglas_descuento ?? []).filter(
    (r) => r && r.activo !== false && Number(r.cantidad_minima) > 0 && Number(r.valor_descuento) > 0,
  );
  const discountLines = activeRules.map((r) => {
    const scope =
      r.aplica_a === 'todo'
        ? 'Todo el catálogo'
        : r.aplica_a === 'categoria'
          ? `Categoría: ${r.valor_filtro || ''}`
          : `SKU: ${r.valor_filtro || ''}`;
    const desc =
      r.tipo_descuento === 'monto_fijo_unidad'
        ? `${money(Number(r.valor_descuento), symbol)} menos por unidad`
        : `${Number(r.valor_descuento)}% de descuento sobre el total`;
    return `${scope} · Llevando ${r.cantidad_minima}+ unidades: ${desc}`;
  });

  const discountsHtml =
    cfg.mostrar_descuentos && activeRules.length > 0
      ? `<div class="descuentos">
           <h3>Descuentos por Cantidad / Volumen</h3>
           ${activeRules
             .map((r) => {
               const scope =
                 r.aplica_a === 'todo'
                   ? 'Todo el catálogo'
                   : r.aplica_a === 'categoria'
                     ? `Categoría: ${escapeHtml(r.valor_filtro || '')}`
                     : `SKU: ${escapeHtml(r.valor_filtro || '')}`;
               const desc =
                 r.tipo_descuento === 'monto_fijo_unidad'
                   ? `${money(Number(r.valor_descuento), symbol)} menos por unidad`
                   : `${Number(r.valor_descuento)}% de descuento sobre el total`;
               return `<div class="desc-row"><b>${scope}</b> · Llevando <b>${r.cantidad_minima}+</b> unidades: <b>${desc}</b></div>`;
             })
             .join('')}
         </div>`
      : '';

  const updatedDate = new Date().toISOString().slice(0, 10);
  const catalogMetaLine = formatCompanyMeta([
    tenant.ruc ? `RUC: ${tenant.ruc}` : null,
    tenant.phone ? `Tel: ${tenant.phone}` : null,
    tenant.email || null,
    bp.direccion || null,
  ]);

  const catalogSpec: ArmPdfSpec = {
    kind: 'catalog',
    companyName: tenant.name,
    initials: initials || 'AR',
    metaLine: catalogMetaLine,
    logoDataUri: logo,
    updatedAt: updatedDate,
    totalItems,
    discounts: cfg.mostrar_descuentos ? discountLines : [],
    columns: specColumns,
    categories: categories.map((cat) => ({
      categoria: cat.categoria,
      items: cat.items.map((it) => ({
        sku: it.sku,
        marca: it.parsedAttrs.marca || '-',
        modelo: it.parsedAttrs.modelo || it.nombre,
        calidad: it.parsedAttrs.calidad || '-',
        nombre: it.nombre,
        stock: it.stock === null ? 'Disp.' : String(it.stock),
        precio: it.publicPrice !== null ? money(it.publicPrice, symbol) : 'Consultar',
      })),
    })),
    footerNote: 'Precios referenciales sujetos a disponibilidad de stock.',
  };

  const categoriesHtml =
    categories.length === 0
      ? '<div class="empty">No hay productos disponibles en el catálogo en este momento.</div>'
      : categories
          .map((cat) => {
            const rowsHtml = cat.items
              .map((it) => {
                const cells: string[] = [];
                if (showSku) cells.push(`<td class="mono">${escapeHtml(it.sku)}</td>`);
                if (showMarca) cells.push(`<td>${escapeHtml(it.parsedAttrs.marca)}</td>`);
                if (showModelo) cells.push(`<td class="bold">${escapeHtml(it.parsedAttrs.modelo)}</td>`);
                if (showCalidad) cells.push(`<td><span class="pill">${escapeHtml(it.parsedAttrs.calidad || '-')}</span></td>`);
                if (showNombre) cells.push(`<td>${escapeHtml(it.nombre)}</td>`);
                if (showStock) cells.push(`<td class="r">${it.stock === null ? 'Disponible' : String(it.stock)}</td>`);
                if (showPrecio) cells.push(`<td class="r bold price">${it.publicPrice !== null ? money(it.publicPrice, symbol) : 'Consultar'}</td>`);
                return `<tr>${cells.join('')}</tr>`;
              })
              .join('');

            return `<div class="cat-block">
              <div class="cat-title">${escapeHtml(cat.categoria)} <span>(${cat.items.length})</span></div>
              <table>
                <thead><tr>${headers.join('')}</tr></thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>`;
          })
          .join('');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #0f172a; font-size: 12px; padding: 28px; background: #fff; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #2563eb; padding-bottom: 14px; margin-bottom: 16px; }
  .brand img { max-height: 54px; max-width: 190px; }
  .brand .mono-badge { display: inline-flex; align-items: center; justify-content: center; width: 46px; height: 46px; border-radius: 10px; background: #2563eb; color: #fff; font-size: 18px; font-weight: 700; margin-bottom: 4px; }
  .brand h1 { font-size: 18px; color: #1e3a8a; }
  .brand .meta { color: #64748b; font-size: 10.5px; margin-top: 3px; }
  .doc { text-align: right; background: #eff6ff; border: 1px solid #93c5fd; border-radius: 8px; padding: 8px 12px; }
  .doc .titulo { font-size: 15px; font-weight: 700; color: #0f172a; letter-spacing: 0.5px; }
  .doc .sub { font-size: 11px; color: #1e3a8a; font-weight: 600; margin-top: 3px; }
  .descuentos { margin-bottom: 18px; border: 1px solid #86efac; background: #f0fdf4; border-radius: 8px; padding: 10px 14px; }
  .descuentos h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px; color: #166534; margin-bottom: 5px; }
  .desc-row { font-size: 11.5px; color: #14532d; padding: 2px 0; }
  .cat-block { margin-bottom: 18px; page-break-inside: avoid; }
  .cat-title { font-size: 13px; font-weight: 700; color: #1e3a8a; background: #eff6ff; border-left: 4px solid #2563eb; padding: 7px 12px; margin-bottom: 6px; border-radius: 0 6px 6px 0; }
  .cat-title span { font-weight: 500; color: #64748b; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; }
  th { background: #0f172a; color: #fff; text-align: left; padding: 7px 8px; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.4px; }
  td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-size: 11.5px; }
  tr:nth-child(even) td { background: #f8fafc; }
  td.r { text-align: right; }
  td.mono { font-family: Consolas, monospace; font-size: 10.5px; color: #475569; }
  td.bold { font-weight: 600; color: #0f172a; }
  td.price { color: #047857; }
  .pill { display: inline-block; border-radius: 999px; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 1px 7px; font-size: 10px; font-weight: 600; color: #334155; }
  .empty { padding: 20px; text-align: center; color: #64748b; border: 1px dashed #cbd5e1; border-radius: 8px; }
  .pie { margin-top: 22px; border-top: 1px solid #e2e8f0; padding-top: 10px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  ${serializeSpecScript(catalogSpec)}
  <div class="header">
    <div class="brand">
      ${logo ? `<img src="${logo}" alt="logo" />` : `<div class="mono-badge">${escapeHtml(initials)}</div>`}
      <h1>${escapeHtml(tenant.name)}</h1>
      <div class="meta">${escapeHtml(catalogMetaLine)}</div>
    </div>
    <div class="doc">
      <div class="titulo">CATÁLOGO DE PRODUCTOS</div>
      <div class="sub">Actualizado: ${updatedDate} · ${totalItems} producto${totalItems === 1 ? '' : 's'}</div>
    </div>
  </div>
  ${discountsHtml}
  ${categoriesHtml}
  <div class="pie">
    <span>Precios referenciales sujetos a disponibilidad de stock.</span>
    <span>${escapeHtml(tenant.name)}</span>
  </div>
</body>
</html>`;

  return { html, totalItems, categoriesCount: categories.length };
}
