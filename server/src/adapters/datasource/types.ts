import type { CatalogItem } from '../../types.js';

export type PriceTierType = 'minoreo' | 'mayoreo' | 'fijo';
export type ColumnDataType = 'texto' | 'entero' | 'decimal' | 'porcentaje' | 'precio';

export interface PriceColumnMeta {
  label?: string;
  tier: PriceTierType;
}

// ── Mapeo de columnas (fuente → DTO universal) ─────────────────────────────
export interface ColumnMapping {
  sku?: string;
  nombre?: string;
  categoria?: string;
  stock?: string;
  // priceKey lógico → columna en la fuente. Ej. { venta: 'P_VENTA', importador: 'PRECIO IMPORTADOR' }
  precios: Record<string, string>;
  // Clasificación comercial por clave de precio: minoreo | mayoreo | fijo
  precios_meta?: Record<string, PriceColumnMeta>;
  // Tipo de dato definido para cada columna origen (texto, entero, decimal, porcentaje, precio)
  column_types?: Record<string, ColumnDataType>;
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
