import fs from 'node:fs';
import { logger } from '../../lib/logger.js';
import { renderVectorPdfFromHtml } from './vector-pdf.js';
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
function buildFallbackPdf(html) {
    return renderVectorPdfFromHtml(html);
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
