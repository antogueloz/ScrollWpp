import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';
import { GotenbergAdapter } from './gotenberg.adapter.js';
import { LocalPuppeteerAdapter } from './local.adapter.js';
import type { PdfGenerator } from './types.js';

let gotenbergDownUntil = 0;

/**
 * Selecciona el generador de PDF según config:
 *  - 'gotenberg': siempre Gotenberg (producción con Docker)
 *  - 'local': siempre puppeteer
 *  - 'auto' (default): Gotenberg si responde; si no, puppeteer local.
 */
export async function getPdfGenerator(): Promise<PdfGenerator> {
  const provider = config.pdf.provider;
  if (provider === 'local') return new LocalPuppeteerAdapter();
  if (provider === 'gotenberg') return new GotenbergAdapter();

  // auto: circuit breaker simple de 5 min tras un fallo de Gotenberg
  if (Date.now() > gotenbergDownUntil) {
    try {
      const res = await fetch(`${config.pdf.gotenbergUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return new GotenbergAdapter();
    } catch {
      /* no disponible */
    }
    gotenbergDownUntil = Date.now() + 5 * 60_000;
    logger.debug('Gotenberg no disponible; usando generador PDF local');
  }
  return new LocalPuppeteerAdapter();
}

export { GotenbergAdapter, LocalPuppeteerAdapter };
export type { PdfGenerator };
