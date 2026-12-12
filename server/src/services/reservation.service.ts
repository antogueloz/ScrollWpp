import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { randomId } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import { sendFileWithFallback, sendTextWithFallback } from './whatsapp.service.js';
import { upsertAndRegisterCustomer } from './customers.service.js';
import { searchCatalog, toPublicItem } from './catalog.service.js';
import { getPdfGenerator } from '../adapters/pdf/index.js';
import { renderHotelTicketHtml } from '../adapters/pdf/template.js';
import { renderReservationTicketHtml } from '../adapters/pdf/ticketTemplate.js';
import {
  parseTenant,
  type BusinessMode,
  type HotelPromotion,
  type ReservationPaymentStatus,
  type ReservationRow,
  type ReservationSettings,
  type ReservationVertical,
  type Tenant,
  type TenantRow,
} from '../types.js';

// ── Configuración y modo de negocio ────────────────────────────────────────
export const DEFAULT_RESERVATION_SETTINGS: Required<ReservationSettings> = {
  tipo_reserva: 'general',
  etiqueta: 'Reserva',
  dias: [1, 2, 3, 4, 5, 6],
  hora_inicio: '09:00',
  hora_fin: '20:00',
  duracion_min: 60,
  capacidad: 1,
  anticipacion_min_horas: 1,
  max_dias_adelante: 60,
  pide_personas: false,
  auto_confirmar: false,
  auto_recordatorio: true,
  servicios: [],
  zona_horaria: 'America/Lima',
  requiere_pago: false,
  monto_adelanto: 0,
  politica_pago: '',
  hora_checkin: '14:00',
  hora_checkout: '12:00',
  captura_historial_clinico: false,
  habitaciones_unidades: [],
  promociones: [],
};

export type OnboardingTipo = 'hotel' | 'medica' | 'reunion';

export interface OnboardingPreset {
  tipo_reserva: ReservationVertical;
  etiqueta: string;
  dias: number[];
  hora_inicio: string;
  hora_fin: string;
  duracion_min: number;
  capacidad: number;
  anticipacion_min_horas: number;
  max_dias_adelante: number;
  pide_personas: boolean;
  auto_confirmar: boolean;
  auto_recordatorio: boolean;
  servicios: string[];
  zona_horaria: string;
  requiere_pago: boolean;
  monto_adelanto: number;
  politica_pago: string;
  hora_checkin: string;
  hora_checkout: string;
  captura_historial_clinico: boolean;
  habitaciones_unidades: string[];
  promociones: HotelPromotion[];
}

export function getOnboardingPreset(tipo: OnboardingTipo, nombreNegocio: string): OnboardingPreset {
  const base = DEFAULT_RESERVATION_SETTINGS;

  if (tipo === 'hotel') {
    return {
      ...base,
      tipo_reserva: 'hotel_hospedaje',
      etiqueta: 'Reserva de habitación',
      dias: [0, 1, 2, 3, 4, 5, 6], // Hoteles: todos los días
      hora_inicio: '08:00',
      hora_fin: '22:00',
      duracion_min: 60,
      capacidad: 1,
      anticipacion_min_horas: 2,
      max_dias_adelante: 365,
      pide_personas: true,
      auto_confirmar: false,
      auto_recordatorio: true,
      servicios: ['Alojamiento', 'Desayuno incluido', 'Media pensión', 'Pensión completa'],
      zona_horaria: 'America/Lima',
      requiere_pago: true,
      monto_adelanto: 0,
      politica_pago: 'Para confirmar la reserva es indispensable abonar el adelanto (1 noche o 50%) y enviar el comprobante por WhatsApp.',
      hora_checkin: '14:00',
      hora_checkout: '11:00',
      captura_historial_clinico: false,
      habitaciones_unidades: ['Hab. 101', 'Hab. 102', 'Hab. 201', 'Hab. 202', 'Suite 301'],
      promociones: [
        { nombre: 'Estadía 3x2', descripcion: 'Paga 2 noches y quédate 3', precio: 0, noches: 3 },
        { nombre: 'Fin de semana largo', descripcion: 'Viernes a lunes con descuento', precio: 0, noches: 3 },
      ],
    };
  }

  if (tipo === 'medica') {
    return {
      ...base,
      tipo_reserva: 'clinica_medica',
      etiqueta: 'Cita médica',
      dias: [1, 2, 3, 4, 5], // Lunes a viernes
      hora_inicio: '08:00',
      hora_fin: '19:00',
      duracion_min: 30,
      capacidad: 1,
      anticipacion_min_horas: 2,
      max_dias_adelante: 90,
      pide_personas: false,
      auto_confirmar: false,
      auto_recordatorio: true,
      servicios: ['Consulta general', 'Control', 'Urgencia', 'Seguimiento'],
      zona_horaria: 'America/Lima',
      requiere_pago: false,
      monto_adelanto: 0,
      politica_pago: '',
      hora_checkin: '14:00',
      hora_checkout: '12:00',
      captura_historial_clinico: true,
      habitaciones_unidades: [],
      promociones: [],
    };
  }

  // tipo === 'reunion' (psicología, terapias, reuniones, sesiones, salón)
  return {
    ...base,
    tipo_reserva: 'salon_servicio',
    etiqueta: 'Sesión / Reserva',
    dias: [1, 2, 3, 4, 5, 6], // Lunes a sábado
    hora_inicio: '09:00',
    hora_fin: '20:00',
    duracion_min: 60,
    capacidad: 1,
    anticipacion_min_horas: 1,
    max_dias_adelante: 60,
    pide_personas: false,
    auto_confirmar: true,
    auto_recordatorio: true,
    servicios: ['Sesión individual', 'Sesión pareja', 'Terapia grupal', 'Evaluación inicial'],
    zona_horaria: 'America/Lima',
    requiere_pago: false,
    monto_adelanto: 0,
    politica_pago: '',
    hora_checkin: '14:00',
    hora_checkout: '12:00',
    captura_historial_clinico: true, // Psicología también necesita historial
    habitaciones_unidades: [],
    promociones: [],
  };
}

export function resolveReservationVertical(tenant: Tenant, raw?: Partial<ReservationSettings> | null): ReservationVertical {
  const explicit = raw?.tipo_reserva;
  if (
    explicit === 'clinica_medica' ||
    explicit === 'hotel_hospedaje' ||
    explicit === 'restaurante' ||
    explicit === 'salon_servicio' ||
    explicit === 'general'
  ) {
    return explicit;
  }
  const haystack = `${tenant.business_profile?.rubro ?? ''} ${tenant.name ?? ''} ${raw?.etiqueta ?? ''}`;
  if (/\b(hotel\w*|hostal\w*|hospedaj\w*|alojamient\w*|posada|resort|caba[ñn]a\w*|apart\s*hotel|motel)\b/i.test(haystack)) {
    return 'hotel_hospedaje';
  }
  if (/\b(cl[ií]nica\w*|consultori\w*|m[eé]dic\w*|odontol\w*|dental\w*|dentist\w*|salud|policl[ií]nic\w*|centro\s+m[eé]dico|fisioterap\w*|psicol\w*|pediatr\w*|ginecol\w*|oftalmol\w*|dermatol\w*|veterinari\w*)\b/i.test(haystack)) {
    return 'clinica_medica';
  }
  if (/\b(restauran\w*|cevich\w*|parrill\w*|chifa|poller[ií]a|cafeter[ií]a|gastronom\w*|bar|bistr[oó])\b/i.test(haystack)) {
    return 'restaurante';
  }
  if (/\b(sal[oó]n|barber\w*|spa|peluquer\w*|est[eé]tica|manicur\w*|masaje\w*)\b/i.test(haystack)) {
    return 'salon_servicio';
  }
  return 'general';
}

export function getBusinessMode(tenant: Tenant): BusinessMode {
  const m = tenant.business_profile?.modo_negocio;
  return m === 'reservas' || m === 'mixto' ? m : 'ventas';
}

export function allowsReservations(tenant: Tenant): boolean {
  return getBusinessMode(tenant) !== 'ventas';
}

export function allowsSales(tenant: Tenant): boolean {
  return getBusinessMode(tenant) !== 'reservas';
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getReservationSettings(tenant: Tenant): Required<ReservationSettings> {
  const s = tenant.business_profile?.reservas ?? {};
  const d = DEFAULT_RESERVATION_SETTINGS;
  const vertical = resolveReservationVertical(tenant, s);
  const dias = Array.isArray(s.dias) ? s.dias.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : d.dias;
  const defaultEtiqueta =
    vertical === 'hotel_hospedaje'
      ? 'Reserva de habitación'
      : vertical === 'clinica_medica'
        ? 'Cita'
        : vertical === 'restaurante'
          ? 'Reserva de mesa'
          : d.etiqueta;
  // En hoteles y hospedajes el pago/adelanto es obligatorio por regla de negocio
  const requierePago = vertical === 'hotel_hospedaje' ? true : Boolean(s.requiere_pago);
  const pidePersonas = typeof s.pide_personas === 'boolean' ? s.pide_personas : vertical === 'hotel_hospedaje' || vertical === 'restaurante';
  const capturaClinica =
    typeof s.captura_historial_clinico === 'boolean' ? s.captura_historial_clinico : vertical === 'clinica_medica';

  return {
    tipo_reserva: vertical,
    etiqueta: s.etiqueta?.trim() || defaultEtiqueta,
    dias: dias.length ? [...new Set(dias)].sort() : d.dias,
    hora_inicio: s.hora_inicio && TIME_RE.test(s.hora_inicio) ? s.hora_inicio : d.hora_inicio,
    hora_fin: s.hora_fin && TIME_RE.test(s.hora_fin) ? s.hora_fin : d.hora_fin,
    duracion_min: s.duracion_min && s.duracion_min >= 5 && s.duracion_min <= 1440 ? Math.round(s.duracion_min) : d.duracion_min,
    capacidad: s.capacidad && s.capacidad >= 1 ? Math.round(s.capacidad) : d.capacidad,
    anticipacion_min_horas:
      typeof s.anticipacion_min_horas === 'number' && s.anticipacion_min_horas >= 0 ? s.anticipacion_min_horas : d.anticipacion_min_horas,
    max_dias_adelante: s.max_dias_adelante && s.max_dias_adelante >= 1 ? Math.round(s.max_dias_adelante) : d.max_dias_adelante,
    pide_personas: pidePersonas,
    auto_confirmar: requierePago ? false : Boolean(s.auto_confirmar),
    auto_recordatorio: s.auto_recordatorio !== false,
    servicios: Array.isArray(s.servicios) ? s.servicios.map((x) => String(x).trim()).filter(Boolean).slice(0, 30) : [],
    zona_horaria: s.zona_horaria?.trim() || d.zona_horaria,
    requiere_pago: requierePago,
    monto_adelanto: typeof s.monto_adelanto === 'number' && s.monto_adelanto >= 0 ? s.monto_adelanto : 0,
    politica_pago:
      s.politica_pago?.trim() ||
      (vertical === 'hotel_hospedaje'
        ? 'Para confirmar la reserva de habitación es indispensable abonar el pago o adelanto y enviar el comprobante.'
        : ''),
    hora_checkin: s.hora_checkin && TIME_RE.test(s.hora_checkin) ? s.hora_checkin : d.hora_checkin,
    hora_checkout: s.hora_checkout && TIME_RE.test(s.hora_checkout) ? s.hora_checkout : d.hora_checkout,
    captura_historial_clinico: capturaClinica,
    habitaciones_unidades: Array.isArray(s.habitaciones_unidades)
      ? s.habitaciones_unidades.map((x) => String(x).trim()).filter(Boolean).slice(0, 100)
      : [],
    promociones: Array.isArray(s.promociones)
      ? s.promociones
          .filter((p) => p && typeof p.nombre === 'string' && p.nombre.trim())
          .slice(0, 30)
          .map((p): HotelPromotion => ({
            nombre: p.nombre.trim(),
            descripcion: p.descripcion?.trim() || undefined,
            precio: Number(p.precio) > 0 ? Number(p.precio) : 0,
            noches: p.noches && Number(p.noches) >= 1 ? Math.round(Number(p.noches)) : undefined,
          }))
      : [],
  };
}

// ── Utilidades de fecha/hora (zona horaria del negocio) ────────────────────
const WEEKDAY_SHORT: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export const DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function nowInZone(tz: string, at: Date = new Date()): { date: string; time: string; weekday: number; minutes: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      weekday: 'short',
    }).formatToParts(at);
  } catch {
    return nowInZone('America/Lima', at);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const time = `${hour}:${get('minute')}`;
  return { date, time, weekday: WEEKDAY_SHORT[get('weekday')] ?? weekdayOf(date), minutes: toMinutes(time) };
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

export function diffDays(a: string, b: string): number {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}

/** "sábado 05/12" */
export function formatFechaHumana(date: string): string {
  const [, m, d] = date.split('-');
  return `${DIAS_ES[weekdayOf(date)]} ${d}/${m}`;
}

/** "8:00 pm" */
export function formatHoraHumana(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function describeSchedule(s: Required<ReservationSettings>): string {
  const dias = s.dias.map((d) => DIAS_ES[d]).join(', ');
  return `${dias} de ${formatHoraHumana(s.hora_inicio)} a ${formatHoraHumana(s.hora_fin)}`;
}

// ── Disponibilidad ─────────────────────────────────────────────────────────
const ACTIVE_STATUSES = ['PENDIENTE', 'CONFIRMADA'];

export type SlotCheckReason = 'FORMATO' | 'PASADO' | 'ANTICIPACION' | 'MUY_LEJOS' | 'DIA_CERRADO' | 'FUERA_HORARIO' | 'LLENO' | 'SIN_HABITACION';

export interface SlotCheck {
  ok: boolean;
  reason?: SlotCheckReason;
  message?: string;
  habitacion_sugerida?: string;
}

function activeReservationsOn(tenantId: string, fecha: string, excludeId?: string): { hora: string; duracion_min: number; habitacion_unidad?: string }[] {
  return getDb()
    .prepare(
      `SELECT hora, duracion_min, habitacion_unidad FROM reservations
       WHERE tenant_id = ? AND fecha = ? AND status IN ('PENDIENTE','CONFIRMADA') ${excludeId ? 'AND id != ?' : ''}`,
    )
    .all(...(excludeId ? [tenantId, fecha, excludeId] : [tenantId, fecha])) as { hora: string; duracion_min: number; habitacion_unidad?: string }[];
}

/** Verifica disponibilidad de habitaciones/unidades para hoteles (multi-noche con check-in/out) */
function checkHotelRoomAvailability(
  tenant: Tenant,
  fechaEntrada: string,
  hora: string,
  noches: number,
  excludeId?: string,
): { ok: boolean; habitacion?: string; reason?: SlotCheckReason; message?: string } {
  const s = getReservationSettings(tenant);
  const unidades = s.habitaciones_unidades.length > 0 ? s.habitaciones_unidades : (s.capacidad > 1 ? Array.from({ length: s.capacidad }, (_, i) => `Unidad ${i + 1}`) : ['Habitación única']);

  // Para hoteles, la habitación está ocupada desde check-in hasta check-out (todo el día)
  // Verificamos cada noche de la estadía
  for (let d = 0; d < noches; d++) {
    const nightDate = addDays(fechaEntrada, d);
    const existing = activeReservationsOn(tenant.id, nightDate, excludeId);
    const occupiedUnits = new Set(existing.map((r) => r.habitacion_unidad).filter(Boolean));
    const freeUnit = unidades.find((u) => !occupiedUnits.has(u));
    if (!freeUnit) {
      return {
        ok: false,
        reason: 'SIN_HABITACION',
        message: `No hay habitaciones libres para la noche del ${formatFechaHumana(nightDate)}.`,
      };
    }
  }
  // Retornamos la primera unidad libre para toda la estadía
  const firstNightExisting = activeReservationsOn(tenant.id, fechaEntrada, excludeId);
  const firstNightOccupied = new Set(firstNightExisting.map((r) => r.habitacion_unidad).filter(Boolean));
  const suggestedUnit = unidades.find((u) => !firstNightOccupied.has(u));
  return { ok: true, habitacion: suggestedUnit };
}

function activeReservationsOnSimple(tenantId: string, fecha: string, excludeId?: string): { hora: string; duracion_min: number }[] {
  return getDb()
    .prepare(
      `SELECT hora, duracion_min FROM reservations
       WHERE tenant_id = ? AND fecha = ? AND status IN ('PENDIENTE','CONFIRMADA') ${excludeId ? 'AND id != ?' : ''}`,
    )
    .all(...(excludeId ? [tenantId, fecha, excludeId] : [tenantId, fecha])) as { hora: string; duracion_min: number }[];
}

function overlapCount(existing: { hora: string; duracion_min: number }[], start: number, dur: number): number {
  return existing.filter((r) => {
    const s = toMinutes(r.hora);
    return s < start + dur && start < s + r.duracion_min;
  }).length;
}

export function checkSlot(
  tenant: Tenant,
  fecha: string,
  hora: string,
  opts: { excludeId?: string; at?: Date; noches?: number } = {},
): SlotCheck {
  if (!DATE_RE.test(fecha) || !TIME_RE.test(hora)) {
    return { ok: false, reason: 'FORMATO', message: 'Fecha u hora con formato inválido.' };
  }
  const s = getReservationSettings(tenant);
  const now = nowInZone(s.zona_horaria, opts.at);
  const daysAhead = diffDays(now.date, fecha);
  if (daysAhead < 0) return { ok: false, reason: 'PASADO', message: 'Esa fecha ya pasó.' };
  if (daysAhead > s.max_dias_adelante) {
    return { ok: false, reason: 'MUY_LEJOS', message: `Solo aceptamos reservas hasta ${s.max_dias_adelante} días de anticipación.` };
  }
  if (!s.dias.includes(weekdayOf(fecha))) {
    return { ok: false, reason: 'DIA_CERRADO', message: `No atendemos los ${DIAS_ES[weekdayOf(fecha)]}.` };
  }
  const start = toMinutes(hora);
  if (start < toMinutes(s.hora_inicio) || start + s.duracion_min > toMinutes(s.hora_fin)) {
    return { ok: false, reason: 'FUERA_HORARIO', message: `Nuestro horario de reservas es ${describeSchedule(s)}.` };
  }
  if (daysAhead === 0) {
    if (start <= now.minutes) return { ok: false, reason: 'PASADO', message: 'Esa hora ya pasó.' };
    if (start < now.minutes + s.anticipacion_min_horas * 60) {
      return {
        ok: false,
        reason: 'ANTICIPACION',
        message: `Necesitamos al menos ${s.anticipacion_min_horas} hora(s) de anticipación.`,
      };
    }
  }

  // Para hoteles con multi-noche, usar verificación por habitación/unidad
  const noches = opts.noches && opts.noches > 1 ? opts.noches : 1;
  if (s.tipo_reserva === 'hotel_hospedaje' && noches > 1) {
    const roomCheck = checkHotelRoomAvailability(tenant, fecha, hora, noches, opts.excludeId);
    if (!roomCheck.ok) return { ok: false, reason: roomCheck.reason, message: roomCheck.message };
    return { ok: true, habitacion_sugerida: roomCheck.habitacion };
  }

  // Verificación estándar por capacidad/horario (clínicas, restaurantes, general)
  const taken = overlapCount(activeReservationsOnSimple(tenant.id, fecha, opts.excludeId), start, s.duracion_min);
  if (taken >= s.capacidad) return { ok: false, reason: 'LLENO', message: 'Ese horario ya está completo.' };
  return { ok: true };
}

/** Horarios libres de un día (en la grilla definida por hora_inicio + duración). */
export function listAvailableSlots(tenant: Tenant, fecha: string, opts: { at?: Date; limit?: number } = {}): string[] {
  const s = getReservationSettings(tenant);
  const out: string[] = [];
  for (let m = toMinutes(s.hora_inicio); m + s.duracion_min <= toMinutes(s.hora_fin); m += s.duracion_min) {
    const hora = fromMinutes(m);
    if (checkSlot(tenant, fecha, hora, { at: opts.at }).ok) out.push(hora);
    if (opts.limit && out.length >= opts.limit) break;
  }
  return out;
}

/** Próximos días con disponibilidad (para sugerir alternativas). */
export function nextAvailableDays(tenant: Tenant, fromDate: string, maxDays = 3, opts: { at?: Date } = {}): { fecha: string; slots: string[] }[] {
  const s = getReservationSettings(tenant);
  const out: { fecha: string; slots: string[] }[] = [];
  for (let i = 0; i <= s.max_dias_adelante && out.length < maxDays; i++) {
    const fecha = addDays(fromDate, i);
    const slots = listAvailableSlots(tenant, fecha, { at: opts.at, limit: 6 });
    if (slots.length) out.push({ fecha, slots });
  }
  return out;
}

export interface DayAvailabilitySummary {
  fecha: string;
  slots: string[];
  freeCount: number;
}

/**
 * Encuentra la fecha más próxima disponible y la fecha más libre (con mayor cantidad de horarios)
 * dentro de los próximos `lookaheadDays` días hábiles.
 */
export function findBestAvailableDates(
  tenant: Tenant,
  fromDate?: string,
  lookaheadDays = 10,
  opts: { at?: Date } = {},
): { earliest: DayAvailabilitySummary | null; mostOpen: DayAvailabilitySummary | null; upcoming: DayAvailabilitySummary[] } {
  const s = getReservationSettings(tenant);
  const start = fromDate ?? nowInZone(s.zona_horaria, opts.at).date;
  const maxCheck = Math.min(s.max_dias_adelante, Math.max(3, lookaheadDays));
  const upcoming: DayAvailabilitySummary[] = [];

  for (let i = 0; i <= maxCheck; i++) {
    const fecha = addDays(start, i);
    const slots = listAvailableSlots(tenant, fecha, { at: opts.at });
    if (slots.length > 0) {
      upcoming.push({ fecha, slots, freeCount: slots.length });
    }
  }
  if (upcoming.length === 0) {
    return { earliest: null, mostOpen: null, upcoming: [] };
  }
  const earliest = upcoming[0];
  let mostOpen = upcoming[0];
  for (const day of upcoming) {
    if (day.freeCount > mostOpen.freeCount) mostOpen = day;
  }
  return { earliest, mostOpen, upcoming };
}

// ── CRUD ───────────────────────────────────────────────────────────────────
function nextCodigo(tenantId: string): string {
  const row = getDb()
    .prepare(`SELECT MAX(CAST(SUBSTR(codigo, 5) AS INTEGER)) as n FROM reservations WHERE tenant_id = ? AND codigo LIKE 'RES-%'`)
    .get(tenantId) as { n: number | null };
  return `RES-${String((row?.n ?? 0) + 1).padStart(4, '0')}`;
}

function nextTicketNumero(tenantId: string): string {
  const year = new Date().getFullYear();
  const prefix = `TKT-${year}-`;
  const row = getDb()
    .prepare(`SELECT COUNT(*) as c FROM reservations WHERE tenant_id = ? AND ticket_numero LIKE ?`)
    .get(tenantId, `${prefix}%`) as { c: number };
  return `${prefix}${String(Number(row?.c ?? 0) + 1).padStart(4, '0')}`;
}

export interface CreateReservationInput {
  fecha: string;
  hora: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_dni?: string | null;
  customer_address?: string | null;
  servicio?: string | null;
  promocion?: string | null;
  habitacion_unidad?: string | null;
  tipo_promocion?: string | null;
  personas?: number | null;
  noches?: number | null;
  fecha_salida?: string | null;
  payment_status?: ReservationPaymentStatus;
  payment_amount?: number | null;
  payment_ref?: string | null;
  motivo_consulta?: string | null;
  notas?: string | null;
  duracion_min?: number | null;
  conversation_id?: string | null;
  customer_id?: string | null;
  source: 'whatsapp' | 'panel';
  status?: ReservationRow['status'];
  generate_ticket?: boolean;
  /** Solo panel: ignora reglas de horario/capacidad (el negocio decide). */
  force?: boolean;
  at?: Date;
}

export interface CreateReservationResult {
  ok: boolean;
  reservation?: ReservationRow;
  reason?: SlotCheckReason;
  message?: string;
}

export function estimateReservationAmount(
  tenant: Tenant,
  settings: Required<ReservationSettings>,
  servicio?: string | null,
  noches = 1,
  tipoPromocion?: string | null,
): number | null {
  const nights = Math.max(1, Math.round(noches || 1));
  const multiplier = settings.tipo_reserva === 'hotel_hospedaje' ? nights : 1;

  const promoKey = (tipoPromocion || servicio || '').trim().toLowerCase();
  if (promoKey && settings.promociones.length > 0) {
    const matchedPromo = settings.promociones.find((p) => {
      const pn = p.nombre.toLowerCase();
      return promoKey === pn || promoKey.includes(pn) || pn.includes(promoKey);
    });
    if (matchedPromo && matchedPromo.precio > 0) {
      const promoNights = Math.max(1, matchedPromo.noches ?? 1);
      const total = nights <= promoNights ? matchedPromo.precio : (matchedPromo.precio / promoNights) * nights;
      return Number(total.toFixed(2));
    }
  }

  if (servicio) {
    const inlinePrice = servicio.match(/(?:s\/\.?|usd|\$)\s*(\d+(?:[.,]\d{1,2})?)/i);
    if (inlinePrice) {
      const n = Number(inlinePrice[1].replace(',', '.'));
      if (Number.isFinite(n) && n > 0) return Number((n * multiplier).toFixed(2));
    }
    const hits = searchCatalog(tenant.id, servicio, { limit: 3 });
    if (hits.length > 0) {
      const pub = toPublicItem(tenant.id, hits[0]);
      const firstPrice = Object.values(pub.precios)[0];
      if (typeof firstPrice === 'number' && firstPrice > 0) {
        return Number((firstPrice * multiplier).toFixed(2));
      }
    }
  }
  if (settings.monto_adelanto > 0) {
    return Number((settings.monto_adelanto * multiplier).toFixed(2));
  }
  return null;
}

export function createReservation(tenant: Tenant, input: CreateReservationInput): CreateReservationResult {
  if (!DATE_RE.test(input.fecha) || !TIME_RE.test(input.hora)) {
    return { ok: false, reason: 'FORMATO', message: 'Fecha (AAAA-MM-DD) u hora (HH:MM) inválida.' };
  }
  const s = getReservationSettings(tenant);
  const noches = input.noches && input.noches >= 1 ? Math.min(90, Math.round(input.noches)) : 1;
  const fechaSalida =
    input.fecha_salida && DATE_RE.test(input.fecha_salida)
      ? input.fecha_salida
      : s.tipo_reserva === 'hotel_hospedaje' || noches > 1
        ? addDays(input.fecha, noches)
        : null;

  if (!input.force) {
    // Para hoteles, pasar noches a checkSlot para verificación multi-noche
    const check = checkSlot(tenant, input.fecha, input.hora, { at: input.at, noches });
    if (!check.ok) return { ok: false, reason: check.reason, message: check.message };
  }

  const db = getDb();
  const now = new Date().toISOString();
  const id = randomId('res');

  const paymentStatus: ReservationPaymentStatus =
    input.payment_status ?? (s.requiere_pago ? (input.source === 'panel' && input.status === 'CONFIRMADA' ? 'PAGADO' : 'PENDIENTE_PAGO') : 'NO_REQUIERE');
  const promoLabel = input.tipo_promocion?.trim() || input.promocion?.trim() || null;
  const paymentAmount =
    input.payment_amount !== undefined
      ? input.payment_amount
      : s.requiere_pago
        ? estimateReservationAmount(tenant, s, input.servicio, noches, promoLabel)
        : null;
  const status: ReservationRow['status'] =
    s.requiere_pago && paymentStatus !== 'PAGADO' && input.source === 'whatsapp'
      ? 'PENDIENTE'
      : input.status ?? (input.source === 'panel' || s.auto_confirmar ? 'CONFIRMADA' : 'PENDIENTE');
  const ticketNumero = s.tipo_reserva === 'hotel_hospedaje' || input.generate_ticket ? nextTicketNumero(tenant.id) : null;

  // Determinar habitación/unidad sugerida para hoteles
  let habitacionAsignada = input.habitacion_unidad?.trim() || null;
  if (s.tipo_reserva === 'hotel_hospedaje' && !habitacionAsignada) {
    const check = checkSlot(tenant, input.fecha, input.hora, { at: input.at, noches });
    habitacionAsignada = check.habitacion_sugerida || null;
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const codigo = nextCodigo(tenant.id);
    try {
      // Usar transacción para evitar race conditions
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO reservations (id, tenant_id, conversation_id, customer_id, codigo, customer_name, customer_phone, customer_dni, customer_address, servicio,
             promocion, ticket_numero, habitacion_unidad, tipo_promocion, fecha, hora, duracion_min, personas, noches, fecha_salida, payment_status, payment_amount, payment_ref, motivo_consulta, notas, status, source, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          id,
          tenant.id,
          input.conversation_id ?? null,
          input.customer_id ?? null,
          codigo,
          input.customer_name?.trim() || null,
          input.customer_phone?.trim() || null,
          input.customer_dni?.trim() || null,
          input.customer_address?.trim() || null,
          input.servicio?.trim() || null,
          promoLabel,
          ticketNumero,
          habitacionAsignada,
          promoLabel,
          input.fecha,
          input.hora,
          input.duracion_min && input.duracion_min > 0 ? Math.round(input.duracion_min) : s.duracion_min,
          input.personas && input.personas > 0 ? Math.min(999, Math.round(input.personas)) : 1,
          noches,
          fechaSalida,
          paymentStatus,
          paymentAmount,
          input.payment_ref?.trim() || null,
          input.motivo_consulta?.trim() || null,
          input.notas?.trim() || null,
          status,
          input.source,
          now,
          now,
        );
      });
      tx();
      logger.info({ tenantId: tenant.id, codigo, fecha: input.fecha, hora: input.hora, noches, paymentStatus, habitacion: habitacionAsignada }, 'Reserva creada');
      return { ok: true, reservation: getReservation(tenant.id, id)! };
    } catch (err) {
      if (!/UNIQUE/i.test((err as Error).message)) throw err;
    }
  }
  return { ok: false, message: 'No se pudo generar el código de reserva, intenta nuevamente.' };
}

export function getReservation(tenantId: string, id: string): ReservationRow | null {
  return (getDb().prepare('SELECT * FROM reservations WHERE tenant_id = ? AND id = ?').get(tenantId, id) as ReservationRow | undefined) ?? null;
}

export function getReservationByCodigo(tenantId: string, codigo: string): ReservationRow | null {
  return (
    (getDb().prepare('SELECT * FROM reservations WHERE tenant_id = ? AND codigo = ?').get(tenantId, codigo.toUpperCase()) as
      | ReservationRow
      | undefined) ?? null
  );
}

export function listReservations(
  tenantId: string,
  filters: { from?: string; to?: string; status?: string; limit?: number } = {},
): ReservationRow[] {
  const where = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (filters.from && DATE_RE.test(filters.from)) {
    where.push('fecha >= ?');
    params.push(filters.from);
  }
  if (filters.to && DATE_RE.test(filters.to)) {
    where.push('fecha <= ?');
    params.push(filters.to);
  }
  if (filters.status) {
    where.push('status = ?');
    params.push(filters.status);
  }
  params.push(Math.min(1000, filters.limit ?? 500));
  return getDb()
    .prepare(`SELECT * FROM reservations WHERE ${where.join(' AND ')} ORDER BY fecha ASC, hora ASC LIMIT ?`)
    .all(...params) as ReservationRow[];
}

export function upcomingReservationsForCustomer(tenant: Tenant, customerId: string): ReservationRow[] {
  const today = nowInZone(getReservationSettings(tenant).zona_horaria).date;
  return getDb()
    .prepare(
      `SELECT * FROM reservations WHERE tenant_id = ? AND customer_id = ? AND fecha >= ?
       AND status IN ('PENDIENTE','CONFIRMADA') ORDER BY fecha ASC, hora ASC LIMIT 10`,
    )
    .all(tenant.id, customerId, today) as ReservationRow[];
}

export interface UpdateReservationPatch {
  status?: ReservationRow['status'];
  fecha?: string;
  hora?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  servicio?: string | null;
  promocion?: string | null;
  personas?: number | null;
  noches?: number | null;
  fecha_salida?: string | null;
  payment_status?: ReservationPaymentStatus;
  payment_amount?: number | null;
  payment_ref?: string | null;
  motivo_consulta?: string | null;
  notas?: string | null;
  force?: boolean;
}

export function updateReservation(
  tenant: Tenant,
  id: string,
  patch: UpdateReservationPatch,
): { ok: boolean; reservation?: ReservationRow; reason?: SlotCheckReason | 'NO_ENCONTRADA'; message?: string } {
  const current = getReservation(tenant.id, id);
  if (!current) return { ok: false, reason: 'NO_ENCONTRADA', message: 'Reserva no encontrada' };
  const fecha = patch.fecha ?? current.fecha;
  const hora = patch.hora ?? current.hora;
  const rescheduled = fecha !== current.fecha || hora !== current.hora;
  const nextStatus = patch.status ?? current.status;
  if (rescheduled && ACTIVE_STATUSES.includes(nextStatus) && !patch.force) {
    const check = checkSlot(tenant, fecha, hora, { excludeId: id });
    if (!check.ok) return { ok: false, reason: check.reason, message: check.message };
  }
  const noches = patch.noches !== undefined && patch.noches !== null ? Math.max(1, Math.round(patch.noches)) : current.noches ?? 1;
  const fechaSalida =
    patch.fecha_salida !== undefined
      ? patch.fecha_salida
      : patch.fecha !== undefined || patch.noches !== undefined
        ? noches > 1 || getReservationSettings(tenant).tipo_reserva === 'hotel_hospedaje'
          ? addDays(fecha, noches)
          : current.fecha_salida
        : current.fecha_salida;
  getDb()
    .prepare(
      `UPDATE reservations SET status = ?, fecha = ?, hora = ?, customer_name = ?, customer_phone = ?, servicio = ?,
         promocion = ?, personas = ?, noches = ?, fecha_salida = ?, payment_status = ?, payment_amount = ?, payment_ref = ?,
         motivo_consulta = ?, notas = ?, updated_at = ? WHERE tenant_id = ? AND id = ?`,
    )
    .run(
      nextStatus,
      fecha,
      hora,
      patch.customer_name !== undefined ? patch.customer_name : current.customer_name,
      patch.customer_phone !== undefined ? patch.customer_phone : current.customer_phone,
      patch.servicio !== undefined ? patch.servicio : current.servicio,
      patch.promocion !== undefined ? patch.promocion : current.promocion ?? null,
      patch.personas !== undefined && patch.personas !== null ? Math.max(1, Math.round(patch.personas)) : current.personas,
      noches,
      fechaSalida,
      patch.payment_status ?? current.payment_status ?? 'NO_REQUIERE',
      patch.payment_amount !== undefined ? patch.payment_amount : current.payment_amount ?? null,
      patch.payment_ref !== undefined ? patch.payment_ref : current.payment_ref ?? null,
      patch.motivo_consulta !== undefined ? patch.motivo_consulta : current.motivo_consulta ?? null,
      patch.notas !== undefined ? patch.notas : current.notas,
      new Date().toISOString(),
      tenant.id,
      id,
    );
  return { ok: true, reservation: getReservation(tenant.id, id)! };
}

export function findPendingPaymentReservationForCustomer(tenantId: string, customerId: string): ReservationRow | null {
  return (
    (getDb()
      .prepare(
        `SELECT * FROM reservations
         WHERE tenant_id = ? AND customer_id = ? AND status != 'CANCELADA'
           AND payment_status IN ('PENDIENTE_PAGO', 'COMPROBANTE_RECIBIDO')
         ORDER BY CASE WHEN payment_status = 'PENDIENTE_PAGO' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 1`,
      )
      .get(tenantId, customerId) as ReservationRow | undefined) ?? null
  );
}

export function registerReservationPaymentProof(
  tenant: Tenant,
  reservationId: string,
  paymentRef?: string | null,
): ReservationRow | null {
  const current = getReservation(tenant.id, reservationId);
  if (!current) return null;
  const now = new Date().toISOString();
  const nextRef = paymentRef?.trim() || current.payment_ref || 'Comprobante recibido';
  getDb()
    .prepare(
      `UPDATE reservations SET payment_status = 'COMPROBANTE_RECIBIDO', payment_ref = ?, updated_at = ?
       WHERE tenant_id = ? AND id = ?`,
    )
    .run(nextRef, now, tenant.id, reservationId);
  return getReservation(tenant.id, reservationId);
}

/** Genera/actualiza el Ticket PDF oficial de la reserva y devuelve su ruta local. */
export async function renderReservationTicketPdf(tenant: Tenant, reservationId: string): Promise<string | null> {
  const reservation = getReservation(tenant.id, reservationId);
  if (!reservation) return null;
  const settings = getReservationSettings(tenant);
  const generator = await getPdfGenerator();
  const html = await renderReservationTicketHtml({ tenant, reservation, settings });
  const dir = path.join(config.paths.tickets, tenant.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${reservation.codigo}.pdf`);
  fs.writeFileSync(file, await generator.render(html, { filenameBase: reservation.codigo }));
  getDb()
    .prepare('UPDATE reservations SET ticket_pdf_path = ?, updated_at = ? WHERE tenant_id = ? AND id = ?')
    .run(file, new Date().toISOString(), tenant.id, reservation.id);
  return file;
}

/** Adjunta un archivo de voucher (imagen o PDF) a una reserva y marca COMPROBANTE_RECIBIDO si estaba pendiente. */
export function attachReservationVoucher(
  tenant: Tenant,
  reservationId: string,
  buffer: Buffer,
  ext = '.jpg',
  paymentRef?: string | null,
): ReservationRow | null {
  const current = getReservation(tenant.id, reservationId);
  if (!current) return null;
  const safeExt = /\.(png|jpe?g|webp|pdf)$/i.test(ext) ? ext.toLowerCase() : '.jpg';
  const dir = path.join(config.paths.vouchers, tenant.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${current.codigo}-${Date.now()}${safeExt}`);
  fs.writeFileSync(file, buffer);
  const nextStatus: ReservationPaymentStatus =
    current.payment_status === 'PAGADO' ? 'PAGADO' : 'COMPROBANTE_RECIBIDO';
  const nextRef = paymentRef?.trim() || current.payment_ref || 'Voucher adjunto';
  getDb()
    .prepare(
      `UPDATE reservations SET voucher_path = ?, payment_status = ?, payment_ref = ?, updated_at = ?
       WHERE tenant_id = ? AND id = ?`,
    )
    .run(file, nextStatus, nextRef, new Date().toISOString(), tenant.id, reservationId);
  return getReservation(tenant.id, reservationId);
}

export async function confirmReservationPayment(
  tenant: Tenant,
  reservationId: string,
  opts: { amount?: number; paymentRef?: string; notifyCustomer?: boolean } = {},
): Promise<{ ok: boolean; reservation?: ReservationRow; whatsappSent: boolean; message?: string }> {
  const current = getReservation(tenant.id, reservationId);
  if (!current) return { ok: false, whatsappSent: false, message: 'Reserva no encontrada' };
  const now = new Date().toISOString();
  const amount = opts.amount !== undefined && opts.amount >= 0 ? opts.amount : current.payment_amount;
  const ref = opts.paymentRef?.trim() || current.payment_ref || 'Pago validado';

  getDb()
    .prepare(
      `UPDATE reservations
       SET payment_status = 'PAGADO', status = 'CONFIRMADA', payment_amount = ?, payment_ref = ?, updated_at = ?
       WHERE tenant_id = ? AND id = ?`,
    )
    .run(amount ?? null, ref, now, tenant.id, reservationId);

  const updated = getReservation(tenant.id, reservationId)!;
  const settings = getReservationSettings(tenant);
  const symbol = tenant.currency_symbol || 'S/';
  const msg =
    `Pago confirmado en ${tenant.name}. Tu ${settings.etiqueta.toLowerCase()} *${updated.codigo}* quedó *CONFIRMADA*:\n` +
    `• Fecha: ${formatFechaHumana(updated.fecha)} a las ${formatHoraHumana(updated.hora)}\n` +
    (updated.noches > 1 && updated.fecha_salida ? `• Estadía: ${updated.noches} noches (Salida: ${formatFechaHumana(updated.fecha_salida)})\n` : '') +
    (updated.servicio ? `• Servicio: ${updated.servicio}\n` : '') +
    (updated.payment_amount ? `• Monto validado: ${symbol} ${updated.payment_amount.toFixed(2)}\n` : '') +
    `¡Te esperamos!`;

  let ticketPdfPath: string | null = null;
  try {
    ticketPdfPath = await renderReservationTicketPdf(tenant, reservationId);
  } catch (err) {
    logger.warn({ err, reservationId }, 'No se pudo regenerar ticket PDF tras confirmar pago');
  }

  let whatsappSent = false;
  const digits = (updated.customer_phone ?? '').replace(/[^\d]/g, '');
  if (opts.notifyCustomer !== false && tenant.openwa_session_id && digits.length >= 7) {
    const conv = updated.conversation_id
      ? (getDb().prepare('SELECT chat_id, customer_id FROM conversations WHERE id = ?').get(updated.conversation_id) as
          | { chat_id: string; customer_id: string }
          | undefined)
      : undefined;
    const cust = updated.customer_id
      ? (getDb().prepare('SELECT phone, wa_id FROM customers WHERE id = ?').get(updated.customer_id) as
          | { phone?: string | null; wa_id?: string | null }
          | undefined)
      : undefined;
    const chatTarget = conv?.chat_id || `${digits}@c.us`;
    const sendRes = ticketPdfPath
      ? await sendFileWithFallback(tenant.openwa_session_id, chatTarget, ticketPdfPath, msg, cust ?? { phone: digits, wa_id: digits })
      : await sendTextWithFallback(tenant.openwa_session_id, chatTarget, msg, cust ?? { phone: digits, wa_id: digits });
    whatsappSent = sendRes.ok;
    if (updated.conversation_id && sendRes.ok) {
      getDb()
        .prepare('INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(randomId('msg'), tenant.id, updated.conversation_id, 'out', 'text', msg, JSON.stringify({ reservationPaymentConfirmed: updated.codigo }), now);
    }
  }

  return { ok: true, reservation: getReservation(tenant.id, reservationId)!, whatsappSent };
}

export function reservationStats(tenant: Tenant): { hoy: number; proximas: number; pendientes: number } {
  const today = nowInZone(getReservationSettings(tenant).zona_horaria).date;
  const db = getDb();
  const one = (sql: string, ...p: unknown[]) => Number((db.prepare(sql).get(...p) as { c: number }).c);
  return {
    hoy: one(`SELECT COUNT(*) c FROM reservations WHERE tenant_id = ? AND fecha = ? AND status IN ('PENDIENTE','CONFIRMADA')`, tenant.id, today),
    proximas: one(`SELECT COUNT(*) c FROM reservations WHERE tenant_id = ? AND fecha >= ? AND status IN ('PENDIENTE','CONFIRMADA')`, tenant.id, today),
    pendientes: one(`SELECT COUNT(*) c FROM reservations WHERE tenant_id = ? AND fecha >= ? AND status = 'PENDIENTE'`, tenant.id, today),
  };
}

// ── Extracción de fecha / hora / personas desde texto libre (sin IA) ───────
const MESES: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
const DIAS_PARSE: Record<string, number> = {
  domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
};

export interface ParsedReservation {
  fecha?: string;
  fechaSalida?: string;
  hora?: string;
  personas?: number;
  noches?: number;
  codigo?: string;
  promocion?: string;
  motivoConsulta?: string;
  alergias?: string;
}

function normalizeText(t: string): string {
  return t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function buildDate(today: string, day: number, month: number, year?: number): string | undefined {
  const [ty] = today.split('-').map(Number);
  let y = year ? (year < 100 ? 2000 + year : year) : ty;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  let candidate = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  // Valida día real del mes
  if (addDays(candidate, 0) !== candidate) return undefined;
  if (!year && diffDays(today, candidate) < 0) {
    y += 1;
    candidate = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return candidate;
}

export function parseReservationText(text: string, today: string): ParsedReservation {
  const t = normalizeText(text);
  const out: ParsedReservation = {};

  const code = text.match(/\bRES-\d{3,6}\b/i);
  if (code) out.codigo = code[0].toUpperCase();

  // ── Noches y rango de fechas (Hoteles) ──
  const nightsMatch =
    t.match(/\b(?:por\s+)?(\d{1,2})\s*noches?\b/) ??
    t.match(/\b(?:por\s+)?(una|un|dos|tres|cuatro|cinco|seis|siete)\s*noches?\b/);
  if (nightsMatch) {
    const wordMap: Record<string, number> = { una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7 };
    const nVal = /^\d+$/.test(nightsMatch[1]) ? Number(nightsMatch[1]) : wordMap[nightsMatch[1]] ?? 1;
    if (nVal >= 1 && nVal <= 60) out.noches = nVal;
  }

  const rangeMatch = t.match(/\bdel\s+(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{2,4}))?\s+al\s+(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{2,4}))?\b/);
  if (rangeMatch) {
    const startD = buildDate(today, Number(rangeMatch[1]), Number(rangeMatch[2]), rangeMatch[3] ? Number(rangeMatch[3]) : undefined);
    const endD = buildDate(today, Number(rangeMatch[4]), Number(rangeMatch[5]), rangeMatch[6] ? Number(rangeMatch[6]) : undefined);
    if (startD && endD) {
      const span = diffDays(startD, endD);
      if (span >= 1 && span <= 60) {
        out.fecha = startD;
        out.fechaSalida = endD;
        out.noches = out.noches ?? span;
      }
    }
  }

  // ── Promoción / paquete / tarifa (Hoteles y servicios) ──
  const promoMatch = text.match(/\b(?:promoci[oó]n|promo|paquete|tarifa|plan)\s*[:\-]?\s*([^\n.;,]{3,60})/i);
  if (promoMatch) {
    out.promocion = promoMatch[1].trim().slice(0, 80);
  }

  // ── Motivo de consulta / alergias (Clínicas y consultorios) ──
  const motivoMatch = text.match(
    /\b(?:motivo(?:\s+de\s+consulta)?|s[ií]ntomas?|molestia|dolor\s+de|me\s+duele(?:\s+(?:el|la|los|las))?|vengo\s+por|consulta\s+por)\s*[:\-]?\s*([^\n.;]{3,90})/i,
  );
  if (motivoMatch) {
    const rawMotivo = motivoMatch[0].replace(/^(?:motivo(?:\s+de\s+consulta)?|vengo\s+por|consulta\s+por)\s*[:\-]?\s*/i, '').trim();
    if (rawMotivo.length >= 3) out.motivoConsulta = rawMotivo.slice(0, 120);
  }
  if (/\b(sin\s+alergias|no\s+tengo\s+alergias|ninguna\s+alergia)\b/i.test(t)) {
    out.alergias = 'Ninguna reportada';
  } else {
    const allergyMatch = text.match(/\b(?:al[eé]rgi(?:co|ca|a|as)\s*(?:a|al)?)\s*[:\-]?\s*([^\n.;]{2,70})/i);
    if (allergyMatch) {
      const cleanAllergy = allergyMatch[1].replace(/\b(y|con|para)\s*$/i, '').trim();
      if (cleanAllergy.length >= 2) out.alergias = cleanAllergy.slice(0, 90);
    }
  }

  // ── Fecha ──
  let rest = t;
  if (/\bpasado\s+manana\b/.test(t)) {
    out.fecha = addDays(today, 2);
    rest = rest.replace(/\bpasado\s+manana\b/, ' ');
  } else if (/\bhoy\b/.test(t)) {
    out.fecha = today;
    rest = rest.replace(/\bhoy\b/, ' ');
  } else if (/\bmanana\b/.test(t) && !/\b(de|en)\s+la\s+manana\b/.test(t)) {
    out.fecha = addDays(today, 1);
    rest = rest.replace(/\bmanana\b/, ' ');
  }
  if (!out.fecha) {
    const dm = t.match(/\b(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{2,4}))?\b/);
    if (dm) {
      out.fecha = buildDate(today, Number(dm[1]), Number(dm[2]), dm[3] ? Number(dm[3]) : undefined);
      rest = rest.replace(dm[0], ' ');
    }
  }
  if (!out.fecha) {
    const dl = t.match(/\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/);
    if (dl) {
      out.fecha = buildDate(today, Number(dl[1]), MESES[dl[2]]);
      rest = rest.replace(dl[0], ' ');
    }
  }
  if (!out.fecha) {
    const wd = t.match(/\b(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b/);
    if (wd) {
      const target = DIAS_PARSE[wd[1]];
      const delta = (target - weekdayOf(today) + 7) % 7;
      const nextWeek = /\b(proximo|siguiente)\b/.test(t) && delta === 0 ? 7 : 0;
      out.fecha = addDays(today, delta + nextWeek);
      rest = rest.replace(wd[0], ' ');
    }
  }
  if (!out.fecha) {
    const el = t.match(/\b(?:el|dia)\s+(\d{1,2})\b(?!\s*(?::|am|pm|personas|pax|hrs|h\b))/);
    if (el) {
      const [ty, tm] = today.split('-').map(Number);
      let candidate = buildDate(today, Number(el[1]), tm, ty);
      if (candidate && diffDays(today, candidate) < 0) {
        const nm = tm === 12 ? 1 : tm + 1;
        candidate = buildDate(today, Number(el[1]), nm, tm === 12 ? ty + 1 : ty);
      }
      out.fecha = candidate;
      rest = rest.replace(el[0], ' ');
    }
  }

  // ── Personas ──
  const pm = rest.match(/\b(\d{1,3})\s*(personas|persona|pax|comensales|invitados|adultos|ninos)\b/) ??
    rest.match(/\bmesa\s+(?:para|de)\s+(\d{1,2})\b/) ??
    rest.match(/\bsomos\s+(\d{1,3})\b/);
  if (pm) {
    out.personas = Number(pm[1]);
    rest = rest.replace(pm[0], ' ');
  }

  // ── Hora ──
  const period = (h: number, suffix: string | undefined): number => {
    const s = (suffix ?? '').replace(/\./g, '').trim();
    if (/^(pm|de la tarde|de la noche|en la tarde|en la noche|tarde|noche)$/.test(s)) return h < 12 ? h + 12 : h;
    if (/^(am|de la manana|en la manana)$/.test(s)) return h === 12 ? 0 : h;
    // Sin sufijo: 1-7 suele ser tarde/noche en reservas
    return h >= 1 && h <= 7 ? h + 12 : h;
  };
  const SUFFIX = '(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?|de la manana|de la tarde|de la noche|en la manana|en la tarde|en la noche|hrs|horas|h)?';
  const patterns = [
    new RegExp(`\\b(?:a\\s+las|a\\s+la|alas|las|para\\s+las)\\s+(\\d{1,2})(?:[:.](\\d{2}))?\\s*${SUFFIX}`),
    new RegExp(`\\b(\\d{1,2})[:.](\\d{2})\\s*${SUFFIX}`),
    new RegExp(`\\b(\\d{1,2})\\s*(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)`),
  ];
  if (/\bmediodia\b/.test(rest)) out.hora = '12:00';
  for (const re of patterns) {
    if (out.hora) break;
    const m = rest.match(re);
    if (!m) continue;
    const rawH = Number(m[1]);
    const hasMinutes = re !== patterns[2] && m[2] !== undefined && /^\d{2}$/.test(m[2]);
    const minutes = hasMinutes ? Number(m[2]) : 0;
    const suffix = re === patterns[2] ? m[2] : m[3];
    if (rawH > 23 || minutes > 59) continue;
    const isHourWord = suffix && /^(hrs|horas|h)$/.test(suffix.trim());
    const h = rawH > 12 || isHourWord ? rawH : period(rawH, suffix);
    out.hora = `${String(h).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }
  return out;
}

// ── Planificador de Tratamientos / Citas Recurrentes (ej. Brackets 2x/mes) ──
export type RecurringFrequency = 'dos_veces_mes' | 'quincenal' | 'mensual' | 'semanal';

export interface RecurringPreviewInput {
  startDate: string;
  horaPreferida: string;
  frequency: RecurringFrequency;
  daysOfMonth?: [number, number];
  dayOfMonth?: number;
  sessionsCount: number;
}

export interface RecurringSlotProposal {
  sessionNumber: number;
  requestedDate: string;
  fecha: string;
  hora: string;
  status: 'libre' | 'ajustado' | 'sin_cupo';
  note?: string;
  availableSlots: string[];
}

function clampDayInMonth(year: number, month1to12: number, day: number): string {
  const lastDay = new Date(Date.UTC(year, month1to12, 0, 12)).getUTCDate();
  const safeDay = Math.max(1, Math.min(lastDay, day));
  return `${year}-${String(month1to12).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function listPlanSlotsForDate(tenant: Tenant, fecha: string): string[] {
  const s = getReservationSettings(tenant);
  if (!s.dias.includes(weekdayOf(fecha))) return [];
  const today = nowInZone(s.zona_horaria).date;
  const daysAhead = diffDays(today, fecha);
  if (daysAhead < 0) return [];
  const existing = activeReservationsOn(tenant.id, fecha);
  const nowMin = daysAhead === 0 ? nowInZone(s.zona_horaria).minutes + s.anticipacion_min_horas * 60 : -1;
  const out: string[] = [];
  for (let m = toMinutes(s.hora_inicio); m + s.duracion_min <= toMinutes(s.hora_fin); m += s.duracion_min) {
    if (daysAhead === 0 && m < nowMin) continue;
    if (overlapCount(existing, m, s.duracion_min) < s.capacidad) {
      out.push(fromMinutes(m));
    }
  }
  return out;
}

function generateTargetDates(input: RecurringPreviewInput): string[] {
  const count = Math.max(1, Math.min(24, Math.round(input.sessionsCount || 4)));
  const start = DATE_RE.test(input.startDate) ? input.startDate : nowInZone('America/Lima').date;
  const [sy, sm, sd] = start.split('-').map(Number);

  if (input.frequency === 'semanal') {
    return Array.from({ length: count }, (_, i) => addDays(start, i * 7));
  }
  if (input.frequency === 'quincenal') {
    return Array.from({ length: count }, (_, i) => addDays(start, i * 15));
  }
  if (input.frequency === 'mensual') {
    const targetDay = input.dayOfMonth && input.dayOfMonth >= 1 && input.dayOfMonth <= 31 ? input.dayOfMonth : sd;
    const out: string[] = [];
    for (let mOffset = 0; out.length < count && mOffset < 36; mOffset++) {
      const totalM = (sm - 1) + mOffset;
      const y = sy + Math.floor(totalM / 12);
      const m = (totalM % 12) + 1;
      const candidate = clampDayInMonth(y, m, targetDay);
      if (diffDays(start, candidate) >= 0) out.push(candidate);
    }
    return out;
  }

  // 'dos_veces_mes': dos días específicos del mes (ej. [5, 20])
  const d1 = input.daysOfMonth?.[0] ? Math.max(1, Math.min(31, input.daysOfMonth[0])) : sd;
  const d2 = input.daysOfMonth?.[1] ? Math.max(1, Math.min(31, input.daysOfMonth[1])) : ((d1 + 14) % 28) + 1;
  const sortedDays = [...new Set([d1, d2])].sort((a, b) => a - b);
  const out: string[] = [];
  for (let mOffset = 0; out.length < count && mOffset < 36; mOffset++) {
    const totalM = (sm - 1) + mOffset;
    const y = sy + Math.floor(totalM / 12);
    const m = (totalM % 12) + 1;
    for (const day of sortedDays) {
      if (out.length >= count) break;
      const candidate = clampDayInMonth(y, m, day);
      if (diffDays(start, candidate) >= 0) out.push(candidate);
    }
  }
  return out;
}

export function previewRecurringSchedule(tenant: Tenant, input: RecurringPreviewInput): RecurringSlotProposal[] {
  const targetDates = generateTargetDates(input);
  const preferredMin = TIME_RE.test(input.horaPreferida) ? toMinutes(input.horaPreferida) : toMinutes('10:00');
  const usedSlots = new Set<string>(); // evitar proponer dos sesiones en exactamente la misma fecha+hora

  return targetDates.map((requestedDate, idx) => {
    let chosenDate = requestedDate;
    let slots = listPlanSlotsForDate(tenant, chosenDate).filter((h) => !usedSlots.has(`${chosenDate}|${h}`));
    let note: string | undefined;

    if (slots.length === 0) {
      for (let shift = 1; shift <= 6; shift++) {
        const nextDate = addDays(requestedDate, shift);
        const candidateSlots = listPlanSlotsForDate(tenant, nextDate).filter((h) => !usedSlots.has(`${nextDate}|${h}`));
        if (candidateSlots.length > 0) {
          chosenDate = nextDate;
          slots = candidateSlots;
          note = `Fecha ${formatFechaHumana(requestedDate)} sin atención/cupo -> movida a ${formatFechaHumana(nextDate)}`;
          break;
        }
      }
    }

    if (slots.length === 0) {
      return {
        sessionNumber: idx + 1,
        requestedDate,
        fecha: requestedDate,
        hora: input.horaPreferida,
        status: 'sin_cupo',
        note: 'No hay cupos libres en los días cercanos',
        availableSlots: [],
      };
    }

    const exact = slots.find((h) => h === input.horaPreferida);
    const closest = exact ?? [...slots].sort((a, b) => Math.abs(toMinutes(a) - preferredMin) - Math.abs(toMinutes(b) - preferredMin))[0];
    usedSlots.add(`${chosenDate}|${closest}`);

    if (!exact && !note) {
      note = `Hora ${formatHoraHumana(input.horaPreferida)} ocupada -> sugerida ${formatHoraHumana(closest)}`;
    }

    return {
      sessionNumber: idx + 1,
      requestedDate,
      fecha: chosenDate,
      hora: closest,
      status: chosenDate === requestedDate && exact ? 'libre' : 'ajustado',
      note,
      availableSlots: slots,
    };
  });
}

export interface CreateRecurringInput {
  customer_name: string;
  customer_phone?: string | null;
  customer_dni: string;
  customer_address?: string | null;
  servicio: string;
  notas?: string | null;
  items: Array<{ fecha: string; hora: string }>;
  sendWhatsAppSummary?: boolean;
}

export async function createRecurringReservations(
  tenant: Tenant,
  input: CreateRecurringInput,
): Promise<{ ok: boolean; created: ReservationRow[]; errors: string[]; summarySent: boolean }> {
  const digits = (input.customer_phone ?? '').replace(/[^\d]/g, '');
  const waId = digits || `dni-${input.customer_dni.replace(/\D/g, '')}`;
  const customer = upsertAndRegisterCustomer(tenant.id, {
    waId,
    name: input.customer_name.trim(),
    phone: digits || null,
    dniRuc: input.customer_dni.trim(),
    address: input.customer_address?.trim() || null,
    notes: input.servicio ? `Plan de tratamiento: ${input.servicio}` : undefined,
    markRegistered: true,
  });

  const created: ReservationRow[] = [];
  const errors: string[] = [];
  for (const item of input.items) {
    const res = createReservation(tenant, {
      fecha: item.fecha,
      hora: item.hora,
      customer_name: customer.name,
      customer_phone: customer.phone ?? (digits || null),
      customer_dni: customer.dni_ruc,
      customer_address: customer.address,
      customer_id: customer.id,
      servicio: input.servicio.trim(),
      notas: input.notas?.trim() || null,
      status: 'CONFIRMADA',
      source: 'panel',
      force: true,
    });
    if (res.ok && res.reservation) created.push(res.reservation);
    else errors.push(`${item.fecha} ${item.hora}: ${res.message ?? 'Error'}`);
  }

  let summarySent = false;
  if (input.sendWhatsAppSummary && created.length > 0 && digits && tenant.openwa_session_id) {
    const lines = created.map((r) => `• ${formatFechaHumana(r.fecha)} a las ${formatHoraHumana(r.hora)} (${r.codigo})`).join('\n');
    const msg =
      `Hola ${customer.name ?? ''}, se programaron tus ${created.length} citas de *${input.servicio}* en ${tenant.name}:\n` +
      `${lines}\n` +
      `Te recordaremos antes de cada cita.`;
    const send = await sendTextWithFallback(tenant.openwa_session_id, `${digits}@c.us`, msg, {
      phone: digits,
      wa_id: customer.wa_id,
    });
    summarySent = send.ok;
  }

  return { ok: created.length > 0, created, errors, summarySent };
}

// ── Recordatorios de Citas ─────────────────────────────────────────────────
export async function sendReservationReminder(
  tenant: Tenant,
  reservationId: string,
): Promise<{ ok: boolean; sentViaWhatsApp: boolean; waMeUrl: string | null; message: string; error?: string }> {
  const row = getReservation(tenant.id, reservationId);
  if (!row) return { ok: false, sentViaWhatsApp: false, waMeUrl: null, message: '', error: 'Reserva no encontrada' };

  const settings = getReservationSettings(tenant);
  const label = settings.etiqueta.toLowerCase();
  const msg =
    `Recordatorio de ${tenant.name}: Hola ${row.customer_name ?? 'estimado cliente'}, ` +
    `te recordamos tu ${label} *${row.codigo}* para el *${formatFechaHumana(row.fecha)}* a las *${formatHoraHumana(row.hora)}*` +
    `${row.servicio ? ` (${row.servicio})` : ''}. ¡Te esperamos!`;

  const digits = (row.customer_phone ?? '').replace(/[^\d]/g, '');
  const waMeUrl = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(msg)}` : null;

  let sentViaWhatsApp = false;
  if (digits && tenant.openwa_session_id) {
    const res = await sendTextWithFallback(tenant.openwa_session_id, `${digits}@c.us`, msg, {
      phone: digits,
      wa_id: digits,
    });
    sentViaWhatsApp = res.ok;
  }

  if (sentViaWhatsApp || !tenant.openwa_session_id) {
    getDb().prepare('UPDATE reservations SET reminded_at = ?, updated_at = ? WHERE id = ?').run(new Date().toISOString(), new Date().toISOString(), row.id);
  }

  return { ok: true, sentViaWhatsApp, waMeUrl, message: msg };
}

export async function runAppointmentReminderSweep(): Promise<number> {
  const db = getDb();
  const tenantRows = db
    .prepare(`SELECT * FROM tenants WHERE status IN ('ACTIVO','PRUEBA') AND openwa_session_id IS NOT NULL`)
    .all() as TenantRow[];
  let sentCount = 0;

  for (const raw of tenantRows) {
    const tenant = parseTenant(raw);
    if (!allowsReservations(tenant)) continue;
    const settings = getReservationSettings(tenant);
    if (!settings.auto_recordatorio) continue;
    const today = nowInZone(settings.zona_horaria).date;
    const tomorrow = addDays(today, 1);
    const due = db
      .prepare(
        `SELECT id FROM reservations
         WHERE tenant_id = ? AND fecha IN (?, ?) AND status IN ('PENDIENTE','CONFIRMADA')
           AND reminded_at IS NULL AND customer_phone IS NOT NULL AND customer_phone != ''
         LIMIT 30`,
      )
      .all(tenant.id, today, tomorrow) as { id: string }[];

    for (const r of due) {
      const res = await sendReservationReminder(tenant, r.id).catch(() => null);
      if (res?.sentViaWhatsApp) sentCount++;
    }
  }
  return sentCount;
}
