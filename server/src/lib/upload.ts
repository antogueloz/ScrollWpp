import type { FastifyRequest } from 'fastify';

export interface UploadedFilePayload {
  filename: string;
  mimetype: string;
  buffer: Buffer;
  fields: Record<string, unknown>;
}

/**
 * Extrae un archivo subido tanto desde JSON base64 ({ filename, mimetype, base64, ...fields })
 * —compatible con cualquier proxy PHP/Apache donde php://input vacía multipart—
 * como desde multipart/form-data tradicional o Buffer binario directo.
 */
export async function extractUploadedFile(req: FastifyRequest): Promise<UploadedFilePayload | null> {
  const body = req.body as Record<string, unknown> | Buffer | undefined;

  if (body && !Buffer.isBuffer(body) && typeof body === 'object' && typeof body.base64 === 'string' && body.base64.length > 0) {
    const cleanBase64 = body.base64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) return null;
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body)) {
      if (k !== 'base64') fields[k] = v;
    }
    return {
      filename: String(body.filename || 'archivo.bin').trim() || 'archivo.bin',
      mimetype: String(body.mimetype || 'application/octet-stream'),
      buffer,
      fields,
    };
  }

  if (Buffer.isBuffer(body) && body.length > 0) {
    return {
      filename: String(req.headers['x-upload-filename'] || 'archivo.bin'),
      mimetype: String(req.headers['content-type'] || 'application/octet-stream'),
      buffer: body,
      fields: {},
    };
  }

  const contentType = String(req.headers['content-type'] ?? '');
  if (contentType.includes('multipart/form-data')) {
    const mp = req as unknown as {
      file?: () => Promise<{ filename: string; mimetype?: string; toBuffer(): Promise<Buffer> } | undefined>;
    };
    if (typeof mp.file === 'function') {
      const file = await mp.file();
      if (!file) return null;
      return {
        filename: file.filename || 'archivo.bin',
        mimetype: file.mimetype ?? 'application/octet-stream',
        buffer: await file.toBuffer(),
        fields: {},
      };
    }
  }

  return null;
}
