export function registerBinaryUploadParsers(app) {
    app.addContentTypeParser(['application/octet-stream', 'image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'], { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
}
const MIME_TO_DEFAULT_FILENAME = {
    'image/jpeg': 'upload.jpg',
    'image/jpg': 'upload.jpg',
    'image/png': 'upload.png',
    'image/webp': 'upload.webp',
    'image/svg+xml': 'upload.svg',
    'application/pdf': 'upload.pdf',
};
/**
 * Extrae un archivo subido tanto desde JSON base64 ({ filename, mimetype, base64, ...fields })
 * —compatible con cualquier proxy PHP/Apache donde php://input vacía multipart—
 * como desde multipart/form-data tradicional o Buffer binario directo.
 */
export async function extractUploadedFile(req) {
    const body = req.body;
    const rawBase64 = body && !Buffer.isBuffer(body) && typeof body === 'object'
        ? typeof body.base64 === 'string'
            ? body.base64
            : Array.isArray(body.chunks)
                ? body.chunks.filter((c) => typeof c === 'string').join('')
                : ''
        : '';
    if (body && !Buffer.isBuffer(body) && typeof body === 'object' && rawBase64.length > 0) {
        const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanBase64, 'base64');
        if (buffer.length === 0)
            return null;
        const fields = {};
        for (const [k, v] of Object.entries(body)) {
            if (k !== 'base64' && k !== 'chunks')
                fields[k] = v;
        }
        return {
            filename: String(body.filename || 'archivo.bin').trim() || 'archivo.bin',
            mimetype: String(body.mimetype || 'application/octet-stream'),
            buffer,
            fields,
        };
    }
    if (Buffer.isBuffer(body) && body.length > 0) {
        const contentType = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
        const queryFilename = typeof req.query?.filename === 'string'
            ? String(req.query.filename).trim()
            : '';
        const headerFilename = typeof req.headers['x-upload-filename'] === 'string'
            ? req.headers['x-upload-filename'].trim()
            : '';
        return {
            filename: queryFilename || headerFilename || MIME_TO_DEFAULT_FILENAME[contentType] || 'archivo.bin',
            mimetype: contentType || 'application/octet-stream',
            buffer: body,
            fields: {},
        };
    }
    const contentType = String(req.headers['content-type'] ?? '');
    if (contentType.includes('multipart/form-data')) {
        const mp = req;
        if (typeof mp.file === 'function') {
            const file = await mp.file();
            if (!file)
                return null;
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
