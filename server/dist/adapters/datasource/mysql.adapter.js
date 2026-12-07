import mysql from 'mysql2/promise';
import { normalizeRow } from './normalize.js';
import { mappedColumns } from './mapping.js';
import { DataSourceError } from './types.js';
const IDENT = /^[A-Za-z0-9_]+$/;
function assertIdentifier(name, what) {
    if (!IDENT.test(name))
        throw new DataSourceError(`${what} inválido (solo letras, números y guion bajo): ${name}`, 'CONFIG');
    return name;
}
function quoteColumn(col) {
    if (col.includes('`') || col.includes('\0')) {
        throw new DataSourceError(`Nombre de columna inválido: ${col}`, 'CONFIG');
    }
    return `\`${col}\``;
}
/** Conector MySQL (Plan Base): mínimo privilegio sobre columnas mapeadas y normalización al DTO. */
export class MysqlAdapter {
    cfg;
    constructor(cfg) {
        this.cfg = cfg;
    }
    async connect() {
        try {
            return await mysql.createConnection({
                host: this.cfg.host,
                port: this.cfg.port ?? 3306,
                user: this.cfg.user,
                password: this.cfg.password,
                database: this.cfg.database,
                connectTimeout: 10000,
            });
        }
        catch (err) {
            throw new DataSourceError(`No se pudo conectar a MySQL: ${err.message}`, 'CONNECTION');
        }
    }
    async testConnection() {
        const conn = await this.connect();
        try {
            const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
            await conn.query(`SELECT 1 FROM \`${table}\` LIMIT 1`);
            return { ok: true };
        }
        catch (err) {
            return { ok: false, error: err.message };
        }
        finally {
            await conn.end();
        }
    }
    async previewRows(limit = 5) {
        const conn = await this.connect();
        try {
            const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
            const safeLimit = Math.max(1, Math.min(20, limit));
            const [rows, fields] = await conn.query(`SELECT * FROM \`${table}\` LIMIT ${safeLimit}`);
            const headers = fields ? fields.map((f) => f.name) : rows[0] ? Object.keys(rows[0]) : [];
            return { headers, rows: rows };
        }
        finally {
            await conn.end();
        }
    }
    async fetchCatalog() {
        const conn = await this.connect();
        try {
            const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
            const cols = mappedColumns(this.cfg.mapping);
            const selectClause = cols.length > 0 ? cols.map(quoteColumn).join(', ') : '*';
            const [rows] = await conn.query(`SELECT ${selectClause} FROM \`${table}\` LIMIT 100000`);
            const items = [];
            for (const row of rows) {
                const item = normalizeRow(row, this.cfg.mapping);
                if (item)
                    items.push(item);
            }
            return items;
        }
        finally {
            await conn.end();
        }
    }
}
