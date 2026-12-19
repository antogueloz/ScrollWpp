import fs from 'node:fs';
import path from 'node:path';
import { resolveUploadPath } from '../datasource/files.js';
function parseExtras(raw) {
    if (!raw)
        return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed))
            return [];
        return parsed
            .filter((it) => it && typeof it.nombre === 'string' && it.nombre.trim())
            .map((it) => ({
            nombre: String(it.nombre).trim(),
            cantidad: Math.max(1, Math.round(Number(it.cantidad) || 1)),
            precio: Math.max(0, Number(it.precio) || 0),
        }));
    }
    catch {
        return [];
    }
}
function escapeHtml(s) {
    if (!s)
        return '';
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function money(n, symbol) {
    return `${symbol} ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
async function logoDataUri(logoUrl) {
    if (!logoUrl)
        return null;
    try {
        if (logoUrl.startsWith('/files/')) {
            const local = resolveUploadPath(logoUrl.replace(/^\/files\//, ''));
            if (!fs.existsSync(local))
                return null;
            const ext = path.extname(local).toLowerCase();
            const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.svg' ? 'image/svg+xml' : 'application/octet-stream';
            return `data:${mime};base64,${fs.readFileSync(local).toString('base64')}`;
        }
        if (/^https?:\/\//.test(logoUrl)) {
            const res = await fetch(logoUrl, { signal: AbortSignal.timeout(8000) });
            if (!res.ok)
                return null;
            const mime = res.headers.get('content-type') ?? 'image/png';
            const buf = Buffer.from(await res.arrayBuffer());
            return `data:${mime};base64,${buf.toString('base64')}`;
        }
    }
    catch {
        return null;
    }
    return null;
}
const PAYMENT_LABEL = {
    NO_REQUIERE: 'No requiere pago previo',
    PENDIENTE_PAGO: 'Pendiente de pago obligatorio',
    COMPROBANTE_RECIBIDO: 'Comprobante recibido (por validar)',
    PAGADO: 'Pagado y validado',
};
export async function renderReservationTicketHtml(input) {
    const { tenant, reservation: r, settings } = input;
    const symbol = tenant.currency_symbol || 'S/';
    const logo = await logoDataUri(tenant.logo_url);
    const bp = tenant.business_profile;
    const cuentas = bp.cuentas_pago ?? [];
    const isHotel = settings.tipo_reserva === 'hotel_hospedaje';
    const metaLine = [
        tenant.ruc ? `RUC: ${tenant.ruc}` : '',
        tenant.phone ? `Tel: ${tenant.phone}` : '',
        bp.direccion || '',
    ]
        .filter(Boolean)
        .join(' · ');
    const initials = tenant.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase();
    const ticketSpec = {
        kind: 'ticket',
        title: isHotel ? 'TICKET DE RESERVA DE HOTEL' : 'TICKET DE RESERVA',
        numero: r.codigo,
        badgeText: r.status,
        badgeTone: r.payment_status === 'PAGADO' ? 'green' : r.payment_status === 'COMPROBANTE_RECIBIDO' ? 'blue' : 'amber',
        companyName: tenant.name,
        initials: initials || 'AR',
        metaLine,
        logoDataUri: logo,
        leftCard: {
            title: `Datos del ${isHotel ? 'Huésped' : 'Cliente'}`,
            rows: [
                { label: 'Nombre', value: r.customer_name || '-' },
                { label: 'DNI', value: r.customer_dni || '-' },
                { label: 'WhatsApp', value: r.customer_phone || '-' },
                ...(r.customer_address ? [{ label: 'Dirección', value: r.customer_address }] : []),
            ],
        },
        rightCard: {
            title: 'Detalle de Estadía / Agenda',
            rows: [
                { label: isHotel ? 'Check-in' : 'Fecha y hora', value: `${r.fecha} · ${r.hora}` },
                ...(r.fecha_salida ? [{ label: 'Check-out', value: `${r.fecha_salida} (${settings.hora_checkout || '12:00'})` }] : []),
                ...(r.noches > 1 || isHotel ? [{ label: 'Noches', value: String(r.noches) }] : []),
                { label: isHotel ? 'Huéspedes' : 'Personas', value: String(r.personas) },
            ],
        },
        tableHeaders: [isHotel ? 'Habitación / Servicio' : 'Servicio', 'Promoción / Detalle', 'Estado de Pago', 'Importe'],
        tableRows: (() => {
            const extras = parseExtras(r.extras_json);
            const extrasSum = extras.reduce((acc, ex) => acc + ex.cantidad * ex.precio, 0);
            const totalAmt = r.payment_amount ?? (extrasSum > 0 ? extrasSum : null);
            const baseAmt = totalAmt !== null ? Math.max(0, totalAmt - extrasSum) : null;
            const rows = [
                [
                    r.servicio || settings.etiqueta,
                    r.promocion || r.motivo_consulta || 'Tarifa estándar',
                    PAYMENT_LABEL[r.payment_status] || r.payment_status,
                    baseAmt !== null ? money(baseAmt, symbol) : 'Por confirmar',
                ],
                ...extras.map((ex) => [
                    `Extra: ${ex.nombre}`,
                    `Cant: ${ex.cantidad} x ${money(ex.precio, symbol)}`,
                    PAYMENT_LABEL[r.payment_status] || r.payment_status,
                    money(ex.cantidad * ex.precio, symbol),
                ]),
            ];
            if (extras.length > 0 && totalAmt !== null) {
                rows.push(['TOTAL', `${extras.length} extra(s) incluido(s)`, PAYMENT_LABEL[r.payment_status] || r.payment_status, money(totalAmt, symbol)]);
            }
            return rows;
        })(),
        paymentAccounts: cuentas.map((c) => ({ title: c.tipo, detail: `${c.titular} — ${c.numero}` })),
        footerNote: settings.politica_pago || bp.notas_adicionales || 'Presentar este ticket y documento de identidad al ingresar.',
        issuedAt: r.created_at.slice(0, 10),
    };
    const specJson = JSON.stringify(ticketSpec).replace(/<\/script>/gi, '<\\/script>');
    const cuentasHtml = cuentas.length
        ? `<div class="pagos">
         <h3>Cuentas oficiales de pago</h3>
         ${cuentas.map((c) => `<div class="cuenta"><b>${escapeHtml(c.tipo)}</b> — ${escapeHtml(c.titular)} — ${escapeHtml(c.numero)}</div>`).join('')}
       </div>`
        : '';
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #0f172a; font-size: 13px; padding: 32px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #1d4ed8; padding-bottom: 16px; }
  .brand img { max-height: 60px; max-width: 210px; margin-bottom: 6px; }
  .brand h1 { font-size: 20px; color: #1d4ed8; }
  .brand .meta { color: #475569; font-size: 11px; margin-top: 4px; }
  .doc { text-align: right; }
  .doc .titulo { font-size: 20px; font-weight: 700; letter-spacing: 0.8px; color: #0f172a; }
  .doc .numero { font-size: 16px; color: #1d4ed8; font-weight: 700; margin-top: 4px; }
  .doc .estado { display: inline-block; margin-top: 6px; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #e0f2fe; color: #0369a1; }
  .grid { margin-top: 22px; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; background: #f8fafc; }
  .card h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; color: #475569; margin-bottom: 8px; }
  .line { font-size: 12px; margin-bottom: 4px; color: #1e293b; }
  .summary { margin-top: 18px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
  .summary table { width: 100%; border-collapse: collapse; }
  .summary th { background: #1d4ed8; color: #fff; text-align: left; padding: 8px 12px; font-size: 11px; text-transform: uppercase; }
  .summary td { padding: 10px 12px; font-size: 12px; border-bottom: 1px solid #e2e8f0; }
  .pagos { margin-top: 20px; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; }
  .pagos h3 { font-size: 11px; text-transform: uppercase; color: #1d4ed8; margin-bottom: 8px; }
  .cuenta { font-size: 12px; padding: 2px 0; }
  .pie { margin-top: 28px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 10px; }
</style>
</head>
<body>
  <script type="application/json" id="arm-pdf-spec">${specJson}</script>
  <div class="header">
    <div class="brand">
      ${logo ? `<img src="${logo}" alt="logo" />` : ''}
      <h1>${escapeHtml(tenant.name)}</h1>
      <div class="meta">${escapeHtml(metaLine)}</div>
    </div>
    <div class="doc">
      <div class="titulo">${isHotel ? 'TICKET DE RESERVA DE HOTEL' : 'TICKET DE RESERVA'}</div>
      <div class="numero">${escapeHtml(r.codigo)}</div>
      <div class="estado">${escapeHtml(r.status)}</div>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Datos del ${isHotel ? 'Huésped' : 'Cliente'}</h2>
      <div class="line"><b>Nombre:</b> ${escapeHtml(r.customer_name || '-')}</div>
      <div class="line"><b>DNI:</b> ${escapeHtml(r.customer_dni || '-')}</div>
      <div class="line"><b>WhatsApp:</b> ${escapeHtml(r.customer_phone || '-')}</div>
      ${r.customer_address ? `<div class="line"><b>Dirección:</b> ${escapeHtml(r.customer_address)}</div>` : ''}
    </div>
    <div class="card">
      <h2>Detalle de Estadía / Agenda</h2>
      <div class="line"><b>${isHotel ? 'Check-in:' : 'Fecha y hora:'}</b> ${escapeHtml(r.fecha)} · ${escapeHtml(r.hora)}</div>
      ${r.fecha_salida ? `<div class="line"><b>Check-out:</b> ${escapeHtml(r.fecha_salida)} (${escapeHtml(settings.hora_checkout || '12:00')})</div>` : ''}
      ${r.noches > 1 || isHotel ? `<div class="line"><b>Noches:</b> ${r.noches}</div>` : ''}
      <div class="line"><b>${isHotel ? 'Huéspedes:' : 'Personas:'}</b> ${r.personas}</div>
    </div>
  </div>

  <div class="summary">
    <table>
      <thead>
        <tr>
          <th>${isHotel ? 'Habitación / Servicio' : 'Servicio'}</th>
          <th>Promoción / Detalle</th>
          <th>Estado de Pago</th>
          <th style="text-align:right">Importe</th>
        </tr>
      </thead>
      <tbody>
        ${(() => {
        const extras = parseExtras(r.extras_json);
        const extrasSum = extras.reduce((acc, ex) => acc + ex.cantidad * ex.precio, 0);
        const totalAmt = r.payment_amount ?? (extrasSum > 0 ? extrasSum : null);
        const baseAmt = totalAmt !== null ? Math.max(0, totalAmt - extrasSum) : null;
        return `
        <tr>
          <td><b>${escapeHtml(r.servicio || settings.etiqueta)}</b></td>
          <td>${escapeHtml(r.promocion || r.motivo_consulta || 'Tarifa estándar')}</td>
          <td>
            ${escapeHtml(PAYMENT_LABEL[r.payment_status] || r.payment_status)}
            ${r.payment_ref ? `<br/><small>Ref: ${escapeHtml(r.payment_ref)}</small>` : ''}
            ${r.voucher_path ? '<br/><small>Voucher adjunto registrado</small>' : ''}
          </td>
          <td style="text-align:right"><b>${baseAmt !== null ? money(baseAmt, symbol) : 'Por confirmar'}</b></td>
        </tr>
        ${extras
            .map((ex) => `<tr>
          <td>Extra: ${escapeHtml(ex.nombre)}</td>
          <td>${ex.cantidad} x ${money(ex.precio, symbol)}</td>
          <td>Adicional</td>
          <td style="text-align:right">${money(ex.cantidad * ex.precio, symbol)}</td>
        </tr>`)
            .join('')}
        ${extras.length > 0 && totalAmt !== null
            ? `<tr style="background:#f1f5f9">
          <td colspan="3" style="text-align:right"><b>TOTAL A PAGAR:</b></td>
          <td style="text-align:right"><b>${money(totalAmt, symbol)}</b></td>
        </tr>`
            : ''}`;
    })()}
      </tbody>
    </table>
  </div>

  ${cuentasHtml}

  <div class="pie">
    <span>${escapeHtml(settings.politica_pago || bp.notas_adicionales || 'Presentar este ticket y documento de identidad al ingresar.')}</span>
    <span>Emitido: ${escapeHtml(r.created_at.slice(0, 10))}</span>
  </div>
</body>
</html>`;
}
