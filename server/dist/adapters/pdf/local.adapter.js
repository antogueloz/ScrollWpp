import fs from 'node:fs';
import { logger } from '../../lib/logger.js';
const SYSTEM_BROWSERS = process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ]
    : [
        process.env.PUPPETEER_EXECUTABLE_PATH ?? '',
        process.env.CHROMIUM_PATH ?? '',
        '/data/data/com.termux/files/usr/bin/chromium-browser',
        '/data/data/com.termux/files/usr/bin/chromium',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
    ].filter(Boolean);
function findSystemBrowser() {
    return SYSTEM_BROWSERS.find((p) => fs.existsSync(p));
}
function htmlToPlainLines(html) {
    const clean = html
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<\/(tr|div|p|h1|h2|h3|li|br)\s*>/gi, '\n')
        .replace(/<t[dh][^>]*>/gi, ' | ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"');
    return clean
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').replace(/^\|\s*/, '').trim())
        .filter(Boolean);
}
function encodeWinAnsi(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0x20 && code <= 0x7e) {
            if (code === 0x5c || code === 0x28 || code === 0x29)
                bytes.push(0x5c);
            bytes.push(code);
        }
        else if (code >= 0xa0 && code <= 0xff) {
            bytes.push(code);
        }
        else if (code === 0x20ac) {
            bytes.push(0x80);
        }
        else {
            bytes.push(0x20);
        }
    }
    return Buffer.from(bytes).toString('latin1');
}
/** Genera un PDF 1.4 multipágina legible (WinAnsi + encabezado azul) cuando no hay Chromium ni Gotenberg. */
function buildFallbackPdf(html) {
    const allLines = htmlToPlainLines(html);
    const linesPerPage = 52;
    const chunks = [];
    for (let i = 0; i < allLines.length; i += linesPerPage) {
        chunks.push(allLines.slice(i, i + linesPerPage));
    }
    if (chunks.length === 0)
        chunks.push(['Documento PDF']);
    const pageCount = chunks.length;
    const objects = [];
    const pageIds = [];
    // 1: Catalog, 2: Pages, 3: Font Regular, 4: Font Bold
    objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
    objects.push(''); // placeholder Pages
    objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj');
    objects.push('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> endobj');
    let nextId = 5;
    for (let p = 0; p < pageCount; p++) {
        const pageObjId = nextId++;
        const contentObjId = nextId++;
        pageIds.push(pageObjId);
        const ops = [];
        // Barra superior azul en cada página
        ops.push('0.145 0.388 0.922 rg');
        ops.push('36 804 523 20 re f');
        ops.push('1 1 1 rg');
        ops.push('BT /F2 10 Tf 44 810 Td');
        ops.push(`(${encodeWinAnsi(`Documento oficial · Pagina ${p + 1} de ${pageCount}`)}) Tj ET`);
        // Cuerpo de líneas
        ops.push('0.1 0.12 0.18 rg');
        ops.push('BT /F1 9.5 Tf 38 784 Td 14 TL');
        for (const line of chunks[p]) {
            const trimmed = line.slice(0, 96);
            const isHighlight = /^(PROFORMA|CATALOGO|TOTAL|Subtotal|Descuento|Cliente:|Fecha:)/i.test(trimmed);
            if (isHighlight) {
                ops.push(`/F2 10 Tf (${encodeWinAnsi(trimmed)}) Tj T* /F1 9.5 Tf`);
            }
            else {
                ops.push(`(${encodeWinAnsi(trimmed)}) Tj T*`);
            }
        }
        ops.push('ET');
        const stream = ops.join('\n');
        objects.push(`${pageObjId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentObjId} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >> endobj`);
        objects.push(`${contentObjId} 0 obj << /Length ${Buffer.byteLength(stream, 'latin1')} >> stream\n${stream}\nendstream endobj`);
    }
    objects[1] = `2 0 obj << /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >> endobj`;
    let body = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of objects) {
        offsets.push(Buffer.byteLength(body, 'latin1'));
        body += `${obj}\n`;
    }
    const xrefOffset = Buffer.byteLength(body, 'latin1');
    body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
        body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return Buffer.from(body, 'latin1');
}
/**
 * Generador local con puppeteer (sin Docker): intenta Chromium embebido, luego
 * Edge/Chrome/Termux del sistema, y finalmente un generador %PDF-1.4 puro en Node.js.
 */
export class LocalPuppeteerAdapter {
    async render(html) {
        try {
            const puppeteer = (await import('puppeteer')).default;
            const candidates = [undefined, findSystemBrowser()];
            for (const executablePath of candidates) {
                let browser;
                try {
                    browser = await puppeteer.launch({
                        headless: true,
                        ...(executablePath ? { executablePath } : {}),
                        args: [
                            '--no-sandbox',
                            '--disable-setuid-sandbox',
                            '--disable-dev-shm-usage',
                            '--disable-gpu',
                            '--no-zygote',
                        ],
                    });
                    const page = await browser.newPage();
                    await page.setContent(html, { waitUntil: 'load', timeout: 25000 });
                    const pdf = await page.pdf({
                        format: 'A4',
                        printBackground: true,
                        margin: { top: '0px', bottom: '0px', left: '0px', right: '0px' },
                    });
                    logger.debug({ bytes: pdf.length, executablePath: executablePath ?? 'puppeteer-default' }, 'PDF generado con navegador local');
                    return Buffer.from(pdf);
                }
                catch (err) {
                    logger.debug({ err: err.message, executablePath: executablePath ?? 'puppeteer-default' }, 'Intento de PDF con navegador falló');
                }
                finally {
                    await browser?.close().catch(() => undefined);
                }
            }
        }
        catch (err) {
            logger.debug({ err: err.message }, 'Puppeteer no disponible en este entorno');
        }
        const fallback = buildFallbackPdf(html);
        logger.warn({ bytes: fallback.length }, 'Usando generador PDF 1.4 puro en Node (sin Chromium ni Gotenberg)');
        return fallback;
    }
}
