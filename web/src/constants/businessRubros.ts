import type { ReservationVertical } from '../api/client';

export type OnboardingTipo = 'hotel' | 'medica' | 'reunion' | 'barber' | 'restaurante';
export type MedicoSubtipo = 'consultorio' | 'odontologia' | 'psicologia';

export interface BusinessRubroPreset {
  id: string;
  rubro: string;
  label: string;
  desc: string;
  icon: string;
  ejemplos: string[];
  resumen: string[];
  tipo: OnboardingTipo;
  medico_subtipo?: MedicoSubtipo;
  tipo_reserva: ReservationVertical;
  etiqueta: string;
  duracion_min: number;
  hora_inicio: string;
  hora_fin: string;
  dias: number[];
  servicios: string[];
  captura_historial_clinico: boolean;
  requiere_pago: boolean;
  pide_personas: boolean;
  auto_confirmar: boolean;
  aliases: string[];
}

export const BUSINESS_RUBRO_PRESETS: BusinessRubroPreset[] = [
  {
    id: 'odontologia',
    rubro: 'Consultorio Odontológico',
    label: 'Consultorio Odontológico',
    desc: 'Odontología general, ortodoncia, implantes, estética dental',
    icon: 'lucide:smile',
    ejemplos: ['Citas 30 min', 'Odontograma', 'Planes de tratamiento'],
    resumen: [
      'Horario 08:00-19:00, Lun-Vie',
      'Citas de 30 min, historial clínico + odontograma',
      'Servicios: Consulta odontológica, Limpieza dental, Control de ortodoncia, Urgencia dental',
      'Planes de tratamiento y recordatorios',
    ],
    tipo: 'medica',
    medico_subtipo: 'odontologia',
    tipo_reserva: 'clinica_medica',
    etiqueta: 'Cita odontológica',
    duracion_min: 30,
    hora_inicio: '08:00',
    hora_fin: '19:00',
    dias: [1, 2, 3, 4, 5],
    servicios: ['Consulta odontológica', 'Limpieza dental', 'Control de ortodoncia', 'Urgencia dental'],
    captura_historial_clinico: true,
    requiere_pago: false,
    pide_personas: false,
    auto_confirmar: false,
    aliases: [],
  },
  {
    id: 'consultorio_general',
    rubro: 'Consultorio General',
    label: 'Consultorio General',
    desc: 'Medicina general, pediatría, ginecología, dermatología, especialidades',
    icon: 'lucide:stethoscope',
    ejemplos: ['Citas 30 min', 'Historial clínico', 'Recetas y controles'],
    resumen: [
      'Horario 08:00-19:00, Lun-Vie',
      'Citas de 30 min, historial clínico activo',
      'Motivo de consulta, diagnóstico y recetas',
      'Planes de tratamiento y seguimientos',
    ],
    tipo: 'medica',
    medico_subtipo: 'consultorio',
    tipo_reserva: 'clinica_medica',
    etiqueta: 'Cita médica',
    duracion_min: 30,
    hora_inicio: '08:00',
    hora_fin: '19:00',
    dias: [1, 2, 3, 4, 5],
    servicios: ['Consulta general', 'Control', 'Urgencia', 'Seguimiento'],
    captura_historial_clinico: true,
    requiere_pago: false,
    pide_personas: false,
    auto_confirmar: false,
    aliases: ['Consultorio Médico General'],
  },
  {
    id: 'psicologia',
    rubro: 'Consultorio Psicológico',
    label: 'Consultorio Psicológico',
    desc: 'Psicología clínica, psiquiatría, terapia individual y de pareja',
    icon: 'lucide:brain',
    ejemplos: ['Sesiones 50 min', 'Historial clínico', 'Seguimiento terapéutico'],
    resumen: [
      'Horario 08:00-19:00, Lun-Vie',
      'Sesiones de 50 min, historial clínico activo',
      'Evaluación psicológica, evolución y plan terapéutico',
      'Recordatorios automáticos por WhatsApp',
    ],
    tipo: 'medica',
    medico_subtipo: 'psicologia',
    tipo_reserva: 'clinica_medica',
    etiqueta: 'Sesión psicológica',
    duracion_min: 50,
    hora_inicio: '08:00',
    hora_fin: '19:00',
    dias: [1, 2, 3, 4, 5],
    servicios: ['Sesión individual', 'Evaluación psicológica', 'Terapia de pareja', 'Seguimiento'],
    captura_historial_clinico: true,
    requiere_pago: false,
    pide_personas: false,
    auto_confirmar: false,
    aliases: ['Consultorio Psicológico / Psiquiatría'],
  },
  {
    id: 'hoteleria',
    rubro: 'Hotelería',
    label: 'Hotelería',
    desc: 'Hoteles, hostales, hospedajes, cabañas, apart-hoteles, resorts',
    icon: 'lucide:building-2',
    ejemplos: ['Multi-noche', 'Check-in / Check-out', 'Pago obligatorio'],
    resumen: [
      'Horario 08:00-22:00, todos los días',
      'Pago/adelanto obligatorio y estadías multi-noche',
      '5 habitaciones iniciales + 2 promociones de ejemplo',
      'Check-in 14:00 / Check-out 11:00',
    ],
    tipo: 'hotel',
    tipo_reserva: 'hotel_hospedaje',
    etiqueta: 'Reserva de habitación',
    duracion_min: 60,
    hora_inicio: '08:00',
    hora_fin: '22:00',
    dias: [0, 1, 2, 3, 4, 5, 6],
    servicios: ['Alojamiento', 'Desayuno incluido', 'Media pensión', 'Pensión completa'],
    captura_historial_clinico: false,
    requiere_pago: true,
    pide_personas: true,
    auto_confirmar: false,
    aliases: ['Hotelería / Hospedaje'],
  },
  {
    id: 'barber_estetica',
    rubro: 'Barber & Centro Estético',
    label: 'Barber & Centro Estético',
    desc: 'Barberías, salones de belleza, cortes, barba, manicure, pedicure y estética',
    icon: 'lucide:scissors',
    ejemplos: ['Cortes y Barba', 'Manicure y Estética', 'Combos y Citas'],
    resumen: [
      'Horario 09:00-21:00, Lun-Sáb',
      'Catálogo de cortes, barba, manicure y estética con precios y duración',
      'Combos promocionales con envío por WhatsApp',
      'Recordatorios automáticos por WhatsApp',
    ],
    tipo: 'barber',
    tipo_reserva: 'barber_estetica',
    etiqueta: 'Cita de atención',
    duracion_min: 45,
    hora_inicio: '09:00',
    hora_fin: '21:00',
    dias: [1, 2, 3, 4, 5, 6],
    servicios: ['Corte Fade / Degradado', 'Corte Clásico', 'Tratamiento de Barba', 'Manicure', 'Pedicure', 'Limpieza Facial'],
    captura_historial_clinico: false,
    requiere_pago: false,
    pide_personas: false,
    auto_confirmar: false,
    aliases: ['Barbería', 'Centro Estético', 'Barbería y Centro Estético', 'Salón de Belleza'],
  },
  {
    id: 'restaurante',
    rubro: 'Restaurante',
    label: 'Restaurante',
    desc: 'Restaurantes, cevicherías, parrillas, chifas, cafeterías: carta de platillos, adicionales y reserva de mesas',
    icon: 'lucide:utensils',
    ejemplos: ['Carta de platillos', 'Adicionales y extras', 'Mesas y comensales'],
    resumen: [
      'Horario 11:00-23:00, todos los días',
      'Reserva de mesas con fecha, hora y cantidad de comensales',
      'Carta de platillos con precios, adicionales/extras y combos',
      'Recordatorios automáticos por WhatsApp',
    ],
    tipo: 'restaurante',
    tipo_reserva: 'restaurante',
    etiqueta: 'Reserva de mesa',
    duracion_min: 90,
    hora_inicio: '11:00',
    hora_fin: '23:00',
    dias: [0, 1, 2, 3, 4, 5, 6],
    servicios: ['Mesa en salón', 'Mesa en terraza', 'Zona privada', 'Almuerzo ejecutivo', 'Cena especial', 'Celebración / Cumpleaños'],
    captura_historial_clinico: false,
    requiere_pago: false,
    pide_personas: true,
    auto_confirmar: false,
    aliases: ['Restaurante / Mesas', 'Cevichería', 'Parrilla', 'Pollería', 'Cafetería', 'Bistró', 'Gastronomía'],
  },
  {
    id: 'reuniones_evento',
    rubro: 'Reuniones para Evento',
    label: 'Reuniones para Evento',
    desc: 'Salones, eventos corporativos, talleres, capacitaciones y reuniones',
    icon: 'lucide:users',
    ejemplos: ['Sesiones 60 min', 'Asistentes', 'Auto-confirmación'],
    resumen: [
      'Horario 09:00-20:00, Lun-Sáb',
      'Reservas de 60 min con registro de asistentes',
      'Auto-confirmación activa y agenda flexible',
      'Recordatorios automáticos por WhatsApp',
    ],
    tipo: 'reunion',
    tipo_reserva: 'salon_servicio',
    etiqueta: 'Reserva de evento / reunión',
    duracion_min: 60,
    hora_inicio: '09:00',
    hora_fin: '20:00',
    dias: [1, 2, 3, 4, 5, 6],
    servicios: ['Reunión corporativa', 'Reserva de salón', 'Evento privado', 'Taller / Capacitación'],
    captura_historial_clinico: false,
    requiere_pago: false,
    pide_personas: true,
    auto_confirmar: true,
    aliases: ['Reuniones / Eventos / Salón'],
  },
];

function normalizeRubroKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function findBusinessRubroPreset(rubro?: string | null): BusinessRubroPreset | undefined {
  if (!rubro) return undefined;
  const target = normalizeRubroKey(rubro);
  if (!target) return undefined;
  return BUSINESS_RUBRO_PRESETS.find(
    (p) => normalizeRubroKey(p.rubro) === target || p.aliases.some((alias) => normalizeRubroKey(alias) === target),
  );
}

export function isKnownDropdownRubro(rubro?: string | null): boolean {
  return Boolean(findBusinessRubroPreset(rubro));
}
