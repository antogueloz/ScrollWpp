import zlib from 'node:zlib';
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c >>> 0;
    }
    return table;
})();
function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}
function dosDateTime(d = new Date()) {
    const year = Math.max(1980, d.getFullYear());
    const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const date = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { time, date };
}
function sanitizeZipPath(raw) {
    const clean = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = clean.split('/').filter((p) => p && p !== '.' && p !== '..');
    return parts.join('/');
}
/** Genera un archivo PKZIP en memoria usando únicamente node:zlib (sin binarios externos). */
export function createZipBuffer(entries) {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;
    const { time, date } = dosDateTime();
    for (const entry of entries) {
        const safeName = sanitizeZipPath(entry.name);
        if (!safeName)
            continue;
        const nameBuf = Buffer.from(safeName, 'utf8');
        const rawBuf = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data;
        const crc = crc32(rawBuf);
        const alreadyCompressed = /\.(zip|pdf|xlsx|png|jpe?g|webp|gif)$/i.test(safeName);
        const compressed = alreadyCompressed ? rawBuf : zlib.deflateRawSync(rawBuf);
        const method = alreadyCompressed ? 0 : 8;
        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4); // version needed
        localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt16LE(time, 10);
        localHeader.writeUInt16LE(date, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(compressed.length, 18);
        localHeader.writeUInt32LE(rawBuf.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);
        localChunks.push(localHeader, nameBuf, compressed);
        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0x0800, 8);
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt16LE(time, 12);
        centralHeader.writeUInt16LE(date, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(compressed.length, 20);
        centralHeader.writeUInt32LE(rawBuf.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(0, 38);
        centralHeader.writeUInt32LE(offset, 42);
        centralChunks.push(centralHeader, nameBuf);
        offset += localHeader.length + nameBuf.length + compressed.length;
    }
    const centralDir = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(centralChunks.length / 2, 8);
    eocd.writeUInt16LE(centralChunks.length / 2, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...localChunks, centralDir, eocd]);
}
/** Extrae entradas de un Buffer PKZIP validando rutas seguras. */
export function extractZipBuffer(zipBuf) {
    const files = new Map();
    if (zipBuf.length < 22)
        throw new Error('Archivo ZIP inválido o incompleto');
    let eocdOffset = -1;
    const minOffset = Math.max(0, zipBuf.length - 65557);
    for (let i = zipBuf.length - 22; i >= minOffset; i--) {
        if (zipBuf.readUInt32LE(i) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset === -1)
        throw new Error('Cabecera EOCD del ZIP no encontrada');
    const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
    const centralSize = zipBuf.readUInt32LE(eocdOffset + 12);
    const centralOffset = zipBuf.readUInt32LE(eocdOffset + 16);
    if (centralOffset + centralSize > zipBuf.length)
        throw new Error('Directorio central del ZIP corrupto');
    let ptr = centralOffset;
    for (let i = 0; i < totalEntries; i++) {
        if (ptr + 46 > zipBuf.length || zipBuf.readUInt32LE(ptr) !== 0x02014b50) {
            throw new Error('Entrada de directorio central inválida');
        }
        const method = zipBuf.readUInt16LE(ptr + 10);
        const compSize = zipBuf.readUInt32LE(ptr + 20);
        const nameLen = zipBuf.readUInt16LE(ptr + 28);
        const extraLen = zipBuf.readUInt16LE(ptr + 30);
        const commentLen = zipBuf.readUInt16LE(ptr + 32);
        const localOffset = zipBuf.readUInt32LE(ptr + 42);
        const rawName = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
        const safeName = sanitizeZipPath(rawName);
        ptr += 46 + nameLen + extraLen + commentLen;
        if (!safeName || safeName.endsWith('/'))
            continue;
        if (localOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localOffset) !== 0x04034b50) {
            throw new Error(`Cabecera local inválida para ${safeName}`);
        }
        const localNameLen = zipBuf.readUInt16LE(localOffset + 26);
        const localExtraLen = zipBuf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > zipBuf.length)
            throw new Error(`Datos truncados para ${safeName}`);
        const payload = zipBuf.subarray(dataStart, dataEnd);
        if (method === 0) {
            files.set(safeName, Buffer.from(payload));
        }
        else if (method === 8) {
            files.set(safeName, zlib.inflateRawSync(payload));
        }
        else {
            throw new Error(`Método de compresión no soportado (${method}) en ${safeName}`);
        }
    }
    return files;
}
