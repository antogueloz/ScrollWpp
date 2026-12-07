import { getDb } from '../db/connection.js';
import { randomId } from '../lib/crypto.js';
import type { CustomerRow } from '../types.js';

export interface CustomerSummary extends CustomerRow {
  reservations_count: number;
  proformas_count: number;
  ventas_count: number;
  total_comprado: number;
  total_vendido: number;
}

export interface UpsertCustomerInput {
  waId: string;
  name?: string | null;
  phone?: string | null;
  dniRuc?: string | null;
  ruc?: string | null;
  address?: string | null;
  email?: string | null;
  notes?: string | null;
  alergias?: string | null;
  antecedentesMedicos?: string | null;
  fechaNacimiento?: string | null;
  grupoSanguineo?: string | null;
  markRegistered?: boolean;
}

const PLACEHOLDER_NAMES = new Set([
  'cliente simulado',
  'cliente prueba',
  'cuenta vinculada',
  'usuario whatsapp',
  'sin nombre',
  'cliente',
  'paciente',
]);

export function isPlaceholderCustomerName(name?: string | null, waId?: string | null): boolean {
  const clean = (name ?? '').trim();
  if (!clean || clean === waId) return true;
  const lower = clean.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return PLACEHOLDER_NAMES.has(lower);
}

/** Verifica si el cliente tiene Nombre y Apellido válidos (al menos 2 palabras alfabéticas). */
export function hasValidFullName(name?: string | null, waId?: string | null): boolean {
  const clean = (name ?? '').trim();
  if (isPlaceholderCustomerName(clean, waId)) return false;
  if (/^\d+$/.test(clean.replace(/[\s+\-()]/g, ''))) return false;
  const words = clean
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, ''))
    .filter((w) => w.length >= 2);
  return words.length >= 2;
}

/** Verifica DNI peruano de 8 dígitos. */
export function hasValidDni(dniRuc?: string | null): boolean {
  const clean = (dniRuc ?? '').replace(/\D/g, '');
  return /^\d{8}$/.test(clean);
}

/** Verifica RUC peruano de 11 dígitos. */
export function hasValidRuc(ruc?: string | null, dniRuc?: string | null): boolean {
  const r1 = (ruc ?? '').replace(/\D/g, '');
  if (/^(10|15|17|20)\d{9}$/.test(r1)) return true;
  const r2 = (dniRuc ?? '').replace(/\D/g, '');
  return /^(10|15|17|20)\d{9}$/.test(r2);
}

function splitDniAndRuc(dniRuc?: string | null, ruc?: string | null): { dni: string | null; ruc: string | null } {
  const cleanDoc = (dniRuc ?? '').replace(/\D/g, '');
  const cleanRuc = (ruc ?? '').replace(/\D/g, '');
  let outDni: string | null = /^\d{8}$/.test(cleanDoc) ? cleanDoc : null;
  let outRuc: string | null = /^\d{11}$/.test(cleanRuc) ? cleanRuc : null;
  if (!outRuc && /^\d{11}$/.test(cleanDoc)) outRuc = cleanDoc;
  if (!outDni && outRuc && outRuc.startsWith('10') && outRuc.length === 11) {
    outDni = outRuc.slice(2, 10);
  }
  return { dni: outDni, ruc: outRuc };
}

/**
 * Busca un cliente ya registrado por waId, teléfono o DNI.
 * Si el waId actual existe sin datos completos pero hay otra ficha registrada con el mismo DNI,
 * copia sus datos (nombre, dirección, DNI, RUC) para no pedirlos nuevamente.
 */
export function findRegisteredCustomer(
  tenantId: string,
  query: { waId?: string; dni?: string; phone?: string },
): CustomerRow | null {
  const db = getDb();
  const waId = query.waId?.trim();
  const dniDigits = query.dni?.replace(/\D/g, '') ?? '';
  const phoneDigits = query.phone?.replace(/\D/g, '') ?? '';

  const byWa = waId
    ? (db.prepare('SELECT * FROM customers WHERE tenant_id = ? AND wa_id = ?').get(tenantId, waId) as CustomerRow | undefined)
    : undefined;

  let byDni: CustomerRow | undefined;
  if (/^\d{8}$/.test(dniDigits)) {
    byDni = db
      .prepare('SELECT * FROM customers WHERE tenant_id = ? AND dni_ruc = ? ORDER BY COALESCE(registered_at, updated_at, created_at) DESC LIMIT 1')
      .get(tenantId, dniDigits) as CustomerRow | undefined;
  }

  if (byWa && byDni && byWa.id !== byDni.id) {
    const mergedName = hasValidFullName(byWa.name, byWa.wa_id) ? byWa.name : byDni.name;
    const mergedAddress = byWa.address?.trim() || byDni.address || null;
    const mergedRuc = byWa.ruc?.trim() || byDni.ruc || null;
    const mergedEmail = byWa.email?.trim() || byDni.email || null;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE customers SET name = ?, dni_ruc = COALESCE(dni_ruc, ?), address = ?, ruc = ?, email = ?, registered_at = COALESCE(registered_at, ?), updated_at = ? WHERE id = ?`,
    ).run(mergedName, byDni.dni_ruc, mergedAddress, mergedRuc, mergedEmail, byDni.registered_at ?? now, now, byWa.id);
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(byWa.id) as CustomerRow;
  }

  if (byWa) return byWa;
  if (byDni) return byDni;
  if (phoneDigits) {
    return (
      (db
        .prepare('SELECT * FROM customers WHERE tenant_id = ? AND (phone = ? OR wa_id = ?) LIMIT 1')
        .get(tenantId, phoneDigits, phoneDigits) as CustomerRow | undefined) ?? null
    );
  }
  return null;
}

export function upsertAndRegisterCustomer(tenantId: string, input: UpsertCustomerInput): CustomerRow {
  const db = getDb();
  const waId = input.waId.trim();
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM customers WHERE tenant_id = ? AND wa_id = ?').get(tenantId, waId) as CustomerRow | undefined;

  const cleanPhone = input.phone?.trim() || (/^\d{7,15}$/.test(waId) ? waId : null);
  const { dni, ruc } = splitDniAndRuc(input.dniRuc, input.ruc);

  if (existing) {
    const incomingName = input.name?.trim() || '';
    const existingIsWeak = !hasValidFullName(existing.name, existing.wa_id);
    const nextName =
      incomingName &&
      (hasValidFullName(incomingName, waId) || isPlaceholderCustomerName(existing.name, existing.wa_id)) &&
      (existingIsWeak || incomingName.length >= (existing.name?.length ?? 0))
        ? incomingName
        : existing.name;
    const nextPhone = cleanPhone ?? existing.phone ?? null;
    const nextDni = dni || existing.dni_ruc || null;
    const nextRuc = ruc || existing.ruc || null;
    const nextAddress = input.address?.trim() || existing.address || null;
    const nextEmail = input.email?.trim() || existing.email || null;
    const nextNotes = input.notes?.trim() || existing.notes || null;
    const nextAlergias = input.alergias?.trim() || existing.alergias || null;
    const nextAntecedentes = input.antecedentesMedicos?.trim() || existing.antecedentes_medicos || null;
    const nextFechaNac = input.fechaNacimiento?.trim() || existing.fecha_nacimiento || null;
    const nextGrupoSang = input.grupoSanguineo?.trim() || existing.grupo_sanguineo || null;
    const nextRegisteredAt = existing.registered_at ?? (input.markRegistered ? now : null);

    db.prepare(
      `UPDATE customers
       SET name = ?, phone = ?, dni_ruc = ?, ruc = ?, address = ?, email = ?, notes = ?,
           alergias = ?, antecedentes_medicos = ?, fecha_nacimiento = ?, grupo_sanguineo = ?,
           registered_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextName,
      nextPhone,
      nextDni,
      nextRuc,
      nextAddress,
      nextEmail,
      nextNotes,
      nextAlergias,
      nextAntecedentes,
      nextFechaNac,
      nextGrupoSang,
      nextRegisteredAt,
      now,
      existing.id,
    );

    return db.prepare('SELECT * FROM customers WHERE id = ?').get(existing.id) as CustomerRow;
  }

  const id = randomId('cus');
  db.prepare(
    `INSERT INTO customers (id, tenant_id, wa_id, name, phone, dni_ruc, ruc, address, email, notes, alergias, antecedentes_medicos, fecha_nacimiento, grupo_sanguineo, registered_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    tenantId,
    waId,
    input.name?.trim() || null,
    cleanPhone,
    dni,
    ruc,
    input.address?.trim() || null,
    input.email?.trim() || null,
    input.notes?.trim() || null,
    input.alergias?.trim() || null,
    input.antecedentesMedicos?.trim() || null,
    input.fechaNacimiento?.trim() || null,
    input.grupoSanguineo?.trim() || null,
    input.markRegistered ? now : null,
    now,
    now,
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as CustomerRow;
}

export function listCustomers(tenantId: string, opts: { q?: string; limit?: number } = {}): CustomerSummary[] {
  const q = opts.q?.trim().toLowerCase();
  const limit = Math.min(500, opts.limit ?? 200);
  const where = ['c.tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (q) {
    where.push(
      `(LOWER(COALESCE(c.name,'')) LIKE ? OR LOWER(COALESCE(c.phone, c.wa_id)) LIKE ? OR LOWER(COALESCE(c.dni_ruc,'')) LIKE ? OR LOWER(COALESCE(c.ruc,'')) LIKE ? OR LOWER(COALESCE(c.address,'')) LIKE ?)`,
    );
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  params.push(limit);

  return getDb()
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM reservations r WHERE r.tenant_id = c.tenant_id AND r.customer_id = c.id AND r.status != 'CANCELADA') AS reservations_count,
              (SELECT COUNT(*) FROM proformas p WHERE p.tenant_id = c.tenant_id AND p.customer_id = c.id) AS proformas_count,
              (SELECT COUNT(*) FROM proformas p WHERE p.tenant_id = c.tenant_id AND p.customer_id = c.id AND p.status IN ('ACEPTADA','CERRADA')) AS ventas_count,
              COALESCE((SELECT SUM(p.total) FROM proformas p WHERE p.tenant_id = c.tenant_id AND p.customer_id = c.id), 0) AS total_comprado,
              COALESCE((SELECT SUM(p.total) FROM proformas p WHERE p.tenant_id = c.tenant_id AND p.customer_id = c.id AND p.status IN ('ACEPTADA','CERRADA')), 0) AS total_vendido
       FROM customers c
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(c.registered_at, c.updated_at, c.created_at) DESC
       LIMIT ?`,
    )
    .all(...params) as CustomerSummary[];
}

export function saveCustomerFromPanel(
  tenantId: string,
  input: {
    name: string;
    phone?: string | null;
    dni_ruc?: string | null;
    ruc?: string | null;
    address?: string | null;
    email?: string | null;
    notes?: string | null;
    alergias?: string | null;
    antecedentes_medicos?: string | null;
    fecha_nacimiento?: string | null;
    grupo_sanguineo?: string | null;
  },
): CustomerRow {
  const digits = (input.phone ?? '').replace(/[^\d]/g, '');
  const waId = digits || `manual-${Date.now()}`;
  return upsertAndRegisterCustomer(tenantId, {
    waId,
    name: input.name,
    phone: input.phone ?? (digits || null),
    dniRuc: input.dni_ruc ?? null,
    ruc: input.ruc ?? null,
    address: input.address ?? null,
    email: input.email ?? null,
    notes: input.notes ?? null,
    alergias: input.alergias ?? null,
    antecedentesMedicos: input.antecedentes_medicos ?? null,
    fechaNacimiento: input.fecha_nacimiento ?? null,
    grupoSanguineo: input.grupo_sanguineo ?? null,
    markRegistered: true,
  });
}

export function updateCustomerFromPanel(
  tenantId: string,
  id: string,
  patch: {
    name?: string | null;
    phone?: string | null;
    dni_ruc?: string | null;
    ruc?: string | null;
    address?: string | null;
    email?: string | null;
    notes?: string | null;
    alergias?: string | null;
    antecedentes_medicos?: string | null;
    fecha_nacimiento?: string | null;
    grupo_sanguineo?: string | null;
  },
): CustomerRow | null {
  const db = getDb();
  const current = db.prepare('SELECT * FROM customers WHERE tenant_id = ? AND id = ?').get(tenantId, id) as CustomerRow | undefined;
  if (!current) return null;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE customers
     SET name = ?, phone = ?, dni_ruc = ?, ruc = ?, address = ?, email = ?, notes = ?,
         alergias = ?, antecedentes_medicos = ?, fecha_nacimiento = ?, grupo_sanguineo = ?,
         registered_at = COALESCE(registered_at, ?), updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
  ).run(
    patch.name !== undefined ? patch.name : current.name,
    patch.phone !== undefined ? patch.phone : current.phone,
    patch.dni_ruc !== undefined ? patch.dni_ruc : current.dni_ruc,
    patch.ruc !== undefined ? patch.ruc : current.ruc ?? null,
    patch.address !== undefined ? patch.address : current.address ?? null,
    patch.email !== undefined ? patch.email : current.email,
    patch.notes !== undefined ? patch.notes : current.notes,
    patch.alergias !== undefined ? patch.alergias : current.alergias ?? null,
    patch.antecedentes_medicos !== undefined ? patch.antecedentes_medicos : current.antecedentes_medicos ?? null,
    patch.fecha_nacimiento !== undefined ? patch.fecha_nacimiento : current.fecha_nacimiento ?? null,
    patch.grupo_sanguineo !== undefined ? patch.grupo_sanguineo : current.grupo_sanguineo ?? null,
    now,
    now,
    tenantId,
    id,
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as CustomerRow;
}

export function deleteCustomer(tenantId: string, id: string): void {
  getDb().prepare('DELETE FROM customers WHERE tenant_id = ? AND id = ?').run(tenantId, id);
}

export function countCustomers(tenantId: string): number {
  return Number(
    (getDb().prepare('SELECT COUNT(*) as c FROM customers WHERE tenant_id = ?').get(tenantId) as { c: number }).c,
  );
}
