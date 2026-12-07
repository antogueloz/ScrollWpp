import { normalizeRow } from './normalize.js';
import { DataSourceError } from './types.js';
const ACCESS_TABLE_IDENT = /^[A-Za-z0-9_ -]+$/;
function assertAccessTable(name) {
    const trimmed = name?.trim() ?? '';
    if (!trimmed || !ACCESS_TABLE_IDENT.test(trimmed)) {
        throw new DataSourceError(`Nombre de tabla Access inválido: ${name}`, 'CONFIG');
    }
    return trimmed;
}
/**
 * Conector Microsoft Access (.mdb / .accdb) vía node-adodb (ADO/ACE OLEDB).
 * Solo disponible en Windows (el despliegue Linux típico debe exportar a Excel).
 */
export class AccessAdapter {
    cfg;
    constructor(cfg) {
        this.cfg = cfg;
    }
    static checkPlatform() {
        if (process.platform !== 'win32') {
            throw new DataSourceError('El conector Access solo funciona en Windows (usa ADO/ACE OLEDB). En Linux exporta la tabla a Excel y usa el conector Excel.', 'PLATFORM');
        }
    }
    async open() {
        AccessAdapter.checkPlatform();
        const adodb = (await import('node-adodb'));
        const provider = this.cfg.file.toLowerCase().endsWith('.mdb')
            ? 'Microsoft.Jet.OLEDB.4.0'
            : 'Microsoft.ACE.OLEDB.12.0';
        const connection = adodb.open(`Provider=${provider};Data Source=${this.cfg.file};Persist Security Info=False;`);
        return connection;
    }
    async testConnection() {
        try {
            const table = assertAccessTable(this.cfg.table);
            const conn = await this.open();
            try {
                await conn.query(`SELECT TOP 1 * FROM [${table}]`);
                return { ok: true };
            }
            finally {
                conn.close();
            }
        }
        catch (err) {
            return { ok: false, error: err.message };
        }
    }
    async previewRows(limit = 5) {
        const table = assertAccessTable(this.cfg.table);
        const safeLimit = Math.max(1, Math.min(20, limit));
        const conn = await this.open();
        try {
            const rows = (await conn.query(`SELECT TOP ${safeLimit} * FROM [${table}]`));
            const headers = rows[0] ? Object.keys(rows[0]) : [];
            return { headers, rows };
        }
        catch (err) {
            throw new DataSourceError(`Error leyendo Access: ${err.message}`, 'CONNECTION');
        }
        finally {
            conn.close();
        }
    }
    async fetchCatalog() {
        const table = assertAccessTable(this.cfg.table);
        const conn = await this.open();
        try {
            const rows = (await conn.query(`SELECT * FROM [${table}]`));
            const items = [];
            for (const row of rows) {
                const item = normalizeRow(row, this.cfg.mapping);
                if (item)
                    items.push(item);
            }
            return items;
        }
        catch (err) {
            throw new DataSourceError(`Error leyendo Access: ${err.message}`, 'CONNECTION');
        }
        finally {
            conn.close();
        }
    }
}
