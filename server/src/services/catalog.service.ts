import { getDb, } from '../db/connection.js';
import { dbFeatures } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import { createAdapter, parseDataSourceConfig } from '../adapters/datasource/index.js';
import { DataSourceError, type ColumnMapping } from '../adapters/datasource/types.js';
import { buildSearchText, generateStructuredSku } from '../adapters/datasource/normalize.js';
import { classifyPriceHeader, suggestPriceVisibility, INTERNAL_PRICE_HINTS, normalizeHeader } from '../adapters/datasource/mapping.js';
import type { CatalogItem, CatalogPdfConfig, PriceColumnMeta, PriceTierType, SalesPricingPolicy, Tenant, VolumeDiscountRule } from '../types.js';
import { randomId } from '../lib/crypto.js';

export interface CatalogMeta {
  tenant_id: string;
  last_sync_at: string | null;
  items_count: number;
  price_visibility: Record<string, 'public' | 'internal'>;
  sync_error: string | null;
}

function getMetaRow(tenantId: string): CatalogMeta {
  const row = getDb().prepare('SELECT * FROM catalog_meta WHERE tenant_id = ?').get(tenantId) as
    | { tenant_id: string; last_sync_at: string | null; items_count: number; price_visibility: string; sync_error: string | null }
    | undefined;
  if (!row) {
    return { tenant_id: tenantId, last_sync_at: null, items_count: 0, price_visibility: {}, sync_error: null };
  }
  let visibility: Record<string, 'public' | 'internal'> = {};
  try {
    visibility = JSON.parse(row.price_visibility || '{}');
  } catch {
    /* vacío */
  }
  return { ...row, price_visibility: visibility };
}

export function getCatalogMeta(tenantId: string): CatalogMeta {
  return getMetaRow(tenantId);
}

export function setPriceVisibility(tenantId: string, visibility: Record<string, 'public' | 'internal'>): void {
  getDb()
    .prepare(
      `INSERT INTO catalog_meta (tenant_id, price_visibility) VALUES (?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET price_visibility = excluded.price_visibility`,
    )
    .run(tenantId, JSON.stringify(visibility));
}

// ── Sincronización ─────────────────────────────────────────────────────────
export interface SyncResult {
  ok: boolean;
  items: number;
  error?: string;
  newPriceKeys: string[];
}

export async function syncCatalog(tenant: Tenant): Promise<SyncResult> {
  const db = getDb();
  let newPriceKeys: string[] = [];
  try {
    const adapter = createAdapter(tenant);
    const items = await adapter.fetchCatalog();
    if (items.length === 0) throw new DataSourceError('La fuente no devolvió ningún ítem (revisa el mapeo de columnas)', 'CONFIG');

    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM catalog_cache WHERE tenant_id = ?').run(tenant.id);
      if (dbFeatures().fts5) {
        db.prepare('DELETE FROM catalog_fts WHERE tenant_id = ?').run(tenant.id);
      }
      const insert = db.prepare(
        `INSERT INTO catalog_cache (tenant_id, sku, nombre, categoria, stock, precios, atributos, search_text) VALUES (?,?,?,?,?,?,?,?)`,
      );
      const insertFts = dbFeatures().fts5
        ? db.prepare(`INSERT INTO catalog_fts (tenant_id, sku, nombre, categoria, atributos_text) VALUES (?,?,?,?,?)`)
        : null;

      const priceKeys = new Set<string>();
      const seenSkus = new Map<string, number>();
      for (const item of items) {
        let finalSku = item.sku.trim() || `ITEM-${seenSkus.size + 1}`;
        const prevCount = seenSkus.get(finalSku.toLowerCase()) ?? 0;
        if (prevCount > 0) {
          finalSku = `${finalSku}-${prevCount + 1}`;
        }
        seenSkus.set(item.sku.trim().toLowerCase(), prevCount + 1);
        seenSkus.set(finalSku.toLowerCase(), 1);

        Object.keys(item.precios).forEach((k) => priceKeys.add(k));
        const searchText = buildSearchText({ ...item, sku: finalSku });
        insert.run(
          tenant.id, finalSku, item.nombre, item.categoria, item.stock,
          JSON.stringify(item.precios), JSON.stringify(item.atributos), searchText,
        );
        insertFts?.run(tenant.id, finalSku, item.nombre, item.categoria, searchText);
      }

      // Mantener visibilidad previa; nuevas claves con sugerencia automática (costo/distribuidor → internal)
      const previous = getMetaRow(tenant.id).price_visibility;
      const suggested = suggestPriceVisibility([...priceKeys]);
      const merged: Record<string, 'public' | 'internal'> = {};
      for (const key of priceKeys) merged[key] = previous[key] ?? suggested[key] ?? 'public';
      const newPriceKeys = Object.keys(merged).filter((k) => !(k in previous));

      db.prepare(
        `INSERT INTO catalog_meta (tenant_id, last_sync_at, items_count, price_visibility, sync_error)
         VALUES (?,?,?,?,NULL)
         ON CONFLICT(tenant_id) DO UPDATE SET last_sync_at=excluded.last_sync_at, items_count=excluded.items_count,
           price_visibility=excluded.price_visibility, sync_error=NULL`,
      ).run(tenant.id, new Date().toISOString(), items.length, JSON.stringify(merged));

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    logger.info({ tenantId: tenant.id, items: items.length }, 'Catálogo sincronizado');
    return { ok: true, items: items.length, newPriceKeys };
  } catch (err) {
    const message = (err as Error).message;
    db.prepare(
      `INSERT INTO catalog_meta (tenant_id, sync_error) VALUES (?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET sync_error = excluded.sync_error`,
    ).run(tenant.id, message);
    logger.error({ err, tenantId: tenant.id }, 'Error sincronizando catálogo');
    return { ok: false, items: 0, error: message, newPriceKeys: [] };
  }
}

// ── Lectura / búsqueda ─────────────────────────────────────────────────────
function rowToItem(row: Record<string, unknown>): CatalogItem {
  let precios: Record<string, number> = {};
  let atributos: Record<string, string> = {};
  try {
    precios = JSON.parse((row.precios as string) || '{}');
  } catch { /* vacío */ }
  try {
    atributos = JSON.parse((row.atributos as string) || '{}');
  } catch { /* vacío */ }
  return {
    sku: row.sku as string,
    nombre: row.nombre as string,
    categoria: (row.categoria as string) ?? 'General',
    stock: row.stock === null || row.stock === undefined ? null : Number(row.stock),
    precios,
    atributos,
  };
}

export interface SearchOptions {
  limit?: number;
  categoria?: string;
}
/** Normaliza plurales simples en español (ej. pantallas->pantalla, cargadores->cargador) sin tocar códigos con dígitos. */
export function stemSpanishToken(token: string): string {
  const clean = token
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (clean.length <= 3 || /\d/.test(clean)) return clean;
  if (clean.length >= 6 && /[rdnlz]es$/.test(clean)) return clean.slice(0, -2);
  if (clean.length >= 4 && clean.endsWith('s')) return clean.slice(0, -1);
  return clean;
}

/** Búsqueda de texto en el catálogo sincronizado (FTS5 si está disponible, LIKE si no). */
export function searchCatalog(tenantId: string, query: string, opts: SearchOptions = {}): CatalogItem[] {
  const limit = opts.limit ?? 8;
  const db = getDb();
  const tokens = [
    ...new Set(
      query
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((t) => t.length >= 2 || /^\d+$/.test(t))
        .map(stemSpanishToken),
    ),
  ].slice(0, 8);
  if (tokens.length === 0) return [];

  if (dbFeatures().fts5) {
    const match = tokens.map((t) => `${t}*`).join(' OR ');
    const rows = db
      .prepare(
        `SELECT c.* FROM catalog_fts f JOIN catalog_cache c ON c.tenant_id = f.tenant_id AND c.sku = f.sku
         WHERE catalog_fts MATCH ? AND f.tenant_id = ? ${opts.categoria ? 'AND c.categoria = ?' : ''}
         ORDER BY rank LIMIT ?`,
      )
      .all(...(opts.categoria ? [match, tenantId, opts.categoria, limit] : [match, tenantId, limit])) as Record<string, unknown>[];
    return rows.map(rowToItem);
  }

  const where = tokens.map(() => `(search_text LIKE ?)`).join(' OR ');
  const params = [tenantId, ...tokens.map((t) => `%${t}%`), ...(opts.categoria ? [opts.categoria] : []), limit];
  const rows = db
    .prepare(
      `SELECT * FROM catalog_cache WHERE tenant_id = ? AND (${where}) ${opts.categoria ? 'AND categoria = ?' : ''} LIMIT ?`,
    )
    .all(...params) as Record<string, unknown>[];
  return rows.map(rowToItem);
}

export function getCatalogItem(tenantId: string, sku: string): CatalogItem | null {
  const row = getDb().prepare('SELECT * FROM catalog_cache WHERE tenant_id = ? AND sku = ?').get(tenantId, sku) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToItem(row) : null;
}

export interface CatalogListOptions extends SearchOptions {
  q?: string;
  page?: number;
  pageSize?: number;
}

export function listCatalog(tenantId: string, opts: CatalogListOptions = {}): { items: CatalogItem[]; total: number } {
  const db = getDb();
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, opts.pageSize ?? 25));
  const q = opts.q?.trim().toLowerCase();

  let where = 'tenant_id = ?';
  const params: unknown[] = [tenantId];
  if (opts.categoria) {
    where += ' AND categoria = ?';
    params.push(opts.categoria);
  }
  if (q) {
    where += ' AND search_text LIKE ?';
    params.push(`%${q}%`);
  }

  const total = Number(
    (db.prepare(`SELECT COUNT(*) as c FROM catalog_cache WHERE ${where}`).get(...params) as { c: number }).c,
  );
  const rows = db
    .prepare(`SELECT * FROM catalog_cache WHERE ${where} ORDER BY nombre LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[];
  return {
    items: rows.map((r) => {
      const item = rowToItem(r);
      const pubPrices = filterPublicPrices(tenantId, item.precios);
      const picked = pickSellingPrice(tenantId, item);
      const precios: Record<string, number> =
        Object.keys(pubPrices).length > 0 ? pubPrices : picked ? { venta: picked.value } : {};
      return { ...item, precios };
    }),
    total,
  };
}

export function listCategorias(tenantId: string): { categoria: string; count: number }[] {
  return getDb()
    .prepare(`SELECT categoria, COUNT(*) as count FROM catalog_cache WHERE tenant_id = ? GROUP BY categoria ORDER BY count DESC LIMIT 100`)
    .all(tenantId) as { categoria: string; count: number }[];
}

// ── Visibilidad de precios (interno vs público) ────────────────────────────
export function filterPublicPrices(tenantId: string, precios: Record<string, number>): Record<string, number> {
  const visibility = getMetaRow(tenantId).price_visibility;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(precios)) {
    const explicit = visibility[key];
    const isInternal = explicit ? explicit === 'internal' : INTERNAL_PRICE_HINTS.some((h) => normalizeHeader(key).includes(h));
    if (!isInternal) out[key] = value;
  }
  return out;
}

export function toPublicItem(tenantId: string, item: CatalogItem): CatalogItem {
  return { ...item, precios: filterPublicPrices(tenantId, item.precios) };
}

/** Metadata de columnas de precio configuradas (minoreo / mayoreo / fijo). */
export function getTenantPriceColumnMeta(tenant: Tenant): Record<string, PriceColumnMeta> {
  const out: Record<string, PriceColumnMeta> = {};
  try {
    const cfg = parseDataSourceConfig(tenant.data_source_config_enc);
    const mapping =
      cfg && 'mapping' in cfg && cfg.mapping && typeof cfg.mapping === 'object'
        ? (cfg.mapping as ColumnMapping)
        : undefined;
    if (mapping?.precios) {
      for (const [key, col] of Object.entries(mapping.precios)) {
        const meta = mapping.precios_meta?.[key];
        const fallback = classifyPriceHeader(key) ?? classifyPriceHeader(col);
        out[key] = {
          label: meta?.label || col || fallback?.label || key,
          tier: meta?.tier ?? fallback?.tier ?? 'minoreo',
        };
      }
    }
    if (mapping?.precios_meta) {
      for (const [key, meta] of Object.entries(mapping.precios_meta)) {
        if (!out[key] && meta) {
          out[key] = { label: meta.label || key, tier: meta.tier };
        }
      }
    }
  } catch {
    /* sin config descifrable */
  }
  if (Object.keys(out).length === 0) {
    try {
      const sampleRows = getDb()
        .prepare('SELECT precios FROM catalog_cache WHERE tenant_id = ? LIMIT 10')
        .all(tenant.id) as { precios?: string }[];
      const visibility = getMetaRow(tenant.id).price_visibility;
      for (const r of sampleRows) {
        try {
          const p = JSON.parse(r.precios || '{}') as Record<string, unknown>;
          for (const key of Object.keys(p)) {
            const explicit = visibility[key];
            const isInternal = explicit ? explicit === 'internal' : INTERNAL_PRICE_HINTS.some((h) => normalizeHeader(key).includes(h));
            if (!isInternal && !out[key]) {
              const fallback = classifyPriceHeader(key);
              out[key] = {
                label: fallback?.label || key,
                tier: fallback?.tier ?? 'minoreo',
              };
            }
          }
        } catch {
          /* ignorar */
        }
      }
    } catch {
      /* ignorar */
    }
  }
  if (Object.keys(out).length === 0) {
    out.venta = { label: 'Precio de venta', tier: 'minoreo' };
  }
  return out;
}

export function getSalesPricingPolicy(tenant: Tenant): Required<SalesPricingPolicy> {
  const raw = tenant.business_profile?.politica_precios ?? {};
  const minModels = Number(raw.mayoreo_min_modelos);
  const minUnits = Number(raw.mayoreo_min_unidades_por_modelo);
  return {
    preguntar_tipo_cliente: raw.preguntar_tipo_cliente !== false,
    mayoreo_min_modelos: Number.isFinite(minModels) && minModels >= 1 ? Math.round(minModels) : 5,
    mayoreo_min_unidades_por_modelo: Number.isFinite(minUnits) && minUnits >= 1 ? Math.round(minUnits) : 6,
  };
}

export function hasWholesaleTierConfigured(tenant: Tenant, sampleItems?: CatalogItem[]): boolean {
  const modo = tenant.business_profile?.modo_negocio ?? 'ventas';
  if (modo !== 'ventas' && modo !== 'mixto') return false;
  const meta = getTenantPriceColumnMeta(tenant);
  if (Object.values(meta).some((m) => m.tier === 'mayoreo')) return true;

  const checkKeys = (keys: string[]) =>
    keys.some((k) => {
      const cls = classifyPriceHeader(k);
      return cls?.tier === 'mayoreo';
    });

  if (sampleItems && sampleItems.some((it) => checkKeys(Object.keys(it.precios ?? {})))) {
    return true;
  }

  const rows = getDb()
    .prepare('SELECT precios FROM catalog_cache WHERE tenant_id = ? LIMIT 25')
    .all(tenant.id) as { precios?: string }[];
  for (const r of rows) {
    try {
      const p = JSON.parse(r.precios || '{}') as Record<string, unknown>;
      if (checkKeys(Object.keys(p))) return true;
    } catch {
      /* ignorar */
    }
  }
  return false;
}

export function evaluateWholesaleEligibility(
  tenant: Tenant,
  lines: Array<{ sku: string; cantidad: number }>,
): {
  qualifies: boolean;
  distinctModels: number;
  qualifyingModels: number;
  minModels: number;
  minUnitsPerModel: number;
} {
  const policy = getSalesPricingPolicy(tenant);
  const qtyBySku = new Map<string, number>();
  for (const l of lines) {
    const qty = Math.max(0, Number(l.cantidad) || 0);
    if (!l.sku || qty <= 0) continue;
    qtyBySku.set(l.sku, (qtyBySku.get(l.sku) ?? 0) + qty);
  }
  const distinctModels = qtyBySku.size;
  let qualifyingModels = 0;
  for (const q of qtyBySku.values()) {
    if (q >= policy.mayoreo_min_unidades_por_modelo) qualifyingModels++;
  }
  return {
    qualifies: qualifyingModels >= policy.mayoreo_min_modelos,
    distinctModels,
    qualifyingModels,
    minModels: policy.mayoreo_min_modelos,
    minUnitsPerModel: policy.mayoreo_min_unidades_por_modelo,
  };
}

function tierOfPriceKey(key: string, meta: Record<string, PriceColumnMeta>): PriceTierType {
  if (meta[key]?.tier) return meta[key].tier;
  return classifyPriceHeader(key)?.tier ?? 'minoreo';
}

export function pickPriceForTier(
  tenant: Tenant,
  item: CatalogItem,
  targetTier: PriceTierType,
): { key: string; value: number; tier: PriceTierType; label: string } | null {
  const publicPrices = filterPublicPrices(tenant.id, item.precios);
  const entries = Object.entries(publicPrices).filter(
    ([, val]) => typeof val === 'number' && Number.isFinite(val) && val >= 0,
  );
  if (entries.length === 0) return null;

  const meta = getTenantPriceColumnMeta(tenant);
  const priority: PriceTierType[] =
    targetTier === 'mayoreo'
      ? ['mayoreo', 'fijo', 'minoreo']
      : targetTier === 'fijo'
        ? ['fijo', 'minoreo', 'mayoreo']
        : ['minoreo', 'fijo', 'mayoreo'];

  for (const wantedTier of priority) {
    const found = entries.find(([k]) => tierOfPriceKey(k, meta) === wantedTier);
    if (found) {
      const [key, value] = found;
      return {
        key,
        value,
        tier: wantedTier,
        label: meta[key]?.label || classifyPriceHeader(key)?.label || key,
      };
    }
  }

  const [key, value] = entries[0];
  return {
    key,
    value,
    tier: tierOfPriceKey(key, meta),
    label: meta[key]?.label || key,
  };
}

/** El precio de venta para proformas: prioriza precio público de minoreo/venta (o el pedido explícito). */
export function pickSellingPrice(tenantId: string, item: CatalogItem, preferredKey?: string): { key: string; value: number } | null {
  const publicPrices = filterPublicPrices(tenantId, item.precios);
  if (preferredKey && typeof publicPrices[preferredKey] === 'number' && Number.isFinite(publicPrices[preferredKey])) {
    return { key: preferredKey, value: publicPrices[preferredKey] };
  }
  const keys = Object.keys(publicPrices).filter((k) => typeof publicPrices[k] === 'number' && Number.isFinite(publicPrices[k]));
  if (keys.length === 0) return null;
  const retailFirst =
    keys.find((k) => {
      const tier = classifyPriceHeader(k)?.tier ?? 'minoreo';
      return tier === 'minoreo' || tier === 'fijo';
    }) ?? keys[0];
  return { key: retailFirst, value: publicPrices[retailFirst] };
}

export interface ManualCatalogItemInput {
  sku?: string;
  nombre: string;
  categoria?: string;
  stock?: number | null;
  precio_venta?: number;
  precios?: Record<string, number>;
  atributos?: Record<string, string>;
}

function resolveUniqueManualSku(tenantId: string, baseSku: string): string {
  const db = getDb();
  const existsStmt = db.prepare('SELECT 1 FROM catalog_cache WHERE tenant_id = ? AND LOWER(sku) = LOWER(?) LIMIT 1');
  if (!existsStmt.get(tenantId, baseSku)) return baseSku;
  let suffix = 2;
  while (existsStmt.get(tenantId, `${baseSku}-${suffix}`)) {
    suffix++;
  }
  return `${baseSku}-${suffix}`;
}

/** Agrega o actualiza un producto/servicio directamente desde el panel sin esperar un Excel/BD externa. */
export function upsertManualCatalogItem(tenantId: string, input: ManualCatalogItemInput): CatalogItem {
  const db = getDb();
  const nombre = input.nombre.trim();
  const categoria = input.categoria?.trim() || 'General';
  const atributos = input.atributos ?? {};
  const providedSku = (input.sku ?? '').trim();
  const sku = providedSku || resolveUniqueManualSku(tenantId, generateStructuredSku(nombre, categoria, atributos));
  const stock = input.stock === undefined || input.stock === null || Number.isNaN(Number(input.stock)) ? null : Number(input.stock);
  const rawPrecio = Number(input.precio_venta);
  const precio = Number.isFinite(rawPrecio) && rawPrecio >= 0 ? Math.round(rawPrecio * 100) / 100 : 0;
  const mergedPrecios: Record<string, number> = {};
  if (input.precios && typeof input.precios === 'object') {
    for (const [k, v] of Object.entries(input.precios)) {
      const n = Number(v);
      if (k.trim() && Number.isFinite(n) && n >= 0) {
        mergedPrecios[k.trim()] = Math.round(n * 100) / 100;
      }
    }
  }
  if (Object.keys(mergedPrecios).length === 0) {
    mergedPrecios.venta = precio;
  }
  const item: CatalogItem = { sku, nombre, categoria, stock, precios: mergedPrecios, atributos };
  const searchText = buildSearchText(item);

  db.prepare(
    `INSERT INTO catalog_cache (tenant_id, sku, nombre, categoria, stock, precios, atributos, search_text)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id, sku) DO UPDATE SET
       nombre = excluded.nombre,
       categoria = excluded.categoria,
       stock = excluded.stock,
       precios = excluded.precios,
       atributos = excluded.atributos,
       search_text = excluded.search_text`,
  ).run(tenantId, sku, nombre, categoria, stock, JSON.stringify(item.precios), JSON.stringify(atributos), searchText);

  if (dbFeatures().fts5) {
    db.prepare('DELETE FROM catalog_fts WHERE tenant_id = ? AND sku = ?').run(tenantId, sku);
    db.prepare('INSERT INTO catalog_fts (tenant_id, sku, nombre, categoria, atributos_text) VALUES (?,?,?,?,?)').run(
      tenantId,
      sku,
      nombre,
      categoria,
      searchText,
    );
  }

  const count = Number((db.prepare('SELECT COUNT(*) as c FROM catalog_cache WHERE tenant_id = ?').get(tenantId) as { c: number }).c);
  const meta = getMetaRow(tenantId);
  const visibilityPatch: Record<string, 'public' | 'internal'> = { ...meta.price_visibility };
  for (const k of Object.keys(mergedPrecios)) {
    if (!visibilityPatch[k]) visibilityPatch[k] = 'public';
  }
  db.prepare(
    `INSERT INTO catalog_meta (tenant_id, last_sync_at, items_count, price_visibility, sync_error)
     VALUES (?,?,?,?,NULL)
     ON CONFLICT(tenant_id) DO UPDATE SET
       last_sync_at = excluded.last_sync_at,
       items_count = excluded.items_count,
       price_visibility = excluded.price_visibility,
       sync_error = NULL`,
  ).run(tenantId, new Date().toISOString(), count, JSON.stringify(visibilityPatch));

  return item;
}

export function deleteCatalogItem(tenantId: string, sku: string): void {
  const db = getDb();
  db.prepare('DELETE FROM catalog_cache WHERE tenant_id = ? AND sku = ?').run(tenantId, sku);
  if (dbFeatures().fts5) {
    db.prepare('DELETE FROM catalog_fts WHERE tenant_id = ? AND sku = ?').run(tenantId, sku);
  }
  const count = Number((db.prepare('SELECT COUNT(*) as c FROM catalog_cache WHERE tenant_id = ?').get(tenantId) as { c: number }).c);
  db.prepare('UPDATE catalog_meta SET items_count = ? WHERE tenant_id = ?').run(count, tenantId);
}

export function setCatalogItemStock(tenantId: string, sku: string, stock: number | null): CatalogItem | null {
  const db = getDb();
  const nextStock = stock === null ? null : Math.max(0, Math.round(stock));
  const res = db
    .prepare('UPDATE catalog_cache SET stock = ? WHERE tenant_id = ? AND sku = ?')
    .run(nextStock, tenantId, sku);
  if (Number(res.changes ?? 0) === 0) return null;
  return getCatalogItem(tenantId, sku);
}

export function deductStockForItems(tenantId: string, lines: { sku: string; cantidad: number }[]): void {
  const db = getDb();
  const stmt = db.prepare(
    'UPDATE catalog_cache SET stock = MAX(0, stock - ?) WHERE tenant_id = ? AND sku = ? AND stock IS NOT NULL',
  );
  for (const line of lines) {
    const qty = Math.max(0, Math.round(line.cantidad || 0));
    if (qty > 0) stmt.run(qty, tenantId, line.sku);
  }
}

// ── Configuración de Catálogo PDF y Descuentos por Cantidad ────────────────
export function getCatalogPdfConfig(tenant: Tenant): Required<CatalogPdfConfig> {
  const raw = tenant.business_profile?.catalogo_pdf ?? {};
  return {
    habilitado: raw.habilitado !== false,
    solo_con_stock: raw.solo_con_stock !== false,
    mostrar_marca: raw.mostrar_marca !== false,
    mostrar_modelo: raw.mostrar_modelo !== false,
    mostrar_calidad: raw.mostrar_calidad !== false,
    mostrar_stock: raw.mostrar_stock !== false,
    mostrar_precio: raw.mostrar_precio !== false,
    mostrar_descuentos: raw.mostrar_descuentos !== false,
    mostrar_sku: raw.mostrar_sku === true,
    mostrar_nombre: raw.mostrar_nombre === true,
  };
}

function normAttrKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function stemSpanishWord(w: string): string {
  const n = normAttrKey(w).replace(/[^a-z0-9]/g, '');
  if (n.length > 4 && n.endsWith('es')) return n.slice(0, -2);
  if (n.length > 3 && n.endsWith('s')) return n.slice(0, -1);
  return n;
}

const KNOWN_BRAND_TOKENS = [
  'samsung', 'apple', 'iphone', 'ipad', 'xiaomi', 'redmi', 'poco', 'honor', 'huawei',
  'motorola', 'moto', 'realme', 'oppo', 'vivo', 'infinix', 'tecno', 'zte', 'lg',
  'nokia', 'sony', 'lenovo', 'hp', 'dell', 'epson', 'jbl', 'anker', 'ugreen', 'baseus',
];

const KNOWN_QUALITY_TOKENS = [
  'original', 'amoled', 'oled', 'incell', 'in-cell', 'tft', 'lcd', 'aaa', 'oem',
  'generica', 'generico', 'certificado', 'premium', 'pro',
];

export function extractCatalogItemAttributes(item: CatalogItem): { marca: string; modelo: string; calidad: string } {
  let marca = '';
  let modelo = '';
  let calidad = '';

  for (const [k, v] of Object.entries(item.atributos ?? {})) {
    const val = String(v ?? '').trim();
    if (!val) continue;
    const nk = normAttrKey(k);
    if (!marca && (nk === 'marca' || nk === 'brand' || nk === 'fabricante')) marca = val;
    else if (!modelo && (nk === 'modelo' || nk === 'model' || nk === 'compatible')) modelo = val;
    else if (!calidad && (nk === 'calidad' || nk === 'version' || nk === 'gamma' || nk === 'tipo')) calidad = val;
  }

  const cleanName = item.nombre.trim();
  const tokens = cleanName.split(/\s+/).filter(Boolean);

  if (!marca) {
    const foundBrand = tokens.find((t) => KNOWN_BRAND_TOKENS.includes(normAttrKey(t)));
    if (foundBrand) {
      marca = /^iphone$|^ipad$/i.test(foundBrand) ? 'Apple' : foundBrand;
    }
  }

  if (!calidad) {
    const foundQual = tokens.filter((t) => KNOWN_QUALITY_TOKENS.includes(normAttrKey(t)));
    if (foundQual.length > 0) {
      calidad = foundQual.join(' ');
    }
  }

  if (!modelo) {
    const catStem = stemSpanishWord(item.categoria || '');
    const remaining = tokens.filter((t) => {
      const nt = normAttrKey(t);
      if (catStem && stemSpanishWord(t) === catStem) return false;
      if (marca && nt === normAttrKey(marca)) return false;
      if (calidad && calidad.split(/\s+/).some((q) => normAttrKey(q) === nt)) return false;
      return true;
    });
    modelo = remaining.join(' ').trim() || cleanName;
  }

  return {
    marca: marca || '-',
    modelo: modelo || cleanName,
    calidad: calidad || '-',
  };
}

export interface CategorizedCatalogPdfGroup {
  categoria: string;
  items: (CatalogItem & {
    publicPrice: number | null;
    parsedAttrs: { marca: string; modelo: string; calidad: string };
  })[];
}

export function listCategorizedCatalogForPdf(tenant: Tenant): {
  categories: CategorizedCatalogPdfGroup[];
  totalItems: number;
} {
  const cfg = getCatalogPdfConfig(tenant);
  const rows = getDb()
    .prepare(
      `SELECT * FROM catalog_cache
       WHERE tenant_id = ?
       ORDER BY COALESCE(NULLIF(TRIM(categoria), ''), 'General') ASC, nombre ASC`,
    )
    .all(tenant.id) as Record<string, unknown>[];

  const byCat = new Map<string, CategorizedCatalogPdfGroup['items']>();
  let totalItems = 0;

  for (const r of rows) {
    const item = rowToItem(r);
    if (cfg.solo_con_stock && item.stock !== null && item.stock <= 0) continue;
    const picked = pickSellingPrice(tenant.id, item);
    const catName = item.categoria?.trim() || 'General';
    const arr = byCat.get(catName) ?? [];
    arr.push({
      ...item,
      publicPrice: picked ? picked.value : null,
      parsedAttrs: extractCatalogItemAttributes(item),
    });
    byCat.set(catName, arr);
    totalItems++;
  }

  const categories = [...byCat.entries()].map(([categoria, items]) => ({ categoria, items }));
  return { categories, totalItems };
}

function ruleMatchesItem(
  rule: VolumeDiscountRule,
  item: { sku?: string; categoria?: string | null; nombre?: string | null },
): boolean {
  if (rule.aplica_a === 'todo') return true;
  const filtro = normAttrKey(rule.valor_filtro ?? '');
  if (!filtro) return false;
  if (rule.aplica_a === 'sku') {
    return Boolean(item.sku && normAttrKey(item.sku) === filtro);
  }
  const filtroStem = stemSpanishWord(filtro);
  const catStem = stemSpanishWord(item.categoria ?? '');
  if (catStem && (normAttrKey(item.categoria ?? '') === filtro || catStem === filtroStem)) return true;
  const firstWord = (item.nombre ?? '').trim().split(/\s+/)[0] ?? '';
  if (firstWord && stemSpanishWord(firstWord) === filtroStem) return true;
  return false;
}

export interface VolumeDiscountLineInput {
  sku: string;
  cantidad: number;
  precio_unitario: number;
  categoria?: string;
  nombre?: string;
}

export interface VolumeDiscountEvaluation {
  grossSubtotal: number;
  discountAmount: number;
  finalTotal: number;
  appliedLabels: string[];
}

export function evaluateVolumeDiscounts(
  tenant: Tenant,
  lines: VolumeDiscountLineInput[],
): VolumeDiscountEvaluation {
  const grossSubtotal = Math.round(lines.reduce((acc, l) => acc + l.precio_unitario * l.cantidad, 0) * 100) / 100;
  const rules = (tenant.business_profile?.reglas_descuento ?? []).filter(
    (r) => r && r.activo !== false && Number(r.cantidad_minima) > 0 && Number(r.valor_descuento) > 0,
  );
  if (rules.length === 0 || lines.length === 0) {
    return { grossSubtotal, discountAmount: 0, finalTotal: grossSubtotal, appliedLabels: [] };
  }

  const enriched = lines.map((l) => {
    const catItem = l.categoria && l.nombre ? null : getCatalogItem(tenant.id, l.sku);
    return {
      ...l,
      categoria: l.categoria ?? catItem?.categoria ?? 'General',
      nombre: l.nombre ?? catItem?.nombre ?? l.sku,
    };
  });

  // Cantidad acumulada por regla según su alcance
  const qualifyingRules = rules.filter((rule) => {
    const scopeQty = enriched
      .filter((it) => ruleMatchesItem(rule, it))
      .reduce((acc, it) => acc + it.cantidad, 0);
    return scopeQty >= Number(rule.cantidad_minima);
  });

  if (qualifyingRules.length === 0) {
    return { grossSubtotal, discountAmount: 0, finalTotal: grossSubtotal, appliedLabels: [] };
  }

  let discountAmount = 0;
  const usedLabels = new Set<string>();
  const symbol = tenant.currency_symbol || 'S/';

  for (const item of enriched) {
    const lineGross = item.precio_unitario * item.cantidad;
    let bestLineDiscount = 0;
    let bestLabel = '';

    for (const rule of qualifyingRules) {
      if (!ruleMatchesItem(rule, item)) continue;
      const val = Number(rule.valor_descuento);
      const cand =
        rule.tipo_descuento === 'monto_fijo_unidad'
          ? Math.min(lineGross, val * item.cantidad)
          : Math.min(lineGross, lineGross * (val / 100));

      if (cand > bestLineDiscount) {
        bestLineDiscount = cand;
        const scopeTxt =
          rule.aplica_a === 'todo'
            ? 'todo el pedido'
            : rule.aplica_a === 'categoria'
              ? rule.valor_filtro || item.categoria
              : item.sku;
        bestLabel =
          rule.tipo_descuento === 'monto_fijo_unidad'
            ? `-${symbol} ${val.toFixed(2)} c/u (${rule.cantidad_minima}+ en ${scopeTxt})`
            : `${val}% (${rule.cantidad_minima}+ en ${scopeTxt})`;
      }
    }

    if (bestLineDiscount > 0) {
      discountAmount += bestLineDiscount;
      if (bestLabel) usedLabels.add(bestLabel);
    }
  }

  discountAmount = Math.round(discountAmount * 100) / 100;
  const finalTotal = Math.max(0, Math.round((grossSubtotal - discountAmount) * 100) / 100);
  return {
    grossSubtotal,
    discountAmount,
    finalTotal,
    appliedLabels: [...usedLabels],
  };
}

export function formatVolumeDiscountsSummary(
  tenant: Tenant,
  filter?: { sku?: string; categoria?: string; nombre?: string },
): string {
  const rules = (tenant.business_profile?.reglas_descuento ?? []).filter(
    (r) => r && r.activo !== false && Number(r.cantidad_minima) > 0 && Number(r.valor_descuento) > 0,
  );
  const matching = filter ? rules.filter((r) => ruleMatchesItem(r, filter)) : rules;
  if (matching.length === 0) return '';
  const symbol = tenant.currency_symbol || 'S/';
  const parts = matching.map((r) => {
    const scope =
      r.aplica_a === 'todo'
        ? 'en todo tu pedido'
        : r.aplica_a === 'categoria'
          ? `en ${r.valor_filtro}`
          : `en ${r.valor_filtro}`;
    const desc =
      r.tipo_descuento === 'monto_fijo_unidad'
        ? `${symbol} ${Number(r.valor_descuento).toFixed(2)} menos por unidad`
        : `${Number(r.valor_descuento)}% de descuento`;
    return `Llevando ${r.cantidad_minima}+ unid. ${scope}: ${desc}`;
  });
  return parts.join(' · ');
}
