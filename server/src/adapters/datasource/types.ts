import type { CatalogItem } from '../../types.js';

// ── Mapeo de columnas (fuente → DTO universal) ─────────────────────────────
export interface ColumnMapping {
  sku?: string;
  nombre?: string;
  categoria?: string;
  stock?: string;
  // priceKey lógico → columna en la fuente. Ej. { venta: 'P_VENTA', distribuidor: 'P_DIST' }
  precios: Record<string, string>;
  // atributo lógico → columna. Ej. { marca: 'MARCA', modelo: 'MODELO' }
  atributos: Record<string, string>;
}

export type DataSourceConfig =
  | { type: 'excel'; file: string; sheet?: string; headerRow?: number; defaultCategoria?: string; allSheets?: boolean; mapping: ColumnMapping }
  | { type: 'mysql'; host: string; port?: number; user: string; password: string; database: string; table: string; mapping: ColumnMapping }
  | { type: 'access'; file: string; table: string; mapping: ColumnMapping }
  | { type: 'postgresql'; host: string; port?: number; user: string; password: string; database: string; table: string; mapping: ColumnMapping }
  | { type: 'firebase'; [key: string]: unknown };

export interface ConnectionTestResult {
  ok: boolean;
  error?: string;
}

export interface PreviewResult {
  headers: string[];
  rows: Record<string, unknown>[];
}

export interface DataSourceAdapter {
  /** Verifica que la fuente es alcanzable/llegible sin traer todo el catálogo. */
  testConnection(): Promise<ConnectionTestResult>;
  /** Normaliza los registros de la fuente al DTO universal CatalogItem. */
  fetchCatalog(): Promise<CatalogItem[]>;
  /** Obtiene una muestra de filas crudas para autodetectar encabezados. */
  previewRows?(limit?: number): Promise<PreviewResult>;
}

export class DataSourceError extends Error {
  constructor(
    message: string,
    public code: 'PLAN_PREMIUM' | 'CONFIG' | 'CONNECTION' | 'PLATFORM' | 'NOT_IMPLEMENTED',
  ) {
    super(message);
    this.name = 'DataSourceError';
  }
}
