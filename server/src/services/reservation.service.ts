import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { randomId } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import { isWhatsAppLive, sendFileWithFallback, sendTextWithFallback } from './whatsapp.service.js';
import { upsertAndRegisterCustomer } from './customers.service.js';
import { searchCatalog, toPublicItem } from './catalog.service.js';
import { getPdfGenerator } from '../adapters/pdf/index.js';
import { renderHotelTicketHtml } from '../adapters/pdf/template.js';
import { renderReservationTicketHtml } from '../adapters/pdf/ticketTemplate.js';
import {
  parseTenant,
  type BeautyServiceItem,
  type BusinessMode,
  type HotelPromotion,
  type HotelRoomType,
  type ReservationExtraLine,
  type ReservationPaymentStatus,
  type ReservationRow,
  type ReservationSettings,
  type ReservationVertical,
  type RestaurantDishItem,
  type RestaurantExtraItem,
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
  pago_modalidad: 'precio_completo',
  monto_adelanto: 0,
  politica_pago: '',
  hora_checkin: '14:00',
  hora_checkout: '12:00',
  captura_historial_clinico: false,
  habitaciones_unidades: [],
  habitaciones_tipos: [],
  promociones: [],
  servicios_catalogo: [],
  platillos_menu: [],
  adicionales_menu: [],
};

export type OnboardingTipo = 'hotel' | 'medica' | 'reunion' | 'barber' | 'restaurante';
export type MedicoSubtipo = 'consultorio' | 'odontologia' | 'psicologia';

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
  habitaciones_tipos: HotelRoomType[];
  promociones: HotelPromotion[];
  servicios_catalogo: BeautyServiceItem[];
  platillos_menu: RestaurantDishItem[];
  adicionales_menu: RestaurantExtraItem[];
}

export function expandRoomUnitsFromTypes(roomTypes: HotelRoomType[]): string[] {
  const units: string[] = [];
  for (const rt of roomTypes) {
    const base = rt.nombre.trim();
    if (!base) continue;
    const count = Math.max(1, Math.min(100, Math.round(Number(rt.cantidad) || 1)));
    for (let i = 1; i <= count; i++) {
      units.push(`${base} #${i}`);
      if (units.length >= 200) return units;
    }
  }
  return units;
}

export function getOnboardingPreset(
  tipo: OnboardingTipo,
  _nombreNegocio: string,
  medicoSubtipo?: MedicoSubtipo,
): OnboardingPreset {
  const base = DEFAULT_RESERVATION_SETTINGS;

  if (tipo === 'hotel') {
    const defaultRoomTypes: HotelRoomType[] = [
      { nombre: 'Estándar', cantidad: 3, precio_noche: 100, capacidad_personas: 2, descripcion: 'Cama matrimonial, TV, WiFi, baño privado' },
      { nombre: 'Doble / Familiar', cantidad: 2, precio_noche: 160, capacidad_personas: 4, descripcion: '2 camas, aire acondicionado, TV, WiFi' },
      { nombre: 'Suite VIP', cantidad: 1, precio_noche: 260, capacidad_personas: 2, descripcion: 'Cama King, balcón, jacuzzi, desayuno incluido' },
    ];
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
      servicios: ['Alojamiento', 'Desayuno incluido', 'Restaurante', 'Transporte / Traslado'],
      zona_horaria: 'America/Lima',
      requiere_pago: true,
      monto_adelanto: 0,
      politica_pago: 'Para confirmar la reserva es indispensable abonar el adelanto (1 noche o 50%) y enviar el comprobante por WhatsApp.',
      hora_checkin: '14:00',
      hora_checkout: '11:00',
      captura_historial_clinico: false,
      habitaciones_unidades: expandRoomUnitsFromTypes(defaultRoomTypes),
      habitaciones_tipos: defaultRoomTypes,
      promociones: [
        {
          nombre: 'Estadía 3x2',
          descripcion: 'Paga 2 noches y quédate 3',
          precio: 200,
          noches: 3,
          tipo_habitacion: 'Estándar',
          servicios_incluidos: ['Desayuno incluido'],
          personas: 2,
          activo: true,
        },
        {
          nombre: 'Paquete Fin de Semana Todo Incluido',
          descripcion: 'Fin de semana con alimentación completa y traslado',
          precio: 480,
          noches: 2,
          tipo_habitacion: 'Suite VIP',
          servicios_incluidos: ['Todo incluido', 'Restaurante', 'Transporte'],
          vigencia: 'Fines de semana',
          personas: 2,
          activo: true,
        },
      ],
    };
  }

  if (tipo === 'medica') {
    const medicaBySubtipo: Record<
      MedicoSubtipo,
      { etiqueta: string; duracion_min: number; servicios: string[] }
    > = {
      odontologia: {
        etiqueta: 'Cita odontológica',
        duracion_min: 30,
        servicios: ['Consulta odontológica', 'Limpieza dental', 'Control de ortodoncia', 'Urgencia dental'],
      },
      psicologia: {
        etiqueta: 'Sesión psicológica',
        duracion_min: 50,
        servicios: ['Sesión individual', 'Evaluación psicológica', 'Terapia de pareja', 'Seguimiento'],
      },
      consultorio: {
        etiqueta: 'Cita médica',
        duracion_min: 30,
        servicios: ['Consulta general', 'Control', 'Urgencia', 'Seguimiento'],
      },
    };
    const sub = medicaBySubtipo[medicoSubtipo ?? 'consultorio'] ?? medicaBySubtipo.consultorio;
    return {
      ...base,
      tipo_reserva: 'clinica_medica',
      etiqueta: sub.etiqueta,
      dias: [1, 2, 3, 4, 5], // Lunes a viernes
      hora_inicio: '08:00',
      hora_fin: '19:00',
      duracion_min: sub.duracion_min,
      capacidad: 1,
      anticipacion_min_horas: 2,
      max_dias_adelante: 90,
      pide_personas: false,
      auto_confirmar: false,
      auto_recordatorio: true,
      servicios: sub.servicios,
      zona_horaria: 'America/Lima',
      requiere_pago: false,
      monto_adelanto: 0,
      politica_pago: '',
      hora_checkin: '14:00',
      hora_checkout: '12:00',
      captura_historial_clinico: true,
      habitaciones_unidades: [],
      habitaciones_tipos: [],
      promociones: [],
      servicios_catalogo: [],
    };
  }

  if (tipo === 'barber') {
    const defaultServices: BeautyServiceItem[] = [
      { nombre: 'Corte Fade / Degradado', categoria: 'Cortes', precio: 35, duracion_min: 40, descripcion: 'Degradado moderno con navaja y acabado profesional', activo: true },
      { nombre: 'Corte Clásico / Tijera', categoria: 'Cortes', precio: 30, duracion_min: 30, descripcion: 'Corte clásico con lavado y peinado', activo: true },
      { nombre: 'Tratamiento y Perfilado de Barba', categoria: 'Barba', precio: 25, duracion_min: 30, descripcion: 'Perfilado con navaja, toalla caliente e hidratación', activo: true },
      { nombre: 'Manicure Tradicional / Gel', categoria: 'Manicure & Pedicure', precio: 40, duracion_min: 45, descripcion: 'Limpieza, cutícula, esmaltado o acabado gel', activo: true },
      { nombre: 'Limpieza Facial Profunda', categoria: 'Estética Facial', precio: 80, duracion_min: 60, descripcion: 'Exfoliación, extracción suave, mascarilla e hidratación', activo: true },
    ];
    return {
      ...base,
      tipo_reserva: 'barber_estetica',
      etiqueta: 'Cita de atención',
      dias: [1, 2, 3, 4, 5, 6], // Lunes a sábado
      hora_inicio: '09:00',
      hora_fin: '21:00',
      duracion_min: 45,
      capacidad: 2,
      anticipacion_min_horas: 1,
      max_dias_adelante: 60,
      pide_personas: false,
      auto_confirmar: false,
      auto_recordatorio: true,
      servicios: ['Corte Fade / Degradado', 'Corte Clásico', 'Tratamiento de Barba', 'Manicure', 'Pedicure', 'Limpieza Facial'],
      zona_horaria: 'America/Lima',
      requiere_pago: false,
      monto_adelanto: 0,
      politica_pago: '',
      hora_checkin: '14:00',
      hora_checkout: '12:00',
      captura_historial_clinico: false,
      habitaciones_unidades: [],
      habitaciones_tipos: [],
      servicios_catalogo: defaultServices,
      promociones: [
        {
          nombre: 'Combo Corte + Barba VIP',
          descripcion: 'Corte degradado o clásico + perfilado de barba con toalla caliente',
          precio: 55,
          tipo_habitacion: 'Corte Fade / Degradado',
          servicios_incluidos: ['Corte Fade / Degradado', 'Tratamiento y Perfilado de Barba', 'Toalla caliente'],
          vigencia: 'Todos los días',
          activo: true,
        },
        {
          nombre: 'Paquete Spa Manicure + Pedicure',
          descripcion: 'Cuidado completo de manos y pies con hidratación',
          precio: 75,
          tipo_habitacion: 'Manicure Tradicional / Gel',
          servicios_incluidos: ['Manicure', 'Pedicure', 'Exfoliación e hidratación'],
          vigencia: 'Lun-Vie',
          activo: true,
        },
      ],
    };
  }

  if (tipo === 'restaurante') {
    const defaultDishes: RestaurantDishItem[] = [
      { nombre: 'Ceviche Clásico', categoria: 'Entradas', precio: 34, descripcion: 'Pesca del día marinada en limón, camote glaseado, choclo y cancha', activo: true },
      { nombre: 'Causa Limeña de Pollo', categoria: 'Entradas', precio: 22, descripcion: 'Papa amarilla prensada con ají amarillo, palta y pollo deshilachado', activo: true },
      { nombre: 'Lomo Saltado Clásico', categoria: 'Platos de Fondo', precio: 42, descripcion: 'Lomo fino salteado al wok con cebolla, tomate, papas fritas y arroz', activo: true },
      { nombre: 'Arroz con Mariscos', categoria: 'Platos de Fondo', precio: 45, descripcion: 'Arroz meloso con mixtura de mariscos y salsa criolla', activo: true },
      { nombre: 'Chicha Morada (Jarra 1L)', categoria: 'Bebidas', precio: 18, descripcion: 'Maíz morado natural con piña, canela y limón', activo: true },
      { nombre: 'Suspiro a la Limeña', categoria: 'Postres', precio: 16, descripcion: 'Manjar blanco artesanal coronado con merengue al oporto', activo: true },
    ];
    const defaultExtras: RestaurantExtraItem[] = [
      { nombre: 'Porción de papas fritas', categoria: 'Guarnición', precio: 10, activo: true },
      { nombre: 'Porción de arroz blanco', categoria: 'Guarnición', precio: 6, activo: true },
      { nombre: 'Extra palta / aguacate', categoria: 'Porción Extra', precio: 8, activo: true },
      { nombre: 'Crema huancaína / ají de la casa', categoria: 'Salsa / Crema', precio: 5, activo: true },
      { nombre: 'Gaseosa personal 500ml', categoria: 'Bebida', precio: 6, activo: true },
    ];
    return {
      ...base,
      tipo_reserva: 'restaurante',
      etiqueta: 'Reserva de mesa',
      dias: [0, 1, 2, 3, 4, 5, 6],
      hora_inicio: '11:00',
      hora_fin: '23:00',
      duracion_min: 90,
      capacidad: 8,
      anticipacion_min_horas: 1,
      max_dias_adelante: 60,
      pide_personas: true,
      auto_confirmar: false,
      auto_recordatorio: true,
      servicios: ['Mesa en salón', 'Mesa en terraza', 'Zona privada', 'Almuerzo ejecutivo', 'Cena especial', 'Celebración / Cumpleaños'],
      zona_horaria: 'America/Lima',
      requiere_pago: false,
      monto_adelanto: 0,
      politica_pago: '',
      hora_checkin: '14:00',
      hora_checkout: '12:00',
      captura_historial_clinico: false,
      habitaciones_unidades: [],
      habitaciones_tipos: [],
      servicios_catalogo: [],
      platillos_menu: defaultDishes,
      adicionales_menu: defaultExtras,
      promociones: [
        {
          nombre: 'Menú Ejecutivo del Día',
          descripcion: 'Entrada + plato de fondo + refresco natural',
          precio: 28,
          tipo_habitacion: 'Lomo Saltado Clásico',
          servicios_incluidos: ['Entrada del día', 'Plato de fondo', 'Refresco'],
          vigencia: 'Lun-Vie 12:00 a 16:00',
          personas: 1,
          activo: true,
        },
        {
          nombre: 'Combo Familiar para 4',
          descripcion: '2 entradas + 4 platos de fondo + jarra de chicha morada',
          precio: 145,
          tipo_habitacion: 'Ceviche Clásico',
          servicios_incluidos: ['2 Entradas', '4 Platos de Fondo', 'Jarra de Chicha 1L'],
          vigencia: 'Fines de semana',
          personas: 4,
          activo: true,
        },
      ],
    };
  }

  // tipo === 'reunion' (reuniones para eventos, salones, talleres)
  return {
    ...base,
    tipo_reserva: 'salon_servicio',
    etiqueta: 'Reserva de evento / reunión',
    dias: [1, 2, 3, 4, 5, 6], // Lunes a sábado
    hora_inicio: '09:00',
    hora_fin: '20:00',
    duracion_min: 60,
    capacidad: 1,
    anticipacion_min_horas: 1,
    max_dias_adelante: 60,
    pide_personas: true,
    auto_confirmar: true,
    auto_recordatorio: true,
    servicios: ['Reunión corporativa', 'Reserva de salón', 'Evento privado', 'Taller / Capacitación'],
    zona_horaria: 'America/Lima',
    requiere_pago: false,
    monto_adelanto: 0,
    politica_pago: '',
    hora_checkin: '14:00',
    hora_checkout: '12:00',
    captura_historial_clinico: false,
    habitaciones_unidades: [],
    habitaciones_tipos: [],
    promociones: [],
    servicios_catalogo: [],
  };
}

export function resolveReservationVertical(tenant: Tenant, raw?: Partial<ReservationSettings> | null): ReservationVertical {
  const explicit = raw?.tipo_reserva;
  if (
    explicit === 'clinica_medica' ||
    explicit === 'hotel_hospedaje' ||
    explicit === 'restaurante' ||
    explicit === 'salon_servicio' ||
    explicit === 'barber_estetica' ||
    explicit === 'general'
  ) {
    return explicit;
  }
  const haystack = `${tenant.business_profile?.rubro ?? ''} ${tenant.name ?? ''} ${raw?.etiqueta ?? ''}`;
  if (/\b(hotel\w*|hoteler[ií]a|hostal\w*|hospedaj\w*|alojamient\w*|posada|resort|caba[ñn]a\w*|apart\s*hotel|motel)\b/i.test(haystack)) {
    return 'hotel_hospedaje';
  }
  if (/\b(cl[ií]nica\w*|consultori\w*|m[eé]dic\w*|odontol\w*|dental\w*|dentist\w*|salud|policl[ií]nic\w*|centro\s+m[eé]dico|fisioterap\w*|psicol\w*|pediatr\w*|ginecol\w*|oftalmol\w*|dermatol\w*|veterinari\w*)\b/i.test(haystack)) {
    return 'clinica_medica';
  }
  if (/\b(restauran\w*|cevich\w*|parrill\w*|chifa|poller[ií]a|cafeter[ií]a|gastronom\w*|bar|bistr[oó])\b/i.test(haystack)) {
    return 'restaurante';
  }
  if (/\b(barber\w*|est[eé]tic\w*|peluquer\w*|manicur\w*|pedicur\w*|belleza|u[ñn]as|cejas|pesta[ñn]as|cosmetolog\w*|spa\s+facial)\b/i.test(haystack)) {
    return 'barber_estetica';
  }
  if (/\b(sal[oó]n|spa|masaje\w*|reuni[oó]n\w*|evento\w*|taller\w*|coaching)\b/i.test(haystack)) {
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
        : vertical === 'barber_estetica'
          ? 'Cita de atención'
          : vertical === 'restaurante'
            ? 'Reserva de mesa'
            : d.etiqueta;
  // En hoteles y hospedajes el pago/adelanto es obligatorio por regla de negocio
  const requierePago = vertical === 'hotel_hospedaje' ? true : Boolean(s.requiere_pago);
  const pidePersonas = typeof s.pide_personas === 'boolean' ? s.pide_personas : vertical === 'hotel_hospedaje' || vertical === 'restaurante';
  const capturaClinica =
    typeof s.captura_historial_clinico === 'boolean' ? s.captura_historial_clinico : vertical === 'clinica_medica';

  const habitacionesTipos: HotelRoomType[] = Array.isArray(s.habitaciones_tipos)
    ? s.habitaciones_tipos
        .filter((rt) => rt && typeof rt.nombre === 'string' && rt.nombre.trim())
        .slice(0, 30)
        .map((rt): HotelRoomType => ({
          nombre: rt.nombre.trim(),
          cantidad: Math.max(1, Math.min(100, Math.round(Number(rt.cantidad) || 1))),
          precio_noche: Number(rt.precio_noche) >= 0 ? Number(rt.precio_noche) : 0,
          capacidad_personas:
            rt.capacidad_personas && Number(rt.capacidad_personas) >= 1
              ? Math.round(Number(rt.capacidad_personas))
              : undefined,
          descripcion: rt.descripcion?.trim() || undefined,
        }))
    : [];

  const manualUnits = Array.isArray(s.habitaciones_unidades)
    ? s.habitaciones_unidades.map((x) => String(x).trim()).filter(Boolean).slice(0, 200)
    : [];
  const habitacionesUnidades =
    manualUnits.length > 0
      ? manualUnits
      : habitacionesTipos.length > 0
        ? expandRoomUnitsFromTypes(habitacionesTipos)
        : [];

  const promociones: HotelPromotion[] = Array.isArray(s.promociones)
    ? s.promociones
        .filter((p) => p && typeof p.nombre === 'string' && p.nombre.trim())
        .slice(0, 30)
        .map((p): HotelPromotion => ({
          nombre: p.nombre.trim(),
          descripcion: p.descripcion?.trim() || undefined,
          precio: Number(p.precio) > 0 ? Number(p.precio) : 0,
          noches: p.noches && Number(p.noches) >= 1 ? Math.round(Number(p.noches)) : undefined,
          tipo_habitacion: p.tipo_habitacion?.trim() || undefined,
          servicios_incluidos: Array.isArray(p.servicios_incluidos)
            ? p.servicios_incluidos.map((x) => String(x).trim()).filter(Boolean).slice(0, 20)
            : undefined,
          vigencia: p.vigencia?.trim() || undefined,
          personas: p.personas && Number(p.personas) >= 1 ? Math.round(Number(p.personas)) : undefined,
          activo: p.activo !== false,
        }))
    : [];

  const serviciosCatalogo: BeautyServiceItem[] = Array.isArray(s.servicios_catalogo)
    ? s.servicios_catalogo
        .filter((sv) => sv && typeof sv.nombre === 'string' && sv.nombre.trim())
        .slice(0, 50)
        .map((sv): BeautyServiceItem => ({
          nombre: sv.nombre.trim(),
          categoria: sv.categoria?.trim() || undefined,
          precio: Number(sv.precio) >= 0 ? Number(sv.precio) : 0,
          duracion_min:
            sv.duracion_min && Number(sv.duracion_min) >= 5 && Number(sv.duracion_min) <= 480
              ? Math.round(Number(sv.duracion_min))
              : undefined,
          descripcion: sv.descripcion?.trim() || undefined,
          activo: sv.activo !== false,
        }))
    : [];

  const platillosMenu: RestaurantDishItem[] = Array.isArray(s.platillos_menu)
    ? s.platillos_menu
        .filter((pl) => pl && typeof pl.nombre === 'string' && pl.nombre.trim())
        .slice(0, 80)
        .map((pl): RestaurantDishItem => ({
          nombre: pl.nombre.trim(),
          categoria: pl.categoria?.trim() || undefined,
          precio: Number(pl.precio) >= 0 ? Number(pl.precio) : 0,
          descripcion: pl.descripcion?.trim() || undefined,
          activo: pl.activo !== false,
        }))
    : [];

  const adicionalesMenu: RestaurantExtraItem[] = Array.isArray(s.adicionales_menu)
    ? s.adicionales_menu
        .filter((ad) => ad && typeof ad.nombre === 'string' && ad.nombre.trim())
        .slice(0, 60)
        .map((ad): RestaurantExtraItem => ({
          nombre: ad.nombre.trim(),
          categoria: ad.categoria?.trim() || undefined,
          precio: Number(ad.precio) >= 0 ? Number(ad.precio) : 0,
          activo: ad.activo !== false,
        }))
    : [];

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
    pago_modalidad: s.pago_modalidad === 'adelanto_fijo' ? 'adelanto_fijo' : 'precio_completo',
    monto_adelanto: typeof s.monto_adelanto === 'number' && s.monto_adelanto >= 0 ? s.monto_adelanto : 0,
    politica_pago:
      s.politica_pago?.trim() ||
      (vertical === 'hotel_hospedaje'
        ? 'Para confirmar la reserva de habitación es indispensable abonar el pago o adelanto y enviar el comprobante.'
        : ''),
    hora_checkin: s.hora_checkin && TIME_RE.test(s.hora_checkin) ? s.hora_checkin : d.hora_checkin,
    hora_checkout: s.hora_checkout && TIME_RE.test(s.hora_checkout) ? s.hora_checkout : d.hora_checkout,
    captura_historial_clinico: capturaClinica,
    habitaciones_unidades: habitacionesUnidades,
    habitaciones_tipos: habitacionesTipos,
    promociones,
    servicios_catalogo: serviciosCatalogo,
    platillos_menu: platillosMenu,
    adicionales_menu: adicionalesMenu,
  };
}

export function formatHotelOfferForAi(settings: Required<ReservationSettings>, currencySymbol = 'S/'): string {
  const lines: string[] = [];
  if (settings.habitaciones_tipos.length > 0) {
    lines.push('TIPOS Y CALIDADES DE HABITACIONES:');
    for (const rt of settings.habitaciones_tipos) {
      const cap = rt.capacidad_personas ? `, hasta ${rt.capacidad_personas} persona(s)` : '';
      const price = rt.precio_noche > 0 ? `${currencySymbol} ${rt.precio_noche.toFixed(2)} por noche` : 'consultar tarifa';
      const desc = rt.descripcion ? ` (${rt.descripcion})` : '';
      lines.push(`- ${rt.nombre}: ${rt.cantidad} unidad(es)${cap}, ${price}${desc}`);
    }
  } else if (settings.habitaciones_unidades.length > 0) {
    lines.push(`HABITACIONES DISPONIBLES: ${settings.habitaciones_unidades.join(', ')}`);
  }

  const activePromos = settings.promociones.filter((p) => p.activo !== false);
  if (activePromos.length > 0) {
    lines.push('PROMOCIONES Y PAQUETES ACTIVOS:');
    for (const p of activePromos) {
      const parts: string[] = [];
      if (p.precio > 0) parts.push(`${currencySymbol} ${p.precio.toFixed(2)}`);
      if (p.noches) parts.push(`${p.noches} noche(s)`);
      if (p.tipo_habitacion) parts.push(`Habitación: ${p.tipo_habitacion}`);
      if (p.personas) parts.push(`${p.personas} persona(s)`);
      if (p.servicios_incluidos?.length) parts.push(`Incluye: ${p.servicios_incluidos.join(', ')}`);
      if (p.vigencia) parts.push(`Vigencia/Temporada: ${p.vigencia}`);
      if (p.descripcion) parts.push(p.descripcion);
      lines.push(`- ${p.nombre}${parts.length ? `: ${parts.join(' | ')}` : ''}`);
    }
  }

  if (settings.servicios.length > 0) {
    lines.push(`SERVICIOS ADICIONALES: ${settings.servicios.join(', ')}`);
  }
  return lines.join('\n');
}

export function findMatchingHotelPromotion(
  settings: Required<ReservationSettings>,
  promoName?: string | null,
): HotelPromotion | undefined {
  const q = normalizeText(promoName ?? '').trim();
  if (!q) return undefined;
  const active = settings.promociones.filter((p) => p.activo !== false);
  const all = active.length > 0 ? active : settings.promociones;
  return (
    all.find((p) => normalizeText(p.nombre) === q) ??
    all.find((p) => {
      const pn = normalizeText(p.nombre);
      return pn.includes(q) || q.includes(pn);
    })
  );
}

export function findMatchingHotelRoomType(
  settings: Required<ReservationSettings>,
  roomName?: string | null,
): HotelRoomType | undefined {
  const q = normalizeText(roomName ?? '').trim();
  if (!q) return undefined;
  return (
    settings.habitaciones_tipos.find((r) => normalizeText(r.nombre) === q) ??
    settings.habitaciones_tipos.find((r) => {
      const rn = normalizeText(r.nombre);
      return rn.includes(q) || q.includes(rn);
    })
  );
}

export function formatHotelPackageWhatsAppMessage(
  tenant: Tenant,
  opts: {
    settings?: Required<ReservationSettings>;
    promo?: HotelPromotion;
    roomType?: HotelRoomType;
    reservation?: ReservationRow;
    fecha?: string;
    noches?: number;
    personas?: number;
    customerName?: string | null;
    includePaymentAccounts?: boolean;
    header?: string;
  } = {},
): string {
  const settings = opts.settings ?? getReservationSettings(tenant);
  const res = opts.reservation;
  const promo =
    opts.promo ??
    findMatchingHotelPromotion(settings, res?.promocion ?? res?.tipo_promocion);
  const roomName =
    opts.roomType?.nombre ??
    res?.servicio ??
    promo?.tipo_habitacion;
  const roomType =
    opts.roomType ??
    findMatchingHotelRoomType(settings, roomName);
  const symbol = tenant.currency_symbol || 'S/';

  const noches = opts.noches ?? res?.noches ?? promo?.noches ?? 1;
  const personas = opts.personas ?? res?.personas ?? promo?.personas ?? 1;
  const fechaIngreso = opts.fecha ?? res?.fecha;
  const fechaSalida =
    res?.fecha_salida ??
    (fechaIngreso ? addDays(fechaIngreso, Math.max(1, noches)) : undefined);
  const horaCheckin = res?.hora || settings.hora_checkin || '14:00';
  const horaCheckout = settings.hora_checkout || '12:00';

  const lines: string[] = [];
  if (opts.header) {
    lines.push(opts.header);
  } else {
    const saludo = opts.customerName?.trim()
      ? `Hola ${opts.customerName.trim()}, aquí`
      : 'Aquí';
    lines.push(`${saludo} tienes el detalle completo en *${tenant.name}*:`);
  }

  if (res?.codigo) lines.push(`• Código de reserva: *${res.codigo}*`);
  if (promo?.nombre || res?.promocion) {
    lines.push(`• Paquete / Promoción: *${promo?.nombre || res?.promocion}*`);
  }
  if (roomType?.nombre || roomName) {
    const capText = roomType?.capacidad_personas
      ? ` (capacidad hasta ${roomType.capacidad_personas} pers.)`
      : '';
    lines.push(`• Habitación / Calidad: *${roomType?.nombre || roomName}*${capText}`);
  }
  if (res?.habitacion_unidad) {
    lines.push(`• Habitación asignada: *${res.habitacion_unidad}*`);
  }
  if (!promo && !roomType && !res) {
    const offerBlock = formatHotelOfferForAi(settings, symbol);
    if (offerBlock) lines.push(offerBlock);
  }
  if (fechaIngreso) {
    lines.push(`• Check-in (ingreso): *${formatFechaHumana(fechaIngreso)}* a las *${formatHoraHumana(horaCheckin)}*`);
  } else {
    lines.push(`• Horario Check-in / Check-out: *${formatHoraHumana(horaCheckin)}* / *${formatHoraHumana(horaCheckout)}*`);
  }
  if (fechaSalida) {
    lines.push(`• Check-out (salida): *${formatFechaHumana(fechaSalida)}* a las *${formatHoraHumana(horaCheckout)}*`);
  }
  lines.push(`• Estadía: *${noches} noche(s)* · *${personas} huésped(es)*`);

  const promoServices = promo?.servicios_incluidos?.filter(Boolean) ?? [];
  const hotelExtraServices = settings.servicios.filter((s) => !promoServices.some((ps) => normalizeText(ps) === normalizeText(s)));
  if (promoServices.length > 0) {
    lines.push(`• Servicios incluidos en el paquete: ${promoServices.join(', ')}`);
  }
  if (hotelExtraServices.length > 0) {
    lines.push(
      promoServices.length > 0
        ? `• Servicios del hotel: ${hotelExtraServices.join(', ')}`
        : `• Servicios incluidos / disponibles: ${hotelExtraServices.join(', ')}`,
    );
  }
  if (promo?.vigencia) {
    lines.push(`• Vigencia / Temporada: ${promo.vigencia}`);
  }
  if (promo?.descripcion || roomType?.descripcion) {
    lines.push(`• Detalle: ${[promo?.descripcion, roomType?.descripcion].filter(Boolean).join(' · ')}`);
  }

  const totalAmount =
    res?.payment_amount ??
    (promo && promo.precio > 0
      ? promo.precio
      : roomType && roomType.precio_noche > 0
        ? roomType.precio_noche * Math.max(1, noches)
        : undefined);
  if (totalAmount !== undefined && totalAmount > 0) {
    const labelMonto = res ? 'Tarifa / Monto total' : 'Precio del paquete';
    lines.push(`• ${labelMonto}: *${symbol} ${totalAmount.toFixed(2)}*`);
  }

  if (res) {
    const estadoPago =
      res.payment_status === 'PAGADO'
        ? 'PAGADO / CONFIRMADO'
        : res.payment_status === 'COMPROBANTE_RECIBIDO'
          ? 'Comprobante en verificación'
          : res.payment_status === 'PENDIENTE_PAGO'
            ? 'Pendiente de pago obligatorio'
            : res.status;
    lines.push(`• Estado: *${estadoPago}*`);
  }

  if (tenant.business_profile.direccion) {
    lines.push(`• Dirección: ${tenant.business_profile.direccion}`);
  }

  if (opts.includePaymentAccounts !== false) {
    if (settings.politica_pago) {
      lines.push(`• Política de reserva: ${settings.politica_pago}`);
    }
    const cuentas = tenant.business_profile.cuentas_pago ?? [];
    if (cuentas.length > 0) {
      lines.push('• Cuentas oficiales para pago:');
      for (const c of cuentas) {
        lines.push(`  - *${c.tipo}* (${c.titular}): ${c.numero}`);
      }
    }
  }

  return lines.join('\n');
}

export function formatBeautyOfferForAi(settings: Required<ReservationSettings>, currencySymbol = 'S/'): string {
  const lines: string[] = [];
  const activeServices = settings.servicios_catalogo.filter((sv) => sv.activo !== false);
  if (activeServices.length > 0) {
    lines.push('SERVICIOS, CORTES Y TRATAMIENTOS DISPONIBLES:');
    const byCategory = new Map<string, BeautyServiceItem[]>();
    for (const sv of activeServices) {
      const cat = sv.categoria?.trim() || 'General';
      const arr = byCategory.get(cat) ?? [];
      arr.push(sv);
      byCategory.set(cat, arr);
    }
    for (const [cat, svList] of byCategory.entries()) {
      lines.push(`[${cat}]`);
      for (const sv of svList) {
        const dur = sv.duracion_min ? `, ${sv.duracion_min} min` : '';
        const price = sv.precio > 0 ? `${currencySymbol} ${sv.precio.toFixed(2)}` : 'consultar tarifa';
        const desc = sv.descripcion ? ` (${sv.descripcion})` : '';
        lines.push(`- ${sv.nombre}: ${price}${dur}${desc}`);
      }
    }
  }

  const activePromos = settings.promociones.filter((p) => p.activo !== false);
  if (activePromos.length > 0) {
    lines.push('COMBOS Y PAQUETES PROMOCIONALES:');
    for (const p of activePromos) {
      const parts: string[] = [];
      if (p.precio > 0) parts.push(`${currencySymbol} ${p.precio.toFixed(2)}`);
      if (p.tipo_habitacion) parts.push(`Servicio base: ${p.tipo_habitacion}`);
      if (p.servicios_incluidos?.length) parts.push(`Incluye: ${p.servicios_incluidos.join(', ')}`);
      if (p.vigencia) parts.push(`Vigencia: ${p.vigencia}`);
      if (p.descripcion) parts.push(p.descripcion);
      lines.push(`- ${p.nombre}${parts.length ? `: ${parts.join(' | ')}` : ''}`);
    }
  }

  if (settings.servicios.length > 0) {
    lines.push(`SERVICIOS ADICIONALES: ${settings.servicios.join(', ')}`);
  }
  return lines.join('\n');
}

export function findMatchingBeautyService(
  settings: Required<ReservationSettings>,
  query?: string | null,
): BeautyServiceItem | undefined {
  const q = normalizeText(query ?? '').trim();
  if (!q) return undefined;
  const active = settings.servicios_catalogo.filter((sv) => sv.activo !== false);
  const exact = active.find((sv) => normalizeText(sv.nombre) === q);
  if (exact) return exact;
  return active.find((sv) => {
    const sn = normalizeText(sv.nombre);
    return sn.includes(q) || q.includes(sn);
  });
}

export function formatBeautyPackageWhatsAppMessage(
  tenant: Tenant,
  opts: {
    settings?: Required<ReservationSettings>;
    promo?: HotelPromotion;
    service?: BeautyServiceItem;
    customerName?: string | null;
    includePaymentAccounts?: boolean;
    header?: string;
  } = {},
): string {
  const settings = opts.settings ?? getReservationSettings(tenant);
  const promo = opts.promo;
  const service =
    opts.service ??
    findMatchingBeautyService(settings, promo?.tipo_habitacion);
  const symbol = tenant.currency_symbol || 'S/';

  const lines: string[] = [];
  if (opts.header) {
    lines.push(opts.header);
  } else {
    const saludo = opts.customerName?.trim()
      ? `Hola ${opts.customerName.trim()}, aquí`
      : 'Aquí';
    lines.push(`${saludo} tienes el detalle en *${tenant.name}*:`);
  }

  if (promo?.nombre) {
    lines.push(`• Combo / Promoción: *${promo.nombre}*`);
  }
  if (service?.nombre) {
    const cat = service.categoria ? ` (${service.categoria})` : '';
    const dur = service.duracion_min ? ` · ${service.duracion_min} min` : '';
    lines.push(`• Servicio: *${service.nombre}*${cat}${dur}`);
  }
  if (!promo && !service) {
    const offerBlock = formatBeautyOfferForAi(settings, symbol);
    if (offerBlock) lines.push(offerBlock);
  }

  const included = promo?.servicios_incluidos?.filter(Boolean) ?? [];
  if (included.length > 0) {
    lines.push(`• Incluye: ${included.join(', ')}`);
  }
  if (promo?.vigencia) {
    lines.push(`• Vigencia / Días: ${promo.vigencia}`);
  }
  if (promo?.descripcion || service?.descripcion) {
    lines.push(`• Detalle: ${[promo?.descripcion, service?.descripcion].filter(Boolean).join(' · ')}`);
  }

  const totalAmount =
    promo && promo.precio > 0
      ? promo.precio
      : service && service.precio > 0
        ? service.precio
        : undefined;
  if (totalAmount !== undefined && totalAmount > 0) {
    lines.push(`• Precio: *${symbol} ${totalAmount.toFixed(2)}*`);
  }

  lines.push(`• Horario de atención: ${describeSchedule(settings)}`);
  if (tenant.business_profile.direccion) {
    lines.push(`• Dirección: ${tenant.business_profile.direccion}`);
  }

  if (opts.includePaymentAccounts) {
    if (settings.politica_pago) {
      lines.push(`• Política de reserva: ${settings.politica_pago}`);
    }
    const cuentas = tenant.business_profile.cuentas_pago ?? [];
    if (cuentas.length > 0) {
      lines.push('• Cuentas de pago disponibles:');
      for (const c of cuentas) {
        lines.push(`  - *${c.tipo}* (${c.titular}): ${c.numero}`);
      }
    }
  }

  return lines.join('\n');
}

export function formatRestaurantOfferForAi(settings: Required<ReservationSettings>, currencySymbol = 'S/'): string {
  const lines: string[] = [];
  const activeDishes = settings.platillos_menu.filter((pl) => pl.activo !== false);
  if (activeDishes.length > 0) {
    lines.push('CARTA DE PLATILLOS DISPONIBLES:');
    const byCategory = new Map<string, RestaurantDishItem[]>();
    for (const pl of activeDishes) {
      const cat = pl.categoria?.trim() || 'Carta General';
      const arr = byCategory.get(cat) ?? [];
      arr.push(pl);
      byCategory.set(cat, arr);
    }
    for (const [cat, dishList] of byCategory.entries()) {
      lines.push(`[${cat}]`);
      for (const pl of dishList) {
        const price = pl.precio > 0 ? `${currencySymbol} ${pl.precio.toFixed(2)}` : 'consultar precio';
        const desc = pl.descripcion ? ` (${pl.descripcion})` : '';
        lines.push(`- ${pl.nombre}: ${price}${desc}`);
      }
    }
  }

  const activeExtras = settings.adicionales_menu.filter((ad) => ad.activo !== false);
  if (activeExtras.length > 0) {
    lines.push('ADICIONALES Y EXTRAS:');
    for (const ad of activeExtras) {
      const cat = ad.categoria ? ` [${ad.categoria}]` : '';
      const price = ad.precio > 0 ? `${currencySymbol} ${ad.precio.toFixed(2)}` : 'cortesía / consultar';
      lines.push(`- ${ad.nombre}${cat}: ${price}`);
    }
  }

  const activePromos = settings.promociones.filter((p) => p.activo !== false);
  if (activePromos.length > 0) {
    lines.push('COMBOS Y PROMOCIONES DEL RESTAURANTE:');
    for (const p of activePromos) {
      const parts: string[] = [];
      if (p.precio > 0) parts.push(`${currencySymbol} ${p.precio.toFixed(2)}`);
      if (p.personas) parts.push(`${p.personas} persona(s)`);
      if (p.tipo_habitacion) parts.push(`Platillo principal: ${p.tipo_habitacion}`);
      if (p.servicios_incluidos?.length) parts.push(`Incluye: ${p.servicios_incluidos.join(', ')}`);
      if (p.vigencia) parts.push(`Vigencia: ${p.vigencia}`);
      if (p.descripcion) parts.push(p.descripcion);
      lines.push(`- ${p.nombre}${parts.length ? `: ${parts.join(' | ')}` : ''}`);
    }
  }

  if (settings.servicios.length > 0) {
    lines.push(`AMBIENTES / ZONAS Y EXPERIENCIAS: ${settings.servicios.join(', ')}`);
  }
  return lines.join('\n');
}

export function findMatchingRestaurantDish(
  settings: Required<ReservationSettings>,
  query?: string | null,
): RestaurantDishItem | undefined {
  const q = normalizeText(query ?? '').trim();
  if (!q) return undefined;
  const active = settings.platillos_menu.filter((pl) => pl.activo !== false);
  const exact = active.find((pl) => normalizeText(pl.nombre) === q);
  if (exact) return exact;
  return active.find((pl) => {
    const pn = normalizeText(pl.nombre);
    return pn.includes(q) || q.includes(pn);
  });
}

export function formatRestaurantPackageWhatsAppMessage(
  tenant: Tenant,
  opts: {
    settings?: Required<ReservationSettings>;
    promo?: HotelPromotion;
    dish?: RestaurantDishItem;
    customerName?: string | null;
    includePaymentAccounts?: boolean;
    header?: string;
  } = {},
): string {
  const settings = opts.settings ?? getReservationSettings(tenant);
  const promo = opts.promo;
  const dish =
    opts.dish ??
    findMatchingRestaurantDish(settings, promo?.tipo_habitacion);
  const symbol = tenant.currency_symbol || 'S/';

  const lines: string[] = [];
  if (opts.header) {
    lines.push(opts.header);
  } else {
    const saludo = opts.customerName?.trim()
      ? `Hola ${opts.customerName.trim()}, aquí`
      : 'Aquí';
    lines.push(`${saludo} tienes la carta y detalle en *${tenant.name}*:`);
  }

  if (promo?.nombre) {
    lines.push(`• Combo / Promoción: *${promo.nombre}*`);
  }
  if (dish?.nombre) {
    const cat = dish.categoria ? ` (${dish.categoria})` : '';
    lines.push(`• Platillo: *${dish.nombre}*${cat}`);
  }
  if (!promo && !dish) {
    const offerBlock = formatRestaurantOfferForAi(settings, symbol);
    if (offerBlock) lines.push(offerBlock);
  }

  const included = promo?.servicios_incluidos?.filter(Boolean) ?? [];
  if (included.length > 0) {
    lines.push(`• Incluye: ${included.join(', ')}`);
  }
  if (promo?.vigencia) {
    lines.push(`• Horario / Vigencia: ${promo.vigencia}`);
  }
  if (promo?.descripcion || dish?.descripcion) {
    lines.push(`• Descripción: ${[promo?.descripcion, dish?.descripcion].filter(Boolean).join(' · ')}`);
  }

  const totalAmount =
    promo && promo.precio > 0
      ? promo.precio
      : dish && dish.precio > 0
        ? dish.precio
        : undefined;
  if (totalAmount !== undefined && totalAmount > 0) {
    lines.push(`• Precio: *${symbol} ${totalAmount.toFixed(2)}*`);
  }

  const activeExtras = settings.adicionales_menu.filter((ad) => ad.activo !== false);
  if ((promo || dish) && activeExtras.length > 0) {
    const extrasText = activeExtras
      .slice(0, 8)
      .map((ad) => `${ad.nombre} (${symbol} ${ad.precio.toFixed(2)})`)
      .join(', ');
    lines.push(`• Adicionales disponibles: ${extrasText}`);
  }

  lines.push(`• Horario de atención: ${describeSchedule(settings)}`);
  if (tenant.business_profile.direccion) {
    lines.push(`• Dirección: ${tenant.business_profile.direccion}`);
  }

  if (opts.includePaymentAccounts) {
    if (settings.politica_pago) {
      lines.push(`• Política de reserva: ${settings.politica_pago}`);
    }
    const cuentas = tenant.business_profile.cuentas_pago ?? [];
    if (cuentas.length > 0) {
      lines.push('• Cuentas para pagos o adelantos:');
      for (const c of cuentas) {
        lines.push(`  - *${c.tipo}* (${c.titular}): ${c.numero}`);
      }
    }
  }

  return lines.join('\n');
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

function normalizeCompare(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** Verifica disponibilidad de habitaciones/unidades para hoteles (multi-noche con check-in/out) */
function checkHotelRoomAvailability(
  tenant: Tenant,
  fechaEntrada: string,
  _hora: string,
  noches: number,
  excludeId?: string,
  roomType?: string | null,
): { ok: boolean; habitacion?: string; reason?: SlotCheckReason; message?: string } {
  const s = getReservationSettings(tenant);
  const allUnits =
    s.habitaciones_unidades.length > 0
      ? s.habitaciones_unidades
      : s.habitaciones_tipos.length > 0
        ? expandRoomUnitsFromTypes(s.habitaciones_tipos)
        : s.capacidad > 1
          ? Array.from({ length: s.capacidad }, (_, i) => `Unidad ${i + 1}`)
          : ['Habitación única'];

  let unidades = allUnits;
  if (roomType?.trim()) {
    const target = normalizeCompare(roomType);
    const matching = allUnits.filter((u) => {
      const nu = normalizeCompare(u);
      return nu === target || nu.startsWith(`${target} #`) || nu.includes(target);
    });
    if (matching.length > 0) {
      unidades = matching;
    }
  }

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
        message: roomType?.trim()
          ? `No hay habitaciones "${roomType.trim()}" libres para la noche del ${formatFechaHumana(nightDate)}.`
          : `No hay habitaciones libres para la noche del ${formatFechaHumana(nightDate)}.`,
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
  opts: { excludeId?: string; at?: Date; noches?: number; roomType?: string | null } = {},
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

  // Para hoteles, usar verificación por habitación/unidad cuando hay múltiples habitaciones o multi-noche
  const noches = opts.noches && opts.noches > 1 ? opts.noches : 1;
  if (s.tipo_reserva === 'hotel_hospedaje' && (noches > 1 || s.habitaciones_unidades.length > 0 || s.habitaciones_tipos.length > 0)) {
    const roomCheck = checkHotelRoomAvailability(tenant, fecha, hora, noches, opts.excludeId, opts.roomType);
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
  extras?: ReservationExtraLine[];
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

export function parseReservationExtras(raw?: string | null): ReservationExtraLine[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it) => it && typeof it.nombre === 'string' && it.nombre.trim())
      .map((it) => ({
        nombre: String(it.nombre).trim(),
        cantidad: Math.max(1, Math.round(Number(it.cantidad) || 1)),
        precio: Math.max(0, Number(it.precio) || 0),
      }));
  } catch {
    return [];
  }
}

export function sumReservationExtras(extras: ReservationExtraLine[] | undefined | null): number {
  if (!extras?.length) return 0;
  return Number(extras.reduce((acc, it) => acc + Math.max(1, it.cantidad || 1) * Math.max(0, it.precio || 0), 0).toFixed(2));
}

export function formatExtrasForAi(settings: Required<ReservationSettings>, currencySymbol = 'S/'): string {
  const active = (settings.adicionales_menu ?? []).filter((ad) => ad.activo !== false && ad.nombre?.trim());
  if (!active.length) return '';
  const heading =
    settings.tipo_reserva === 'clinica_medica'
      ? 'MEDICAMENTOS, INSUMOS Y EXTRAS COBRABLES:'
      : settings.tipo_reserva === 'barber_estetica'
        ? 'BEBIDAS, PRODUCTOS Y EXTRAS ADICIONALES:'
        : settings.tipo_reserva === 'salon_servicio'
          ? 'EXTRAS, CATERING Y ADICIONALES PARA EVENTO/REUNIÓN:'
          : 'EXTRAS Y ADICIONALES COBRABLES:';
  const lines = [heading];
  for (const ad of active) {
    const cat = ad.categoria ? ` [${ad.categoria}]` : '';
    const price = ad.precio > 0 ? `${currencySymbol} ${ad.precio.toFixed(2)}` : 'Consultar';
    lines.push(`- ${ad.nombre}${cat}: ${price}`);
  }
  return lines.join('\n');
}

export function detectMatchingReservationExtras(
  settings: Required<ReservationSettings>,
  text: string,
): ReservationExtraLine[] {
  const active = (settings.adicionales_menu ?? []).filter((ad) => ad.activo !== false && ad.nombre?.trim());
  if (!active.length || !text.trim()) return [];
  const normText = normalizeCompare(text);
  const found: ReservationExtraLine[] = [];
  for (const ad of active) {
    const normName = normalizeCompare(ad.nombre);
    if (!normName || normName.length < 3) continue;
    const matched = normText.includes(normName);
    if (!matched) continue;
    const escaped = normName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const qtyMatch = normText.match(new RegExp(`\\b(\\d{1,2})\\s*(?:x|unid(?:ades)?|botellas?|vasos?|dosis|frascos?|cajas?)?\\s*${escaped}`));
    const qty = qtyMatch ? Math.max(1, Math.min(50, Number(qtyMatch[1]) || 1)) : 1;
    found.push({
      nombre: ad.nombre.trim(),
      cantidad: qty,
      precio: Math.max(0, Number(ad.precio) || 0),
    });
  }
  return found;
}

export function estimateReservationAmount(
  tenant: Tenant,
  settings: Required<ReservationSettings>,
  servicio?: string | null,
  noches = 1,
  tipoPromocion?: string | null,
  extras?: ReservationExtraLine[],
): number | null {
  const nights = Math.max(1, Math.round(noches || 1));
  const multiplier = settings.tipo_reserva === 'hotel_hospedaje' ? nights : 1;
  const extrasTotal = sumReservationExtras(extras);

  const withExtras = (base: number | null): number | null => {
    const total = (base ?? 0) + extrasTotal;
    return total > 0 ? Number(total.toFixed(2)) : null;
  };

  if (settings.pago_modalidad === 'adelanto_fijo' && settings.monto_adelanto > 0) {
    return withExtras(Number((settings.monto_adelanto * multiplier).toFixed(2)));
  }

  const promoKey = normalizeCompare(tipoPromocion || servicio || '');
  if (promoKey && settings.promociones.length > 0) {
    const matchedPromo = settings.promociones.find((p) => {
      if (p.activo === false) return false;
      const pn = normalizeCompare(p.nombre);
      return promoKey === pn || promoKey.includes(pn) || pn.includes(promoKey);
    });
    if (matchedPromo && matchedPromo.precio > 0) {
      const promoNights = Math.max(1, matchedPromo.noches ?? 1);
      const total = nights <= promoNights ? matchedPromo.precio : (matchedPromo.precio / promoNights) * nights;
      return withExtras(Number(total.toFixed(2)));
    }
  }

  if (servicio && settings.habitaciones_tipos.length > 0) {
    const srvNorm = normalizeCompare(servicio);
    const matchedRoom = settings.habitaciones_tipos.find((rt) => {
      const rn = normalizeCompare(rt.nombre);
      return srvNorm === rn || srvNorm.includes(rn) || rn.includes(srvNorm);
    });
    if (matchedRoom && matchedRoom.precio_noche > 0) {
      return withExtras(Number((matchedRoom.precio_noche * multiplier).toFixed(2)));
    }
  }

  if (servicio && settings.servicios_catalogo.length > 0) {
    const matchedService = findMatchingBeautyService(settings, servicio);
    if (matchedService && matchedService.precio > 0) {
      return withExtras(Number(matchedService.precio.toFixed(2)));
    }
  }

  if (servicio && settings.platillos_menu.length > 0) {
    const matchedDish = findMatchingRestaurantDish(settings, servicio);
    if (matchedDish && matchedDish.precio > 0) {
      return withExtras(Number(matchedDish.precio.toFixed(2)));
    }
  }

  if (servicio) {
    const inlinePrice = servicio.match(/(?:s\/\.?|usd|\$)\s*(\d+(?:[.,]\d{1,2})?)/i);
    if (inlinePrice) {
      const n = Number(inlinePrice[1].replace(',', '.'));
      if (Number.isFinite(n) && n > 0) return withExtras(Number((n * multiplier).toFixed(2)));
    }
    const hits = searchCatalog(tenant.id, servicio, { limit: 3 });
    if (hits.length > 0) {
      const pub = toPublicItem(tenant.id, hits[0]);
      const firstPrice = Object.values(pub.precios)[0];
      if (typeof firstPrice === 'number' && firstPrice > 0) {
        return withExtras(Number((firstPrice * multiplier).toFixed(2)));
      }
    }
  }
  if (settings.monto_adelanto > 0) {
    return withExtras(Number((settings.monto_adelanto * multiplier).toFixed(2)));
  }
  return extrasTotal > 0 ? extrasTotal : null;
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
    // Para hoteles, pasar noches y tipo de habitación a checkSlot para verificación multi-noche
    const check = checkSlot(tenant, input.fecha, input.hora, { at: input.at, noches, roomType: input.servicio });
    if (!check.ok) return { ok: false, reason: check.reason, message: check.message };
  }

  const db = getDb();
  const now = new Date().toISOString();
  const id = randomId('res');

  const extrasList: ReservationExtraLine[] = Array.isArray(input.extras)
    ? input.extras
        .filter((it) => it && typeof it.nombre === 'string' && it.nombre.trim())
        .map((it) => ({
          nombre: it.nombre.trim(),
          cantidad: Math.max(1, Math.round(Number(it.cantidad) || 1)),
          precio: Math.max(0, Number(it.precio) || 0),
        }))
    : [];
  const extrasJson = extrasList.length > 0 ? JSON.stringify(extrasList) : null;
  const extrasTotal = sumReservationExtras(extrasList);

  const paymentStatus: ReservationPaymentStatus =
    input.payment_status ?? (s.requiere_pago ? (input.source === 'panel' && input.status === 'CONFIRMADA' ? 'PAGADO' : 'PENDIENTE_PAGO') : 'NO_REQUIERE');
  const promoLabel = input.tipo_promocion?.trim() || input.promocion?.trim() || null;
  const paymentAmount =
    input.payment_amount !== undefined
      ? input.payment_amount
      : s.requiere_pago || extrasTotal > 0
        ? estimateReservationAmount(tenant, s, input.servicio, noches, promoLabel, extrasList)
        : null;
  const status: ReservationRow['status'] =
    s.requiere_pago && paymentStatus !== 'PAGADO' && input.source === 'whatsapp'
      ? 'PENDIENTE'
      : input.status ?? (input.source === 'panel' || s.auto_confirmar ? 'CONFIRMADA' : 'PENDIENTE');
  const ticketNumero = s.tipo_reserva === 'hotel_hospedaje' || input.generate_ticket ? nextTicketNumero(tenant.id) : null;

  // Determinar habitación/unidad sugerida para hoteles
  let habitacionAsignada = input.habitacion_unidad?.trim() || null;
  if (s.tipo_reserva === 'hotel_hospedaje' && !habitacionAsignada) {
    const check = checkSlot(tenant, input.fecha, input.hora, { at: input.at, noches, roomType: input.servicio });
    habitacionAsignada = check.habitacion_sugerida || null;
  }

  // Determinar duración del turno (si es Barber & Estética, usar duración del servicio seleccionado si existe)
  const matchedBeauty = s.tipo_reserva === 'barber_estetica' ? findMatchingBeautyService(s, input.servicio) : undefined;
  const effectiveDuration =
    input.duracion_min && input.duracion_min > 0
      ? Math.round(input.duracion_min)
      : matchedBeauty?.duracion_min && matchedBeauty.duracion_min > 0
        ? matchedBeauty.duracion_min
        : s.duracion_min;

  for (let attempt = 0; attempt < 3; attempt++) {
    const codigo = nextCodigo(tenant.id);
    try {
      // Usar transacción para evitar race conditions
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO reservations (id, tenant_id, conversation_id, customer_id, codigo, customer_name, customer_phone, customer_dni, customer_address, servicio,
             promocion, ticket_numero, habitacion_unidad, tipo_promocion, fecha, hora, duracion_min, personas, noches, fecha_salida, payment_status, payment_amount, payment_ref, motivo_consulta, extras_json, notas, status, source, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
          effectiveDuration,
          input.personas && input.personas > 0 ? Math.min(999, Math.round(input.personas)) : 1,
          noches,
          fechaSalida,
          paymentStatus,
          paymentAmount,
          input.payment_ref?.trim() || null,
          input.motivo_consulta?.trim() || null,
          extrasJson,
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
  extras?: ReservationExtraLine[];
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
  const extrasList = parseReservationExtras(updated.extras_json);
  const extrasBlock = extrasList.length
    ? `• Extras: ${extrasList.map((ex) => `${ex.cantidad}x ${ex.nombre} (${symbol} ${(ex.cantidad * ex.precio).toFixed(2)})`).join(', ')}\n`
    : '';
  const msg =
    settings.tipo_reserva === 'hotel_hospedaje'
      ? `${formatHotelPackageWhatsAppMessage(tenant, {
          settings,
          reservation: updated,
          includePaymentAccounts: false,
          header: `Pago confirmado en *${tenant.name}*. Tu reserva *${updated.codigo}* quedó *CONFIRMADA*:`,
        })}\n${extrasBlock}¡Te esperamos!`
      : `Pago confirmado en ${tenant.name}. Tu ${settings.etiqueta.toLowerCase()} *${updated.codigo}* quedó *CONFIRMADA*:\n` +
        `• Fecha: ${formatFechaHumana(updated.fecha)} a las ${formatHoraHumana(updated.hora)}\n` +
        (updated.noches > 1 && updated.fecha_salida ? `• Estadía: ${updated.noches} noches (Salida: ${formatFechaHumana(updated.fecha_salida)})\n` : '') +
        (updated.servicio ? `• Servicio: ${updated.servicio}\n` : '') +
        extrasBlock +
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

export function listPendingVerificationReservations(tenantId: string): ReservationRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM reservations
       WHERE tenant_id = ? AND payment_status = 'COMPROBANTE_RECIBIDO' AND status != 'CANCELADA'
       ORDER BY updated_at DESC LIMIT 25`,
    )
    .all(tenantId) as ReservationRow[];
}

export async function rejectReservationPayment(
  tenant: Tenant,
  reservationId: string,
  note?: string,
): Promise<{ ok: boolean; reservation?: ReservationRow; whatsappSent: boolean; message?: string }> {
  const current = getReservation(tenant.id, reservationId);
  if (!current) return { ok: false, whatsappSent: false, message: 'Reserva no encontrada' };
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE reservations
       SET payment_status = 'PENDIENTE_PAGO', status = 'PENDIENTE', updated_at = ?
       WHERE tenant_id = ? AND id = ?`,
    )
    .run(now, tenant.id, reservationId);
  const updated = getReservation(tenant.id, reservationId)!;
  const settings = getReservationSettings(tenant);
  const msg =
    `Hola${updated.customer_name ? ` ${updated.customer_name}` : ''}, revisamos el comprobante enviado para tu ${settings.etiqueta.toLowerCase()} *${updated.codigo}* (${formatFechaHumana(updated.fecha)} ${formatHoraHumana(updated.hora)}), pero aún no logramos confirmar el abono.` +
    (note?.trim() ? `\nObservación: ${note.trim()}` : '') +
    `\nPor favor envíanos una captura más clara del comprobante o el número de operación para validar tu reserva.`;

  let whatsappSent = false;
  const digits = (updated.customer_phone ?? '').replace(/[^\d]/g, '');
  if (tenant.openwa_session_id && digits.length >= 7) {
    const conv = updated.conversation_id
      ? (getDb().prepare('SELECT chat_id FROM conversations WHERE id = ?').get(updated.conversation_id) as { chat_id: string } | undefined)
      : undefined;
    const chatTarget = conv?.chat_id || `${digits}@c.us`;
    const sendRes = await sendTextWithFallback(tenant.openwa_session_id, chatTarget, msg, { phone: digits, wa_id: digits });
    whatsappSent = sendRes.ok;
    if (updated.conversation_id && sendRes.ok) {
      getDb()
        .prepare('INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(randomId('msg'), tenant.id, updated.conversation_id, 'out', 'text', msg, JSON.stringify({ reservationPaymentRejected: updated.codigo }), now);
    }
  }
  return { ok: true, reservation: updated, whatsappSent };
}

export function updateReservationExtras(
  tenant: Tenant,
  reservationId: string,
  extras: ReservationExtraLine[],
  recalculateAmount = true,
): ReservationRow | null {
  const current = getReservation(tenant.id, reservationId);
  if (!current) return null;
  const cleaned = extras
    .filter((it) => it && typeof it.nombre === 'string' && it.nombre.trim())
    .map((it) => ({
      nombre: it.nombre.trim(),
      cantidad: Math.max(1, Math.round(Number(it.cantidad) || 1)),
      precio: Math.max(0, Number(it.precio) || 0),
    }));
  const extrasJson = cleaned.length > 0 ? JSON.stringify(cleaned) : null;
  let nextAmount = current.payment_amount;
  if (recalculateAmount) {
    const settings = getReservationSettings(tenant);
    const oldExtrasTotal = sumReservationExtras(parseReservationExtras(current.extras_json));
    const baseFromCurrent = current.payment_amount !== null ? Math.max(0, current.payment_amount - oldExtrasTotal) : null;
    if (baseFromCurrent !== null && baseFromCurrent > 0) {
      nextAmount = Number((baseFromCurrent + sumReservationExtras(cleaned)).toFixed(2));
    } else {
      nextAmount = estimateReservationAmount(
        tenant,
        settings,
        current.servicio,
        current.noches,
        current.promocion ?? current.tipo_promocion,
        cleaned,
      );
    }
  }
  getDb()
    .prepare('UPDATE reservations SET extras_json = ?, payment_amount = ?, updated_at = ? WHERE tenant_id = ? AND id = ?')
    .run(extrasJson, nextAmount, new Date().toISOString(), tenant.id, reservationId);
  return getReservation(tenant.id, reservationId);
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

// ── Recordatorios de Citas (1 día antes y 1 hora antes) ──────────────────
export type ReminderStage = 'day_before' | 'hour_before' | 'manual';

export function buildReservationReminderMessage(
  tenant: Tenant,
  row: ReservationRow,
  stage: ReminderStage = 'manual',
): string {
  const settings = getReservationSettings(tenant);
  const vertical = settings.tipo_reserva;
  const label = settings.etiqueta.toLowerCase();
  const nombre = row.customer_name?.trim() || 'estimado cliente';
  const fechaTxt = formatFechaHumana(row.fecha);
  const horaTxt = formatHoraHumana(row.hora);
  const addressLine = tenant.business_profile.direccion ? `\n• Dirección: ${tenant.business_profile.direccion}` : '';

  if (vertical === 'hotel_hospedaje') {
    if (stage === 'hour_before') {
      const promo = findMatchingHotelPromotion(settings, row.promocion ?? row.tipo_promocion);
      const room = findMatchingHotelRoomType(settings, row.servicio ?? promo?.tipo_habitacion);
      const pkgDetails = formatHotelPackageWhatsAppMessage(tenant, {
        settings,
        promo,
        roomType: room,
        reservation: row,
        includePaymentAccounts: row.payment_status === 'PENDIENTE_PAGO',
        header: `⏰ *Tu check-in es en 1 hora* — *${tenant.name}*\nHola ${nombre}, te esperamos muy pronto con los detalles de tu estadía:`,
      });
      return `${pkgDetails}\n¡Buen viaje hacia el hotel!`;
    }
    const header =
      stage === 'day_before'
        ? `📅 *Recordatorio: tu check-in es mañana* — *${tenant.name}*\nHola ${nombre}, te compartimos toda la información de tu reserva y paquete:`
        : `Recordatorio de *${tenant.name}* para ${nombre}:`;
    return `${formatHotelPackageWhatsAppMessage(tenant, {
      settings,
      reservation: row,
      includePaymentAccounts: row.payment_status === 'PENDIENTE_PAGO',
      header,
    })}\nSi necesitas algún servicio adicional antes de llegar, escríbenos por aquí. ¡Te esperamos!`;
  }

  if (vertical === 'clinica_medica') {
    const clinical = getDb()
      .prepare(
        `SELECT diagnostico, tratamiento, receta_medica, indicaciones
         FROM medical_records
         WHERE tenant_id = ? AND (reservation_id = ? OR (customer_id = ? AND ? IS NOT NULL))
         ORDER BY CASE WHEN reservation_id = ? THEN 0 ELSE 1 END, fecha DESC, created_at DESC
         LIMIT 1`,
      )
      .get(tenant.id, row.id, row.customer_id ?? '', row.customer_id ?? null, row.id) as
      | { diagnostico?: string | null; tratamiento?: string | null; receta_medica?: string | null; indicaciones?: string | null }
      | undefined;

    const tratamientoLine =
      clinical?.tratamiento || row.servicio
        ? `\n• Tratamiento / Consulta: *${clinical?.tratamiento || row.servicio}*`
        : '';
    const motivoLine = row.motivo_consulta ? `\n• Motivo: ${row.motivo_consulta}` : '';
    const recetaLine = clinical?.receta_medica ? `\n• Medicación indicada: ${clinical.receta_medica}` : '';
    const indicLine = clinical?.indicaciones ? `\n• Indicaciones previas: ${clinical.indicaciones}` : '';
    const notasLine = row.notas ? `\n• Notas: ${row.notas}` : '';

    if (stage === 'hour_before') {
      return (
        `⏰ *Recordatorio: tu ${label} es en 1 hora* — *${tenant.name}*\n` +
        `Hola ${nombre}, te recordamos que hoy *${fechaTxt}* a las *${horaTxt}* tienes tu ${label} (*${row.codigo}*).` +
        tratamientoLine +
        indicLine +
        addressLine +
        `\nPor favor llega 10 minutos antes. ¡Te esperamos!`
      );
    }

    if (stage === 'day_before') {
      return (
        `📅 *Recordatorio: tu ${label} es mañana* — *${tenant.name}*\n` +
        `Hola ${nombre}, te recordamos tu ${label} (*${row.codigo}*) programada para mañana *${fechaTxt}* a las *${horaTxt}*.` +
        tratamientoLine +
        motivoLine +
        recetaLine +
        indicLine +
        notasLine +
        addressLine +
        `\nPor favor confírmanos tu asistencia respondiendo a este mensaje.`
      );
    }

    return (
      `Recordatorio de *${tenant.name}*: Hola ${nombre}, te recordamos tu ${label} *${row.codigo}* para el *${fechaTxt}* a las *${horaTxt}*` +
      `${row.servicio ? ` (${row.servicio})` : ''}.` +
      indicLine +
      addressLine +
      `\n¡Te esperamos!`
    );
  }

  const restaurantPartyLine =
    vertical === 'restaurante' && row.personas > 0
      ? `\n• Mesa para: *${row.personas} persona(s)*`
      : '';

  if (stage === 'hour_before') {
    return (
      `⏰ *Tu ${label} es en 1 hora* — *${tenant.name}*\n` +
      `Hola ${nombre}, te esperamos hoy *${fechaTxt}* a las *${horaTxt}* (*${row.codigo}*` +
      `${row.servicio ? ` · ${row.servicio}` : ''}).` +
      restaurantPartyLine +
      addressLine
    );
  }

  if (stage === 'day_before') {
    return (
      `📅 *Recordatorio: tu ${label} es mañana* — *${tenant.name}*\n` +
      `Hola ${nombre}, te recordamos tu ${label} *${row.codigo}* para mañana *${fechaTxt}* a las *${horaTxt}*` +
      `${row.servicio ? ` (${row.servicio})` : ''}.` +
      restaurantPartyLine +
      addressLine +
      `\n¡Te esperamos!`
    );
  }

  return (
    `Recordatorio de ${tenant.name}: Hola ${nombre}, ` +
    `te recordamos tu ${label} *${row.codigo}* para el *${fechaTxt}* a las *${horaTxt}*` +
    `${row.servicio ? ` (${row.servicio})` : ''}.${restaurantPartyLine} ¡Te esperamos!`
  );
}

export async function sendReservationReminder(
  tenant: Tenant,
  reservationId: string,
  opts: { stage?: ReminderStage; forceLive?: boolean } = {},
): Promise<{ ok: boolean; sentViaWhatsApp: boolean; waMeUrl: string | null; message: string; error?: string }> {
  const row = getReservation(tenant.id, reservationId);
  if (!row) return { ok: false, sentViaWhatsApp: false, waMeUrl: null, message: '', error: 'Reserva no encontrada' };

  const stage: ReminderStage = opts.stage ?? 'manual';
  const msg = buildReservationReminderMessage(tenant, row, stage);

  const digits = (row.customer_phone ?? '').replace(/[^\d]/g, '');
  const waMeUrl = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(msg)}` : null;

  // Si no hay OpenWA configurado, el transporte mock responde "ok" sin entregar nada.
  // En ese caso no se marca como enviado: el panel ofrece abrir WhatsApp Web con el mensaje.
  let sentViaWhatsApp = false;
  if (digits && tenant.openwa_session_id && (opts.forceLive || isWhatsAppLive())) {
    const conv = row.conversation_id
      ? (getDb().prepare('SELECT chat_id FROM conversations WHERE id = ?').get(row.conversation_id) as { chat_id: string } | undefined)
      : undefined;
    const targetChatId = conv?.chat_id || `${digits}@c.us`;
    const res = await sendTextWithFallback(tenant.openwa_session_id, targetChatId, msg, {
      phone: digits,
      wa_id: digits,
    });
    sentViaWhatsApp = res.ok;
  }

  if (sentViaWhatsApp) {
    const now = new Date().toISOString();
    if (stage === 'day_before') {
      getDb()
        .prepare('UPDATE reservations SET reminded_day_before_at = ?, reminded_at = COALESCE(reminded_at, ?), updated_at = ? WHERE id = ?')
        .run(now, now, now, row.id);
    } else if (stage === 'hour_before') {
      getDb()
        .prepare('UPDATE reservations SET reminded_hour_before_at = ?, reminded_at = ?, updated_at = ? WHERE id = ?')
        .run(now, now, now, row.id);
    } else {
      getDb().prepare('UPDATE reservations SET reminded_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
    }

    if (row.conversation_id) {
      getDb()
        .prepare('INSERT INTO messages (id, tenant_id, conversation_id, direction, kind, body, payload, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(randomId('msg'), tenant.id, row.conversation_id, 'out', 'text', msg, JSON.stringify({ reservationReminder: row.codigo, stage }), now);
    }
  }

  return { ok: true, sentViaWhatsApp, waMeUrl, message: msg };
}

export async function runAppointmentReminderSweep(
  opts: { now?: Date; forceLive?: boolean } = {},
): Promise<{ total: number; dayBefore: number; hourBefore: number }> {
  if (!opts.forceLive && !isWhatsAppLive()) return { total: 0, dayBefore: 0, hourBefore: 0 };
  const db = getDb();
  const tenantRows = db
    .prepare(`SELECT * FROM tenants WHERE status IN ('ACTIVO','PRUEBA') AND openwa_session_id IS NOT NULL`)
    .all() as TenantRow[];
  let dayBefore = 0;
  let hourBefore = 0;
  const referenceDate = opts.now ?? new Date();

  for (const raw of tenantRows) {
    const tenant = parseTenant(raw);
    if (!allowsReservations(tenant)) continue;
    const settings = getReservationSettings(tenant);
    if (!settings.auto_recordatorio) continue;

    const nowZ = nowInZone(settings.zona_horaria, referenceDate);
    const today = nowZ.date;
    const tomorrow = addDays(today, 1);

    // Etapa 1: Recordatorio 1 día antes de la consulta/tratamiento/reserva
    const dueTomorrow = db
      .prepare(
        `SELECT id FROM reservations
         WHERE tenant_id = ? AND fecha = ? AND status IN ('PENDIENTE','CONFIRMADA')
           AND reminded_day_before_at IS NULL AND customer_phone IS NOT NULL AND customer_phone != ''
         LIMIT 50`,
      )
      .all(tenant.id, tomorrow) as { id: string }[];

    for (const r of dueTomorrow) {
      const res = await sendReservationReminder(tenant, r.id, { stage: 'day_before', forceLive: opts.forceLive }).catch(() => null);
      if (res?.sentViaWhatsApp) dayBefore++;
    }

    // Etapa 2: Recordatorio 1 hora antes de la cita / check-in del día de hoy (ventana >0 y <=75 min antes)
    const todayRows = db
      .prepare(
        `SELECT id, hora FROM reservations
         WHERE tenant_id = ? AND fecha = ? AND status IN ('PENDIENTE','CONFIRMADA')
           AND reminded_hour_before_at IS NULL AND customer_phone IS NOT NULL AND customer_phone != ''
         LIMIT 50`,
      )
      .all(tenant.id, today) as { id: string; hora: string }[];

    for (const r of todayRows) {
      if (!TIME_RE.test(r.hora)) continue;
      const diffMinutes = toMinutes(r.hora) - nowZ.minutes;
      if (diffMinutes > 0 && diffMinutes <= 75) {
        const res = await sendReservationReminder(tenant, r.id, { stage: 'hour_before', forceLive: opts.forceLive }).catch(() => null);
        if (res?.sentViaWhatsApp) hourBefore++;
      }
    }
  }

  return { total: dayBefore + hourBefore, dayBefore, hourBefore };
}
