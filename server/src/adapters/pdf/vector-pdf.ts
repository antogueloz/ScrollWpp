/**
 * Motor PDF 1.4 vectorial puro en Node.js (sin dependencias nativas ni Chromium).
 * Dibuja tablas reales con bordes, bandas cebra, tarjetas redondeadas, insignias tipo píldora,
 * totales ejecutivos y paginación automática con encabezados repetidos.
 */

export interface PdfCatalogColumn {
  key: 'sku' | 'marca' | 'modelo' | 'calidad' | 'nombre' | 'stock' | 'precio';
  label: string;
  align: 'left' | 'center' | 'right';
  weight: number;
}

export interface PdfCatalogRow {
  sku?: string;
  marca?: string;
  modelo?: string;
  calidad?: string;
  nombre?: string;
  stock?: string;
  precio?: string;
}

export interface PdfCatalogCategory {
  categoria: string;
  items: PdfCatalogRow[];
}

export interface PdfCatalogSpec {
  kind: 'catalog';
  companyName: string;
  initials: string;
  metaLine: string;
  logoDataUri?: string | null;
  updatedAt: string;
  totalItems: number;
  discounts: string[];
  columns: PdfCatalogColumn[];
  categories: PdfCatalogCategory[];
  footerNote: string;
}

export interface PdfProformaItem {
  index: number;
  sku: string;
  nombre: string;
  cantidad: number;
  unitPrice: string;
  lineTotal: string;
}

export interface PdfProformaSpec {
  kind: 'proforma';
  companyName: string;
  initials: string;
  metaLine: string;
  logoDataUri?: string | null;
  numero: string;
  statusLabel: string;
  createdAt: string;
  validUntil: string;
  currencySymbol: string;
  customer: {
    name: string;
    dni?: string | null;
    ruc?: string | null;
    phone?: string | null;
    address?: string | null;
  };
  items: PdfProformaItem[];
  totals: {
    subtotal?: string;
    discountLabel?: string;
    discountAmount?: string;
    baseImponible?: string;
    igvLabel?: string;
    igvAmount?: string;
    total: string;
  };
  paymentAccounts: { title: string; detail: string }[];
  paymentHint: string;
  footerNote: string;
}

export interface PdfTicketSpec {
  kind: 'ticket';
  title: string;
  numero: string;
  subCode?: string;
  badgeText: string;
  badgeTone: 'green' | 'blue' | 'amber' | 'slate';
  companyName: string;
  initials: string;
  metaLine: string;
  logoDataUri?: string | null;
  leftCard: { title: string; rows: { label: string; value: string }[] };
  rightCard: { title: string; rows: { label: string; value: string }[] };
  tableHeaders: string[];
  tableRows: string[][];
  paymentAccounts: { title: string; detail: string }[];
  footerNote: string;
  issuedAt: string;
}

export type ArmPdfSpec = PdfCatalogSpec | PdfProformaSpec | PdfTicketSpec;

// ── Geometría A4 ────────────────────────────────────────────────────────────
const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 32;
const USABLE_W = PAGE_W - MARGIN_X * 2; // 531 pt
const BOTTOM_LIMIT = 46;

type RGB = [number, number, number];

const C_NAVY: RGB = [0.059, 0.09, 0.165]; // #0F172A
const C_ROYAL: RGB = [0.118, 0.227, 0.541]; // #1E3A8A
const C_COBALT: RGB = [0.145, 0.388, 0.922]; // #2563EB
const C_SKY_BG: RGB = [0.937, 0.965, 1.0]; // #EFF6FF
const C_SLATE_900: RGB = [0.059, 0.09, 0.165];
const C_SLATE_700: RGB = [0.2, 0.255, 0.333];
const C_SLATE_500: RGB = [0.392, 0.455, 0.545];
const C_BORDER: RGB = [0.886, 0.91, 0.941]; // #E2E8F0
const C_BORDER_STRONG: RGB = [0.796, 0.835, 0.882]; // #CBD5E1
const C_ZEBRA: RGB = [0.973, 0.98, 0.988]; // #F8FAFC
const C_WHITE: RGB = [1, 1, 1];
const C_GREEN_BG: RGB = [0.941, 0.992, 0.957]; // #F0FDF4
const C_GREEN_BORDER: RGB = [0.525, 0.937, 0.675]; // #86EFAC
const C_GREEN_TEXT: RGB = [0.086, 0.396, 0.204]; // #166534
const C_PRICE_GREEN: RGB = [0.016, 0.471, 0.341]; // #047857

// ── WinAnsi & Métricas Helvetica ────────────────────────────────────────────
const CP1252_EXTRA: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function encodeWinAnsi(text: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      if (code === 0x5c || code === 0x28 || code === 0x29) bytes.push(0x5c);
      bytes.push(code);
    } else if (code >= 0xa0 && code <= 0xff) {
      bytes.push(code);
    } else if (CP1252_EXTRA[code] !== undefined) {
      bytes.push(CP1252_EXTRA[code]);
    } else {
      bytes.push(0x20);
    }
  }
  return Buffer.from(bytes).toString('latin1');
}

function charWidthFactor(ch: string, bold: boolean): number {
  if (ch === ' ') return 0.28;
  if ('iljtI1|!.,:;\'`'.includes(ch)) return bold ? 0.31 : 0.26;
  if ('fr-()[]/\\'.includes(ch)) return bold ? 0.38 : 0.34;
  if ('wmWM'.includes(ch)) return bold ? 0.84 : 0.78;
  if ('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.includes(ch)) return bold ? 0.72 : 0.67;
  if ('0123456789'.includes(ch)) return 0.56;
  if ('•—–'.includes(ch)) return 0.6;
  return bold ? 0.57 : 0.52;
}

function measureTextWidth(text: string, fontSize: number, bold = false): number {
  let sum = 0;
  for (let i = 0; i < text.length; i++) {
    sum += charWidthFactor(text[i], bold);
  }
  return sum * fontSize;
}

function truncateText(text: string, maxWidth: number, fontSize: number, bold = false): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (measureTextWidth(clean, fontSize, bold) <= maxWidth) return clean;
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const candidate = `${clean.slice(0, mid)}...`;
    if (measureTextWidth(candidate, fontSize, bold) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${clean.slice(0, lo).trimEnd()}...` : '';
}

function wrapText(text: string, maxWidth: number, fontSize: number, bold = false, maxLines = 2): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  if (measureTextWidth(clean, fontSize, bold) <= maxWidth) return [clean];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = current ? `${current} ${w}` : w;
    if (measureTextWidth(next, fontSize, bold) <= maxWidth) {
      current = next;
    } else {
      if (current) {
        lines.push(current);
        current = w;
      } else {
        lines.push(truncateText(w, maxWidth, fontSize, bold));
        current = '';
      }
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].filter(Boolean).join(' ');
        lines.push(truncateText(rest, maxWidth, fontSize, bold));
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

// ── Primitivas Vectoriales ──────────────────────────────────────────────────
function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function setFill(ops: string[], [r, g, b]: RGB): void {
  ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
}

function setStroke(ops: string[], [r, g, b]: RGB, width = 0.75): void {
  ops.push(`${width.toFixed(2)} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
}

function drawRect(ops: string[], x: number, y: number, w: number, h: number, fill?: RGB, stroke?: RGB, strokeW = 0.75): void {
  if (fill) setFill(ops, fill);
  if (stroke) setStroke(ops, stroke, strokeW);
  ops.push(`${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
}

function drawRoundedRect(
  ops: string[],
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill?: RGB,
  stroke?: RGB,
  strokeW = 0.75,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  const k = rad * 0.55228475;
  if (fill) setFill(ops, fill);
  if (stroke) setStroke(ops, stroke, strokeW);
  ops.push(
    [
      `${fmt(x + rad)} ${fmt(y)} m`,
      `${fmt(x + w - rad)} ${fmt(y)} l`,
      `${fmt(x + w - rad + k)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + rad - k)} ${fmt(x + w)} ${fmt(y + rad)} c`,
      `${fmt(x + w)} ${fmt(y + h - rad)} l`,
      `${fmt(x + w)} ${fmt(y + h - rad + k)} ${fmt(x + w - rad + k)} ${fmt(y + h)} ${fmt(x + w - rad)} ${fmt(y + h)} c`,
      `${fmt(x + rad)} ${fmt(y + h)} l`,
      `${fmt(x + rad - k)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - rad + k)} ${fmt(x)} ${fmt(y + h - rad)} c`,
      `${fmt(x)} ${fmt(y + rad)} l`,
      `${fmt(x)} ${fmt(y + rad - k)} ${fmt(x + rad - k)} ${fmt(y)} ${fmt(x + rad)} ${fmt(y)} c`,
      'h',
      fill && stroke ? 'B' : fill ? 'f' : 'S',
    ].join(' '),
  );
}

function drawLine(ops: string[], x1: number, y1: number, x2: number, y2: number, stroke: RGB, width = 0.6): void {
  setStroke(ops, stroke, width);
  ops.push(`${fmt(x1)} ${fmt(y1)} m ${fmt(x2)} ${fmt(y2)} l S`);
}

function drawText(
  ops: string[],
  text: string,
  x: number,
  y: number,
  fontSize: number,
  color: RGB,
  opts: { bold?: boolean; align?: 'left' | 'center' | 'right'; width?: number } = {},
): void {
  if (!text) return;
  const bold = Boolean(opts.bold);
  const fontKey = bold ? '/F2' : '/F1';
  let drawX = x;
  if (opts.align === 'right' && opts.width !== undefined) {
    drawX = x + opts.width - measureTextWidth(text, fontSize, bold);
  } else if (opts.align === 'center' && opts.width !== undefined) {
    drawX = x + (opts.width - measureTextWidth(text, fontSize, bold)) / 2;
  }
  setFill(ops, color);
  ops.push(`BT ${fontKey} ${fmt(fontSize)} Tf ${fmt(drawX)} ${fmt(y)} Td (${encodeWinAnsi(text)}) Tj ET`);
}

function pillColorsFor(label: string): { bg: RGB; fg: RGB; border: RGB } {
  const upper = label.toUpperCase();
  if (/ORIG|PAGADO|ACTIVO|CONFIRMADA|VALIDAD/.test(upper)) {
    return { bg: [0.863, 0.988, 0.906], fg: [0.086, 0.396, 0.204], border: [0.525, 0.937, 0.675] };
  }
  if (/OLED|AMOLED|SUPER/.test(upper)) {
    return { bg: [0.929, 0.914, 0.996], fg: [0.357, 0.129, 0.714], border: [0.769, 0.71, 0.992] };
  }
  if (/INCELL|COG|TFT|COMPROBANTE|COTIZ/.test(upper)) {
    return { bg: [0.878, 0.949, 0.996], fg: [0.012, 0.412, 0.631], border: [0.49, 0.827, 0.988] };
  }
  if (/PENDIENTE|VENCID|AGOTADO/.test(upper)) {
    return { bg: [0.996, 0.953, 0.78], fg: [0.573, 0.251, 0.055], border: [0.988, 0.827, 0.302] };
  }
  return { bg: [0.945, 0.961, 0.976], fg: [0.2, 0.255, 0.333], border: [0.796, 0.835, 0.882] };
}

function drawPill(ops: string[], text: string, centerX: number, centerY: number, maxW: number, fontSize = 7.5): void {
  const clean = truncateText(text, maxW - 10, fontSize, true);
  if (!clean) return;
  const tw = measureTextWidth(clean, fontSize, true);
  const pw = Math.min(maxW - 4, Math.max(32, tw + 12));
  const ph = 13;
  const px = centerX - pw / 2;
  const py = centerY - ph / 2;
  const tone = pillColorsFor(clean);
  drawRoundedRect(ops, px, py, pw, ph, 6.5, tone.bg, tone.border, 0.5);
  drawText(ops, clean, px, py + 3.8, fontSize, tone.fg, { bold: true, align: 'center', width: pw });
}

// ── Imagen JPEG opcional (para logos en formato JPG/JPEG) ───────────────────
interface EmbeddedJpeg {
  bytes: Buffer;
  width: number;
  height: number;
}

function parseJpegDataUri(dataUri?: string | null): EmbeddedJpeg | null {
  if (!dataUri || !/^data:image\/jpe?g;base64,/i.test(dataUri)) return null;
  try {
    const b64 = dataUri.replace(/^data:image\/jpe?g;base64,/i, '');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    let i = 2;
    while (i + 8 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        const height = buf.readUInt16BE(i + 5);
        const width = buf.readUInt16BE(i + 7);
        if (width > 0 && height > 0) return { bytes: buf, width, height };
        return null;
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
      } else {
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {
    return null;
  }
  return null;
}

// ── Ensamblador multipágina %PDF-1.4 ────────────────────────────────────────
interface PageBuild {
  ops: string[];
  hasLogoImage: boolean;
}

function assemblePdf(pages: PageBuild[], logoJpeg: EmbeddedJpeg | null, footerBuilder: (ops: string[], pageNum: number, totalPages: number) => void): Buffer {
  const pageCount = Math.max(1, pages.length);
  const objects: Buffer[] = [];
  const addObj = (content: string | Buffer): number => {
    objects.push(typeof content === 'string' ? Buffer.from(content, 'latin1') : content);
    return objects.length;
  };

  const catalogId = addObj(''); // 1
  const pagesId = addObj(''); // 2
  const fontRegId = addObj('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj');
  const fontBoldId = addObj('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> endobj');

  let imageObjId: number | null = null;
  if (logoJpeg) {
    const head = Buffer.from(
      `5 0 obj << /Type /XObject /Subtype /Image /Width ${logoJpeg.width} /Height ${logoJpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logoJpeg.bytes.length} >> stream\n`,
      'latin1',
    );
    const tail = Buffer.from('\nendstream endobj', 'latin1');
    imageObjId = addObj(Buffer.concat([head, logoJpeg.bytes, tail]));
  }

  const pageIds: number[] = [];
  for (let i = 0; i < pageCount; i++) {
    const p = pages[i];
    footerBuilder(p.ops, i + 1, pageCount);
    const streamStr = p.ops.join('\n');
    const contentId = objects.length + 1;
    addObj(`${contentId} 0 obj << /Length ${Buffer.byteLength(streamStr, 'latin1')} >> stream\n${streamStr}\nendstream endobj`);

    const pageId = objects.length + 1;
    const xObjectRes = imageObjId && p.hasLogoImage ? ` /XObject << /Im1 ${imageObjId} 0 R >>` : '';
    addObj(
      `${pageId} 0 obj << /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontRegId} 0 R /F2 ${fontBoldId} 0 R >>${xObjectRes} >> >> endobj`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = Buffer.from(`1 0 obj << /Type /Catalog /Pages ${pagesId} 0 R >> endobj`, 'latin1');
  objects[pagesId - 1] = Buffer.from(
    `2 0 obj << /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >> endobj`,
    'latin1',
  );

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%ARM-VECTOR-V2\n', 'latin1')];
  let cursor = chunks[0].length;
  const offsets: number[] = [0];

  for (const objBuf of objects) {
    offsets.push(cursor);
    const nl = Buffer.from('\n', 'latin1');
    chunks.push(objBuf, nl);
    cursor += objBuf.length + 1;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}

function drawCompanyBadgeAndHeader(
  ops: string[],
  companyName: string,
  initials: string,
  metaLine: string,
  logoJpeg: EmbeddedJpeg | null,
): boolean {
  // Doble franja superior ejecutiva
  drawRect(ops, 0, PAGE_H - 8, PAGE_W, 8, C_NAVY);
  drawRect(ops, 0, PAGE_H - 11, PAGE_W, 3, C_COBALT);

  const badgeX = MARGIN_X;
  const badgeY = PAGE_H - 64;
  let usedImage = false;
  if (logoJpeg) {
    const boxSize = 42;
    const ratio = Math.min(boxSize / logoJpeg.width, boxSize / logoJpeg.height);
    const dw = logoJpeg.width * ratio;
    const dh = logoJpeg.height * ratio;
    const ix = badgeX + (boxSize - dw) / 2;
    const iy = badgeY + (boxSize - dh) / 2;
    ops.push(`q ${fmt(dw)} 0 0 ${fmt(dh)} ${fmt(ix)} ${fmt(iy)} cm /Im1 Do Q`);
    usedImage = true;
  } else {
    drawRoundedRect(ops, badgeX, badgeY, 42, 42, 9, C_COBALT);
    drawText(ops, initials.slice(0, 2) || 'AR', badgeX, badgeY + 15, 16, C_WHITE, { bold: true, align: 'center', width: 42 });
  }

  const textX = MARGIN_X + 52;
  const titleStr = truncateText(companyName, 265, 16, true);
  drawText(ops, titleStr, textX, PAGE_H - 40, 16, C_ROYAL, { bold: true });
  if (metaLine) {
    const metaLines = wrapText(metaLine, 270, 8.5, false, 2);
    metaLines.forEach((line, idx) => {
      drawText(ops, line, textX, PAGE_H - 54 - idx * 10, 8.5, C_SLATE_500);
    });
  }

  drawLine(ops, MARGIN_X, PAGE_H - 76, PAGE_W - MARGIN_X, PAGE_H - 76, C_COBALT, 1.4);
  return usedImage;
}

// ── Renderizado de Catálogo PDF ─────────────────────────────────────────────
function computeColumnWidths(cols: PdfCatalogColumn[]): number[] {
  const totalWeight = cols.reduce((acc, c) => acc + c.weight, 0) || 1;
  const widths = cols.map((c) => Math.floor((c.weight / totalWeight) * USABLE_W));
  const diff = USABLE_W - widths.reduce((a, b) => a + b, 0);
  if (widths.length > 0) widths[widths.length - 1] += diff;
  return widths;
}

function renderCatalogPdf(spec: PdfCatalogSpec): Buffer {
  const logoJpeg = parseJpegDataUri(spec.logoDataUri);
  const pages: PageBuild[] = [];

  const startFirstPage = (): { ops: string[]; y: number } => {
    const ops: string[] = [];
    const hasImg = drawCompanyBadgeAndHeader(ops, spec.companyName, spec.initials, spec.metaLine, logoJpeg);

    // Tarjeta derecha del título
    const cardW = 195;
    const cardX = PAGE_W - MARGIN_X - cardW;
    const cardY = PAGE_H - 68;
    drawRoundedRect(ops, cardX, cardY, cardW, 48, 7, C_SKY_BG, C_COBALT, 0.8);
    drawText(ops, 'CATÁLOGO DE PRODUCTOS', cardX + 10, cardY + 30, 10.5, C_NAVY, { bold: true, align: 'right', width: cardW - 20 });
    drawText(
      ops,
      `Actualizado: ${spec.updatedAt}  ·  ${spec.totalItems} producto${spec.totalItems === 1 ? '' : 's'}`,
      cardX + 10,
      cardY + 13,
      8.5,
      C_ROYAL,
      { bold: true, align: 'right', width: cardW - 20 },
    );

    pages.push({ ops, hasLogoImage: hasImg });
    return { ops, y: PAGE_H - 92 };
  };

  const startContinuationPage = (): { ops: string[]; y: number } => {
    const ops: string[] = [];
    drawRect(ops, 0, PAGE_H - 36, PAGE_W, 36, C_NAVY);
    drawRect(ops, 0, PAGE_H - 38, PAGE_W, 2, C_COBALT);
    drawText(ops, truncateText(spec.companyName, 280, 10.5, true), MARGIN_X, PAGE_H - 23, 10.5, C_WHITE, { bold: true });
    drawText(ops, 'CATÁLOGO DE PRODUCTOS', PAGE_W - MARGIN_X - 200, PAGE_H - 23, 9.5, [0.749, 0.859, 0.996], {
      bold: true,
      align: 'right',
      width: 200,
    });
    pages.push({ ops, hasLogoImage: false });
    return { ops, y: PAGE_H - 54 };
  };

  let cur = startFirstPage();

  // Caja de descuentos por volumen si existen
  if (spec.discounts.length > 0) {
    const boxH = 26 + spec.discounts.length * 13;
    drawRoundedRect(cur.ops, MARGIN_X, cur.y - boxH, USABLE_W, boxH, 7, C_GREEN_BG, C_GREEN_BORDER, 0.8);
    drawText(cur.ops, 'DESCUENTOS POR CANTIDAD / VOLUMEN', MARGIN_X + 12, cur.y - 16, 8.5, C_GREEN_TEXT, { bold: true });
    spec.discounts.forEach((line, idx) => {
      drawText(cur.ops, truncateText(`• ${line}`, USABLE_W - 24, 8.5), MARGIN_X + 12, cur.y - 30 - idx * 13, 8.5, [0.078, 0.325, 0.176]);
    });
    cur.y -= boxH + 14;
  }

  const colWidths = computeColumnWidths(spec.columns);
  const drawTableHeader = (ops: string[], topY: number): number => {
    const h = 21;
    drawRect(ops, MARGIN_X, topY - h, USABLE_W, h, C_NAVY);
    let cx = MARGIN_X;
    spec.columns.forEach((col, i) => {
      const w = colWidths[i];
      drawText(ops, col.label.toUpperCase(), cx + 7, topY - 14, 7.8, C_WHITE, {
        bold: true,
        align: col.align,
        width: w - 14,
      });
      cx += w;
    });
    return topY - h;
  };

  const drawCategoryHeader = (ops: string[], topY: number, title: string, count: number, isCont = false): number => {
    const h = 24;
    drawRoundedRect(ops, MARGIN_X, topY - h, USABLE_W, h, 5, C_SKY_BG, C_BORDER, 0.6);
    drawRect(ops, MARGIN_X, topY - h, 4, h, C_COBALT);
    const label = isCont ? `${title} (continuación)` : title;
    drawText(ops, truncateText(label, USABLE_W - 110, 10.5, true), MARGIN_X + 12, topY - 15.5, 10.5, C_ROYAL, { bold: true });
    const badgeText = `${count} ${count === 1 ? 'ítem' : 'ítems'}`;
    drawText(ops, badgeText, PAGE_W - MARGIN_X - 90, topY - 15, 8.5, C_SLATE_500, { bold: true, align: 'right', width: 80 });
    return topY - h - 5;
  };

  if (spec.categories.length === 0) {
    drawRoundedRect(cur.ops, MARGIN_X, cur.y - 46, USABLE_W, 46, 6, C_ZEBRA, C_BORDER_STRONG, 0.7);
    drawText(cur.ops, 'No hay productos disponibles en el catálogo en este momento.', MARGIN_X, cur.y - 27, 9.5, C_SLATE_500, {
      align: 'center',
      width: USABLE_W,
    });
  } else {
    for (const cat of spec.categories) {
      if (cur.y - 75 < BOTTOM_LIMIT) {
        cur = startContinuationPage();
      }
      cur.y = drawCategoryHeader(cur.ops, cur.y, cat.categoria, cat.items.length, false);
      cur.y = drawTableHeader(cur.ops, cur.y);

      let rowIdx = 0;
      for (const item of cat.items) {
        // Calcular líneas de envoltura para modelo / producto
        const wrappedByCol = spec.columns.map((col, i) => {
          const w = colWidths[i] - 14;
          const val = item[col.key] ?? '';
          if (col.key === 'modelo' || col.key === 'nombre') {
            return wrapText(val, w, 8.5, col.key === 'modelo', 2);
          }
          if (col.key === 'calidad') return [val];
          return [truncateText(val, w, 8.5, col.key === 'precio')];
        });
        const maxLines = wrappedByCol.reduce((m, lines) => Math.max(m, lines.length), 1);
        const rowH = maxLines > 1 ? 28 : 20;

        if (cur.y - rowH < BOTTOM_LIMIT) {
          cur = startContinuationPage();
          cur.y = drawCategoryHeader(cur.ops, cur.y, cat.categoria, cat.items.length, true);
          cur.y = drawTableHeader(cur.ops, cur.y);
          rowIdx = 0;
        }

        const rowBottom = cur.y - rowH;
        const bg = rowIdx % 2 === 1 ? C_ZEBRA : C_WHITE;
        drawRect(cur.ops, MARGIN_X, rowBottom, USABLE_W, rowH, bg);
        drawLine(cur.ops, MARGIN_X, rowBottom, MARGIN_X + USABLE_W, rowBottom, C_BORDER, 0.5);
        // Bordes laterales de la tabla
        drawLine(cur.ops, MARGIN_X, cur.y, MARGIN_X, rowBottom, C_BORDER, 0.5);
        drawLine(cur.ops, MARGIN_X + USABLE_W, cur.y, MARGIN_X + USABLE_W, rowBottom, C_BORDER, 0.5);

        let cx = MARGIN_X;
        spec.columns.forEach((col, i) => {
          const w = colWidths[i];
          const lines = wrappedByCol[i];
          if (i > 0) {
            drawLine(cur.ops, cx, cur.y, cx, rowBottom, [0.94, 0.955, 0.97], 0.35);
          }

          if (col.key === 'calidad' && lines[0]) {
            drawPill(cur.ops, lines[0], cx + w / 2, rowBottom + rowH / 2, w - 6, 7.2);
          } else {
            const isBold = col.key === 'modelo' || col.key === 'precio';
            const color = col.key === 'precio' ? C_PRICE_GREEN : col.key === 'modelo' ? C_SLATE_900 : col.key === 'sku' ? C_SLATE_500 : C_SLATE_700;
            const fontSize = col.key === 'sku' ? 7.6 : 8.4;
            const baseTextY = lines.length > 1 ? cur.y - 11.5 : rowBottom + (rowH - fontSize) / 2 + 1.5;
            lines.forEach((ln, li) => {
              drawText(cur.ops, ln, cx + 7, baseTextY - li * 10.5, fontSize, color, {
                bold: isBold,
                align: col.align,
                width: w - 14,
              });
            });
          }
          cx += w;
        });

        cur.y = rowBottom;
        rowIdx++;
      }
      cur.y -= 14;
    }
  }

  return assemblePdf(pages, logoJpeg, (ops, pageNum, totalPages) => {
    drawLine(ops, MARGIN_X, 34, PAGE_W - MARGIN_X, 34, C_BORDER_STRONG, 0.6);
    drawText(ops, truncateText(spec.footerNote, 280, 8), MARGIN_X, 21, 8, C_SLATE_500);
    // Footer: "Scroll Dev and Design" en el centro
    drawText(ops, 'Scroll Dev and Design', PAGE_W / 2, 21, 7.5, C_SLATE_500, {
      align: 'center',
      width: PAGE_W - MARGIN_X * 2,
    });
    drawText(ops, `${truncateText(spec.companyName, 110, 8)}  ·  Página ${pageNum} de ${totalPages}`, PAGE_W - MARGIN_X - 180, 21, 8, C_SLATE_500, {
      align: 'right',
      width: 180,
    });
  });
}

// ── Renderizado de Proforma Comercial PDF ───────────────────────────────────
function renderProformaPdf(spec: PdfProformaSpec): Buffer {
  const logoJpeg = parseJpegDataUri(spec.logoDataUri);
  const pages: PageBuild[] = [];

  const ops0: string[] = [];
  const hasImg = drawCompanyBadgeAndHeader(ops0, spec.companyName, spec.initials, spec.metaLine, logoJpeg);

  // Tarjeta derecha PROFORMA
  const docW = 190;
  const docX = PAGE_W - MARGIN_X - docW;
  const docY = PAGE_H - 68;
  drawRoundedRect(ops0, docX, docY, docW, 50, 7, C_SKY_BG, C_COBALT, 0.9);
  drawText(ops0, 'PROFORMA COMERCIAL', docX + 10, docY + 34, 10, C_NAVY, { bold: true, align: 'right', width: docW - 20 });
  drawText(ops0, spec.numero, docX + 10, docY + 19, 12, C_COBALT, { bold: true, align: 'right', width: docW - 20 });
  drawText(ops0, `Válida hasta: ${spec.validUntil}`, docX + 10, docY + 7, 8, C_SLATE_500, { align: 'right', width: docW - 20 });

  pages.push({ ops: ops0, hasLogoImage: hasImg });
  let cur = { ops: ops0, y: PAGE_H - 90 };

  // Dos tarjetas redondeadas: Datos del Cliente + Detalle Comercial
  const colGap = 12;
  const cardW = (USABLE_W - colGap) / 2;
  const leftLines: { k: string; v: string }[] = [{ k: 'Cliente:', v: spec.customer.name || 'Cliente' }];
  if (spec.customer.dni) leftLines.push({ k: 'DNI:', v: spec.customer.dni });
  if (spec.customer.ruc) leftLines.push({ k: 'RUC:', v: spec.customer.ruc });
  if (spec.customer.phone) leftLines.push({ k: 'WhatsApp:', v: spec.customer.phone });
  if (spec.customer.address) leftLines.push({ k: 'Entrega:', v: spec.customer.address });

  const rightLines: { k: string; v: string }[] = [
    { k: 'Fecha de emisión:', v: spec.createdAt },
    { k: 'Vigencia:', v: spec.validUntil },
    { k: 'Moneda:', v: spec.currencySymbol },
    { k: 'Estado:', v: spec.statusLabel },
  ];

  const infoH = Math.max(leftLines.length, rightLines.length) * 14 + 28;
  drawRoundedRect(cur.ops, MARGIN_X, cur.y - infoH, cardW, infoH, 7, C_ZEBRA, C_BORDER_STRONG, 0.7);
  drawRoundedRect(cur.ops, MARGIN_X + cardW + colGap, cur.y - infoH, cardW, infoH, 7, C_ZEBRA, C_BORDER_STRONG, 0.7);

  drawText(cur.ops, 'DATOS DEL CLIENTE', MARGIN_X + 12, cur.y - 16, 8, C_ROYAL, { bold: true });
  leftLines.forEach((ln, idx) => {
    const ry = cur.y - 31 - idx * 14;
    drawText(cur.ops, ln.k, MARGIN_X + 12, ry, 8.5, C_SLATE_900, { bold: true });
    drawText(cur.ops, truncateText(ln.v, cardW - 76, 8.5), MARGIN_X + 66, ry, 8.5, C_SLATE_700);
  });

  const rightX = MARGIN_X + cardW + colGap;
  drawText(cur.ops, 'DETALLE COMERCIAL', rightX + 12, cur.y - 16, 8, C_ROYAL, { bold: true });
  rightLines.forEach((ln, idx) => {
    const ry = cur.y - 31 - idx * 14;
    drawText(cur.ops, ln.k, rightX + 12, ry, 8.5, C_SLATE_900, { bold: true });
    drawText(cur.ops, truncateText(ln.v, cardW - 105, 8.5), rightX + 94, ry, 8.5, C_SLATE_700);
  });

  cur.y -= infoH + 14;

  // Tabla de ítems
  const pCols = [
    { label: '#', w: 28, align: 'center' as const },
    { label: 'CÓDIGO', w: 78, align: 'left' as const },
    { label: 'DESCRIPCIÓN DEL PRODUCTO', w: 235, align: 'left' as const },
    { label: 'CANT.', w: 44, align: 'center' as const },
    { label: 'P. UNIT.', w: 70, align: 'right' as const },
    { label: 'IMPORTE', w: 76, align: 'right' as const },
  ];

  const drawProformaTableHeader = (ops: string[], topY: number): number => {
    const h = 22;
    drawRect(ops, MARGIN_X, topY - h, USABLE_W, h, C_NAVY);
    let cx = MARGIN_X;
    for (const c of pCols) {
      drawText(ops, c.label, cx + 6, topY - 14.5, 7.8, C_WHITE, { bold: true, align: c.align, width: c.w - 12 });
      cx += c.w;
    }
    return topY - h;
  };

  cur.y = drawProformaTableHeader(cur.ops, cur.y);

  spec.items.forEach((item, idx) => {
    const descLines = wrapText(item.nombre, pCols[2].w - 12, 8.6, false, 2);
    const rowH = descLines.length > 1 ? 29 : 21;

    if (cur.y - rowH < BOTTOM_LIMIT + 20) {
      const nextOps: string[] = [];
      drawRect(nextOps, 0, PAGE_H - 34, PAGE_W, 34, C_NAVY);
      drawText(nextOps, `${truncateText(spec.companyName, 240, 10, true)}  ·  ${spec.numero}`, MARGIN_X, PAGE_H - 22, 10, C_WHITE, { bold: true });
      pages.push({ ops: nextOps, hasLogoImage: false });
      cur = { ops: nextOps, y: drawProformaTableHeader(nextOps, PAGE_H - 48) };
    }

    const rowBottom = cur.y - rowH;
    drawRect(cur.ops, MARGIN_X, rowBottom, USABLE_W, rowH, idx % 2 === 1 ? C_ZEBRA : C_WHITE);
    drawLine(cur.ops, MARGIN_X, rowBottom, MARGIN_X + USABLE_W, rowBottom, C_BORDER, 0.5);
    drawLine(cur.ops, MARGIN_X, cur.y, MARGIN_X, rowBottom, C_BORDER, 0.5);
    drawLine(cur.ops, MARGIN_X + USABLE_W, cur.y, MARGIN_X + USABLE_W, rowBottom, C_BORDER, 0.5);

    const values = [
      String(item.index),
      truncateText(item.sku, pCols[1].w - 12, 7.8),
      descLines,
      String(item.cantidad),
      item.unitPrice,
      item.lineTotal,
    ];

    let cx = MARGIN_X;
    pCols.forEach((c, ci) => {
      if (ci > 0) drawLine(cur.ops, cx, cur.y, cx, rowBottom, [0.94, 0.955, 0.97], 0.35);
      const val = values[ci];
      if (Array.isArray(val)) {
        const startY = val.length > 1 ? cur.y - 11.5 : rowBottom + 7;
        val.forEach((ln, li) => drawText(cur.ops, ln, cx + 6, startY - li * 10.5, 8.6, C_SLATE_900, { bold: li === 0 }));
      } else {
        const fSize = ci === 1 ? 7.8 : 8.6;
        const color = ci === 5 ? C_SLATE_900 : ci === 1 ? C_SLATE_500 : C_SLATE_700;
        drawText(cur.ops, val, cx + 6, rowBottom + (rowH - fSize) / 2 + 1.5, fSize, color, {
          bold: ci === 5,
          align: c.align,
          width: c.w - 12,
        });
      }
      cx += c.w;
    });

    cur.y = rowBottom;
  });

  cur.y -= 14;

  // Bloque de totales + medios de pago (salto de página limpio si no entra)
  const totalsRows: { label: string; value: string; green?: boolean }[] = [];
  if (spec.totals.subtotal) totalsRows.push({ label: 'Subtotal', value: spec.totals.subtotal });
  if (spec.totals.discountAmount) {
    totalsRows.push({ label: spec.totals.discountLabel || 'Descuento', value: `- ${spec.totals.discountAmount}`, green: true });
  }
  if (spec.totals.baseImponible) totalsRows.push({ label: 'Base imponible', value: spec.totals.baseImponible });
  if (spec.totals.igvAmount) totalsRows.push({ label: spec.totals.igvLabel || 'IGV', value: spec.totals.igvAmount });

  const totalsCardH = totalsRows.length * 16 + 34;
  const payCount = Math.max(1, spec.paymentAccounts.length);
  const payCardH = 42 + payCount * 15;
  const neededH = totalsCardH + payCardH + 22;

  if (cur.y - neededH < BOTTOM_LIMIT) {
    const nextOps: string[] = [];
    drawRect(nextOps, 0, PAGE_H - 34, PAGE_W, 34, C_NAVY);
    drawText(nextOps, `${truncateText(spec.companyName, 240, 10, true)}  ·  ${spec.numero}`, MARGIN_X, PAGE_H - 22, 10, C_WHITE, { bold: true });
    pages.push({ ops: nextOps, hasLogoImage: false });
    cur = { ops: nextOps, y: PAGE_H - 54 };
  }

  // Tarjeta derecha de Totales
  const totW = 235;
  const totX = PAGE_W - MARGIN_X - totW;
  drawRoundedRect(cur.ops, totX, cur.y - totalsCardH, totW, totalsCardH, 7, C_WHITE, C_BORDER_STRONG, 0.8);
  totalsRows.forEach((tr, idx) => {
    const ry = cur.y - 16 - idx * 16;
    const col = tr.green ? C_GREEN_TEXT : C_SLATE_700;
    drawText(cur.ops, tr.label, totX + 12, ry, 8.8, col, { bold: Boolean(tr.green) });
    drawText(cur.ops, tr.value, totX + 12, ry, 8.8, col, { bold: Boolean(tr.green), align: 'right', width: totW - 24 });
  });
  // Barra sólida TOTAL A PAGAR
  const totalBarY = cur.y - totalsCardH;
  drawRoundedRect(cur.ops, totX, totalBarY, totW, 26, 6, C_ROYAL);
  drawText(cur.ops, 'TOTAL A PAGAR', totX + 12, totalBarY + 8.5, 9.5, C_WHITE, { bold: true });
  drawText(cur.ops, spec.totals.total, totX + 12, totalBarY + 8, 11.5, C_WHITE, { bold: true, align: 'right', width: totW - 24 });

  cur.y -= totalsCardH + 16;

  // Tarjeta Medios de Pago Autorizados
  drawRoundedRect(cur.ops, MARGIN_X, cur.y - payCardH, USABLE_W, payCardH, 7, C_SKY_BG, C_BORDER_STRONG, 0.8);
  drawText(cur.ops, 'FORMAS DE PAGO AUTORIZADAS (YAPE / PLIN / TRANSFERENCIA)', MARGIN_X + 12, cur.y - 16, 8.5, C_ROYAL, { bold: true });
  if (spec.paymentAccounts.length === 0) {
    drawText(
      cur.ops,
      'Yape/Plin, transferencia bancaria o interbancaria (CCI) — consultar medios de pago con un asesor.',
      MARGIN_X + 12,
      cur.y - 32,
      8.5,
      C_SLATE_700,
    );
  } else {
    spec.paymentAccounts.forEach((acc, idx) => {
      const py = cur.y - 32 - idx * 15;
      drawText(cur.ops, truncateText(`• ${acc.title}: ${acc.detail}`, USABLE_W - 24, 8.5), MARGIN_X + 12, py, 8.5, C_SLATE_900);
    });
  }
  drawText(cur.ops, truncateText(spec.paymentHint, USABLE_W - 24, 8), MARGIN_X + 12, cur.y - payCardH + 10, 8, C_SLATE_500);

  return assemblePdf(pages, logoJpeg, (ops, pageNum, totalPages) => {
    drawLine(ops, MARGIN_X, 34, PAGE_W - MARGIN_X, 34, C_BORDER_STRONG, 0.6);
    drawText(ops, truncateText(spec.footerNote, 280, 8), MARGIN_X, 21, 8, C_SLATE_500);
    // Footer: "Scroll Dev and Design" en el centro
    drawText(ops, 'Scroll Dev and Design', PAGE_W / 2, 21, 7.5, C_SLATE_500, {
      align: 'center',
      width: PAGE_W - MARGIN_X * 2,
    });
    drawText(ops, `${truncateText(spec.companyName, 110, 8)}  ·  Página ${pageNum} de ${totalPages}`, PAGE_W - MARGIN_X - 180, 21, 8, C_SLATE_500, {
      align: 'right',
      width: 180,
    });
  });
}

// ── Renderizado de Ticket de Reserva PDF ────────────────────────────────────
function renderTicketPdf(spec: PdfTicketSpec): Buffer {
  const logoJpeg = parseJpegDataUri(spec.logoDataUri);
  const ops: string[] = [];
  const hasImg = drawCompanyBadgeAndHeader(ops, spec.companyName, spec.initials, spec.metaLine, logoJpeg);

  const docW = 195;
  const docX = PAGE_W - MARGIN_X - docW;
  const docY = PAGE_H - 68;
  drawRoundedRect(ops, docX, docY, docW, 52, 7, C_SKY_BG, C_COBALT, 0.9);
  drawText(ops, truncateText(spec.title, docW - 20, 9.5, true), docX + 10, docY + 36, 9.5, C_NAVY, { bold: true, align: 'right', width: docW - 20 });
  drawText(ops, spec.numero, docX + 10, docY + 21, 11.5, C_COBALT, { bold: true, align: 'right', width: docW - 20 });
  drawPill(ops, spec.badgeText, docX + docW - 56, docY + 9, 100, 7);

  let y = PAGE_H - 92;
  const colGap = 12;
  const cardW = (USABLE_W - colGap) / 2;
  const infoH = Math.max(spec.leftCard.rows.length, spec.rightCard.rows.length) * 14 + 28;
  drawRoundedRect(ops, MARGIN_X, y - infoH, cardW, infoH, 7, C_ZEBRA, C_BORDER_STRONG, 0.7);
  drawRoundedRect(ops, MARGIN_X + cardW + colGap, y - infoH, cardW, infoH, 7, C_ZEBRA, C_BORDER_STRONG, 0.7);

  drawText(ops, spec.leftCard.title.toUpperCase(), MARGIN_X + 12, y - 16, 8, C_ROYAL, { bold: true });
  spec.leftCard.rows.forEach((r, idx) => {
    const ry = y - 31 - idx * 14;
    drawText(ops, `${r.label}:`, MARGIN_X + 12, ry, 8.3, C_SLATE_900, { bold: true });
    drawText(ops, truncateText(r.value, cardW - 86, 8.3), MARGIN_X + 76, ry, 8.3, C_SLATE_700);
  });

  const rightX = MARGIN_X + cardW + colGap;
  drawText(ops, spec.rightCard.title.toUpperCase(), rightX + 12, y - 16, 8, C_ROYAL, { bold: true });
  spec.rightCard.rows.forEach((r, idx) => {
    const ry = y - 31 - idx * 14;
    drawText(ops, `${r.label}:`, rightX + 12, ry, 8.3, C_SLATE_900, { bold: true });
    drawText(ops, truncateText(r.value, cardW - 92, 8.3), rightX + 82, ry, 8.3, C_SLATE_700);
  });

  y -= infoH + 16;

  // Tabla de detalle
  const colCount = Math.max(1, spec.tableHeaders.length);
  const colW = Math.floor(USABLE_W / colCount);
  drawRect(ops, MARGIN_X, y - 22, USABLE_W, 22, C_NAVY);
  spec.tableHeaders.forEach((h, i) => {
    const w = i === colCount - 1 ? USABLE_W - colW * (colCount - 1) : colW;
    drawText(ops, h.toUpperCase(), MARGIN_X + i * colW + 8, y - 14.5, 7.8, C_WHITE, {
      bold: true,
      align: i === colCount - 1 ? 'right' : 'left',
      width: w - 16,
    });
  });
  y -= 22;

  spec.tableRows.forEach((row, idx) => {
    const rowH = 26;
    drawRect(ops, MARGIN_X, y - rowH, USABLE_W, rowH, idx % 2 === 1 ? C_ZEBRA : C_WHITE);
    drawLine(ops, MARGIN_X, y - rowH, MARGIN_X + USABLE_W, y - rowH, C_BORDER, 0.5);
    row.forEach((cell, i) => {
      const w = i === colCount - 1 ? USABLE_W - colW * (colCount - 1) : colW;
      drawText(ops, truncateText(cell, w - 16, 8.6, i === 0 || i === colCount - 1), MARGIN_X + i * colW + 8, y - 16.5, 8.6, C_SLATE_900, {
        bold: i === 0 || i === colCount - 1,
        align: i === colCount - 1 ? 'right' : 'left',
        width: w - 16,
      });
    });
    y -= rowH;
  });

  if (spec.paymentAccounts.length > 0) {
    y -= 16;
    const payH = 30 + spec.paymentAccounts.length * 14;
    drawRoundedRect(ops, MARGIN_X, y - payH, USABLE_W, payH, 7, C_SKY_BG, C_BORDER_STRONG, 0.7);
    drawText(ops, 'CUENTAS OFICIALES DE PAGO', MARGIN_X + 12, y - 15, 8.2, C_ROYAL, { bold: true });
    spec.paymentAccounts.forEach((acc, idx) => {
      drawText(ops, truncateText(`• ${acc.title}: ${acc.detail}`, USABLE_W - 24, 8.4), MARGIN_X + 12, y - 30 - idx * 14, 8.4, C_SLATE_700);
    });
  }

  return assemblePdf([{ ops, hasLogoImage: hasImg }], logoJpeg, (pOps, pageNum, totalPages) => {
    drawLine(pOps, MARGIN_X, 34, PAGE_W - MARGIN_X, 34, C_BORDER_STRONG, 0.6);
    drawText(pOps, truncateText(spec.footerNote, 360, 8), MARGIN_X, 21, 8, C_SLATE_500);
    drawText(pOps, `Emitido: ${spec.issuedAt}  ·  Pág. ${pageNum}/${totalPages}`, PAGE_W - MARGIN_X - 180, 21, 8, C_SLATE_500, {
      align: 'right',
      width: 180,
    });
  });
}

// ── Respaldo genérico para HTML sin #arm-pdf-spec (ej. Historia Clínica) ─────
function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderGenericHtmlVectorPdf(html: string): Buffer {
  const pages: PageBuild[] = [];
  const newPage = (): { ops: string[]; y: number } => {
    const ops: string[] = [];
    drawRect(ops, 0, PAGE_H - 32, PAGE_W, 32, C_NAVY);
    drawRect(ops, 0, PAGE_H - 34, PAGE_W, 2, C_COBALT);
    drawText(ops, 'DOCUMENTO OFICIAL', MARGIN_X, PAGE_H - 21, 10, C_WHITE, { bold: true });
    pages.push({ ops, hasLogoImage: false });
    return { ops, y: PAGE_H - 52 };
  };

  let cur = newPage();
  const bodyOnly = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '');

  // Extraer bloques en orden: tablas o párrafos/títulos
  const tokenRe = /<table[\s\S]*?<\/table>|<h[1-3][^>]*>[\s\S]*?<\/h[1-3]>|<(?:div|p|li)[^>]*class="[^"]*(?:row|line|alergia)[^"]*"[^>]*>[\s\S]*?<\/(?:div|p|li)>/gi;
  const matches = bodyOnly.match(tokenRe);
  const blocks = matches && matches.length > 0 ? matches : bodyOnly.split(/<\/(?:tr|div|p|h1|h2|h3|li|br)\s*>/i);

  for (const blk of blocks) {
    if (/^<table/i.test(blk)) {
      const trs = blk.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
      for (const tr of trs) {
        const isHeader = /<th/i.test(tr);
        const cells = [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => stripHtml(m[1]));
        if (cells.length === 0) continue;
        const rowH = 20;
        if (cur.y - rowH < BOTTOM_LIMIT) cur = newPage();
        const cw = Math.floor(USABLE_W / cells.length);
        drawRect(cur.ops, MARGIN_X, cur.y - rowH, USABLE_W, rowH, isHeader ? C_NAVY : C_ZEBRA);
        drawLine(cur.ops, MARGIN_X, cur.y - rowH, MARGIN_X + USABLE_W, cur.y - rowH, C_BORDER, 0.5);
        cells.forEach((c, i) => {
          drawText(cur.ops, truncateText(c, cw - 10, 8.2, isHeader), MARGIN_X + i * cw + 5, cur.y - 13.5, 8.2, isHeader ? C_WHITE : C_SLATE_900, {
            bold: isHeader,
          });
        });
        cur.y -= rowH;
      }
      cur.y -= 8;
    } else {
      const text = stripHtml(blk);
      if (!text) continue;
      const isHeading = /^<h[1-3]/i.test(blk);
      const wrapped = wrapText(text, USABLE_W - 12, isHeading ? 10.5 : 8.8, isHeading, 3);
      for (const ln of wrapped) {
        if (cur.y - 16 < BOTTOM_LIMIT) cur = newPage();
        drawText(cur.ops, ln, MARGIN_X, cur.y - 10, isHeading ? 10.5 : 8.8, isHeading ? C_ROYAL : C_SLATE_700, { bold: isHeading });
        cur.y -= isHeading ? 16 : 13;
      }
    }
  }

  return assemblePdf(pages, null, (ops, pageNum, totalPages) => {
    drawLine(ops, MARGIN_X, 34, PAGE_W - MARGIN_X, 34, C_BORDER_STRONG, 0.6);
    drawText(ops, `Página ${pageNum} de ${totalPages}`, PAGE_W - MARGIN_X - 120, 21, 8, C_SLATE_500, { align: 'right', width: 120 });
  });
}

// ── Punto de entrada público ────────────────────────────────────────────────
export function renderVectorPdfFromHtml(html: string): Buffer {
  const m = html.match(/<script[^>]*id=["']arm-pdf-spec["'][^>]*>([\s\S]*?)<\/script>/i);
  if (m && m[1]) {
    try {
      const spec = JSON.parse(m[1].replace(/<\\\/script>/gi, '</script>')) as ArmPdfSpec;
      if (spec.kind === 'catalog') return renderCatalogPdf(spec);
      if (spec.kind === 'proforma') return renderProformaPdf(spec);
      if (spec.kind === 'ticket') return renderTicketPdf(spec);
    } catch {
      /* fallback al parser genérico */
    }
  }
  return renderGenericHtmlVectorPdf(html);
}
