import pg from 'pg';
import { normalizeRow } from './normalize.js';
import { mappedColumns } from './mapping.js';
import { DataSourceError } from './types.js';
const IDENT = /^[A-Za-z0-9_]+$/;
function assertIdentifier(name, what) {
    if (!IDENT.test(name))
        throw new DataSourceError(`${what} inválido (solo letras, números y guion bajo): ${name}`, 'CONFIG');
    return `"${name}"`;
}
function quoteColumn(col) {
    if (col.includes('"') || col.includes('\0')) {
        throw new DataSourceError(`Nombre de columna inválido: ${col}`, 'CONFIG');
    }
    return `"${col}"`;
}
/** Conector PostgreSQL — exclusivo del Plan Premium (SPEC §1.2 / §3). */
export class PostgresAdapter {
    cfg;
    constructor(cfg) {
        this.cfg = cfg;
    }
    async connect() {
        const client = new pg.Client({
            host: this.cfg.host,
            port: this.cfg.port ?? 5432,
            user: this.cfg.user,
            password: this.cfg.password,
            database: this.cfg.database,
            connectionTimeoutMillis: 10000,
        });
        try {
            await client.connect();
        }
        catch (err) {
            throw new DataSourceError(`No se pudo conectar a PostgreSQL: ${err.message}`, 'CONNECTION');
        }
        return client;
    }
    async testConnection() {
        const client = await this.connect();
        try {
            const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
            await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
            return { ok: true };
        }
        catch (err) {
            return { ok: false, error: err.message };
        }
        finally {
            await client.end();
        }
    }
    async previewRows(limit = 5) {
        const client = await this.connect();
        try {
            const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
            const safeLimit = Math.max(1, Math.min(20, limit));
            const res = await client.query(`SELECT * FROM ${table} LIMIT ${safeLimit}`);
            const headers = res.fields ? res.fields.map((f) => f.name) : res.rows[0] ? Object.keys(res.rows[0]) : [];
            return { headers, rows: res.rows };
        }
        finally {
            await client.end();
        }
    }
    async fetchCatalog() {
        const client = await this.connect();
        try {
            const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
            const cols = mappedColumns(this.cfg.mapping);
            const selectClause = cols.length > 0 ? cols.map(quoteColumn).join(', ') : '*';
            const res = await client.query(`SELECT ${selectClause} FROM ${table} LIMIT 100000`);
            const items = [];
            for (const row of res.rows) {
                const item = normalizeRow(row, this.cfg.mapping);
                if (item)
                    items.push(item);
            }
            return items;
        }
        finally {
            await client.end();
        }
    }
}
