import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import {
  api,
  type BeautyServiceItem,
  type BusinessMode,
  type CustomerRecord,
  type Reservation,
  type ReservationExtraLine,
  type ReservationPaymentStatus,
  type ReservationSettings,
  type ReservationVertical,
  type RestaurantDishItem,
  type RestaurantExtraItem,
  type TenantSummary,
  type HotelPromotion,
  type HotelRoomType,
} from '../../api/client';
import { ClinicalHistoryModal } from '../../components/ClinicalHistoryModal';
import { ModalDialog } from '../../components/ModalDialog';
import { ReservationCalendar } from '../../components/ReservationCalendar';
import { StatCard } from '../../components/StatCard';
import { StatusBadge } from '../../components/StatusBadge';

const DIAS_LABEL = [
  { id: 1, short: 'Lun' },
  { id: 2, short: 'Mar' },
  { id: 3, short: 'Mié' },
  { id: 4, short: 'Jue' },
  { id: 5, short: 'Vie' },
  { id: 6, short: 'Sáb' },
  { id: 0, short: 'Dom' },
];

const STATUS_OPTIONS: Reservation['status'][] = ['PENDIENTE', 'CONFIRMADA', 'COMPLETADA', 'CANCELADA', 'NO_ASISTIO'];

const PAYMENT_BADGE: Record<ReservationPaymentStatus, { label: string; cls: string }> = {
  NO_REQUIERE: { label: '', cls: '' },
  PENDIENTE_PAGO: { label: 'Pendiente pago', cls: 'bg-amber-100 text-amber-800' },
  COMPROBANTE_RECIBIDO: { label: 'Voucher recibido', cls: 'bg-blue-100 text-blue-800' },
  PAGADO: { label: 'Pagado', cls: 'bg-emerald-100 text-emerald-800' },
};

interface PlanProposal {
  sessionNumber: number;
  requestedDate: string;
  fecha: string;
  hora: string;
  status: 'libre' | 'ajustado' | 'sin_cupo';
  note?: string;
  availableSlots: string[];
}

const PROMO_SERVICE_CHIPS = [
  'Desayuno incluido',
  'Restaurante',
  'Transporte',
  'Todo incluido',
  'Tour guiado',
  'Spa / Piscina',
  'Late Check-out',
];

function buildUnitsFromRoomTypes(types: HotelRoomType[]): string[] {
  const units: string[] = [];
  for (const rt of types) {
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

const HOTEL_SERVICE_CHIPS = [
  'Desayuno incluido',
  'Restaurante',
  'Transporte / Traslado',
  'Cochera / Estacionamiento',
  'WiFi alta velocidad',
  'Lavandería',
  'Piscina',
  'Spa',
  'Room Service',
  'Tour guiado',
  'Pet Friendly',
  'Aire acondicionado',
];

const MEDICAL_SERVICE_CHIPS = [
  'Consulta general',
  'Control',
  'Urgencia',
  'Limpieza dental',
  'Ortodoncia',
  'Evaluación inicial',
  'Seguimiento',
];

const EVENT_SERVICE_CHIPS = [
  'Reunión corporativa',
  'Reserva de salón',
  'Evento privado',
  'Coffee break',
  'Proyector y audio',
  'Taller / Capacitación',
];

const BARBER_ESTETICA_SERVICE_CHIPS = [
  'Corte Clásico',
  'Corte Fade / Degradado',
  'Corte con tijera',
  'Tratamiento de Barba',
  'Toalla caliente',
  'Manicure',
  'Pedicure',
  'Limpieza Facial',
  'Depilación',
  'Coloración / Tinte',
  'Keratina / Alisado',
  'Cejas y Pestañas',
  'Masaje relajante',
];

const BEAUTY_SERVICE_CATEGORIES = [
  'Cortes',
  'Barba',
  'Manicure & Pedicure',
  'Estética Facial',
  'Coloración y Cabello',
  'Depilación',
  'Cejas y Pestañas',
  'Spa / Masajes',
  'Otros',
];

const BEAUTY_PROMO_CHIPS = [
  'Corte Fade',
  'Perfilado de Barba',
  'Toalla caliente',
  'Lavado y peinado',
  'Manicure Gel',
  'Pedicure Spa',
  'Limpieza Facial',
  'Mascarilla hidratante',
];

const DEFAULT_BEAUTY_SERVICES: BeautyServiceItem[] = [
  { nombre: 'Corte Fade / Degradado', categoria: 'Cortes', precio: 35, duracion_min: 40, descripcion: 'Degradado moderno con navaja y acabado profesional', activo: true },
  { nombre: 'Corte Clásico / Tijera', categoria: 'Cortes', precio: 30, duracion_min: 30, descripcion: 'Corte clásico con lavado y peinado', activo: true },
  { nombre: 'Tratamiento y Perfilado de Barba', categoria: 'Barba', precio: 25, duracion_min: 30, descripcion: 'Perfilado con navaja, toalla caliente e hidratación', activo: true },
  { nombre: 'Manicure Tradicional / Gel', categoria: 'Manicure & Pedicure', precio: 40, duracion_min: 45, descripcion: 'Limpieza, cutícula, esmaltado o acabado gel', activo: true },
  { nombre: 'Limpieza Facial Profunda', categoria: 'Estética Facial', precio: 80, duracion_min: 60, descripcion: 'Exfoliación, extracción suave, mascarilla e hidratación', activo: true },
];

const RESTAURANT_SERVICE_CHIPS = [
  'Mesa en salón',
  'Mesa en terraza',
  'Zona privada',
  'Almuerzo ejecutivo',
  'Cena especial',
  'Celebración / Cumpleaños',
  'Desayuno buffet',
  'Para llevar / Recojo',
];

const RESTAURANT_DISH_CATEGORIES = [
  'Entradas',
  'Platos de Fondo',
  'Parrillas & Especiales',
  'Marinos & Ceviches',
  'Pastas & Pizzas',
  'Sopas & Caldos',
  'Bebidas',
  'Postres',
  'Menú del Día',
  'Otros',
];

const RESTAURANT_EXTRA_CATEGORIES = [
  'Guarnición',
  'Porción Extra',
  'Salsa / Crema',
  'Bebida',
  'Envase / Empaque',
  'Otros',
];

const RESTAURANT_EXTRA_QUICK_CHIPS: Array<{ nombre: string; categoria: string; precio: number }> = [
  { nombre: 'Porción de papas fritas', categoria: 'Guarnición', precio: 10 },
  { nombre: 'Porción de arroz blanco', categoria: 'Guarnición', precio: 6 },
  { nombre: 'Extra queso', categoria: 'Porción Extra', precio: 7 },
  { nombre: 'Extra palta / aguacate', categoria: 'Porción Extra', precio: 8 },
  { nombre: 'Huevo frito adicional', categoria: 'Porción Extra', precio: 5 },
  { nombre: 'Crema huancaína / ají de la casa', categoria: 'Salsa / Crema', precio: 5 },
  { nombre: 'Gaseosa personal 500ml', categoria: 'Bebida', precio: 6 },
];

const RESTAURANT_PROMO_CHIPS = [
  'Entrada del día',
  'Plato de fondo',
  'Bebida / Refresco',
  'Guarnición',
  'Postre',
  'Jarra de Chicha 1L',
];

const DEFAULT_RESTAURANT_DISHES: RestaurantDishItem[] = [
  { nombre: 'Ceviche Clásico', categoria: 'Entradas', precio: 34, descripcion: 'Pesca del día marinada en limón, camote glaseado, choclo y cancha', activo: true },
  { nombre: 'Causa Limeña de Pollo', categoria: 'Entradas', precio: 22, descripcion: 'Papa amarilla prensada con ají amarillo, palta y pollo deshilachado', activo: true },
  { nombre: 'Lomo Saltado Clásico', categoria: 'Platos de Fondo', precio: 42, descripcion: 'Lomo fino salteado al wok con cebolla, tomate, papas fritas y arroz', activo: true },
  { nombre: 'Arroz con Mariscos', categoria: 'Platos de Fondo', precio: 45, descripcion: 'Arroz meloso con mixtura de mariscos y salsa criolla', activo: true },
  { nombre: 'Chicha Morada (Jarra 1L)', categoria: 'Bebidas', precio: 18, descripcion: 'Maíz morado natural con piña, canela y limón', activo: true },
  { nombre: 'Suspiro a la Limeña', categoria: 'Postres', precio: 16, descripcion: 'Manjar blanco artesanal coronado con merengue al oporto', activo: true },
];

const DEFAULT_RESTAURANT_EXTRAS: RestaurantExtraItem[] = [
  { nombre: 'Porción de papas fritas', categoria: 'Guarnición', precio: 10, activo: true },
  { nombre: 'Porción de arroz blanco', categoria: 'Guarnición', precio: 6, activo: true },
  { nombre: 'Extra palta / aguacate', categoria: 'Porción Extra', precio: 8, activo: true },
  { nombre: 'Crema huancaína / ají de la casa', categoria: 'Salsa / Crema', precio: 5, activo: true },
  { nombre: 'Gaseosa personal 500ml', categoria: 'Bebida', precio: 6, activo: true },
];

const DEFAULT_RESTAURANT_PROMOS: HotelPromotion[] = [
  {
    nombre: 'Menú Ejecutivo del Día',
    descripcion: 'Entrada + plato de fondo + refresco natural',
    precio: 28,
    tipo_habitacion: 'Lomo Saltado Clásico',
    servicios_incluidos: ['Entrada del día', 'Plato de fondo', 'Bebida / Refresco'],
    vigencia: 'Lun-Vie 12:00 a 16:00',
    personas: 1,
    activo: true,
  },
  {
    nombre: 'Combo Familiar para 4',
    descripcion: '2 entradas + 4 platos de fondo + jarra de chicha morada',
    precio: 145,
    tipo_habitacion: 'Ceviche Clásico',
    servicios_incluidos: ['Entrada del día', 'Plato de fondo', 'Jarra de Chicha 1L'],
    vigencia: 'Fines de semana',
    personas: 4,
    activo: true,
  },
];

function formatContextLabel(rubro: string | undefined, tipo: ReservationVertical): string {
  if (rubro?.trim()) return rubro.trim();
  if (tipo === 'hotel_hospedaje') return 'Hotelería / Hospedaje';
  if (tipo === 'clinica_medica') return 'Consultorio / Centro Médico';
  if (tipo === 'barber_estetica') return 'Barber & Centro Estético';
  if (tipo === 'restaurante') return 'Restaurante / Mesas';
  if (tipo === 'salon_servicio') return 'Salón / Reuniones / Eventos';
  return 'General';
}

const DEFAULT_HOTEL_ROOM_TYPES: HotelRoomType[] = [
  { nombre: 'Estándar', cantidad: 3, precio_noche: 100, capacidad_personas: 2, descripcion: 'Cama matrimonial, TV, WiFi, baño privado' },
  { nombre: 'Doble / Familiar', cantidad: 2, precio_noche: 160, capacidad_personas: 4, descripcion: '2 camas, aire acondicionado, TV, WiFi' },
  { nombre: 'Suite VIP', cantidad: 1, precio_noche: 260, capacidad_personas: 2, descripcion: 'Cama King, balcón, jacuzzi, desayuno incluido' },
];

export function PanelReservations() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const [tab, setTab] = useState<'agenda' | 'config'>('agenda');
  const [agendaView, setAgendaView] = useState<'calendario' | 'lista'>('calendario');

  const [items, setItems] = useState<Reservation[]>([]);
  const [stats, setStats] = useState({ hoy: 0, proximas: 0, pendientes: 0 });
  const [mode, setMode] = useState<BusinessMode>(tenant.business_profile?.modo_negocio ?? 'ventas');
  const [settings, setSettings] = useState<
    Required<ReservationSettings> & {
      habitaciones_unidades?: string[];
      habitaciones_tipos?: HotelRoomType[];
      promociones?: HotelPromotion[];
      servicios_catalogo?: BeautyServiceItem[];
      platillos_menu?: RestaurantDishItem[];
      adicionales_menu?: RestaurantExtraItem[];
    }
  >({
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
  });
  const [serviciosTags, setServiciosTags] = useState<string[]>([]);
  const [newServiceInput, setNewServiceInput] = useState('');
  const [notificarText, setNotificarText] = useState(() => (tenant.business_profile?.notificar_telefonos ?? []).join(', '));
  const [habitacionesText, setHabitacionesText] = useState('');
  const [roomTypesConfig, setRoomTypesConfig] = useState<HotelRoomType[]>([]);
  const [unitsManualOverride, setUnitsManualOverride] = useState(false);
  const [promocionesConfig, setPromocionesConfig] = useState<HotelPromotion[]>([]);
  const [beautyServicesConfig, setBeautyServicesConfig] = useState<BeautyServiceItem[]>([]);
  const [restaurantDishesConfig, setRestaurantDishesConfig] = useState<RestaurantDishItem[]>([]);
  const [restaurantExtrasConfig, setRestaurantExtrasConfig] = useState<RestaurantExtraItem[]>([]);

  const [filterDate, setFilterDate] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [savingCfg, setSavingCfg] = useState(false);

  // Cartera de clientes para autocompletar sin volver a pedir datos
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [custSearch, setCustSearch] = useState('');

  // Modal nueva reserva manual
  const [newOpen, setNewOpen] = useState(false);
  const [newFecha, setNewFecha] = useState(() => new Date().toISOString().slice(0, 10));
  const [newHora, setNewHora] = useState('10:00');
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [newDni, setNewDni] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newServicio, setNewServicio] = useState('');
  const [newPromocion, setNewPromocion] = useState('');
  const [newPersonas, setNewPersonas] = useState('1');
  const [newNoches, setNewNoches] = useState('1');
  const [newMotivo, setNewMotivo] = useState('');
  const [newNotas, setNewNotas] = useState('');
  const [newExtras, setNewExtras] = useState<ReservationExtraLine[]>([]);
  const [newForce, setNewForce] = useState(false);
  const [creating, setCreating] = useState(false);

  // Modal de Extras / Productos cobrables por reserva
  const [extrasTarget, setExtrasTarget] = useState<Reservation | null>(null);
  const [extrasDraft, setExtrasDraft] = useState<ReservationExtraLine[]>([]);
  const [extrasSaving, setExtrasSaving] = useState(false);
  const [customExtraName, setCustomExtraName] = useState('');
  const [customExtraPrice, setCustomExtraPrice] = useState('');

  // Modal de Historia Clínica / Médica
  const [medOpen, setMedOpen] = useState(false);
  const [medCustomerId, setMedCustomerId] = useState<string | null>(null);
  const [medReservation, setMedReservation] = useState<Reservation | null>(null);

  // Modal planificador de tratamiento / citas recurrentes (ej. Brackets 2 veces al mes)
  const [planOpen, setPlanOpen] = useState(false);
  const [planCustSearch, setPlanCustSearch] = useState('');
  const [planName, setPlanName] = useState('');
  const [planDni, setPlanDni] = useState('');
  const [planPhone, setPlanPhone] = useState('');
  const [planAddress, setPlanAddress] = useState('');
  const [planServicio, setPlanServicio] = useState('Control de Brackets');
  const [planFreq, setPlanFreq] = useState<'dos_veces_mes' | 'quincenal' | 'mensual' | 'semanal'>('dos_veces_mes');
  const [planDay1, setPlanDay1] = useState(5);
  const [planDay2, setPlanDay2] = useState(20);
  const [planDaySingle, setPlanDaySingle] = useState(15);
  const [planSessions, setPlanSessions] = useState(4);
  const [planStart, setPlanStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [planHora, setPlanHora] = useState('10:00');
  const [planSendWa, setPlanSendWa] = useState(true);
  const [planProposals, setPlanProposals] = useState<PlanProposal[]>([]);
  const [planLoading, setPlanLoading] = useState(false);
  const [planSaving, setPlanSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, custRes] = await Promise.all([
        api.listReservations({
          ...(filterDate ? { from: filterDate, to: filterDate } : {}),
          ...(filterStatus ? { status: filterStatus } : {}),
        }),
        api.listCustomers().catch(() => ({ items: [] })),
      ]);
      setItems(res.items);
      setStats(res.stats);
      setMode(res.mode);
      setSettings(res.settings);
      setServiciosTags(res.settings.servicios ?? []);
      const loadedRoomTypes = res.settings.habitaciones_tipos ?? [];
      setRoomTypesConfig(loadedRoomTypes);
      const loadedUnits = res.settings.habitaciones_unidades ?? [];
      setHabitacionesText(loadedUnits.join(', '));
      const autoUnits = buildUnitsFromRoomTypes(loadedRoomTypes);
      setUnitsManualOverride(loadedRoomTypes.length > 0 && loadedUnits.length > 0 && loadedUnits.join(', ') !== autoUnits.join(', '));
      setPromocionesConfig(res.settings.promociones ?? []);
      setBeautyServicesConfig(res.settings.servicios_catalogo ?? []);
      setRestaurantDishesConfig(res.settings.platillos_menu ?? []);
      setRestaurantExtrasConfig(res.settings.adicionales_menu ?? []);
      setCustomers(custRes.items);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filterDate, filterStatus]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!newOpen || !newFecha) return;
    api
      .getReservationSlots(newFecha)
      .then((r) => {
        setAvailableSlots(r.slots);
        if (r.slots.length > 0 && !r.slots.includes(newHora)) setNewHora(r.slots[0]);
      })
      .catch(() => setAvailableSlots([]));
  }, [newOpen, newFecha, newHora]);

  async function handleStatusChange(id: string, status: Reservation['status']) {
    setError('');
    try {
      const res = await api.updateReservation(id, { status });
      if (res.ok && res.reservation) {
        setItems((prev) => prev.map((r) => (r.id === id ? res.reservation! : r)));
        const fresh = await api.listReservations({
          ...(filterDate ? { from: filterDate, to: filterDate } : {}),
          ...(filterStatus ? { status: filterStatus } : {}),
        });
        setStats(fresh.stats);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const [sendPkgKey, setSendPkgKey] = useState<string | null>(null);
  const [sendPkgPhone, setSendPkgPhone] = useState('');
  const [sendPkgBusy, setSendPkgBusy] = useState(false);

  async function handleRemind(r: Reservation) {
    setError('');
    setNotice('');
    try {
      const res = await api.remindReservation(r.id);
      if (res.sentViaWhatsApp) {
        setNotice(`Recordatorio enviado por WhatsApp a ${r.customer_name ?? r.codigo}.`);
      } else if (res.waMeUrl) {
        window.open(res.waMeUrl, '_blank', 'noreferrer');
        setNotice(`Se abrió WhatsApp Web con el recordatorio para ${r.customer_name ?? r.codigo}.`);
      } else {
        setNotice(`Mensaje preparado: ${res.message}`);
      }
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleConfirmPayment(r: Reservation) {
    setError('');
    setNotice('');
    try {
      const res = await api.confirmReservationPayment(r.id, { notify_customer: true });
      if (res.ok) {
        setNotice(
          `Pago validado para ${r.codigo}. Reserva confirmada.${res.whatsappSent ? ' Confirmación enviada por WhatsApp.' : ''}`,
        );
        await load();
      } else {
        setError(res.message || 'No se pudo confirmar el pago.');
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleRejectPayment(r: Reservation) {
    setError('');
    setNotice('');
    try {
      const res = await api.rejectReservationPayment(r.id);
      if (res.ok) {
        setNotice(`Pago de ${r.codigo} marcado como no verificado. Se solicitó nueva captura al cliente.`);
        await load();
      } else {
        setError(res.message || 'No se pudo rechazar el comprobante.');
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function parseResExtras(raw?: string | null): ReservationExtraLine[] {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed
            .filter((x) => x && typeof x.nombre === 'string')
            .map((x) => ({
              nombre: String(x.nombre),
              cantidad: Math.max(1, Number(x.cantidad) || 1),
              precio: Math.max(0, Number(x.precio) || 0),
            }))
        : [];
    } catch {
      return [];
    }
  }

  function openExtrasModal(r: Reservation) {
    setExtrasTarget(r);
    setExtrasDraft(parseResExtras(r.extras_json));
    setCustomExtraName('');
    setCustomExtraPrice('');
  }

  async function handleSaveExtrasModal() {
    if (!extrasTarget) return;
    setExtrasSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.updateReservationExtras(extrasTarget.id, extrasDraft, true);
      if (res.ok) {
        setNotice(`Extras actualizados en ${extrasTarget.codigo}.`);
        setExtrasTarget(null);
        await load();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExtrasSaving(false);
    }
  }

  async function handleVoucherUpload(r: Reservation, file: File | null) {
    if (!file) return;
    setError('');
    setNotice('');
    try {
      await api.uploadReservationVoucher(r.id, file);
      setNotice(`Voucher adjuntado a ${r.codigo}.`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleSendPackageWhatsApp(promoName: string, roomTypeName?: string) {
    if (!sendPkgPhone.trim()) {
      setError('Ingresa el número WhatsApp del cliente para enviar el paquete.');
      return;
    }
    setSendPkgBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.sendHotelPackageWhatsApp({
        phone: sendPkgPhone.trim(),
        promoName,
        roomTypeName,
      });
      if (res.sentViaWhatsApp) {
        setNotice(`Información completa del paquete "${promoName}" enviada por WhatsApp a ${sendPkgPhone.trim()}.`);
      } else if (res.waMeUrl) {
        window.open(res.waMeUrl, '_blank', 'noreferrer');
        setNotice(`Se abrió WhatsApp Web con toda la información del paquete "${promoName}".`);
      } else {
        setNotice(`Detalle preparado: ${res.message}`);
      }
      setSendPkgKey(null);
      setSendPkgPhone('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendPkgBusy(false);
    }
  }

  function handleCalendarSlot(fecha: string, hora: string) {
    setNewFecha(fecha);
    setNewHora(hora);
    setNewForce(false);
    setNewOpen(true);
  }

  function openMedicalHistory(r: Reservation) {
    if (!r.customer_id) return;
    setMedCustomerId(r.customer_id);
    setMedReservation(r);
    setMedOpen(true);
  }

  function applyVerticalPreset(v: ReservationVertical) {
    if (v === 'hotel_hospedaje') {
      const nextTypes = roomTypesConfig.length > 0 ? roomTypesConfig : DEFAULT_HOTEL_ROOM_TYPES;
      const nextUnits = settings.habitaciones_unidades?.length ? settings.habitaciones_unidades : buildUnitsFromRoomTypes(nextTypes);
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Reserva de habitación',
        pide_personas: true,
        requiere_pago: true,
        auto_confirmar: false,
        hora_checkin: prev.hora_checkin || '14:00',
        hora_checkout: prev.hora_checkout || '11:00',
        captura_historial_clinico: false,
        habitaciones_tipos: nextTypes,
        habitaciones_unidades: nextUnits,
        promociones: prev.promociones || [],
      }));
      setRoomTypesConfig(nextTypes);
      setHabitacionesText(nextUnits.join(', '));
      setUnitsManualOverride(false);
      setPromocionesConfig(settings.promociones || []);
    } else if (v === 'clinica_medica') {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Cita',
        pide_personas: false,
        captura_historial_clinico: true,
        habitaciones_unidades: [],
        habitaciones_tipos: [],
        promociones: [],
      }));
      setRoomTypesConfig([]);
      setHabitacionesText('');
      setPromocionesConfig([]);
    } else if (v === 'restaurante') {
      const nextDishes = restaurantDishesConfig.length > 0 ? restaurantDishesConfig : DEFAULT_RESTAURANT_DISHES;
      const nextExtras = restaurantExtrasConfig.length > 0 ? restaurantExtrasConfig : DEFAULT_RESTAURANT_EXTRAS;
      const nextPromos = promocionesConfig.length > 0 ? promocionesConfig : DEFAULT_RESTAURANT_PROMOS;
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Reserva de mesa',
        duracion_min: 90,
        capacidad: prev.capacidad > 1 ? prev.capacidad : 8,
        pide_personas: true,
        captura_historial_clinico: false,
        habitaciones_unidades: [],
        habitaciones_tipos: [],
        platillos_menu: nextDishes,
        adicionales_menu: nextExtras,
        promociones: nextPromos,
      }));
      setRestaurantDishesConfig(nextDishes);
      setRestaurantExtrasConfig(nextExtras);
      setRoomTypesConfig([]);
      setHabitacionesText('');
      setPromocionesConfig(nextPromos);
    } else if (v === 'barber_estetica') {
      const nextServices = beautyServicesConfig.length > 0 ? beautyServicesConfig : DEFAULT_BEAUTY_SERVICES;
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Cita de atención',
        duracion_min: 45,
        capacidad: prev.capacidad > 1 ? prev.capacidad : 2,
        pide_personas: false,
        captura_historial_clinico: false,
        habitaciones_unidades: [],
        habitaciones_tipos: [],
        servicios_catalogo: nextServices,
        promociones: prev.promociones || [],
      }));
      setBeautyServicesConfig(nextServices);
      setRoomTypesConfig([]);
      setHabitacionesText('');
      setPromocionesConfig(settings.promociones || []);
    } else if (v === 'salon_servicio') {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Cita',
        pide_personas: false,
        captura_historial_clinico: false,
        habitaciones_unidades: [],
        habitaciones_tipos: [],
        promociones: [],
      }));
      setRoomTypesConfig([]);
      setHabitacionesText('');
      setPromocionesConfig([]);
    } else {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Reserva',
        pide_personas: false,
        captura_historial_clinico: false,
        habitaciones_unidades: [],
        habitaciones_tipos: [],
        promociones: [],
      }));
      setRoomTypesConfig([]);
      setHabitacionesText('');
      setPromocionesConfig([]);
    }
  }

  function pickExistingCustomerForNew(c: CustomerRecord) {
    setNewName(c.name ?? '');
    setNewDni(c.dni_ruc ?? '');
    setNewPhone(c.phone ?? c.wa_id);
    setNewAddress(c.address ?? '');
    setCustSearch('');
  }

  function pickExistingCustomerForPlan(c: CustomerRecord) {
    setPlanName(c.name ?? '');
    setPlanDni(c.dni_ruc ?? '');
    setPlanPhone(c.phone ?? c.wa_id);
    setPlanAddress(c.address ?? '');
    setPlanCustSearch('');
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const res = await api.createReservation({
        fecha: newFecha,
        hora: newHora,
        customer_name: newName.trim() || null,
        customer_dni: newDni.trim() || null,
        customer_address: newAddress.trim() || null,
        customer_phone: newPhone.trim() || null,
        servicio: newServicio.trim() || null,
        promocion: newPromocion.trim() || null,
        personas: Number(newPersonas) || 1,
        noches: settings.tipo_reserva === 'hotel_hospedaje' ? Math.max(1, Number(newNoches) || 1) : undefined,
        motivo_consulta: newMotivo.trim() || null,
        extras: newExtras.length > 0 ? newExtras : undefined,
        notas: newNotas.trim() || null,
        force: newForce,
        habitacion_unidad: settings.tipo_reserva === 'hotel_hospedaje' ? undefined : undefined, // Se asigna automáticamente en backend
      } as Parameters<typeof api.createReservation>[0]);
      if (!res.ok) {
        setError(res.error || 'No se pudo crear la reserva.');
      } else {
        setNotice(`Reserva ${res.reservation?.codigo ?? ''} creada correctamente.`);
        setNewOpen(false);
        setNewName('');
        setNewDni('');
        setNewAddress('');
        setNewPhone('');
        setNewNoches('1');
        setNewPromocion('');
        setNewMotivo('');
        setNewNotas('');
        setNewExtras([]);
        await load();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  async function handlePreviewPlan() {
    setPlanLoading(true);
    setError('');
    try {
      const res = await api.previewReservationPlan({
        startDate: planStart,
        horaPreferida: planHora,
        frequency: planFreq,
        daysOfMonth: planFreq === 'dos_veces_mes' ? [planDay1, planDay2] : undefined,
        dayOfMonth: planFreq === 'mensual' ? planDaySingle : undefined,
        sessionsCount: planSessions,
      });
      setPlanProposals(res.proposals);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPlanLoading(false);
    }
  }

  async function handleConfirmPlan(e: FormEvent) {
    e.preventDefault();
    const validItems = planProposals.filter((p) => p.status !== 'sin_cupo').map((p) => ({ fecha: p.fecha, hora: p.hora }));
    if (validItems.length === 0) {
      setError('Primero consulta los espacios libres para verificar fechas disponibles.');
      return;
    }
    setPlanSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.createReservationPlan({
        customer_name: planName.trim(),
        customer_dni: planDni.trim(),
        customer_phone: planPhone.trim() || null,
        customer_address: planAddress.trim() || null,
        servicio: planServicio.trim(),
        sendWhatsAppSummary: planSendWa,
        items: validItems,
      });
      setPlanOpen(false);
      setPlanProposals([]);
      setNotice(
        `Se programaron ${res.created.length} citas de ${planServicio} para ${planName.trim()}.${res.summarySent ? ' Cronograma enviado por WhatsApp.' : ''}`,
      );
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPlanSaving(false);
    }
  }

  function toggleDay(dayId: number) {
    const exists = settings.dias.includes(dayId);
    const next = exists ? settings.dias.filter((d) => d !== dayId) : [...settings.dias, dayId];
    setSettings({ ...settings, dias: next });
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setSavingCfg(true);
    setError('');
    setNotice('');
    try {
      const servicios = serviciosTags.map((s) => s.trim()).filter(Boolean);
      const notificar_telefonos = notificarText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const habitaciones_tipos = roomTypesConfig
        .filter((rt) => rt.nombre.trim())
        .map((rt) => ({
          nombre: rt.nombre.trim(),
          cantidad: Math.max(1, Math.min(100, Math.round(Number(rt.cantidad) || 1))),
          precio_noche: Number(rt.precio_noche) >= 0 ? Number(rt.precio_noche) : 0,
          capacidad_personas: rt.capacidad_personas && Number(rt.capacidad_personas) >= 1 ? Math.round(Number(rt.capacidad_personas)) : undefined,
          descripcion: rt.descripcion?.trim() || undefined,
        }));
      const manualUnits = habitacionesText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const habitaciones_unidades =
        settings.tipo_reserva === 'hotel_hospedaje' && habitaciones_tipos.length > 0 && (!unitsManualOverride || manualUnits.length === 0)
          ? buildUnitsFromRoomTypes(habitaciones_tipos)
          : manualUnits;
      const promociones = promocionesConfig
        .filter((p) => p.nombre.trim())
        .map((p) => ({
          nombre: p.nombre.trim(),
          descripcion: p.descripcion?.trim() || undefined,
          precio: Number(p.precio) > 0 ? Number(p.precio) : 0,
          noches: p.noches && Number(p.noches) >= 1 ? Math.round(Number(p.noches)) : undefined,
          tipo_habitacion: p.tipo_habitacion?.trim() || undefined,
          servicios_incluidos: Array.isArray(p.servicios_incluidos)
            ? p.servicios_incluidos.map((x) => x.trim()).filter(Boolean)
            : undefined,
          vigencia: p.vigencia?.trim() || undefined,
          personas: p.personas && Number(p.personas) >= 1 ? Math.round(Number(p.personas)) : undefined,
          activo: p.activo !== false,
        }));
      const servicios_catalogo =
        settings.tipo_reserva === 'barber_estetica'
          ? beautyServicesConfig
              .filter((sv) => sv.nombre.trim())
              .map((sv) => ({
                nombre: sv.nombre.trim(),
                categoria: sv.categoria?.trim() || 'Cortes',
                precio: Number(sv.precio) >= 0 ? Number(sv.precio) : 0,
                duracion_min:
                  sv.duracion_min && Number(sv.duracion_min) >= 5 && Number(sv.duracion_min) <= 480
                    ? Math.round(Number(sv.duracion_min))
                    : 30,
                descripcion: sv.descripcion?.trim() || undefined,
                activo: sv.activo !== false,
              }))
          : (settings.servicios_catalogo ?? []);
      const platillos_menu =
        settings.tipo_reserva === 'restaurante'
          ? restaurantDishesConfig
              .filter((pl) => pl.nombre.trim())
              .map((pl) => ({
                nombre: pl.nombre.trim(),
                categoria: pl.categoria?.trim() || 'Platos de Fondo',
                precio: Number(pl.precio) >= 0 ? Number(pl.precio) : 0,
                descripcion: pl.descripcion?.trim() || undefined,
                activo: pl.activo !== false,
              }))
          : (settings.platillos_menu ?? []);
      const adicionales_menu = restaurantExtrasConfig
        .filter((ad) => ad.nombre.trim())
        .map((ad) => ({
          nombre: ad.nombre.trim(),
          categoria:
            ad.categoria?.trim() ||
            (settings.tipo_reserva === 'clinica_medica'
              ? 'Medicamento'
              : settings.tipo_reserva === 'barber_estetica'
                ? 'Producto / Bebida'
                : settings.tipo_reserva === 'salon_servicio'
                  ? 'Catering / Extra'
                  : 'Guarnición'),
          precio: Number(ad.precio) >= 0 ? Number(ad.precio) : 0,
          activo: ad.activo !== false,
        }));
      await api.updatePanelMe({
        business_profile: {
          ...tenant.business_profile,
          reservas: { ...settings, servicios, habitaciones_tipos, habitaciones_unidades, promociones, servicios_catalogo, platillos_menu, adicionales_menu },
          notificar_telefonos,
        },
      });
      await refreshTenant();
      await load();
      setNotice('Configuración de modo de negocio, horarios y recordatorios guardada.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingCfg(false);
    }
  }

  const bigCalendarEnabled =
    settings.tipo_reserva === 'clinica_medica' ||
    settings.tipo_reserva === 'hotel_hospedaje' ||
    settings.tipo_reserva === 'salon_servicio' ||
    settings.tipo_reserva === 'barber_estetica' ||
    settings.tipo_reserva === 'restaurante';

  const matchingNewCustomers = custSearch.trim()
    ? customers.filter(
        (c) =>
          (c.name ?? '').toLowerCase().includes(custSearch.toLowerCase()) ||
          (c.dni_ruc ?? '').includes(custSearch) ||
          (c.phone ?? c.wa_id).includes(custSearch),
      ).slice(0, 5)
    : [];

  const matchingPlanCustomers = planCustSearch.trim()
    ? customers.filter(
        (c) =>
          (c.name ?? '').toLowerCase().includes(planCustSearch.toLowerCase()) ||
          (c.dni_ruc ?? '').includes(planCustSearch) ||
          (c.phone ?? c.wa_id).includes(planCustSearch),
      ).slice(0, 5)
    : [];

  return (
    <div className="section-responsive">
      <div className="page-header">
        <div>
          <h1 className="text-responsive-xl font-semibold text-slate-900">Reservas, Citas y Tratamientos</h1>
          <p className="text-sm text-slate-500">
            Controla horarios libres, citas individuales, tratamientos recurrentes (ej. brackets 2 veces al mes) y recordatorios
          </p>
        </div>
        <div className="action-bar-group">
          <StatusBadge value={mode.toUpperCase()} />
          {settings.tipo_reserva !== 'hotel_hospedaje' && (
            <button
              type="button"
              onClick={() => {
                setPlanProposals([]);
                setPlanOpen(true);
              }}
              className="btn btn-secondary btn-sm border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 touch-target"
            >
              <Icon icon="lucide:calendar-range" className="h-4 w-4" />
              Programar tratamiento / citas
            </button>
          )}
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="btn btn-primary btn-sm touch-target"
          >
            <Icon icon="lucide:plus" className="h-4 w-4" />
            Nueva reserva
          </button>
        </div>
      </div>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <StatCard label="Reservas para hoy" value={stats.hoy} icon="lucide:calendar" tone="blue" />
        <StatCard label="Próximas activas" value={stats.proximas} icon="lucide:calendar-clock" tone="indigo" />
        <StatCard label="Pendientes de confirmar" value={stats.pendientes} icon="lucide:clock" tone="slate" />
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      {error && <div className="alert alert-warning">{error}</div>}

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'agenda'}
          onClick={() => setTab('agenda')}
          className={`tab ${tab === 'agenda' ? 'tab-active' : 'tab-inactive'}`}
        >
          <Icon icon="lucide:calendar-days" className="h-4 w-4" />
          Agenda de reservas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'config'}
          onClick={() => setTab('config')}
          className={`tab ${tab === 'config' ? 'tab-active' : 'tab-inactive'}`}
        >
          <Icon icon="lucide:sliders-horizontal" className="h-4 w-4" />
          {settings.tipo_reserva === 'hotel_hospedaje'
            ? 'Horarios, Habitaciones y Promociones'
            : settings.tipo_reserva === 'barber_estetica'
              ? 'Horarios, Servicios y Combos'
              : settings.tipo_reserva === 'restaurante'
                ? 'Horarios, Carta de Platillos y Adicionales'
                : 'Horarios y Reglas'}
        </button>
      </div>

      {tab === 'agenda' ? (
        <div className="space-y-4">
          {bigCalendarEnabled && (
            <div className="card flex flex-wrap items-center gap-1.5 p-1.5" style={{ boxShadow: 'var(--shadow-xs)' }}>
              <button
                type="button"
                role="tab"
                aria-selected={agendaView === 'calendario'}
                onClick={() => setAgendaView('calendario')}
                className={`btn ${agendaView === 'calendario' ? 'btn-primary' : 'btn-secondary'} btn-sm touch-target`}
              >
                <Icon icon="lucide:calendar-range" className="h-4 w-4" />
                Calendario grande
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={agendaView === 'lista'}
                onClick={() => setAgendaView('lista')}
                className={`btn ${agendaView === 'lista' ? 'btn-primary' : 'btn-secondary'} btn-sm touch-target`}
              >
                <Icon icon="lucide:list" className="h-4 w-4" />
                Lista de reservas
              </button>
            </div>
          )}

          {bigCalendarEnabled && agendaView === 'calendario' ? (
            <ReservationCalendar
              settings={settings}
              etiqueta={settings.etiqueta || 'Reserva'}
              tipoReserva={settings.tipo_reserva ?? 'general'}
              refreshToken={items}
              onSlotClick={handleCalendarSlot}
              onStatusChange={handleStatusChange}
              onRemind={handleRemind}
              onConfirmPayment={handleConfirmPayment}
              onOpenHistory={openMedicalHistory}
              onError={setError}
            />
          ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                aria-label="Filtrar por fecha"
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                aria-label="Filtrar por estado"
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
              >
                <option value="">Todos los estados</option>
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              {(filterDate || filterStatus) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterDate('');
                    setFilterStatus('');
                  }}
                  className="text-xs text-blue-600 hover:underline"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
              Actualizar
            </button>
          </div>

          {/* Vista móvil */}
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="p-6 text-center text-sm text-slate-500">Cargando reservas...</div>
            ) : items.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">No hay reservas registradas.</div>
            ) : (
              items.map((r) => (
                <div key={r.id} className="space-y-2 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 tabular-nums">{r.codigo}</span>
                    <StatusBadge value={r.status} />
                  </div>
                  <div className="text-xs font-medium text-slate-800">
                    {r.fecha} · {r.hora} ({r.duracion_min} min)
                  </div>
                  <div className="text-xs text-slate-600">
                    {r.customer_name || 'Sin nombre'}
                    {r.customer_dni ? ` · DNI ${r.customer_dni}` : ''}
                    {r.customer_phone ? ` · ${r.customer_phone}` : ''}
                  </div>
                  {r.customer_address && <div className="text-[11px] text-slate-500">Dir: {r.customer_address}</div>}
                  {(r.servicio || r.personas > 1 || (r.noches ?? 1) > 1 || r.motivo_consulta) && (
                    <div className="text-xs text-slate-500">
                      {r.servicio ? r.servicio : ''} {r.personas > 1 ? `(${r.personas} pers.)` : ''}
                      {(r.noches ?? 1) > 1 ? ` · ${r.noches} noches` : ''}
                      {r.motivo_consulta ? ` · Motivo: ${r.motivo_consulta}` : ''}
                    </div>
                  )}
                  {(() => {
                    const rowExtras = parseResExtras(r.extras_json);
                    if (!rowExtras.length) return null;
                    return (
                      <div className="flex flex-wrap gap-1">
                        {rowExtras.map((ex, ei) => (
                          <span key={ei} className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                            +{ex.cantidad} {ex.nombre} ({tenant.currency_symbol || 'S/'} {(ex.cantidad * ex.precio).toFixed(2)})
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                  {r.payment_status && r.payment_status !== 'NO_REQUIERE' && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${PAYMENT_BADGE[r.payment_status].cls}`}>
                        {PAYMENT_BADGE[r.payment_status].label}
                        {r.payment_amount ? ` · ${tenant.currency_symbol || 'S/'} ${r.payment_amount.toFixed(2)}` : ''}
                      </span>
                      {r.payment_status !== 'PAGADO' && r.status !== 'CANCELADA' && (
                        <button
                          type="button"
                          onClick={() => handleConfirmPayment(r)}
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                        >
                          <Icon icon="lucide:badge-check" className="h-3.5 w-3.5" />
                          {r.payment_status === 'COMPROBANTE_RECIBIDO' ? 'Aceptar pago' : 'Confirmar pago'}
                        </button>
                      )}
                      {r.payment_status === 'COMPROBANTE_RECIBIDO' && r.status !== 'CANCELADA' && (
                        <button
                          type="button"
                          onClick={() => handleRejectPayment(r)}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700"
                        >
                          <Icon icon="lucide:x-circle" className="h-3.5 w-3.5" />
                          Rechazar
                        </button>
                      )}
                    </div>
                  )}
                  {settings.tipo_reserva === 'hotel_hospedaje' && r.habitacion_unidad && (
                    <div className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700">
                      <Icon icon="lucide:home" className="h-3.5 w-3.5" />
                      {r.habitacion_unidad}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={r.status}
                      aria-label={`Estado de ${r.codigo}`}
                      onChange={(e) => handleStatusChange(r.id, e.target.value as Reservation['status'])}
                      className="flex-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-xs"
                    >
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => openExtrasModal(r)}
                      className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700"
                    >
                      <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                      Extras
                    </button>
                    {r.customer_id && (settings.tipo_reserva === 'clinica_medica' || settings.captura_historial_clinico) && (
                      <button
                        type="button"
                        onClick={() => openMedicalHistory(r)}
                        className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700"
                      >
                        <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                        Historial
                      </button>
                    )}
                    {(r.status === 'PENDIENTE' || r.status === 'CONFIRMADA') && (
                      <button
                        type="button"
                        onClick={() => handleRemind(r)}
                        className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700"
                      >
                        <Icon icon="lucide:bell-ring" className="h-3.5 w-3.5" />
                        {r.reminded_at ? 'Recordado' : 'Recordar'}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Vista escritorio */}
          <div tabIndex={0} role="region" aria-label="Tabla de reservas" className="table-wrapper hidden md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="border-b border-slate-200 px-4 py-3">Código</th>
                  <th className="border-b border-slate-200 px-4 py-3">Fecha y Hora</th>
                  <th className="border-b border-slate-200 px-4 py-3">Cliente / DNI / Dirección</th>
                  <th className="border-b border-slate-200 px-4 py-3">Detalle</th>
                  {settings.tipo_reserva === 'hotel_hospedaje' && (
                    <th className="border-b border-slate-200 px-4 py-3">Habitación</th>
                  )}
                  <th className="border-b border-slate-200 px-4 py-3">Estado</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right">Recordatorio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      Cargando reservas...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No hay reservas que coincidan con el filtro.
                    </td>
                  </tr>
                ) : (
                  items.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-900 tabular-nums">
                        <div>{r.codigo}</div>
                        <div className="text-[11px] font-normal text-slate-400">{r.source}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <div className="font-medium text-slate-800">{r.fecha} · {r.hora}</div>
                        <div className="text-xs text-slate-400">{r.duracion_min} min</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-medium text-slate-800">{r.customer_name || '-'}</div>
                        <div className="text-slate-500">
                          {r.customer_dni ? `DNI ${r.customer_dni}` : 'Sin DNI'}
                          {r.customer_phone ? ` · ${r.customer_phone}` : ''}
                        </div>
                        {r.customer_address && <div className="text-[11px] text-slate-400">{r.customer_address}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div>{r.servicio || settings.etiqueta}</div>
                        {r.promocion && <div className="text-[11px] font-medium text-indigo-700">Promo: {r.promocion}</div>}
                        {r.personas > 1 && <div className="text-slate-400">{r.personas} personas</div>}
                        {(r.noches ?? 1) > 1 && (
                          <div className="text-slate-500">
                            {r.noches} noches{r.fecha_salida ? ` · Salida ${r.fecha_salida}` : ''}
                          </div>
                        )}
                        {r.motivo_consulta && (
                          <div className="mt-0.5 text-[11px] text-slate-500">Motivo: {r.motivo_consulta}</div>
                        )}
                        {(() => {
                          const rowExtras = parseResExtras(r.extras_json);
                          if (!rowExtras.length) return null;
                          return (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {rowExtras.map((ex, ei) => (
                                <span key={ei} className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                                  +{ex.cantidad} {ex.nombre} ({tenant.currency_symbol || 'S/'} {(ex.cantidad * ex.precio).toFixed(2)})
                                </span>
                              ))}
                            </div>
                          );
                        })()}
                        {r.payment_status && r.payment_status !== 'NO_REQUIERE' && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${PAYMENT_BADGE[r.payment_status].cls}`}>
                              {PAYMENT_BADGE[r.payment_status].label}
                              {r.payment_amount ? ` · ${tenant.currency_symbol || 'S/'} ${r.payment_amount.toFixed(2)}` : ''}
                            </span>
                            {r.payment_ref && <span className="text-[10px] text-slate-400">Ref: {r.payment_ref}</span>}
                          </div>
                        )}
                      </td>
                      {settings.tipo_reserva === 'hotel_hospedaje' && (
                        <td className="px-4 py-3 text-xs">
                          {r.habitacion_unidad ? (
                            <span className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                              <Icon icon="lucide:home" className="h-3.5 w-3.5" />
                              {r.habitacion_unidad}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">Sin asignar</span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <StatusBadge value={r.status} />
                          <select
                            value={r.status}
                            aria-label={`Estado de ${r.codigo}`}
                            onChange={(e) => handleStatusChange(r.id, e.target.value as Reservation['status'])}
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                          >
                            {STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {(settings.tipo_reserva === 'hotel_hospedaje' || settings.requiere_pago || r.voucher_path) && (
                            <>
                              <button
                                type="button"
                                onClick={() => api.openReservationTicketPdf(r.id, r.codigo).catch((err) => setError((err as Error).message))}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Icon icon="lucide:ticket" className="h-3.5 w-3.5 text-blue-600" />
                                Ticket PDF
                              </button>
                              {r.voucher_path ? (
                                <button
                                  type="button"
                                  onClick={() => api.openReservationVoucher(r.id, r.codigo).catch((err) => setError((err as Error).message))}
                                  className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                                >
                                  <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                                  Ver voucher
                                </button>
                              ) : (
                                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100">
                                  <Icon icon="lucide:upload" className="h-3.5 w-3.5" />
                                  Adjuntar voucher
                                  <input
                                    type="file"
                                    accept=".jpg,.jpeg,.png,.webp,.pdf"
                                    className="hidden"
                                    onChange={(e) => handleVoucherUpload(r, e.target.files?.[0] ?? null)}
                                  />
                                </label>
                              )}
                            </>
                          )}
                          {r.payment_status && r.payment_status !== 'NO_REQUIERE' && r.payment_status !== 'PAGADO' && r.status !== 'CANCELADA' && (
                            <button
                              type="button"
                              onClick={() => handleConfirmPayment(r)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                            >
                              <Icon icon="lucide:badge-check" className="h-3.5 w-3.5" />
                              {r.payment_status === 'COMPROBANTE_RECIBIDO' ? 'Aceptar pago' : 'Confirmar pago'}
                            </button>
                          )}
                          {r.payment_status === 'COMPROBANTE_RECIBIDO' && r.status !== 'CANCELADA' && (
                            <button
                              type="button"
                              onClick={() => handleRejectPayment(r)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
                            >
                              <Icon icon="lucide:x-circle" className="h-3.5 w-3.5" />
                              Rechazar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openExtrasModal(r)}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                            Extras
                          </button>
                          {r.customer_id && (settings.tipo_reserva === 'clinica_medica' || settings.captura_historial_clinico) && (
                            <button
                              type="button"
                              onClick={() => openMedicalHistory(r)}
                              className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
                            >
                              <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                              Historial clínico
                            </button>
                          )}
                          {(r.status === 'PENDIENTE' || r.status === 'CONFIRMADA') && (
                            <div className="flex flex-wrap items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleRemind(r)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                                  r.reminded_at
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                                }`}
                              >
                                <Icon icon={r.reminded_at ? 'lucide:check' : 'lucide:bell-ring'} className="h-3.5 w-3.5" />
                                {r.reminded_at ? 'Recordado' : 'Recordar cita'}
                              </button>
                              {(r.reminded_day_before_at || r.reminded_hour_before_at) && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
                                  {r.reminded_day_before_at && (
                                    <span title={`Recordatorio 1 día antes: ${new Date(r.reminded_day_before_at).toLocaleString('es-PE')}`} className="rounded bg-emerald-100 px-1.5 py-0.5">
                                      1d ✓
                                    </span>
                                  )}
                                  {r.reminded_hour_before_at && (
                                    <span title={`Recordatorio 1 hora antes: ${new Date(r.reminded_hour_before_at).toLocaleString('es-PE')}`} className="rounded bg-emerald-100 px-1.5 py-0.5">
                                      1h ✓
                                    </span>
                                  )}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSaveConfig} className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Horarios de atención y reglas generales</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Tipo de negocio / contexto</label>
                {Boolean(tenant.business_profile?.rubro) || (settings.tipo_reserva && settings.tipo_reserva !== 'general') ? (
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-800">
                    <span>{formatContextLabel(tenant.business_profile?.rubro, settings.tipo_reserva ?? 'general')}</span>
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                      Activo
                    </span>
                  </div>
                ) : (
                  <select
                    value={settings.tipo_reserva ?? 'general'}
                    onChange={(e) => applyVerticalPreset(e.target.value as ReservationVertical)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  >
                    <option value="clinica_medica">Consultorio / Centro Médico u Odontológico</option>
                    <option value="hotel_hospedaje">Hotel / Hospedaje (Pago obligatorio)</option>
                    <option value="barber_estetica">Barber & Centro Estético</option>
                    <option value="restaurante">Restaurante / Mesas</option>
                    <option value="salon_servicio">Salón / Spa / Reuniones / Eventos</option>
                    <option value="general">General</option>
                  </select>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Nombre de la reserva</label>
                <input
                  type="text"
                  value={settings.etiqueta}
                  onChange={(e) => setSettings({ ...settings, etiqueta: e.target.value })}
                  placeholder="Cita, Mesa, Turno, Habitación..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Hora inicio atención</label>
                <input
                  type="time"
                  value={settings.hora_inicio}
                  onChange={(e) => setSettings({ ...settings, hora_inicio: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Hora fin atención</label>
                <input
                  type="time"
                  value={settings.hora_fin}
                  onChange={(e) => setSettings({ ...settings, hora_fin: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              {settings.tipo_reserva === 'hotel_hospedaje' ? (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Hora Check-in</label>
                    <input
                      type="time"
                      value={settings.hora_checkin || '14:00'}
                      onChange={(e) => setSettings({ ...settings, hora_checkin: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Hora Check-out</label>
                    <input
                      type="time"
                      value={settings.hora_checkout || '11:00'}
                      onChange={(e) => setSettings({ ...settings, hora_checkout: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Duración por turno (min)</label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={settings.duracion_min}
                      onChange={(e) => setSettings({ ...settings, duracion_min: Number(e.target.value) || 60 })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {settings.tipo_reserva === 'barber_estetica'
                        ? 'Barberos / Especialistas simultáneos por hora'
                        : settings.tipo_reserva === 'restaurante'
                          ? 'Mesas simultáneas disponibles por horario'
                          : 'Cupos simultáneos por hora'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={settings.capacidad}
                      onChange={(e) => setSettings({ ...settings, capacidad: Number(e.target.value) || 1 })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Anticipación mínima (horas)</label>
                <input
                  type="number"
                  min={0}
                  max={168}
                  value={settings.anticipacion_min_horas}
                  onChange={(e) => setSettings({ ...settings, anticipacion_min_horas: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Días de atención</label>
              <div className="flex flex-wrap gap-1.5">
                {DIAS_LABEL.map((d) => {
                  const active = settings.dias.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDay(d.id)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        active ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {d.short}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  {settings.tipo_reserva === 'hotel_hospedaje'
                    ? 'Servicios disponibles del hotel (la IA ofrecerá solo los activos)'
                    : settings.tipo_reserva === 'restaurante'
                      ? 'Zonas y ambientes de mesa disponibles (la IA ofrecerá solo los activos)'
                      : 'Servicios / Motivos disponibles (la IA ofrecerá solo los activos)'}
                </label>
                <span className="text-[11px] text-slate-500">{serviciosTags.length} activo(s)</span>
              </div>

              {serviciosTags.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {serviciosTags.map((srv) => (
                    <span
                      key={srv}
                      className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800"
                    >
                      <span>{srv}</span>
                      <button
                        type="button"
                        onClick={() => setServiciosTags(serviciosTags.filter((s) => s !== srv))}
                        className="rounded-full p-0.5 text-blue-600 hover:bg-blue-200/70 hover:text-blue-900"
                        title={`Quitar ${srv}`}
                        aria-label={`Quitar ${srv}`}
                      >
                        <Icon icon="lucide:x" className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400">Sin servicios agregados todavía.</p>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newServiceInput}
                  onChange={(e) => setNewServiceInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = newServiceInput.trim();
                      if (val && !serviciosTags.some((s) => s.toLowerCase() === val.toLowerCase())) {
                        setServiciosTags([...serviciosTags, val]);
                      }
                      setNewServiceInput('');
                    }
                  }}
                  placeholder={
                    settings.tipo_reserva === 'hotel_hospedaje'
                      ? 'Escribe un servicio (ej. Piscina temperada) y pulsa Agregar'
                      : 'Escribe un servicio y pulsa Agregar'
                  }
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    const val = newServiceInput.trim();
                    if (val && !serviciosTags.some((s) => s.toLowerCase() === val.toLowerCase())) {
                      setServiciosTags([...serviciosTags, val]);
                    }
                    setNewServiceInput('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                  Agregar
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(settings.tipo_reserva === 'hotel_hospedaje'
                  ? HOTEL_SERVICE_CHIPS
                  : settings.tipo_reserva === 'clinica_medica'
                    ? MEDICAL_SERVICE_CHIPS
                    : settings.tipo_reserva === 'barber_estetica'
                      ? BARBER_ESTETICA_SERVICE_CHIPS
                      : settings.tipo_reserva === 'restaurante'
                        ? RESTAURANT_SERVICE_CHIPS
                        : EVENT_SERVICE_CHIPS
                )
                  .filter((chip) => !serviciosTags.some((s) => s.toLowerCase() === chip.toLowerCase()))
                  .map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setServiciosTags([...serviciosTags, chip])}
                      className="rounded-full border border-dashed border-slate-300 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                    >
                      + {chip}
                    </button>
                  ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {settings.tipo_reserva === 'hotel_hospedaje'
                  ? 'Teléfonos WhatsApp para avisos de reservas (recepción / administración)'
                  : settings.tipo_reserva === 'barber_estetica'
                    ? 'Teléfonos WhatsApp para avisos de citas (barbero / estilista / recepción)'
                    : settings.tipo_reserva === 'restaurante'
                      ? 'Teléfonos WhatsApp para avisos de reservas de mesa (anfitrión / caja)'
                      : 'Teléfonos WhatsApp para notificar nuevas citas (odontólogo, médico, secretaria)'}
              </label>
              <input
                type="text"
                value={notificarText}
                onChange={(e) => setNotificarText(e.target.value)}
                placeholder="Ej. 51987654321, 51944555666 (separados por coma)"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-6 border-t border-slate-100 pt-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={settings.pide_personas}
                  onChange={(e) => setSettings({ ...settings, pide_personas: e.target.checked })}
                />
                Solicitar número de personas (ej. restaurantes / hoteles)
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={settings.tipo_reserva === 'hotel_hospedaje' ? false : settings.auto_confirmar}
                  disabled={settings.tipo_reserva === 'hotel_hospedaje' || settings.requiere_pago}
                  onChange={(e) => setSettings({ ...settings, auto_confirmar: e.target.checked })}
                />
                Confirmar automáticamente al reservar por WhatsApp
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={settings.auto_recordatorio !== false}
                  onChange={(e) => setSettings({ ...settings, auto_recordatorio: e.target.checked })}
                />
                Enviar recordatorio automático por WhatsApp (1 día antes y 1 hora antes de la cita / check-in)
              </label>
              {settings.tipo_reserva !== 'hotel_hospedaje' && settings.tipo_reserva !== 'barber_estetica' && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.captura_historial_clinico)}
                    onChange={(e) => setSettings({ ...settings, captura_historial_clinico: e.target.checked })}
                  />
                  Habilitar ficha e historial clínico de pacientes
                </label>
              )}
            </div>
          </section>

          {settings.tipo_reserva === 'hotel_hospedaje' && (
            <>
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Calidades / Tipos de Habitaciones y Cantidad</h2>
                    <p className="text-xs text-slate-500">
                      Define cada categoría de habitación, cuántas unidades tienes disponibles, capacidad y tarifa por noche. La IA ofrecerá estas opciones exactamente.
                    </p>
                  </div>
                  <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                    Total: {roomTypesConfig.reduce((acc, r) => acc + Math.max(1, Number(r.cantidad) || 1), 0)} habitaciones en {roomTypesConfig.length} tipo(s)
                  </span>
                </div>

                <div className="space-y-3">
                  {roomTypesConfig.map((rt, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end">
                        <div className="sm:col-span-2 lg:col-span-4">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Tipo / Calidad *</label>
                          <input
                            type="text"
                            value={rt.nombre}
                            onChange={(e) => {
                              const next = [...roomTypesConfig];
                              next[idx] = { ...rt, nombre: e.target.value };
                              setRoomTypesConfig(next);
                              if (!unitsManualOverride) setHabitacionesText(buildUnitsFromRoomTypes(next).join(', '));
                            }}
                            placeholder="Ej. Estándar, Matrimonial, Suite VIP"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Cantidad</label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={rt.cantidad}
                            onChange={(e) => {
                              const next = [...roomTypesConfig];
                              next[idx] = { ...rt, cantidad: Math.max(1, Number(e.target.value) || 1) };
                              setRoomTypesConfig(next);
                              if (!unitsManualOverride) setHabitacionesText(buildUnitsFromRoomTypes(next).join(', '));
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Cap. personas</label>
                          <input
                            type="number"
                            min={1}
                            max={20}
                            value={rt.capacidad_personas ?? 2}
                            onChange={(e) => {
                              const next = [...roomTypesConfig];
                              next[idx] = { ...rt, capacidad_personas: Math.max(1, Number(e.target.value) || 1) };
                              setRoomTypesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-3">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Precio por noche ({tenant.currency_symbol || 'S/'})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={rt.precio_noche}
                            onChange={(e) => {
                              const next = [...roomTypesConfig];
                              next[idx] = { ...rt, precio_noche: Math.max(0, Number(e.target.value) || 0) };
                              setRoomTypesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              const next = roomTypesConfig.filter((_, i) => i !== idx);
                              setRoomTypesConfig(next);
                              if (!unitsManualOverride) setHabitacionesText(buildUnitsFromRoomTypes(next).join(', '));
                            }}
                            className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50"
                            title="Eliminar tipo de habitación"
                          >
                            <Icon icon="lucide:trash-2" className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Descripción / Comodidades</label>
                        <input
                          type="text"
                          value={rt.descripcion ?? ''}
                          onChange={(e) => {
                            const next = [...roomTypesConfig];
                            next[idx] = { ...rt, descripcion: e.target.value };
                            setRoomTypesConfig(next);
                          }}
                          placeholder="Ej. Cama King, aire acondicionado, vista al mar, TV, WiFi"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...roomTypesConfig, { nombre: '', cantidad: 1, precio_noche: 120, capacidad_personas: 2, descripcion: '' }];
                      setRoomTypesConfig(next);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar tipo de habitación
                  </button>
                </div>

                <details className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <summary className="cursor-pointer text-xs font-medium text-slate-700">
                    Avanzado: Numeración personalizada de habitaciones ({habitacionesText.split(/[\n,]+/).filter((s) => s.trim()).length} unidades)
                  </summary>
                  <div className="mt-3 space-y-2">
                    <textarea
                      rows={2}
                      value={habitacionesText}
                      onChange={(e) => {
                        setUnitsManualOverride(true);
                        setHabitacionesText(e.target.value);
                      }}
                      placeholder="Hab. 101, Hab. 102, Suite 301"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-500">
                        Si no editas esto manualmente, se genera automáticamente según los tipos y cantidades arriba.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setUnitsManualOverride(false);
                          setHabitacionesText(buildUnitsFromRoomTypes(roomTypesConfig).join(', '));
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Generar automáticamente desde los tipos
                      </button>
                    </div>
                  </div>
                </details>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Promociones y Paquetes (Todo Incluido / Temporadas)</h2>
                  <p className="text-xs text-slate-500">
                    Arma paquetes especiales (ej. Mes Patrio todo incluido, fin de semana con restaurante y transporte). La IA leerá estas promociones para ofrecerlas y cotizarlas.
                  </p>
                </div>

                <div className="space-y-3">
                  {promocionesConfig.map((promo, idx) => {
                    const currentServices = promo.servicios_incluidos ?? [];
                    return (
                      <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={promo.activo !== false}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, activo: e.target.checked };
                                setPromocionesConfig(next);
                              }}
                            />
                            Promoción activa para clientes
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            {promo.nombre.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  const key = `${idx}:${promo.nombre}`;
                                  setSendPkgKey(sendPkgKey === key ? null : key);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                                Enviar paquete por WhatsApp
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPromocionesConfig(promocionesConfig.filter((_, i) => i !== idx))}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                              Quitar
                            </button>
                          </div>
                        </div>

                        {sendPkgKey === `${idx}:${promo.nombre}` && (
                          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
                            <input
                              type="text"
                              value={sendPkgPhone}
                              onChange={(e) => setSendPkgPhone(e.target.value)}
                              placeholder="WhatsApp del cliente (ej. 51987654321)"
                              className="w-full sm:w-auto sm:min-w-[210px] sm:flex-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={sendPkgBusy}
                              onClick={() => handleSendPackageWhatsApp(promo.nombre, promo.tipo_habitacion)}
                              className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                            >
                              <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                              {sendPkgBusy ? 'Enviando...' : 'Enviar detalle completo'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSendPkgKey(null)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-600 hover:bg-slate-50"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="sm:col-span-2 lg:col-span-5">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Nombre del paquete / promoción *</label>
                            <input
                              type="text"
                              value={promo.nombre}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, nombre: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Paquete Mes Patrio Todo Incluido"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="sm:col-span-2 lg:col-span-3">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Habitación incluida</label>
                            <select
                              value={promo.tipo_habitacion ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, tipo_habitacion: e.target.value || undefined };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            >
                              <option value="">Cualquier habitación</option>
                              {roomTypesConfig
                                .filter((rt) => rt.nombre.trim())
                                .map((rt, rIdx) => (
                                  <option key={rIdx} value={rt.nombre}>
                                    {rt.nombre}
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div className="lg:col-span-2">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Noches</label>
                            <input
                              type="number"
                              min={1}
                              max={90}
                              value={promo.noches ?? 1}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, noches: Math.max(1, Number(e.target.value) || 1) };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-2">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Personas</label>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={promo.personas ?? 2}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, personas: Math.max(1, Number(e.target.value) || 1) };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="lg:col-span-3">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">
                              Precio del paquete ({tenant.currency_symbol || 'S/'})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={promo.precio}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, precio: Math.max(0, Number(e.target.value) || 0) };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-4">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Temporada / Vigencia</label>
                            <input
                              type="text"
                              value={promo.vigencia ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, vigencia: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Mes Patrio (26-30 Julio)"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="sm:col-span-5">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Descripción / Condiciones</label>
                            <input
                              type="text"
                              value={promo.descripcion ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, descripcion: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Incluye almuerzos criollos y traslado aeropuerto"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-medium text-slate-700">
                            Servicios incluidos en el paquete (separados por coma)
                          </label>
                          <input
                            type="text"
                            value={currentServices.join(', ')}
                            onChange={(e) => {
                              const next = [...promocionesConfig];
                              next[idx] = {
                                ...promo,
                                servicios_incluidos: e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              };
                              setPromocionesConfig(next);
                            }}
                            placeholder="Ej. Restaurante, Transporte, Todo incluido"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {PROMO_SERVICE_CHIPS.map((chip) => {
                              const hasChip = currentServices.some((s) => s.toLowerCase() === chip.toLowerCase());
                              return (
                                <button
                                  key={chip}
                                  type="button"
                                  onClick={() => {
                                    const nextServices = hasChip
                                      ? currentServices.filter((s) => s.toLowerCase() !== chip.toLowerCase())
                                      : [...currentServices, chip];
                                    const next = [...promocionesConfig];
                                    next[idx] = { ...promo, servicios_incluidos: nextServices };
                                    setPromocionesConfig(next);
                                  }}
                                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                                    hasChip
                                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {hasChip ? `✓ ${chip}` : `+ ${chip}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setPromocionesConfig([
                        ...promocionesConfig,
                        {
                          nombre: '',
                          descripcion: '',
                          precio: 0,
                          noches: 2,
                          personas: 2,
                          servicios_incluidos: [],
                          vigencia: '',
                          activo: true,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar promoción / paquete
                  </button>
                </div>
              </section>
            </>
          )}

          {settings.tipo_reserva === 'barber_estetica' && (
            <>
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Servicios, Tipos de Cortes y Tratamientos</h2>
                    <p className="text-xs text-slate-500">
                      Configura todos los cortes, tratamientos de barba, manicure, pedicure y servicios estéticos con su categoría, duración y tarifa. La IA ofrecerá estas opciones al instante.
                    </p>
                  </div>
                  <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700">
                    Total: {beautyServicesConfig.filter((sv) => sv.activo !== false).length} servicio(s) activo(s) en{' '}
                    {new Set(beautyServicesConfig.filter((sv) => sv.activo !== false).map((sv) => sv.categoria || 'General')).size} categoría(s)
                  </span>
                </div>

                <div className="space-y-3">
                  {beautyServicesConfig.map((sv, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={sv.activo !== false}
                            onChange={(e) => {
                              const next = [...beautyServicesConfig];
                              next[idx] = { ...sv, activo: e.target.checked };
                              setBeautyServicesConfig(next);
                            }}
                          />
                          Servicio activo para reservas
                        </label>
                        <button
                          type="button"
                          onClick={() => setBeautyServicesConfig(beautyServicesConfig.filter((_, i) => i !== idx))}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                          title="Eliminar servicio"
                        >
                          <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                          Quitar
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end">
                        <div className="sm:col-span-2 lg:col-span-5">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Nombre del corte / tratamiento *</label>
                          <input
                            type="text"
                            value={sv.nombre}
                            onChange={(e) => {
                              const next = [...beautyServicesConfig];
                              next[idx] = { ...sv, nombre: e.target.value };
                              setBeautyServicesConfig(next);
                            }}
                            placeholder="Ej. Corte Fade, Tratamiento de Barba, Manicure Gel"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Categoría</label>
                          <select
                            value={sv.categoria || 'Cortes'}
                            onChange={(e) => {
                              const next = [...beautyServicesConfig];
                              next[idx] = { ...sv, categoria: e.target.value };
                              setBeautyServicesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          >
                            {BEAUTY_SERVICE_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Duración (min)</label>
                          <input
                            type="number"
                            min={5}
                            max={480}
                            value={sv.duracion_min ?? 30}
                            onChange={(e) => {
                              const next = [...beautyServicesConfig];
                              next[idx] = { ...sv, duracion_min: Math.max(5, Number(e.target.value) || 30) };
                              setBeautyServicesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Precio ({tenant.currency_symbol || 'S/'})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={sv.precio}
                            onChange={(e) => {
                              const next = [...beautyServicesConfig];
                              next[idx] = { ...sv, precio: Math.max(0, Number(e.target.value) || 0) };
                              setBeautyServicesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Descripción / Qué incluye</label>
                        <input
                          type="text"
                          value={sv.descripcion ?? ''}
                          onChange={(e) => {
                            const next = [...beautyServicesConfig];
                            next[idx] = { ...sv, descripcion: e.target.value };
                            setBeautyServicesConfig(next);
                          }}
                          placeholder="Ej. Incluye lavado, perfilado con navaja y productos de hidratación"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setBeautyServicesConfig([
                        ...beautyServicesConfig,
                        { nombre: '', categoria: 'Cortes', precio: 35, duracion_min: 30, descripcion: '', activo: true },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar servicio / tratamiento
                  </button>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Combos y Paquetes Promocionales (Barber & Estética)</h2>
                  <p className="text-xs text-slate-500">
                    Arma combos especiales (ej. Combo Corte + Barba VIP, Paquete Spa Manicure + Pedicure). La IA leerá estas promociones para ofrecerlas y cotizarlas por WhatsApp.
                  </p>
                </div>

                <div className="space-y-3">
                  {promocionesConfig.map((promo, idx) => {
                    const currentServices = promo.servicios_incluidos ?? [];
                    const dynamicPromoChips = Array.from(
                      new Set([
                        ...beautyServicesConfig.filter((sv) => sv.nombre.trim()).map((sv) => sv.nombre.trim()),
                        ...BEAUTY_PROMO_CHIPS,
                      ]),
                    );
                    return (
                      <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={promo.activo !== false}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, activo: e.target.checked };
                                setPromocionesConfig(next);
                              }}
                            />
                            Combo / promoción activa para clientes
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            {promo.nombre.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  const key = `beauty:${idx}:${promo.nombre}`;
                                  setSendPkgKey(sendPkgKey === key ? null : key);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                                Enviar combo por WhatsApp
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPromocionesConfig(promocionesConfig.filter((_, i) => i !== idx))}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                              Quitar
                            </button>
                          </div>
                        </div>

                        {sendPkgKey === `beauty:${idx}:${promo.nombre}` && (
                          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
                            <input
                              type="text"
                              value={sendPkgPhone}
                              onChange={(e) => setSendPkgPhone(e.target.value)}
                              placeholder="WhatsApp del cliente (ej. 51987654321)"
                              className="w-full sm:w-auto sm:min-w-[210px] sm:flex-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={sendPkgBusy}
                              onClick={() => handleSendPackageWhatsApp(promo.nombre, promo.tipo_habitacion)}
                              className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                            >
                              <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                              {sendPkgBusy ? 'Enviando...' : 'Enviar combo completo'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSendPkgKey(null)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-600 hover:bg-slate-50"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="sm:col-span-2 lg:col-span-5">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Nombre del combo / paquete *</label>
                            <input
                              type="text"
                              value={promo.nombre}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, nombre: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Combo Corte + Barba VIP"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-4">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Servicio principal</label>
                            <select
                              value={promo.tipo_habitacion ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, tipo_habitacion: e.target.value || undefined };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            >
                              <option value="">Cualquier servicio</option>
                              {beautyServicesConfig
                                .filter((sv) => sv.nombre.trim())
                                .map((sv, sIdx) => (
                                  <option key={sIdx} value={sv.nombre}>
                                    {sv.nombre}
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div className="lg:col-span-3">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">
                              Precio del combo ({tenant.currency_symbol || 'S/'})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={promo.precio}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, precio: Math.max(0, Number(e.target.value) || 0) };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="lg:col-span-5">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Vigencia / Días aplicables</label>
                            <input
                              type="text"
                              value={promo.vigencia ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, vigencia: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Lunes a Jueves, Fines de semana"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-7">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Descripción / Beneficios</label>
                            <input
                              type="text"
                              value={promo.descripcion ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, descripcion: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Incluye bebida de cortesía, lavado y producto de styling"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-medium text-slate-700">
                            Servicios incluidos en el combo (selecciona con un clic o escribe separados por coma)
                          </label>
                          <input
                            type="text"
                            value={currentServices.join(', ')}
                            onChange={(e) => {
                              const next = [...promocionesConfig];
                              next[idx] = {
                                ...promo,
                                servicios_incluidos: e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              };
                              setPromocionesConfig(next);
                            }}
                            placeholder="Ej. Corte Fade, Perfilado de Barba, Toalla caliente"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {dynamicPromoChips.map((chip) => {
                              const hasChip = currentServices.some((s) => s.toLowerCase() === chip.toLowerCase());
                              return (
                                <button
                                  key={chip}
                                  type="button"
                                  onClick={() => {
                                    const nextServices = hasChip
                                      ? currentServices.filter((s) => s.toLowerCase() !== chip.toLowerCase())
                                      : [...currentServices, chip];
                                    const next = [...promocionesConfig];
                                    next[idx] = { ...promo, servicios_incluidos: nextServices };
                                    setPromocionesConfig(next);
                                  }}
                                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                                    hasChip
                                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {hasChip ? `✓ ${chip}` : `+ ${chip}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setPromocionesConfig([
                        ...promocionesConfig,
                        {
                          nombre: '',
                          descripcion: '',
                          precio: 0,
                          servicios_incluidos: [],
                          vigencia: '',
                          activo: true,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar combo / promoción
                  </button>
                </div>
              </section>
            </>
          )}

          {settings.tipo_reserva === 'restaurante' && (
            <>
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Carta y Menú de Platillos</h2>
                    <p className="text-xs text-slate-500">
                      Registra todos tus platillos, entradas, bebidas y postres con categoría y precio. La IA responderá consultas de carta y cotizará al instante.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800">
                      Total: {restaurantDishesConfig.filter((pl) => pl.activo !== false).length} platillo(s) activo(s) en{' '}
                      {new Set(restaurantDishesConfig.filter((pl) => pl.activo !== false).map((pl) => pl.categoria || 'Otros')).size} categoría(s)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRestaurantDishesConfig(DEFAULT_RESTAURANT_DISHES);
                        if (restaurantExtrasConfig.length === 0) setRestaurantExtrasConfig(DEFAULT_RESTAURANT_EXTRAS);
                        if (promocionesConfig.length === 0) setPromocionesConfig(DEFAULT_RESTAURANT_PROMOS);
                        setNotice('Se cargó la plantilla inicial de platillos, adicionales y combos de restaurante. Pulsa Guardar cambios para aplicarla.');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-800 hover:bg-orange-100"
                    >
                      <Icon icon="lucide:sparkles" className="h-3.5 w-3.5" />
                      Cargar plantilla de carta
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {restaurantDishesConfig.map((pl, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={pl.activo !== false}
                            onChange={(e) => {
                              const next = [...restaurantDishesConfig];
                              next[idx] = { ...pl, activo: e.target.checked };
                              setRestaurantDishesConfig(next);
                            }}
                          />
                          Platillo activo en carta
                        </label>
                        <button
                          type="button"
                          onClick={() => setRestaurantDishesConfig(restaurantDishesConfig.filter((_, i) => i !== idx))}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                          title="Eliminar platillo"
                        >
                          <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                          Quitar
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end">
                        <div className="sm:col-span-2 lg:col-span-6">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Nombre del platillo / bebida *</label>
                          <input
                            type="text"
                            value={pl.nombre}
                            onChange={(e) => {
                              const next = [...restaurantDishesConfig];
                              next[idx] = { ...pl, nombre: e.target.value };
                              setRestaurantDishesConfig(next);
                            }}
                            placeholder="Ej. Lomo Saltado Clásico, Ceviche Mixto, Chicha Morada"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-4">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Categoría</label>
                          <select
                            value={pl.categoria || 'Platos de Fondo'}
                            onChange={(e) => {
                              const next = [...restaurantDishesConfig];
                              next[idx] = { ...pl, categoria: e.target.value };
                              setRestaurantDishesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          >
                            {RESTAURANT_DISH_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Precio ({tenant.currency_symbol || 'S/'})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={pl.precio}
                            onChange={(e) => {
                              const next = [...restaurantDishesConfig];
                              next[idx] = { ...pl, precio: Math.max(0, Number(e.target.value) || 0) };
                              setRestaurantDishesConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Descripción / Ingredientes</label>
                        <input
                          type="text"
                          value={pl.descripcion ?? ''}
                          onChange={(e) => {
                            const next = [...restaurantDishesConfig];
                            next[idx] = { ...pl, descripcion: e.target.value };
                            setRestaurantDishesConfig(next);
                          }}
                          placeholder="Ej. Pesca fresca marinada en limón, camote glaseado, choclo y cancha"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setRestaurantDishesConfig([
                        ...restaurantDishesConfig,
                        { nombre: '', categoria: 'Platos de Fondo', precio: 25, descripcion: '', activo: true },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar platillo
                  </button>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Adicionales, Guarniciones y Extras</h2>
                    <p className="text-xs text-slate-500">
                      Configura porciones adicionales, salsas, bebidas o empaques con su precio adicional para que la IA los ofrezca junto con cada plato.
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                    {restaurantExtrasConfig.filter((ad) => ad.activo !== false).length} adicional(es) activo(s)
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {RESTAURANT_EXTRA_QUICK_CHIPS.filter(
                    (chip) => !restaurantExtrasConfig.some((ex) => ex.nombre.trim().toLowerCase() === chip.nombre.toLowerCase()),
                  ).map((chip) => (
                    <button
                      key={chip.nombre}
                      type="button"
                      onClick={() =>
                        setRestaurantExtrasConfig([
                          ...restaurantExtrasConfig,
                          { nombre: chip.nombre, categoria: chip.categoria, precio: chip.precio, activo: true },
                        ])
                      }
                      className="rounded-full border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-800"
                    >
                      + {chip.nombre} ({tenant.currency_symbol || 'S/'} {chip.precio})
                    </button>
                  ))}
                </div>

                <div className="space-y-2.5">
                  {restaurantExtrasConfig.map((ad, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end">
                        <div className="sm:col-span-2 lg:col-span-5">
                          <label className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-700">
                            <span>Adicional / Extra *</span>
                            <label className="inline-flex items-center gap-1 font-normal text-slate-600">
                              <input
                                type="checkbox"
                                checked={ad.activo !== false}
                                onChange={(e) => {
                                  const next = [...restaurantExtrasConfig];
                                  next[idx] = { ...ad, activo: e.target.checked };
                                  setRestaurantExtrasConfig(next);
                                }}
                              />
                              Activo
                            </label>
                          </label>
                          <input
                            type="text"
                            value={ad.nombre}
                            onChange={(e) => {
                              const next = [...restaurantExtrasConfig];
                              next[idx] = { ...ad, nombre: e.target.value };
                              setRestaurantExtrasConfig(next);
                            }}
                            placeholder="Ej. Porción de papas fritas, Extra queso, Ají de la casa"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-4">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Tipo / Categoría</label>
                          <select
                            value={ad.categoria || 'Guarnición'}
                            onChange={(e) => {
                              const next = [...restaurantExtrasConfig];
                              next[idx] = { ...ad, categoria: e.target.value };
                              setRestaurantExtrasConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          >
                            {RESTAURANT_EXTRA_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Precio ({tenant.currency_symbol || 'S/'})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={ad.precio}
                            onChange={(e) => {
                              const next = [...restaurantExtrasConfig];
                              next[idx] = { ...ad, precio: Math.max(0, Number(e.target.value) || 0) };
                              setRestaurantExtrasConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => setRestaurantExtrasConfig(restaurantExtrasConfig.filter((_, i) => i !== idx))}
                            className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50"
                            title="Quitar adicional"
                          >
                            <Icon icon="lucide:trash-2" className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setRestaurantExtrasConfig([
                        ...restaurantExtrasConfig,
                        { nombre: '', categoria: 'Guarnición', precio: 8, activo: true },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar adicional / extra
                  </button>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Combos, Menús del Día y Promociones</h2>
                  <p className="text-xs text-slate-500">
                    Crea menús ejecutivos o combos familiares. La IA los ofrecerá al responder consultas de carta y reservas de mesa.
                  </p>
                </div>

                <div className="space-y-3">
                  {promocionesConfig.map((promo, idx) => {
                    const currentIncluded = promo.servicios_incluidos ?? [];
                    const dynamicRestChips = Array.from(
                      new Set([
                        ...restaurantDishesConfig.filter((pl) => pl.nombre.trim()).map((pl) => pl.nombre.trim()),
                        ...restaurantExtrasConfig.filter((ad) => ad.nombre.trim()).map((ad) => ad.nombre.trim()),
                        ...RESTAURANT_PROMO_CHIPS,
                      ]),
                    );
                    return (
                      <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={promo.activo !== false}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, activo: e.target.checked };
                                setPromocionesConfig(next);
                              }}
                            />
                            Combo / menú activo para clientes
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            {promo.nombre.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  const key = `rest:${idx}:${promo.nombre}`;
                                  setSendPkgKey(sendPkgKey === key ? null : key);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                                Enviar combo por WhatsApp
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPromocionesConfig(promocionesConfig.filter((_, i) => i !== idx))}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                              Quitar
                            </button>
                          </div>
                        </div>

                        {sendPkgKey === `rest:${idx}:${promo.nombre}` && (
                          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
                            <input
                              type="text"
                              value={sendPkgPhone}
                              onChange={(e) => setSendPkgPhone(e.target.value)}
                              placeholder="WhatsApp del cliente (ej. 51987654321)"
                              className="w-full sm:w-auto sm:min-w-[210px] sm:flex-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={sendPkgBusy}
                              onClick={() => handleSendPackageWhatsApp(promo.nombre, promo.tipo_habitacion)}
                              className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                            >
                              <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                              {sendPkgBusy ? 'Enviando...' : 'Enviar combo completo'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSendPkgKey(null)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-600 hover:bg-slate-50"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="sm:col-span-2 lg:col-span-5">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Nombre del combo / menú *</label>
                            <input
                              type="text"
                              value={promo.nombre}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, nombre: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Menú Ejecutivo del Día, Combo Familiar"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-3">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Platillo principal</label>
                            <select
                              value={promo.tipo_habitacion ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, tipo_habitacion: e.target.value || undefined };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            >
                              <option value="">A elección del cliente</option>
                              {restaurantDishesConfig
                                .filter((pl) => pl.nombre.trim())
                                .map((pl, pIdx) => (
                                  <option key={pIdx} value={pl.nombre}>
                                    {pl.nombre}
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div className="lg:col-span-2">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Comensales</label>
                            <input
                              type="number"
                              min={1}
                              max={30}
                              value={promo.personas ?? 1}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, personas: Math.max(1, Number(e.target.value) || 1) };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-2">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">
                              Precio ({tenant.currency_symbol || 'S/'})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={promo.precio}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, precio: Math.max(0, Number(e.target.value) || 0) };
                                setPromocionesConfig(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="lg:col-span-5">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Horario / Vigencia</label>
                            <input
                              type="text"
                              value={promo.vigencia ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, vigencia: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Lun-Vie 12:00 a 16:00, Fines de semana"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="lg:col-span-7">
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">Descripción</label>
                            <input
                              type="text"
                              value={promo.descripcion ?? ''}
                              onChange={(e) => {
                                const next = [...promocionesConfig];
                                next[idx] = { ...promo, descripcion: e.target.value };
                                setPromocionesConfig(next);
                              }}
                              placeholder="Ej. Incluye entrada a elección, plato de fondo y refresco del día"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-medium text-slate-700">
                            Platillos y adicionales incluidos en este combo
                          </label>
                          <input
                            type="text"
                            value={currentIncluded.join(', ')}
                            onChange={(e) => {
                              const next = [...promocionesConfig];
                              next[idx] = {
                                ...promo,
                                servicios_incluidos: e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              };
                              setPromocionesConfig(next);
                            }}
                            placeholder="Ej. Entrada del día, Lomo Saltado, Jarra de Chicha"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {dynamicRestChips.slice(0, 12).map((chip) => {
                              const hasChip = currentIncluded.some((s) => s.toLowerCase() === chip.toLowerCase());
                              return (
                                <button
                                  key={chip}
                                  type="button"
                                  onClick={() => {
                                    const nextServices = hasChip
                                      ? currentIncluded.filter((s) => s.toLowerCase() !== chip.toLowerCase())
                                      : [...currentIncluded, chip];
                                    const next = [...promocionesConfig];
                                    next[idx] = { ...promo, servicios_incluidos: nextServices };
                                    setPromocionesConfig(next);
                                  }}
                                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                                    hasChip
                                      ? 'border-orange-500 bg-orange-50 text-orange-800'
                                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {hasChip ? `✓ ${chip}` : `+ ${chip}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setPromocionesConfig([
                        ...promocionesConfig,
                        {
                          nombre: '',
                          descripcion: '',
                          precio: 0,
                          personas: 1,
                          servicios_incluidos: [],
                          vigencia: '',
                          activo: true,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar combo / menú
                  </button>
                </div>
              </section>
            </>
          )}

          {settings.tipo_reserva !== 'restaurante' && (() => {
            const extraMeta =
              settings.tipo_reserva === 'clinica_medica'
                ? {
                    title: 'Medicamentos, Insumos y Extras Cobrables',
                    desc: 'Agrega medicinas, inyectables, certificados o exámenes con su precio. Podrás sumarlos a cualquier cita/ticket y la IA podrá cotizarlos.',
                    defaultCat: 'Medicamento',
                    cats: ['Medicamento', 'Insumo médico', 'Examen / Placa', 'Certificado', 'Otro extra'],
                    chips: [
                      { nombre: 'Medicamento / Receta', categoria: 'Medicamento', precio: 25 },
                      { nombre: 'Inyectable / Curación', categoria: 'Insumo médico', precio: 15 },
                      { nombre: 'Certificado médico', categoria: 'Certificado', precio: 20 },
                      { nombre: 'Radiografía / Examen', categoria: 'Examen / Placa', precio: 35 },
                    ],
                  }
                : settings.tipo_reserva === 'barber_estetica'
                  ? {
                      title: 'Bebidas, Productos y Extras Cobrables',
                      desc: 'Agrega bebidas, ceras, pomadas o servicios adicionales con precio para facturar junto al corte/servicio o permitir que la IA los ofrezca.',
                      defaultCat: 'Bebida / Snack',
                      cats: ['Bebida / Snack', 'Producto capilar', 'Cuidado personal', 'Adicional'],
                      chips: [
                        { nombre: 'Bebida fría / Café', categoria: 'Bebida / Snack', precio: 8 },
                        { nombre: 'Cera / Pomada mate', categoria: 'Producto capilar', precio: 35 },
                        { nombre: 'Mascarilla facial express', categoria: 'Cuidado personal', precio: 20 },
                        { nombre: 'Perfilado de cejas', categoria: 'Adicional', precio: 10 },
                      ],
                    }
                  : settings.tipo_reserva === 'salon_servicio'
                    ? {
                        title: 'Extras, Catering y Adicionales para Eventos / Reuniones',
                        desc: 'Configura coffee breaks, equipos o tiempo extra cobrable para que la IA los sume al total cuando el cliente reserve.',
                        defaultCat: 'Catering / Bebidas',
                        cats: ['Catering / Bebidas', 'Equipamiento', 'Tiempo extra', 'Decoración', 'Otro'],
                        chips: [
                          { nombre: 'Coffee Break', categoria: 'Catering / Bebidas', precio: 80 },
                          { nombre: 'Proyector / Audio', categoria: 'Equipamiento', precio: 60 },
                          { nombre: 'Hora adicional', categoria: 'Tiempo extra', precio: 50 },
                          { nombre: 'Decoración básica', categoria: 'Decoración', precio: 90 },
                        ],
                      }
                    : {
                        title: 'Extras, Servicios y Productos Adicionales',
                        desc: 'Configura productos o cargos adicionales con precio para sumarlos a cualquier reserva y permitir que la IA los informe.',
                        defaultCat: 'Adicional',
                        cats: ['Alimentación', 'Transporte', 'Adicional', 'Producto', 'Otro'],
                        chips: [
                          { nombre: 'Desayuno buffet', categoria: 'Alimentación', precio: 25 },
                          { nombre: 'Traslado aeropuerto', categoria: 'Transporte', precio: 60 },
                          { nombre: 'Late check-out', categoria: 'Adicional', precio: 50 },
                          { nombre: 'Cama adicional', categoria: 'Adicional', precio: 70 },
                        ],
                      };

            return (
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{extraMeta.title}</h2>
                    <p className="text-xs text-slate-500">{extraMeta.desc}</p>
                  </div>
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                    {restaurantExtrasConfig.filter((ad) => ad.activo !== false).length} extra(s) activo(s)
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {extraMeta.chips
                    .filter((chip) => !restaurantExtrasConfig.some((ex) => ex.nombre.trim().toLowerCase() === chip.nombre.toLowerCase()))
                    .map((chip) => (
                      <button
                        key={chip.nombre}
                        type="button"
                        onClick={() =>
                          setRestaurantExtrasConfig([
                            ...restaurantExtrasConfig,
                            { nombre: chip.nombre, categoria: chip.categoria, precio: chip.precio, activo: true },
                          ])
                        }
                        className="rounded-full border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                      >
                        + {chip.nombre} ({tenant.currency_symbol || 'S/'} {chip.precio})
                      </button>
                    ))}
                </div>

                <div className="space-y-2.5">
                  {restaurantExtrasConfig.map((ad, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end">
                        <div className="sm:col-span-2 lg:col-span-5">
                          <label className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-700">
                            <span>Extra / Producto *</span>
                            <label className="inline-flex items-center gap-1 font-normal text-slate-600">
                              <input
                                type="checkbox"
                                checked={ad.activo !== false}
                                onChange={(e) => {
                                  const next = [...restaurantExtrasConfig];
                                  next[idx] = { ...ad, activo: e.target.checked };
                                  setRestaurantExtrasConfig(next);
                                }}
                              />
                              Activo
                            </label>
                          </label>
                          <input
                            type="text"
                            value={ad.nombre}
                            onChange={(e) => {
                              const next = [...restaurantExtrasConfig];
                              next[idx] = { ...ad, nombre: e.target.value };
                              setRestaurantExtrasConfig(next);
                            }}
                            placeholder={`Ej. ${extraMeta.chips[0]?.nombre || 'Adicional'}`}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="lg:col-span-4">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">Categoría</label>
                          <select
                            value={ad.categoria || extraMeta.defaultCat}
                            onChange={(e) => {
                              const next = [...restaurantExtrasConfig];
                              next[idx] = { ...ad, categoria: e.target.value };
                              setRestaurantExtrasConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          >
                            {extraMeta.cats.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Precio ({tenant.currency_symbol || 'S/'})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={ad.precio}
                            onChange={(e) => {
                              const next = [...restaurantExtrasConfig];
                              next[idx] = { ...ad, precio: Math.max(0, Number(e.target.value) || 0) };
                              setRestaurantExtrasConfig(next);
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => setRestaurantExtrasConfig(restaurantExtrasConfig.filter((_, i) => i !== idx))}
                            className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50"
                            title="Quitar extra"
                          >
                            <Icon icon="lucide:trash-2" className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setRestaurantExtrasConfig([
                        ...restaurantExtrasConfig,
                        { nombre: '', categoria: extraMeta.defaultCat, precio: 10, activo: true },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                    Agregar extra / producto
                  </button>
                </div>
              </section>
            );
          })()}

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Reglas de pago y adelanto</h2>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={settings.tipo_reserva === 'hotel_hospedaje' ? true : Boolean(settings.requiere_pago)}
                    disabled={settings.tipo_reserva === 'hotel_hospedaje'}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        requiere_pago: e.target.checked,
                        auto_confirmar: e.target.checked ? false : settings.auto_confirmar,
                      })
                    }
                  />
                  Exigir pago o adelanto obligatorio para confirmar reserva
                </label>
                {settings.tipo_reserva === 'hotel_hospedaje' && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                    Obligatorio en Hotel / Hospedaje
                  </span>
                )}
              </div>

              {(settings.requiere_pago || settings.tipo_reserva === 'hotel_hospedaje') && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Modalidad de cobro previo</label>
                      <select
                        value={settings.pago_modalidad ?? 'precio_completo'}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            pago_modalidad: e.target.value === 'adelanto_fijo' ? 'adelanto_fijo' : 'precio_completo',
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      >
                        <option value="precio_completo">Precio total (servicio + extras)</option>
                        <option value="adelanto_fijo">Adelanto fijo (+ extras)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {settings.tipo_reserva === 'hotel_hospedaje'
                          ? `Tarifa / Adelanto base por noche (${tenant.currency_symbol || 'S/'})`
                          : settings.pago_modalidad === 'adelanto_fijo'
                            ? `Monto de adelanto fijo (${tenant.currency_symbol || 'S/'})`
                            : `Monto base referencial (${tenant.currency_symbol || 'S/'})`}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={settings.monto_adelanto ?? 0}
                        onChange={(e) => setSettings({ ...settings, monto_adelanto: Number(e.target.value) || 0 })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Política / indicación de pago</label>
                      <input
                        type="text"
                        value={settings.politica_pago ?? ''}
                        onChange={(e) => setSettings({ ...settings, politica_pago: e.target.value })}
                        placeholder="Ej. Envía la captura de tu Yape/Plin por WhatsApp."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Cuando está activo, la IA solicitará al cliente la <strong>captura/screenshot del pago</strong> por WhatsApp y notificará al instante a recepción en el panel. Al pulsar <strong>Aceptar pago</strong>, la reserva se confirmará automáticamente y se enviará el ticket PDF al cliente.
                  </p>
                </div>
              )}
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingCfg}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
            >
              <Icon icon="lucide:save" className="h-4 w-4" />
              {savingCfg ? 'Guardando...' : 'Guardar configuración de reservas'}
            </button>
          </div>
        </form>
      )}

      {/* Modal nueva reserva manual */}
      <ModalDialog open={newOpen} onClose={() => setNewOpen(false)} title="Registrar reserva manual" maxWidthClass="max-w-lg">
        <form onSubmit={handleCreateSubmit} className="space-y-3">
          {/* Buscador rápido de cliente ya registrado */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              ¿Cliente ya registrado? Búscalo por nombre o DNI para no pedir sus datos de nuevo
            </label>
            <input
              type="search"
              value={custSearch}
              onChange={(e) => setCustSearch(e.target.value)}
              placeholder="Buscar cliente registrado..."
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            {matchingNewCustomers.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {matchingNewCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => pickExistingCustomerForNew(c)}
                    className="flex w-full items-center justify-between rounded bg-white px-2.5 py-1 text-left text-xs hover:bg-blue-50"
                  >
                    <span className="font-medium text-slate-800">{c.name || c.wa_id}</span>
                    <span className="text-[11px] text-slate-500">
                      {c.dni_ruc ? `DNI ${c.dni_ruc}` : ''} · {c.phone || c.wa_id}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Fecha *</label>
              <input
                type="date"
                required
                value={newFecha}
                onChange={(e) => setNewFecha(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Hora *</label>
              <input
                type="time"
                required
                value={newHora}
                onChange={(e) => setNewHora(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          {availableSlots.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {availableSlots.slice(0, 8).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setNewHora(slot)}
                  className={`rounded border px-2 py-0.5 text-xs ${
                    newHora === slot ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nombre y Apellido *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ej. Juan Pérez"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">DNI (8 dígitos) *</label>
              <input
                type="text"
                required
                pattern="\d{8}"
                value={newDni}
                onChange={(e) => setNewDni(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="12345678"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Teléfono WhatsApp</label>
              <input
                type="text"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="51987654321"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Dirección</label>
              <input
                type="text"
                value={newAddress}
                onChange={(e) => setNewAddress(e.target.value)}
                placeholder="Av. Arequipa 320"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {settings.tipo_reserva === 'hotel_hospedaje'
                  ? 'Tipo / Calidad de habitación'
                  : settings.tipo_reserva === 'barber_estetica'
                    ? 'Servicio / Corte / Tratamiento'
                    : 'Servicio / Motivo'}
              </label>
              {settings.tipo_reserva === 'hotel_hospedaje' && roomTypesConfig.filter((r) => r.nombre.trim()).length > 0 ? (
                <select
                  value={newServicio}
                  onChange={(e) => setNewServicio(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">-- Seleccionar tipo de habitación --</option>
                  {roomTypesConfig
                    .filter((r) => r.nombre.trim())
                    .map((r, rIdx) => (
                      <option key={rIdx} value={r.nombre}>
                        {r.nombre} ({tenant.currency_symbol || 'S/'} {r.precio_noche.toFixed(2)}/noche)
                      </option>
                    ))}
                </select>
              ) : settings.tipo_reserva === 'barber_estetica' && beautyServicesConfig.filter((sv) => sv.nombre.trim() && sv.activo !== false).length > 0 ? (
                <select
                  value={newServicio}
                  onChange={(e) => setNewServicio(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">-- Seleccionar servicio o corte --</option>
                  {beautyServicesConfig
                    .filter((sv) => sv.nombre.trim() && sv.activo !== false)
                    .map((sv, sIdx) => (
                      <option key={sIdx} value={sv.nombre}>
                        {sv.categoria ? `[${sv.categoria}] ` : ''}{sv.nombre} ({tenant.currency_symbol || 'S/'} {sv.precio.toFixed(2)}{sv.duracion_min ? ` · ${sv.duracion_min} min` : ''})
                      </option>
                    ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={newServicio}
                  onChange={(e) => setNewServicio(e.target.value)}
                  placeholder={
                    settings.tipo_reserva === 'hotel_hospedaje'
                      ? 'Ej. Suite VIP, Estándar'
                      : settings.tipo_reserva === 'barber_estetica'
                        ? 'Ej. Corte Fade, Barba, Manicure'
                        : 'Ej. Limpieza dental'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              )}
            </div>
            {settings.tipo_reserva === 'barber_estetica' && promocionesConfig.filter((p) => p.nombre.trim() && p.activo !== false).length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Combo / Promoción (opcional)</label>
                <select
                  value={newPromocion}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewPromocion(val);
                    const found = promocionesConfig.find((p) => p.nombre === val);
                    if (found?.tipo_habitacion) {
                      setNewServicio(found.tipo_habitacion);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">Sin combo (tarifa normal)</option>
                  {promocionesConfig
                    .filter((p) => p.nombre.trim() && p.activo !== false)
                    .map((p, pIdx) => (
                      <option key={pIdx} value={p.nombre}>
                        {p.nombre} ({tenant.currency_symbol || 'S/'} {p.precio.toFixed(2)})
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Personas</label>
              <input
                type="number"
                min={1}
                value={newPersonas}
                onChange={(e) => setNewPersonas(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            {settings.tipo_reserva === 'hotel_hospedaje' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Noches de estadía</label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={newNoches}
                    onChange={(e) => setNewNoches(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Promoción / Paquete (opcional)</label>
                  {promocionesConfig.filter((p) => p.nombre.trim() && p.activo !== false).length > 0 ? (
                    <select
                      value={newPromocion}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewPromocion(val);
                        const found = promocionesConfig.find((p) => p.nombre === val);
                        if (found) {
                          if (found.noches) setNewNoches(String(found.noches));
                          if (found.tipo_habitacion) setNewServicio(found.tipo_habitacion);
                          if (found.personas) setNewPersonas(String(found.personas));
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="">Sin promoción (tarifa normal)</option>
                      {promocionesConfig
                        .filter((p) => p.nombre.trim() && p.activo !== false)
                        .map((p, pIdx) => (
                          <option key={pIdx} value={p.nombre}>
                            {p.nombre} ({tenant.currency_symbol || 'S/'} {p.precio.toFixed(2)})
                          </option>
                        ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={newPromocion}
                      onChange={(e) => setNewPromocion(e.target.value)}
                      placeholder="Ej. Promo Fin de Semana"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  )}
                </div>
              </>
            )}
            {(settings.tipo_reserva === 'clinica_medica' || settings.captura_historial_clinico) && (
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700">Motivo de consulta / Síntomas</label>
                <input
                  type="text"
                  value={newMotivo}
                  onChange={(e) => setNewMotivo(e.target.value)}
                  placeholder="Ej. Dolor en molar inferior derecho, control..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            )}
          </div>

          {restaurantExtrasConfig.filter((ad) => ad.activo !== false && ad.nombre.trim()).length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <label className="block text-xs font-semibold text-slate-800">Extras / Adicionales opcionales</label>
              <div className="flex flex-wrap gap-1.5">
                {restaurantExtrasConfig
                  .filter((ad) => ad.activo !== false && ad.nombre.trim())
                  .map((ad, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        const existingIdx = newExtras.findIndex((x) => x.nombre === ad.nombre.trim());
                        if (existingIdx >= 0) {
                          const next = [...newExtras];
                          next[existingIdx] = { ...next[existingIdx], cantidad: next[existingIdx].cantidad + 1 };
                          setNewExtras(next);
                        } else {
                          setNewExtras([...newExtras, { nombre: ad.nombre.trim(), cantidad: 1, precio: ad.precio }]);
                        }
                      }}
                      className="rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
                    >
                      + {ad.nombre} ({tenant.currency_symbol || 'S/'} {ad.precio.toFixed(2)})
                    </button>
                  ))}
              </div>
              {newExtras.length > 0 && (
                <div className="space-y-1 pt-1 text-xs">
                  {newExtras.map((ex, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 border border-slate-200">
                      <span>{ex.cantidad}x {ex.nombre}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{tenant.currency_symbol || 'S/'} {(ex.cantidad * ex.precio).toFixed(2)}</span>
                        <button
                          type="button"
                          onClick={() => setNewExtras(newExtras.filter((_, idx) => idx !== i))}
                          className="text-rose-600 hover:underline"
                        >
                          Quitar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Notas</label>
            <input
              type="text"
              value={newNotas}
              onChange={(e) => setNewNotas(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={newForce} onChange={(e) => setNewForce(e.target.checked)} />
            Ignorar límite de horario/capacidad (forzar cupo)
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => setNewOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
            >
              {creating ? 'Guardando...' : 'Crear reserva'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Modal Planificador de Tratamiento / Citas Recurrentes (ej. Brackets 2x/mes) */}
      <ModalDialog
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title="Programar tratamiento / citas recurrentes"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleConfirmPlan} className="space-y-4">
          <p className="text-xs text-slate-600">
            Ideal para tratamientos continuos (ej. control de brackets 2 veces al mes): elige la frecuencia y el sistema verifica qué horarios están libres en cada fecha.
          </p>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Buscar paciente ya registrado (opcional)
            </label>
            <input
              type="search"
              value={planCustSearch}
              onChange={(e) => setPlanCustSearch(e.target.value)}
              placeholder="Buscar por nombre, DNI o teléfono..."
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            {matchingPlanCustomers.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {matchingPlanCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => pickExistingCustomerForPlan(c)}
                    className="flex w-full items-center justify-between rounded bg-white px-2.5 py-1 text-left text-xs hover:bg-violet-50"
                  >
                    <span className="font-medium text-slate-800">{c.name || c.wa_id}</span>
                    <span className="text-[11px] text-slate-500">
                      {c.dni_ruc ? `DNI ${c.dni_ruc}` : ''} · {c.phone || c.wa_id}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nombre y Apellido *</label>
              <input
                required
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="Ej. María López"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">DNI (8 dígitos) *</label>
              <input
                required
                pattern="\d{8}"
                value={planDni}
                onChange={(e) => setPlanDni(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="12345678"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">WhatsApp del paciente</label>
              <input
                value={planPhone}
                onChange={(e) => setPlanPhone(e.target.value)}
                placeholder="51987654321"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Dirección</label>
              <input
                value={planAddress}
                onChange={(e) => setPlanAddress(e.target.value)}
                placeholder="Jr. Lima 450"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Tratamiento / Servicio *</label>
              <input
                required
                value={planServicio}
                onChange={(e) => setPlanServicio(e.target.value)}
                placeholder="Ej. Control de Brackets"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Cantidad de citas</label>
              <input
                type="number"
                min={1}
                max={24}
                value={planSessions}
                onChange={(e) => setPlanSessions(Number(e.target.value) || 4)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Frecuencia</label>
              <select
                value={planFreq}
                onChange={(e) => setPlanFreq(e.target.value as typeof planFreq)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="dos_veces_mes">2 veces al mes (días fijos)</option>
                <option value="quincenal">Cada 15 días</option>
                <option value="mensual">1 vez al mes</option>
                <option value="semanal">Semanal</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Desde el día</label>
              <input
                type="date"
                value={planStart}
                onChange={(e) => setPlanStart(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Hora preferida</label>
              <input
                type="time"
                value={planHora}
                onChange={(e) => setPlanHora(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          {planFreq === 'dos_veces_mes' && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-violet-200 bg-violet-50/50 p-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Primer día del mes (1-31)</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={planDay1}
                  onChange={(e) => setPlanDay1(Number(e.target.value) || 5)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Segundo día del mes (1-31)</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={planDay2}
                  onChange={(e) => setPlanDay2(Number(e.target.value) || 20)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs"
                />
              </div>
            </div>
          )}

          {planFreq === 'mensual' && (
            <div className="rounded-lg border border-violet-200 bg-violet-50/50 p-3">
              <label className="mb-1 block text-xs font-medium text-slate-700">Día del mes (1-31)</label>
              <input
                type="number"
                min={1}
                max={31}
                value={planDaySingle}
                onChange={(e) => setPlanDaySingle(Number(e.target.value) || 15)}
                className="w-36 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs"
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handlePreviewPlan}
              disabled={planLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3.5 py-1.5 text-xs font-medium text-violet-800 hover:bg-violet-100"
            >
              <Icon icon="lucide:search" className="h-3.5 w-3.5" />
              {planLoading ? 'Verificando cupos...' : 'Ver espacios libres'}
            </button>
          </div>

          {planProposals.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Fecha disponible</th>
                    <th className="px-3 py-2">Hora libre</th>
                    <th className="px-3 py-2">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {planProposals.map((p, idx) => (
                    <tr key={p.sessionNumber}>
                      <td className="px-3 py-2 font-semibold">{p.sessionNumber}</td>
                      <td className="px-3 py-2">{p.fecha}</td>
                      <td className="px-3 py-2">
                        {p.availableSlots.length > 0 ? (
                          <select
                            value={p.hora}
                            onChange={(e) => {
                              const next = [...planProposals];
                              next[idx] = { ...p, hora: e.target.value };
                              setPlanProposals(next);
                            }}
                            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs"
                          >
                            {p.availableSlots.map((slot) => (
                              <option key={slot} value={slot}>
                                {slot}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-rose-600">Sin cupo</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            p.status === 'libre'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.status === 'ajustado'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {p.status === 'libre' ? 'Libre' : p.status === 'ajustado' ? 'Ajustado' : 'Sin cupo'}
                        </span>
                        {p.note && <div className="mt-0.5 text-[10px] text-slate-500">{p.note}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={planSendWa} onChange={(e) => setPlanSendWa(e.target.checked)} />
            Enviar cronograma de citas por WhatsApp al paciente al confirmar
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => setPlanOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={planSaving || planProposals.length === 0}
              className="rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {planSaving ? 'Programando...' : 'Confirmar y separar citas'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(extrasTarget)}
        onClose={() => !extrasSaving && setExtrasTarget(null)}
        title={extrasTarget ? `Extras y productos — ${extrasTarget.codigo}` : 'Extras'}
        maxWidthClass="max-w-lg"
      >
        {extrasTarget && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">{extrasTarget.customer_name || 'Cliente'}</div>
              <div className="text-slate-500">
                {extrasTarget.servicio || settings.etiqueta} · {extrasTarget.fecha} {extrasTarget.hora}
              </div>
            </div>

            {restaurantExtrasConfig.filter((ad) => ad.activo !== false && ad.nombre.trim()).length > 0 && (
              <div className="space-y-1.5">
                <div className="font-medium text-slate-700">Agregar rápido desde tu lista de extras:</div>
                <div className="flex flex-wrap gap-1.5">
                  {restaurantExtrasConfig
                    .filter((ad) => ad.activo !== false && ad.nombre.trim())
                    .map((ad, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          const existingIdx = extrasDraft.findIndex((x) => x.nombre === ad.nombre.trim());
                          if (existingIdx >= 0) {
                            const next = [...extrasDraft];
                            next[existingIdx] = { ...next[existingIdx], cantidad: next[existingIdx].cantidad + 1 };
                            setExtrasDraft(next);
                          } else {
                            setExtrasDraft([...extrasDraft, { nombre: ad.nombre.trim(), cantidad: 1, precio: ad.precio }]);
                          }
                        }}
                        className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                      >
                        + {ad.nombre} ({tenant.currency_symbol || 'S/'} {ad.precio.toFixed(2)})
                      </button>
                    ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2 items-end">
              <div className="flex-1 min-w-[160px]">
                <label className="mb-1 block font-medium text-slate-700">Extra personalizado</label>
                <input
                  type="text"
                  value={customExtraName}
                  onChange={(e) => setCustomExtraName(e.target.value)}
                  placeholder="Ej. Medicina, Bebida, Proyector..."
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
              <div className="w-24">
                <label className="mb-1 block font-medium text-slate-700">Precio</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={customExtraPrice}
                  onChange={(e) => setCustomExtraPrice(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const n = customExtraName.trim();
                  if (!n) return;
                  const p = Math.max(0, Number(customExtraPrice) || 0);
                  setExtrasDraft([...extrasDraft, { nombre: n, cantidad: 1, precio: p }]);
                  setCustomExtraName('');
                  setCustomExtraPrice('');
                }}
                className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Agregar
              </button>
            </div>

            <div className="space-y-1.5">
              {extrasDraft.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-slate-400">
                  Sin extras cargados en esta reserva.
                </div>
              ) : (
                extrasDraft.map((ex, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <div className="min-w-0 font-medium text-slate-800 truncate">{ex.nombre}</div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={1}
                        value={ex.cantidad}
                        onChange={(e) => {
                          const next = [...extrasDraft];
                          next[idx] = { ...ex, cantidad: Math.max(1, Number(e.target.value) || 1) };
                          setExtrasDraft(next);
                        }}
                        className="w-14 rounded border border-slate-300 px-1.5 py-1 text-center"
                      />
                      <span className="font-semibold text-slate-900 tabular-nums w-20 text-right">
                        {tenant.currency_symbol || 'S/'} {(ex.cantidad * ex.precio).toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setExtrasDraft(extrasDraft.filter((_, i) => i !== idx))}
                        className="text-rose-600 hover:bg-rose-50 rounded p-1"
                        title="Quitar"
                      >
                        <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 pt-3">
              <div className="font-semibold text-slate-800">
                Total extras:{' '}
                <span className="text-indigo-700 font-mono">
                  {tenant.currency_symbol || 'S/'} {extrasDraft.reduce((acc, x) => acc + x.cantidad * x.precio, 0).toFixed(2)}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={extrasSaving}
                  onClick={() => setExtrasTarget(null)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={extrasSaving}
                  onClick={handleSaveExtrasModal}
                  className="rounded-lg bg-blue-600 px-4 py-1.5 font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  {extrasSaving ? 'Guardando...' : 'Guardar y recalcular'}
                </button>
              </div>
            </div>
          </div>
        )}
      </ModalDialog>

      <ClinicalHistoryModal
        open={medOpen}
        tenantRubro={tenant.business_profile?.rubro}
        onClose={() => {
          setMedOpen(false);
          setMedReservation(null);
        }}
        customerId={medCustomerId}
        initialReservation={medReservation}
        onSaved={load}
      />
    </div>
  );
}
