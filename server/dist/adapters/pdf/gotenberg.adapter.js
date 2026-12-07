import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';
import { PdfUnavailableError } from './types.js';
/** Generador vía Gotenberg (Docker, producción): HTML → PDF con Chromium. */
export class GotenbergAdapter {
    async render(html) {
        const url = `${config.pdf.gotenbergUrl.replace(/\/$/, '')}/forms/chromium/convert/html`;
        const form = new FormData();
        form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
        let res;
        try {
            res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
        }
        catch (err) {
            throw new PdfUnavailableError(`No se pudo conectar a Gotenberg (${config.pdf.gotenbergUrl})`, err);
        }
        if (!res.ok) {
            throw new PdfUnavailableError(`Gotenberg HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        logger.debug({ bytes: buf.length }, 'PDF generado con Gotenberg');
        return buf;
    }
}
