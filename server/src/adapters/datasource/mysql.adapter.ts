import mysql from 'mysql2/promise';
import type { CatalogItem } from '../../types.js';
import type { ColumnMapping, ConnectionTestResult, DataSourceAdapter, PreviewResult } from './types.js';
import { normalizeRow } from './normalize.js';
import { mappedColumns } from './mapping.js';
import { DataSourceError } from './types.js';

export interface MysqlConfig {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  table: string;
  mapping: ColumnMapping;
}

const IDENT = /^[A-Za-z0-9_]+$/;

function assertIdentifier(name: string, what: string): string {
  if (!IDENT.test(name)) throw new DataSourceError(`${what} inválido (solo letras, números y guion bajo): ${name}`, 'CONFIG');
  return name;
}

function quoteColumn(col: string): string {
  if (col.includes('`') || col.includes('\0')) {
    throw new DataSourceError(`Nombre de columna inválido: ${col}`, 'CONFIG');
  }
  return `\`${col}\``;
}

/** Conector MySQL (Plan Base): mínimo privilegio sobre columnas mapeadas y normalización al DTO. */
export class MysqlAdapter implements DataSourceAdapter {
  constructor(private cfg: MysqlConfig) {}

  private async connect(): Promise<mysql.Connection> {
    try {
      return await mysql.createConnection({
        host: this.cfg.host,
        port: this.cfg.port ?? 3306,
        user: this.cfg.user,
        password: this.cfg.password,
        database: this.cfg.database,
        connectTimeout: 10000,
      });
    } catch (err) {
      throw new DataSourceError(`No se pudo conectar a MySQL: ${(err as Error).message}`, 'CONNECTION');
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const conn = await this.connect();
    try {
      const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
      await conn.query(`SELECT 1 FROM \`${table}\` LIMIT 1`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    } finally {
      await conn.end();
    }
  }

  async previewRows(limit = 5): Promise<PreviewResult> {
    const conn = await this.connect();
    try {
      const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
      const safeLimit = Math.max(1, Math.min(20, limit));
      const [rows, fields] = await conn.query<mysql.RowDataPacket[]>(`SELECT * FROM \`${table}\` LIMIT ${safeLimit}`);
      const headers = fields ? fields.map((f) => f.name) : rows[0] ? Object.keys(rows[0]) : [];
      return { headers, rows: rows as Record<string, unknown>[] };
    } finally {
      await conn.end();
    }
  }

  async fetchCatalog(): Promise<CatalogItem[]> {
    const conn = await this.connect();
    try {
      const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
      const cols = mappedColumns(this.cfg.mapping);
      const selectClause = cols.length > 0 ? cols.map(quoteColumn).join(', ') : '*';
      const [rows] = await conn.query<mysql.RowDataPacket[]>(`SELECT ${selectClause} FROM \`${table}\` LIMIT 100000`);
      const items: CatalogItem[] = [];
      for (const row of rows) {
        const item = normalizeRow(row as Record<string, unknown>, this.cfg.mapping);
        if (item) items.push(item);
      }
      return items;
    } finally {
      await conn.end();
    }
  }
}
