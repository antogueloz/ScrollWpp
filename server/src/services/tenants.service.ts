import { randomId, generatePassword } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import bcrypt from 'bcryptjs';
import { getDb } from '../db/connection.js';
import { parseTenant, type Tenant, type TenantRow, type BusinessProfile, type EnabledTools, type DataSourceType } from '../types.js';
import { encryptJson } from '../lib/crypto.js';
import { assertDataSourceAllowed } from '../adapters/datasource/index.js';
import { DataSourceError } from '../adapters/datasource/types.js';
import { isValidOpenWaSessionName, toOpenWaSessionName, getWhatsAppTransport } from './whatsapp.service.js';

export interface TenantInput {
  name: string;
  slug?: string;
  ruc?: string | null;
  phone?: string | null;
  email?: string | null;
  logo_url?: string | null;
  currency_symbol?: string;
  openwa_session_id?: string | null;
  admin_whatsapp_group_id?: string | null;
  plan?: 'BASE' | 'PREMIUM';
  billing_cycle?: TenantRow['billing_cycle'];
  status?: TenantRow['status'];
  valid_from?: string | null;
  valid_until?: string | null;
  business_profile?: BusinessProfile;
  data_source_type?: DataSourceType | null;
  data_source_config?: unknown | null; // en claro; se cifra al guardar
  enabled_tools?: EnabledTools;
  igv_enabled?: boolean;
  igv_rate?: number;
  panel_password?: string;
  currency_usd?: boolean; // true = USD ($), false = PEN (S/)
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function compactUserHandle(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 32) || 'empresa'
  );
}

export function suggestTenantLoginEmail(name: string, excludeTenantId?: string): string {
  const db = getDb();
  const base = compactUserHandle(name);
  let candidate = `${base}@scroll.com`;
  for (let i = 2; ; i++) {
    const exists = excludeTenantId
      ? db.prepare('SELECT 1 FROM tenants WHERE lower(email) = lower(?) AND id != ?').get(candidate, excludeTenantId)
      : db.prepare('SELECT 1 FROM tenants WHERE lower(email) = lower(?)').get(candidate);
    if (!exists) return candidate;
    candidate = `${base}${i}@scroll.com`;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

export function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function daysLeftOf(tenant: Tenant): number | null {
  if (!tenant.valid_until) return null;
  const until = new Date(`${tenant.valid_until}T23:59:59`);
  return Math.ceil((until.getTime() - Date.now()) / 86400000);
}

function getTenantRow(id: string): TenantRow | undefined {
  return getDb().prepare('SELECT * FROM tenants WHERE id = ?').get(id) as TenantRow | undefined;
}

export function listTenants(): Tenant[] {
  const rows = getDb().prepare('SELECT * FROM tenants ORDER BY created_at DESC').all() as TenantRow[];
  return rows.map(parseTenant);
}

export function getTenant(id: string): Tenant | null {
  const row = getTenantRow(id);
  return row ? parseTenant(row) : null;
}

export function getTenantBySlug(slug: string): Tenant | null {
  const row = getDb().prepare('SELECT * FROM tenants WHERE slug = ?').get(slug) as TenantRow | undefined;
  return row ? parseTenant(row) : null;
}

/**
 * Resuelve un tenant desde el `sessionId` que trae un webhook de OpenWA:
 * el UUID de la sesión (openwa_uuid) o, si el admin pegó directamente el nombre/UUID
 * como openwa_session_id, ese valor.
 */
export function getTenantBySession(sessionId: string): Tenant | null {
  const row = getDb()
    .prepare('SELECT * FROM tenants WHERE openwa_uuid = ? OR openwa_session_id = ? ORDER BY (openwa_uuid = ?) DESC LIMIT 1')
    .get(sessionId, sessionId, sessionId) as TenantRow | undefined;
  return row ? parseTenant(row) : null;
}

export function setTenantOpenWaUuid(id: string, uuid: string): void {
  getDb().prepare('UPDATE tenants SET openwa_uuid = ?, updated_at = ? WHERE id = ?').run(uuid, nowIso(), id);
}

/** Nombre de sesión OpenWA por defecto de un tenant, garantizando unicidad. */
function nextSessionName(slug: string): string {
  const base = toOpenWaSessionName(slug);
  let candidate = base;
  for (let i = 2; getDb().prepare('SELECT 1 FROM tenants WHERE openwa_session_id = ?').get(candidate); i++) {
    candidate = `${base.slice(0, 46)}-${i}`;
  }
  return candidate;
}

export interface CreateTenantResult {
  tenant: Tenant;
  panelPassword: string; // se muestra una sola vez
}

export function createTenant(input: TenantInput): CreateTenantResult {
  const db = getDb();
  const id = randomId('tnt');
  const slug = (input.slug?.trim() || slugify(input.name)).toLowerCase();

  if (input.data_source_type) assertDataSourceAllowed(input.data_source_type, input.plan ?? 'BASE');
  const sessionId = input.openwa_session_id?.trim() ? input.openwa_session_id.trim() : nextSessionName(slug);
  if (!isValidOpenWaSessionName(sessionId)) {
    throw new Error('El sessionId de OpenWA debe tener 3-50 caracteres: letras, números o guiones');
  }
  if (input.slug?.trim() && db.prepare('SELECT 1 FROM tenants WHERE slug = ?').get(slug)) {
    throw new Error(`El slug "${slug}" ya existe`);
  }
  if (db.prepare('SELECT 1 FROM tenants WHERE openwa_session_id = ?').get(sessionId)) {
    throw new Error('Ese sessionId de OpenWA ya está asignado a otra empresa');
  }

  const email = input.email?.trim() ? input.email.trim().toLowerCase() : suggestTenantLoginEmail(input.name);
  if (db.prepare('SELECT 1 FROM tenants WHERE lower(email) = lower(?)').get(email)) {
    throw new Error(`El usuario "${email}" ya está asignado a otra empresa`);
  }

  const panelPassword = input.panel_password?.trim() ? input.panel_password.trim() : generatePassword();
  const now = nowIso();
  // currency_usd = true -> USD ($), false/undefined -> PEN (S/)
  const currencySymbol = input.currency_usd === true ? '$' : 'S/';

  db.prepare(
    `INSERT INTO tenants (
      id, name, slug, ruc, phone, email, logo_url, currency_symbol, openwa_session_id,
      admin_whatsapp_group_id, plan, billing_cycle, status, valid_from, valid_until,
      business_profile, data_source_type, data_source_config_enc, enabled_tools,
      panel_password_hash, igv_enabled, igv_rate, created_at, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.name,
    slug,
    input.ruc ?? null,
    input.phone?.trim() ? input.phone.trim() : null,
    email,
    input.logo_url ?? null,
    currencySymbol,
    sessionId,
    input.admin_whatsapp_group_id ?? null,
    input.plan ?? 'BASE',
    input.billing_cycle ?? 'PRUEBA',
    input.status ?? 'PRUEBA',
    input.valid_from ?? todayStr(),
    input.valid_until ?? null,
    JSON.stringify(input.business_profile ?? {}),
    input.data_source_type ?? null,
    input.data_source_config ? encryptJson(input.data_source_config) : null,
    JSON.stringify(input.enabled_tools ?? {}),
    bcrypt.hashSync(panelPassword, 10),
    input.igv_enabled ? 1 : 0,
    input.igv_rate ?? 0.18,
    now,
    now,
  );
  logger.info({ tenantId: id, slug }, 'Tenant creado');
  return { tenant: getTenant(id)!, panelPassword };
}

export interface UpdateTenantPatch extends Partial<Omit<TenantInput, 'slug'>> {
  slug?: string;
}

export function updateTenant(id: string, patch: UpdateTenantPatch): Tenant {
  const current = getTenant(id);
  if (!current) throw new Error('Tenant no encontrado');

  const db = getDb();
  // Handle currency_usd -> currency_symbol conversion
  let currencySymbol = current.currency_symbol;
  if (patch.currency_usd !== undefined) {
    currencySymbol = patch.currency_usd === true ? '$' : 'S/';
  } else if (patch.currency_symbol !== undefined) {
    currencySymbol = patch.currency_symbol;
  }

  const next: TenantRow = {
    ...getTenantRow(id)!,
    name: patch.name ?? current.name,
    slug: patch.slug?.trim().toLowerCase() ?? current.slug,
    ruc: patch.ruc !== undefined ? patch.ruc : current.ruc,
    phone: patch.phone !== undefined ? patch.phone : current.phone,
    email: patch.email !== undefined ? patch.email : current.email,
    logo_url: patch.logo_url !== undefined ? patch.logo_url : current.logo_url,
    currency_symbol: currencySymbol,
    openwa_session_id: patch.openwa_session_id !== undefined ? patch.openwa_session_id : current.openwa_session_id,
    admin_whatsapp_group_id: patch.admin_whatsapp_group_id !== undefined ? patch.admin_whatsapp_group_id : current.admin_whatsapp_group_id,
    plan: patch.plan ?? current.plan,
    billing_cycle: patch.billing_cycle ?? current.billing_cycle,
    status: patch.status ?? current.status,
    valid_from: patch.valid_from !== undefined ? patch.valid_from : current.valid_from,
    valid_until: patch.valid_until !== undefined ? patch.valid_until : current.valid_until,
    business_profile: JSON.stringify(patch.business_profile ?? current.business_profile),
    data_source_type: (patch.data_source_type !== undefined ? patch.data_source_type : current.data_source_type) ?? null,
    data_source_config_enc: patch.data_source_config !== undefined
      ? patch.data_source_config === null
        ? null
        : encryptJson(patch.data_source_config)
      : current.data_source_config_enc,
    enabled_tools: JSON.stringify(patch.enabled_tools ?? current.enabled_tools),
    igv_enabled: patch.igv_enabled !== undefined ? (patch.igv_enabled ? 1 : 0) : current.igv_enabled,
    igv_rate: patch.igv_rate ?? current.igv_rate,
    panel_password_hash: patch.panel_password?.trim()
      ? bcrypt.hashSync(patch.panel_password.trim(), 10)
      : current.panel_password_hash,
    updated_at: nowIso(),
  };

  if (next.slug !== current.slug && db.prepare('SELECT 1 FROM tenants WHERE slug = ? AND id != ?').get(next.slug, id)) {
    throw new Error(`El slug "${next.slug}" ya existe`);
  }
  if (next.openwa_session_id && next.openwa_session_id !== current.openwa_session_id) {
    if (!isValidOpenWaSessionName(next.openwa_session_id)) {
      throw new Error('El sessionId de OpenWA debe tener 3-50 caracteres: letras, números o guiones');
    }
    if (db.prepare('SELECT 1 FROM tenants WHERE openwa_session_id = ? AND id != ?').get(next.openwa_session_id, id)) {
      throw new Error('Ese sessionId de OpenWA ya está asignado a otra empresa');
    }
    // Cambió la sesión: el UUID cacheado ya no corresponde
    next.openwa_uuid = null;
  }
  // Guard de plan al cambiar tipo o plan
  if (next.data_source_type) assertDataSourceAllowed(next.data_source_type, next.plan);

  db.prepare(
    `UPDATE tenants SET name=?, slug=?, ruc=?, phone=?, email=?, logo_url=?, currency_symbol=?, openwa_session_id=?, openwa_uuid=?,
      admin_whatsapp_group_id=?, plan=?, billing_cycle=?, status=?, valid_from=?, valid_until=?, business_profile=?,
      data_source_type=?, data_source_config_enc=?, enabled_tools=?, igv_enabled=?, igv_rate=?, panel_password_hash=?, updated_at=? WHERE id=?`,
  ).run(
    next.name, next.slug, next.ruc, next.phone, next.email, next.logo_url, next.currency_symbol, next.openwa_session_id, next.openwa_uuid,
    next.admin_whatsapp_group_id, next.plan, next.billing_cycle, next.status, next.valid_from, next.valid_until, next.business_profile,
    next.data_source_type, next.data_source_config_enc, next.enabled_tools, next.igv_enabled, next.igv_rate, next.panel_password_hash, next.updated_at, id,
  );
  return getTenant(id)!;
}

export function deleteTenant(id: string): void {
  getDb().prepare('DELETE FROM tenants WHERE id = ?').run(id);
}

// ── Licencia ───────────────────────────────────────────────────────────────
export function renewTenant(id: string, opts: { days?: number; until?: string; fromToday?: boolean }): Tenant {
  const current = getTenant(id);
  if (!current) throw new Error('Tenant no encontrado');
  let until: string;
  if (opts.until) {
    until = opts.until;
  } else if (opts.days) {
    const base = opts.fromToday === false && current.valid_until && current.valid_until > todayStr() ? new Date(`${current.valid_until}T12:00:00`) : new Date();
    until = new Date(base.getTime() + opts.days * 86400000).toISOString().slice(0, 10);
  } else {
    throw new Error('Indica "days" o "until"');
  }
  return updateTenant(id, { valid_until: until, status: current.status === 'VENCIDO' ? 'ACTIVO' : current.status });
}

export function setTenantStatus(id: string, status: TenantRow['status']): Tenant {
  const updated = updateTenant(id, { status });
  return updated;
}

export function resetPanelPassword(id: string): string {
  const password = generatePassword();
  getDb().prepare('UPDATE tenants SET panel_password_hash = ?, updated_at = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), nowIso(), id);
  return password;
}

export function verifyTenantPassword(tenant: Tenant, password: string): boolean {
  const hash = (getTenantRow(tenant.id) as TenantRow).panel_password_hash;
  if (!hash) return false;
  if (bcrypt.compareSync(password, hash)) return true;
  const trimmed = password.trim();
  return trimmed !== password && trimmed.length > 0 && bcrypt.compareSync(trimmed, hash);
}

export interface LiveWhatsAppInfo {
  online: boolean;
  state: string;
  phone?: string;
}

/**
 * Sincroniza automáticamente el número de WhatsApp (tenants.phone) y UUID de sesión
 * desde OpenWA para todas las empresas que ya escanearon su código QR.
 */
export async function syncTenantsPhoneFromOpenWa(): Promise<Map<string, LiveWhatsAppInfo>> {
  const result = new Map<string, LiveWhatsAppInfo>();
  const transport = getWhatsAppTransport();
  if (!transport.listAllSessions) return result;

  let sessions: Array<{ id: string; name: string; status: string; phone?: string | null }> = [];
  try {
    sessions = await transport.listAllSessions();
  } catch {
    return result;
  }
  if (!sessions.length) return result;

  const byName = new Map(sessions.map((s) => [s.name, s]));
  const tenants = listTenants();
  const db = getDb();
  const now = nowIso();

  for (const t of tenants) {
    if (!t.openwa_session_id) continue;
    const s = byName.get(t.openwa_session_id);
    if (!s) continue;

    const cleanPhone = typeof s.phone === 'string' && s.phone.trim() ? s.phone.replace(/[^\d+]/g, '').replace(/^\+/, '') : '';
    const needUuid = s.id && t.openwa_uuid !== s.id;
    const needPhone = Boolean(cleanPhone && t.phone !== cleanPhone);

    if (needUuid || needPhone) {
      db.prepare('UPDATE tenants SET openwa_uuid = COALESCE(?, openwa_uuid), phone = COALESCE(?, phone), updated_at = ? WHERE id = ?').run(
        needUuid ? s.id : null,
        needPhone ? cleanPhone : null,
        now,
        t.id,
      );
    }

    result.set(t.id, {
      online: s.status === 'ready',
      state: s.status,
      phone: cleanPhone || t.phone || undefined,
    });
  }
  return result;
}

// Re-export para tests y rutas
export { DataSourceError };
