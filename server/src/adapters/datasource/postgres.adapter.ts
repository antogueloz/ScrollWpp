import pg from 'pg';
import type { CatalogItem } from '../../types.js';
import type { ColumnMapping, ConnectionTestResult, DataSourceAdapter, PreviewResult } from './types.js';
import { normalizeRow } from './normalize.js';
import { mappedColumns } from './mapping.js';
import { DataSourceError } from './types.js';

export interface PostgresConfig {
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
  return `"${name}"`;
}

function quoteColumn(col: string): string {
  if (col.includes('"') || col.includes('\0')) {
    throw new DataSourceError(`Nombre de columna inválido: ${col}`, 'CONFIG');
  }
  return `"${col}"`;
}

/** Conector PostgreSQL — exclusivo del Plan Premium (SPEC §1.2 / §3). */
export class PostgresAdapter implements DataSourceAdapter {
  constructor(private cfg: PostgresConfig) {}

  private async connect(): Promise<pg.Client> {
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
    } catch (err) {
      throw new DataSourceError(`No se pudo conectar a PostgreSQL: ${(err as Error).message}`, 'CONNECTION');
    }
    return client;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const client = await this.connect();
    try {
      const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
      await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    } finally {
      await client.end();
    }
  }

  async previewRows(limit = 5): Promise<PreviewResult> {
    const client = await this.connect();
    try {
      const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
      const safeLimit = Math.max(1, Math.min(20, limit));
      const res = await client.query(`SELECT * FROM ${table} LIMIT ${safeLimit}`);
      const headers = res.fields ? res.fields.map((f) => f.name) : res.rows[0] ? Object.keys(res.rows[0]) : [];
      return { headers, rows: res.rows as Record<string, unknown>[] };
    } finally {
      await client.end();
    }
  }

  async fetchCatalog(): Promise<CatalogItem[]> {
    const client = await this.connect();
    try {
      const table = assertIdentifier(this.cfg.table, 'Nombre de tabla');
      const cols = mappedColumns(this.cfg.mapping);
      const selectClause = cols.length > 0 ? cols.map(quoteColumn).join(', ') : '*';
      const res = await client.query(`SELECT ${selectClause} FROM ${table} LIMIT 100000`);
      const items: CatalogItem[] = [];
      for (const row of res.rows) {
        const item = normalizeRow(row as Record<string, unknown>, this.cfg.mapping);
        if (item) items.push(item);
      }
      return items;
    } finally {
      await client.end();
    }
  }
}
