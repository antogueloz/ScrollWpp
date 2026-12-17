import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/connection.js';
import { config } from '../config.js';
import { randomId } from '../lib/crypto.js';
import type {
  CustomerRow,
  MedicalRecordRow,
  MedicalTreatmentRow,
  ReservationRow,
  MedicalRecordAttachmentRow,
} from '../types.js';

export interface CreateMedicalRecordInput {
  customer_id: string;
  reservation_id?: string | null;
  fecha?: string;
  especialidad?: string | null;
  motivo_consulta?: string | null;
  antecedentes_alergias?: string | null;
  diagnostico?: string | null;
  tratamiento?: string | null;
  receta_medica?: string | null;
  indicaciones?: string | null;
  proxima_cita?: string | null;
  profesional?: string | null;
  chart_data?: string | null;
}

export function listMedicalRecords(tenantId: string, customerId: string): MedicalRecordRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM medical_records
       WHERE tenant_id = ? AND customer_id = ?
       ORDER BY fecha DESC, created_at DESC`,
    )
    .all(tenantId, customerId) as MedicalRecordRow[];
}

export interface MedicalRecordWithPatient extends MedicalRecordRow {
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni: string | null;
  customer_alergias: string | null;
}

export function listAllMedicalRecordsForTenant(tenantId: string, q?: string): MedicalRecordWithPatient[] {
  const clean = q?.trim().toLowerCase();
  const where = ['m.tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (clean) {
    where.push(
      `(LOWER(COALESCE(c.name,'')) LIKE ? OR LOWER(COALESCE(c.dni_ruc,'')) LIKE ? OR LOWER(COALESCE(m.especialidad,'')) LIKE ? OR LOWER(COALESCE(m.diagnostico,'')) LIKE ? OR LOWER(COALESCE(m.tratamiento,'')) LIKE ?)`,
    );
    params.push(`%${clean}%`, `%${clean}%`, `%${clean}%`, `%${clean}%`, `%${clean}%`);
  }
  return getDb()
    .prepare(
      `SELECT m.*, c.name AS customer_name, COALESCE(c.phone, c.wa_id) AS customer_phone,
              c.dni_ruc AS customer_dni, c.alergias AS customer_alergias
       FROM medical_records m
       JOIN customers c ON c.id = m.customer_id
       WHERE ${where.join(' AND ')}
       ORDER BY m.fecha DESC, m.created_at DESC
       LIMIT 300`,
    )
    .all(...params) as MedicalRecordWithPatient[];
}

export function findMedicalRecordByReservation(tenantId: string, reservationId: string): MedicalRecordRow | null {
  return (
    (getDb()
      .prepare('SELECT * FROM medical_records WHERE tenant_id = ? AND reservation_id = ? LIMIT 1')
      .get(tenantId, reservationId) as MedicalRecordRow | undefined) ?? null
  );
}

export function createMedicalRecord(tenantId: string, input: CreateMedicalRecordInput): MedicalRecordRow {
  const db = getDb();
  const now = new Date().toISOString();
  const id = randomId('med');
  const fecha = input.fecha?.trim() || now.slice(0, 10);

  db.prepare(
    `INSERT INTO medical_records (
       id, tenant_id, customer_id, reservation_id, fecha, especialidad,
       motivo_consulta, antecedentes_alergias, diagnostico, tratamiento, receta_medica,
       indicaciones, proxima_cita, profesional, chart_data, created_at, updated_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    tenantId,
    input.customer_id,
    input.reservation_id ?? null,
    fecha,
    input.especialidad?.trim() || null,
    input.motivo_consulta?.trim() || null,
    input.antecedentes_alergias?.trim() || null,
    input.diagnostico?.trim() || null,
    input.tratamiento?.trim() || null,
    input.receta_medica?.trim() || null,
    input.indicaciones?.trim() || null,
    input.proxima_cita?.trim() || null,
    input.profesional?.trim() || null,
    input.chart_data?.trim() || null,
    now,
    now,
  );

  // Sincroniza alergias en la ficha principal del paciente si aún estaba vacía
  if (input.antecedentes_alergias?.trim()) {
    const cust = db
      .prepare('SELECT id, alergias FROM customers WHERE tenant_id = ? AND id = ?')
      .get(tenantId, input.customer_id) as { id: string; alergias?: string | null } | undefined;
    if (cust && !cust.alergias?.trim()) {
      db.prepare('UPDATE customers SET alergias = ?, updated_at = ? WHERE id = ?').run(
        input.antecedentes_alergias.trim(),
        now,
        cust.id,
      );
    }
  }

  return db.prepare('SELECT * FROM medical_records WHERE id = ?').get(id) as MedicalRecordRow;
}

export function updateMedicalRecord(
  tenantId: string,
  recordId: string,
  patch: Partial<Omit<CreateMedicalRecordInput, 'customer_id'>>,
): MedicalRecordRow | null {
  const db = getDb();
  const current = db
    .prepare('SELECT * FROM medical_records WHERE tenant_id = ? AND id = ?')
    .get(tenantId, recordId) as MedicalRecordRow | undefined;
  if (!current) return null;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE medical_records
     SET reservation_id = ?, fecha = ?, especialidad = ?, motivo_consulta = ?,
         antecedentes_alergias = ?, diagnostico = ?, tratamiento = ?, receta_medica = ?, indicaciones = ?,
         proxima_cita = ?, profesional = ?, chart_data = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
  ).run(
    patch.reservation_id !== undefined ? patch.reservation_id : current.reservation_id,
    patch.fecha !== undefined ? patch.fecha : current.fecha,
    patch.especialidad !== undefined ? patch.especialidad : current.especialidad,
    patch.motivo_consulta !== undefined ? patch.motivo_consulta : current.motivo_consulta,
    patch.antecedentes_alergias !== undefined ? patch.antecedentes_alergias : current.antecedentes_alergias,
    patch.diagnostico !== undefined ? patch.diagnostico : current.diagnostico,
    patch.tratamiento !== undefined ? patch.tratamiento : current.tratamiento,
    patch.receta_medica !== undefined ? patch.receta_medica : current.receta_medica ?? null,
    patch.indicaciones !== undefined ? patch.indicaciones : current.indicaciones,
    patch.proxima_cita !== undefined ? patch.proxima_cita : current.proxima_cita,
    patch.profesional !== undefined ? patch.profesional : current.profesional,
    patch.chart_data !== undefined ? patch.chart_data : current.chart_data ?? null,
    now,
    tenantId,
    recordId,
  );

  return db.prepare('SELECT * FROM medical_records WHERE id = ?').get(recordId) as MedicalRecordRow;
}

export function deleteMedicalRecord(tenantId: string, recordId: string): boolean {
  const res = getDb().prepare('DELETE FROM medical_records WHERE tenant_id = ? AND id = ?').run(tenantId, recordId);
  return Number(res.changes ?? 0) > 0;
}

export function getCustomerClinicalHistory(
  tenantId: string,
  customerId: string,
): {
  customer: CustomerRow;
  records: MedicalRecordRow[];
  treatments: MedicalTreatmentRow[];
  reservations: ReservationRow[];
} | null {
  const db = getDb();
  const customer = db
    .prepare('SELECT * FROM customers WHERE tenant_id = ? AND id = ?')
    .get(tenantId, customerId) as CustomerRow | undefined;
  if (!customer) return null;

  const records = listMedicalRecords(tenantId, customerId);
  const treatments = listTreatmentsForCustomer(tenantId, customerId);
  const reservations = db
    .prepare(
      `SELECT * FROM reservations
       WHERE tenant_id = ? AND customer_id = ?
       ORDER BY fecha DESC, hora DESC
       LIMIT 30`,
    )
    .all(tenantId, customerId) as ReservationRow[];

  return { customer, records, treatments, reservations };
}

// ── Planes de tratamiento (medical_treatments) ─────────────────────────────

const TREATMENT_ESTADOS = ['EN_CURSO', 'COMPLETADO', 'PAUSADO', 'CANCELADO'] as const;

export interface TreatmentWithPatient extends MedicalTreatmentRow {
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni: string | null;
}

export interface CreateTreatmentInput {
  nombre: string;
  especialidad?: string | null;
  profesional?: string | null;
  diagnostico_base?: string | null;
  plan_detalle?: string | null;
  sesiones_totales?: number;
  sesiones_realizadas?: number;
  costo_total?: number;
  monto_abonado?: number;
  estado?: string;
  fecha_inicio?: string;
  fecha_fin_estimada?: string | null;
  notas?: string | null;
}

export function listTreatmentsForCustomer(tenantId: string, customerId: string): MedicalTreatmentRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM medical_treatments
       WHERE tenant_id = ? AND customer_id = ?
       ORDER BY created_at DESC`,
    )
    .all(tenantId, customerId) as MedicalTreatmentRow[];
}

export function listAllTreatmentsForTenant(tenantId: string, q?: string): TreatmentWithPatient[] {
  const clean = q?.trim().toLowerCase();
  const where = ['t.tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (clean) {
    where.push(
      `(LOWER(COALESCE(c.name,'')) LIKE ? OR LOWER(COALESCE(c.dni_ruc,'')) LIKE ? OR LOWER(COALESCE(t.nombre,'')) LIKE ? OR LOWER(COALESCE(t.especialidad,'')) LIKE ? OR LOWER(COALESCE(t.profesional,'')) LIKE ?)`,
    );
    params.push(`%${clean}%`, `%${clean}%`, `%${clean}%`, `%${clean}%`, `%${clean}%`);
  }
  return getDb()
    .prepare(
      `SELECT t.*, c.name AS customer_name, COALESCE(c.phone, c.wa_id) AS customer_phone,
              c.dni_ruc AS customer_dni
       FROM medical_treatments t
       JOIN customers c ON c.id = t.customer_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.created_at DESC
       LIMIT 300`,
    )
    .all(...params) as TreatmentWithPatient[];
}

export function getTreatment(tenantId: string, treatmentId: string): MedicalTreatmentRow | null {
  return (
    (getDb()
      .prepare('SELECT * FROM medical_treatments WHERE tenant_id = ? AND id = ?')
      .get(tenantId, treatmentId) as MedicalTreatmentRow | undefined) ?? null
  );
}

export function createTreatment(
  tenantId: string,
  customerId: string,
  input: CreateTreatmentInput,
): MedicalTreatmentRow {
  const db = getDb();
  const now = new Date().toISOString();
  const id = randomId('trt');
  const estado = TREATMENT_ESTADOS.includes((input.estado ?? '') as (typeof TREATMENT_ESTADOS)[number])
    ? (input.estado as MedicalTreatmentRow['estado'])
    : 'EN_CURSO';

  db.prepare(
    `INSERT INTO medical_treatments (
       id, tenant_id, customer_id, nombre, especialidad, profesional,
       diagnostico_base, plan_detalle, sesiones_totales, sesiones_realizadas,
       costo_total, monto_abonado, estado, fecha_inicio, fecha_fin_estimada, notas,
       created_at, updated_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    tenantId,
    customerId,
    input.nombre?.trim() || 'Tratamiento',
    input.especialidad?.trim() || null,
    input.profesional?.trim() || null,
    input.diagnostico_base?.trim() || null,
    input.plan_detalle?.trim() || null,
    Math.max(1, Number(input.sesiones_totales ?? 1)),
    Math.max(0, Number(input.sesiones_realizadas ?? 0)),
    Math.max(0, Number(input.costo_total ?? 0)),
    Math.max(0, Number(input.monto_abonado ?? 0)),
    estado,
    input.fecha_inicio?.trim() || now.slice(0, 10),
    input.fecha_fin_estimada?.trim() || null,
    input.notas?.trim() || null,
    now,
    now,
  );

  return getTreatment(tenantId, id) as MedicalTreatmentRow;
}

export function updateTreatment(
  tenantId: string,
  treatmentId: string,
  patch: Partial<CreateTreatmentInput>,
): MedicalTreatmentRow | null {
  const db = getDb();
  const current = getTreatment(tenantId, treatmentId);
  if (!current) return null;
  const now = new Date().toISOString();

  const estado =
    patch.estado !== undefined && TREATMENT_ESTADOS.includes(patch.estado as (typeof TREATMENT_ESTADOS)[number])
      ? (patch.estado as MedicalTreatmentRow['estado'])
      : current.estado;

  db.prepare(
    `UPDATE medical_treatments
     SET nombre = ?, especialidad = ?, profesional = ?, diagnostico_base = ?, plan_detalle = ?,
         sesiones_totales = ?, sesiones_realizadas = ?, costo_total = ?, monto_abonado = ?,
         estado = ?, fecha_inicio = ?, fecha_fin_estimada = ?, notas = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
  ).run(
    patch.nombre !== undefined ? patch.nombre.trim() || current.nombre : current.nombre,
    patch.especialidad !== undefined ? patch.especialidad?.trim() || null : current.especialidad,
    patch.profesional !== undefined ? patch.profesional?.trim() || null : current.profesional,
    patch.diagnostico_base !== undefined ? patch.diagnostico_base?.trim() || null : current.diagnostico_base,
    patch.plan_detalle !== undefined ? patch.plan_detalle?.trim() || null : current.plan_detalle,
    patch.sesiones_totales !== undefined ? Math.max(1, Number(patch.sesiones_totales)) : current.sesiones_totales,
    patch.sesiones_realizadas !== undefined
      ? Math.max(0, Number(patch.sesiones_realizadas))
      : current.sesiones_realizadas,
    patch.costo_total !== undefined ? Math.max(0, Number(patch.costo_total)) : current.costo_total,
    patch.monto_abonado !== undefined ? Math.max(0, Number(patch.monto_abonado)) : current.monto_abonado,
    estado,
    patch.fecha_inicio !== undefined ? patch.fecha_inicio?.trim() || current.fecha_inicio : current.fecha_inicio,
    patch.fecha_fin_estimada !== undefined ? patch.fecha_fin_estimada?.trim() || null : current.fecha_fin_estimada,
    patch.notas !== undefined ? patch.notas?.trim() || null : current.notas,
    now,
    tenantId,
    treatmentId,
  );

  return getTreatment(tenantId, treatmentId);
}

/** Registra el avance de una sesión del plan (incrementa sesiones_realizadas). */
export function advanceTreatmentSession(tenantId: string, treatmentId: string): MedicalTreatmentRow | null {
  const current = getTreatment(tenantId, treatmentId);
  if (!current) return null;
  const next = Math.min(current.sesiones_totales, current.sesiones_realizadas + 1);
  const estado = next >= current.sesiones_totales && current.estado === 'EN_CURSO' ? 'COMPLETADO' : current.estado;
  return updateTreatment(tenantId, treatmentId, { sesiones_realizadas: next, estado });
}

/** Registra un abono al plan de tratamiento (incrementa monto_abonado). */
export function addTreatmentPayment(
  tenantId: string,
  treatmentId: string,
  amount: number,
): MedicalTreatmentRow | null {
  const current = getTreatment(tenantId, treatmentId);
  if (!current) return null;
  const next = Math.max(0, Number(current.monto_abonado) + Number(amount || 0));
  return updateTreatment(tenantId, treatmentId, { monto_abonado: next });
}

export function deleteTreatment(tenantId: string, treatmentId: string): boolean {
  const res = getDb()
    .prepare('DELETE FROM medical_treatments WHERE tenant_id = ? AND id = ?')
    .run(tenantId, treatmentId);
  return Number(res.changes ?? 0) > 0;
}

// ── Adjuntos para historial clínico ──────────────────────────────────────────

export interface CreateMedicalAttachmentInput {
  medical_record_id: string;
  customer_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  buffer: Buffer;
  description?: string | null;
}

export function addMedicalRecordAttachment(
  tenantId: string,
  input: CreateMedicalAttachmentInput,
): MedicalRecordAttachmentRow {
  const db = getDb();
  const now = new Date().toISOString();
  const id = randomId('mra');
  const ext = path.extname(input.filename).toLowerCase();
  const safeName = `${id}${ext}`;
  const dir = path.join(config.paths.medical_attachments, tenantId);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, safeName);
  fs.writeFileSync(filePath, input.buffer);

  db.prepare(
    `INSERT INTO medical_record_attachments (
      id, tenant_id, medical_record_id, customer_id, filename, mime_type,
      size_bytes, path, description, uploaded_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    tenantId,
    input.medical_record_id,
    input.customer_id,
    input.filename,
    input.mime_type,
    input.size_bytes,
    filePath,
    input.description?.trim() || null,
    now,
  );

  return db.prepare('SELECT * FROM medical_record_attachments WHERE id = ?').get(id) as MedicalRecordAttachmentRow;
}

export function listMedicalRecordAttachments(tenantId: string, medicalRecordId: string): MedicalRecordAttachmentRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM medical_record_attachments
       WHERE tenant_id = ? AND medical_record_id = ?
       ORDER BY uploaded_at DESC`,
    )
    .all(tenantId, medicalRecordId) as MedicalRecordAttachmentRow[];
}

export function listCustomerMedicalAttachments(tenantId: string, customerId: string): MedicalRecordAttachmentRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM medical_record_attachments
       WHERE tenant_id = ? AND customer_id = ?
       ORDER BY uploaded_at DESC`,
    )
    .all(tenantId, customerId) as MedicalRecordAttachmentRow[];
}

export function deleteMedicalRecordAttachment(tenantId: string, attachmentId: string): boolean {
  const db = getDb();
  const attachment = db
    .prepare('SELECT * FROM medical_record_attachments WHERE tenant_id = ? AND id = ?')
    .get(tenantId, attachmentId) as MedicalRecordAttachmentRow | undefined;
  if (!attachment) return false;

  // Borrar archivo físico
  try {
    fs.unlinkSync(attachment.path);
  } catch {
    // archivo ya no existe
  }

  const res = db.prepare('DELETE FROM medical_record_attachments WHERE tenant_id = ? AND id = ?').run(tenantId, attachmentId);
  return Number(res.changes ?? 0) > 0;
}

export function getMedicalRecordAttachmentPath(tenantId: string, attachmentId: string): string | null {
  const attachment = getDb()
    .prepare('SELECT path FROM medical_record_attachments WHERE tenant_id = ? AND id = ?')
    .get(tenantId, attachmentId) as { path: string } | undefined;
  return attachment?.path ?? null;
}
