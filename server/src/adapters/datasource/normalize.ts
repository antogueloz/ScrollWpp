import type { CatalogItem } from '../../types.js';
import type { ColumnMapping } from './types.js';
import { toNumberOrNull, toTextOrNull } from './mapping.js';

// Normaliza un registro crudo (objeto columna→valor) a CatalogItem usando el mapeo.
export function normalizeRow(
  row: Record<string, unknown>,
  mapping: ColumnMapping,
  opts: { defaultCategoria?: string } = {},
): CatalogItem | null {
  const sku = toTextOrNull(mapping.sku ? row[mapping.sku] : undefined) ?? toTextOrNull(mapping.nombre ? row[mapping.nombre] : undefined);
  const nombre = toTextOrNull(mapping.nombre ? row[mapping.nombre] : undefined);
  if (!nombre && !sku) return null; // fila vacía o sin identidad

  const precios: Record<string, number> = {};
  for (const [key, col] of Object.entries(mapping.precios || {})) {
    if (!col) continue;
    const v = toNumberOrNull(row[col]);
    if (v !== null) precios[key] = v;
  }

  const atributos: Record<string, string> = {};
  for (const [key, col] of Object.entries(mapping.atributos || {})) {
    if (!col) continue;
    const v = toTextOrNull(row[col]);
    if (v !== null) atributos[key] = v;
  }

  return {
    sku: sku ?? `SIN-SKU-${nombre}`,
    nombre: nombre ?? sku ?? 'Sin nombre',
    categoria: toTextOrNull(mapping.categoria ? row[mapping.categoria] : undefined) ?? opts.defaultCategoria ?? 'General',
    stock: mapping.stock ? toNumberOrNull(row[mapping.stock]) : null,
    precios,
    atributos,
  };
}

export function buildSearchText(item: CatalogItem): string {
  const attrs = Object.entries(item.atributos)
    .map(([k, v]) => `${k} ${v}`)
    .join(' ');
  const prices = Object.keys(item.precios).join(' ');
  return [item.sku, item.nombre, item.categoria, attrs, prices].join(' ').toLowerCase();
}
