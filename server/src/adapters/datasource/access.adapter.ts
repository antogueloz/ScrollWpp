import type { CatalogItem } from '../../types.js';
import type { ColumnMapping, ConnectionTestResult, DataSourceAdapter, PreviewResult } from './types.js';
import { normalizeRow } from './normalize.js';
import { DataSourceError } from './types.js';

export interface AccessConfig {
  file: string;
  table: string;
  mapping: ColumnMapping;
}

const ACCESS_TABLE_IDENT = /^[A-Za-z0-9_ -]+$/;

function assertAccessTable(name: string): string {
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
export class AccessAdapter implements DataSourceAdapter {
  constructor(private cfg: AccessConfig) {}

  private static checkPlatform(): void {
    if (process.platform !== 'win32') {
      throw new DataSourceError(
        'El conector Access solo funciona en Windows (usa ADO/ACE OLEDB). En Linux exporta la tabla a Excel y usa el conector Excel.',
        'PLATFORM',
      );
    }
  }

  private async open(): Promise<{ query: (sql: string) => Promise<Record<string, unknown>[]>; close: () => void }> {
    AccessAdapter.checkPlatform();
    const adodb = (await import('node-adodb')) as any;
    const provider = this.cfg.file.toLowerCase().endsWith('.mdb')
      ? 'Microsoft.Jet.OLEDB.4.0'
      : 'Microsoft.ACE.OLEDB.12.0';
    const connection = adodb.open(`Provider=${provider};Data Source=${this.cfg.file};Persist Security Info=False;`);
    return connection;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const table = assertAccessTable(this.cfg.table);
      const conn = await this.open();
      try {
        await conn.query(`SELECT TOP 1 * FROM [${table}]`);
        return { ok: true };
      } finally {
        conn.close();
      }
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async previewRows(limit = 5): Promise<PreviewResult> {
    const table = assertAccessTable(this.cfg.table);
    const safeLimit = Math.max(1, Math.min(20, limit));
    const conn = await this.open();
    try {
      const rows = (await conn.query(`SELECT TOP ${safeLimit} * FROM [${table}]`)) as Record<string, unknown>[];
      const headers = rows[0] ? Object.keys(rows[0]) : [];
      return { headers, rows };
    } catch (err) {
      throw new DataSourceError(`Error leyendo Access: ${(err as Error).message}`, 'CONNECTION');
    } finally {
      conn.close();
    }
  }

  async fetchCatalog(): Promise<CatalogItem[]> {
    const table = assertAccessTable(this.cfg.table);
    const conn = await this.open();
    try {
      const rows = (await conn.query(`SELECT * FROM [${table}]`)) as Record<string, unknown>[];
      const items: CatalogItem[] = [];
      for (const row of rows) {
        const item = normalizeRow(row, this.cfg.mapping);
        if (item) items.push(item);
      }
      return items;
    } catch (err) {
      throw new DataSourceError(`Error leyendo Access: ${(err as Error).message}`, 'CONNECTION');
    } finally {
      conn.close();
    }
  }
}
