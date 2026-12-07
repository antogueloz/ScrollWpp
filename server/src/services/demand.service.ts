import { getDb } from '../db/connection.js';
import { randomId } from '../lib/crypto.js';
import { getCatalogItem, listCatalog, stemSpanishToken } from './catalog.service.js';
import { isPlaceholderCustomerName } from './customers.service.js';
import { createPanelNotification } from './notify.service.js';
import type { CatalogItem, ConversationRow, CustomerRow, Tenant } from '../types.js';

export type DemandReason = 'sin_modelo' | 'agotado' | 'stock_insuficiente';
export type DemandStatus = 'pendiente' | 'por_comprar' | 'guardado' | 'descartado';

export interface DemandEntry {
  label: string;
  cantidad: number;
  reason: DemandReason;
  sku?: string;
}

export interface ProductDemandSummary {
  label_key: string;
  label: string;
  reason: DemandReason;
  sku: string | null;
  requests: number;
  total_qty: number;
  customers: string[];
  last_at: string;
  status: DemandStatus;
}

const REASON_LABELS: Record<DemandReason, string> = {
  sin_modelo: 'sin modelo',
  agotado: 'agotado',
  stock_insuficiente: 'stock insuficiente',
};

export function normalizeDemandKey(label: string): string {
  return label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const DEMAND_FILLER_WORDS = new Set([
  'dime', 'es', 'su', 'sus', 'el', 'la', 'los', 'las', 'de', 'del', 'un', 'una', 'para', 'con', 'sin',
]);

function tokenizeDemandText(raw: string, dropFillers = false): string[] {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => (t.length >= 2 || /^\d+$/.test(t)) && (!dropFillers || !DEMAND_FILLER_WORDS.has(t)))
    .map(stemSpanishToken);
}

function catalogItemTokens(item: CatalogItem): Set<string> {
  const attrs = Object.values(item.atributos ?? {}).join(' ');
  return new Set(tokenizeDemandText(`${item.sku} ${item.nombre} ${item.categoria} ${attrs}`, false));
}

function isAlreadyInStockInCatalog(
  tenantId: string,
  entry: Pick<DemandEntry, 'label' | 'reason' | 'sku'>,
  cachedItems?: CatalogItem[],
): boolean {
  if (entry.reason === 'stock_insuficiente') {
    if (!entry.sku) return false;
    const it = cachedItems?.find((c) => c.sku === entry.sku) ?? getCatalogItem(tenantId, entry.sku);
    return Boolean(it && it.stock === null);
  }
  if (entry.reason === 'agotado') {
    if (!entry.sku) return false;
    const it = cachedItems?.find((c) => c.sku === entry.sku) ?? getCatalogItem(tenantId, entry.sku);
    return Boolean(it && (it.stock === null || it.stock > 0));
  }
  const tokens = tokenizeDemandText(entry.label, true);
  if (tokens.length === 0) return true;
  const items = cachedItems ?? listCatalog(tenantId, { page: 1, pageSize: 200 }).items;
  return items.some((it) => {
    if (it.stock !== null && it.stock <= 0) return false;
    const itemTokens = catalogItemTokens(it);
    return tokens.every((tk) => itemTokens.has(tk));
  });
}

export function reconcileCatalogDemand(tenantId: string): void {
  const db = getDb();
  const pendingRows = db
    .prepare("SELECT id, sku, label_key, reason, cantidad FROM product_demand WHERE tenant_id = ? AND status = 'pendiente'")
    .all(tenantId) as { id: string; sku: string | null; label_key: string; reason: DemandReason; cantidad: number }[];
  if (pendingRows.length === 0) return;

  const items = listCatalog(tenantId, { page: 1, pageSize: 200 }).items;
  if (items.length === 0) return;
  const bySku = new Map(items.map((it) => [it.sku, it]));
  const nowIso = new Date().toISOString();
  const upd = db.prepare("UPDATE product_demand SET status = 'guardado', updated_at = ? WHERE id = ?");

  for (const row of pendingRows) {
    let resolved = false;
    if (row.sku) {
      const it = bySku.get(row.sku);
      if (it) {
        if (it.stock === null) resolved = true;
        else if (row.reason === 'agotado' && it.stock > 0) resolved = true;
        else if (row.reason === 'stock_insuficiente' && it.stock > row.cantidad) resolved = true;
      }
    } else if (row.reason === 'sin_modelo') {
      resolved = isAlreadyInStockInCatalog(tenantId, { label: row.label_key, reason: 'sin_modelo' }, items);
    }
    if (resolved) upd.run(nowIso, row.id);
  }
}

/**
 * Registra solicitudes de productos sin modelo o sin stock suficiente.
 * Deduplica dentro de las últimas 24 h por conversación + producto y genera
 * una única notificación en el panel (sin enviar WhatsApp al admin).
 */
export function recordProductDemand(
  tenant: Tenant,
  conversation: ConversationRow | null,
  customer: CustomerRow,
  entries: DemandEntry[],
): DemandEntry[] {
  if (!entries.length) return [];
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const cutoffIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const displayCustomerName = !isPlaceholderCustomerName(customer.name, customer.wa_id) ? customer.name!.trim() : null;
  const customerPhone = customer.wa_id || customer.phone || null;

  const inserted: DemandEntry[] = [];
  const seenInBatch = new Set<string>();

  for (const entry of entries) {
    const cleanLabel = entry.label.trim();
    const labelKey = normalizeDemandKey(cleanLabel);
    if (!labelKey || seenInBatch.has(labelKey)) continue;
    seenInBatch.add(labelKey);
    if (isAlreadyInStockInCatalog(tenant.id, entry)) continue;

    const qty = Math.max(1, Math.round(entry.cantidad || 1));
    const existing = conversation
      ? (db
          .prepare(
            `SELECT id, cantidad FROM product_demand
             WHERE tenant_id = ? AND conversation_id = ? AND label_key = ? AND created_at >= ?
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(tenant.id, conversation.id, labelKey, cutoffIso) as { id: string; cantidad: number } | undefined)
      : undefined;

    if (existing) {
      db.prepare('UPDATE product_demand SET cantidad = ?, reason = ?, sku = COALESCE(?, sku), updated_at = ? WHERE id = ?').run(
        Math.max(existing.cantidad, qty),
        entry.reason,
        entry.sku ?? null,
        nowIso,
        existing.id,
      );
      continue;
    }

    db.prepare(
      `INSERT INTO product_demand
       (id, tenant_id, conversation_id, customer_id, customer_name, customer_phone, label, label_key, sku, cantidad, reason, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      randomId('dmd'),
      tenant.id,
      conversation?.id ?? null,
      customer.id,
      displayCustomerName,
      customerPhone,
      cleanLabel,
      labelKey,
      entry.sku ?? null,
      qty,
      entry.reason,
      'pendiente',
      nowIso,
      nowIso,
    );
    inserted.push({ ...entry, label: cleanLabel, cantidad: qty });
  }

  if (inserted.length > 0) {
    const who = displayCustomerName ? `${displayCustomerName} (${customer.wa_id})` : customer.wa_id;
    const summaryList = inserted.map((e) => `${e.cantidad}x ${e.label} (${REASON_LABELS[e.reason]})`).join(', ');
    const body = `Cliente ${who} pidió: ${summaryList}. Decide en Catálogo > Productos solicitados si comprarlo, guardarlo o descartarlo.`;
    createPanelNotification(tenant.id, 'demanda', 'Producto solicitado sin stock', body);
  }

  return inserted;
}

interface RawDemandRow {
  label_key: string;
  label: string;
  reason: DemandReason;
  sku: string | null;
  cantidad: number;
  customer_name: string | null;
  customer_phone: string | null;
  status: DemandStatus;
  updated_at: string;
  created_at: string;
}

export function listProductDemand(tenantId: string, opts: { status?: string } = {}): ProductDemandSummary[] {
  reconcileCatalogDemand(tenantId);
  const statusFilter = opts.status || 'abiertos';
  const rows = getDb()
    .prepare(
      `SELECT label_key, label, reason, sku, cantidad, customer_name, customer_phone, status, updated_at, created_at
       FROM product_demand
       WHERE tenant_id = ?
       ORDER BY updated_at DESC, created_at DESC`,
    )
    .all(tenantId) as RawDemandRow[];

  const grouped = new Map<
    string,
    {
      label_key: string;
      label: string;
      reason: DemandReason;
      sku: string | null;
      requests: number;
      total_qty: number;
      customers: string[];
      last_at: string;
      status: DemandStatus;
    }
  >();

  for (const r of rows) {
    const ts = r.updated_at || r.created_at;
    let bucket = grouped.get(r.label_key);
    if (!bucket) {
      bucket = {
        label_key: r.label_key,
        label: r.label,
        reason: r.reason,
        sku: r.sku,
        requests: 0,
        total_qty: 0,
        customers: [],
        last_at: ts,
        status: r.status,
      };
      grouped.set(r.label_key, bucket);
    }
    bucket.requests += 1;
    bucket.total_qty += Number(r.cantidad || 1);
    const who = r.customer_name || r.customer_phone;
    if (who && !bucket.customers.includes(who) && bucket.customers.length < 5) {
      bucket.customers.push(who);
    }
  }

  const list = [...grouped.values()].filter((item) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'abiertos') return item.status !== 'descartado';
    return item.status === statusFilter;
  });

  list.sort((a, b) => {
    const aPend = a.status === 'pendiente' ? 0 : 1;
    const bPend = b.status === 'pendiente' ? 0 : 1;
    if (aPend !== bPend) return aPend - bPend;
    return b.last_at.localeCompare(a.last_at);
  });

  return list;
}

export function setProductDemandStatus(tenantId: string, labelKey: string, status: DemandStatus): void {
  const key = normalizeDemandKey(labelKey);
  getDb()
    .prepare('UPDATE product_demand SET status = ?, updated_at = ? WHERE tenant_id = ? AND label_key = ?')
    .run(status, new Date().toISOString(), tenantId, key);
}

export function countPendingDemand(tenantId: string): number {
  reconcileCatalogDemand(tenantId);
  return Number(
    (
      getDb()
        .prepare("SELECT COUNT(DISTINCT label_key) as c FROM product_demand WHERE tenant_id = ? AND status = 'pendiente'")
        .get(tenantId) as { c: number }
    ).c,
  );
}
