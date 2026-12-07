export interface PdfRenderOptions {
  /** Nombre sugerido del archivo (sin extensión). */
  filenameBase?: string;
}

export interface PdfGenerator {
  /** Convierte HTML a PDF. */
  render(html: string, opts?: PdfRenderOptions): Promise<Buffer>;
}

export class PdfUnavailableError extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
    this.name = 'PdfUnavailableError';
  }
}
