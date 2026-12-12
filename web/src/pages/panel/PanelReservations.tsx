import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '@iconify/react';
import {
  api,
  type BusinessMode,
  type CustomerRecord,
  type Reservation,
  type ReservationPaymentStatus,
  type ReservationSettings,
  type ReservationVertical,
  type TenantSummary,
  type HotelPromotion,
} from '../../api/client';
import { ClinicalHistoryModal } from '../../components/ClinicalHistoryModal';
import { ModalDialog } from '../../components/ModalDialog';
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

export function PanelReservations() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const [tab, setTab] = useState<'agenda' | 'config'>('agenda');

  const [items, setItems] = useState<Reservation[]>([]);
  const [stats, setStats] = useState({ hoy: 0, proximas: 0, pendientes: 0 });
  const [mode, setMode] = useState<BusinessMode>(tenant.business_profile?.modo_negocio ?? 'ventas');
  const [settings, setSettings] = useState<Required<ReservationSettings> & { habitaciones_unidades?: string[]; promociones?: HotelPromotion[] }>({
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
  });
  const [serviciosText, setServiciosText] = useState('');
  const [notificarText, setNotificarText] = useState(() => (tenant.business_profile?.notificar_telefonos ?? []).join(', '));
  const [habitacionesText, setHabitacionesText] = useState('');
  const [promocionesConfig, setPromocionesConfig] = useState<HotelPromotion[]>([]);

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
  const [newForce, setNewForce] = useState(false);
  const [creating, setCreating] = useState(false);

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
      setServiciosText((res.settings.servicios ?? []).join(', '));
      setHabitacionesText((res.settings.habitaciones_unidades ?? []).join(', '));
      setPromocionesConfig(res.settings.promociones ?? []);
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

  function openMedicalHistory(r: Reservation) {
    if (!r.customer_id) return;
    setMedCustomerId(r.customer_id);
    setMedReservation(r);
    setMedOpen(true);
  }

  function applyVerticalPreset(v: ReservationVertical) {
    if (v === 'hotel_hospedaje') {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Reserva de habitación',
        pide_personas: true,
        requiere_pago: true,
        auto_confirmar: false,
        hora_checkin: prev.hora_checkin || '14:00',
        hora_checkout: prev.hora_checkout || '12:00',
        captura_historial_clinico: false,
        habitaciones_unidades: prev.habitaciones_unidades || ['Hab. 101', 'Hab. 102', 'Hab. 201', 'Hab. 202'],
        promociones: prev.promociones || [],
      }));
      setHabitacionesText((settings.habitaciones_unidades || ['Hab. 101', 'Hab. 102', 'Hab. 201', 'Hab. 202']).join(', '));
      setPromocionesConfig(settings.promociones || []);
    } else if (v === 'clinica_medica') {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Cita',
        pide_personas: false,
        captura_historial_clinico: true,
        habitaciones_unidades: [],
        promociones: [],
      }));
      setHabitacionesText('');
      setPromocionesConfig([]);
    } else if (v === 'restaurante') {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Reserva de mesa',
        pide_personas: true,
        captura_historial_clinico: false,
        habitaciones_unidades: [],
        promociones: [],
      }));
      setHabitacionesText('');
      setPromocionesConfig([]);
    } else if (v === 'salon_servicio') {
      setSettings((prev) => ({
        ...prev,
        tipo_reserva: v,
        etiqueta: 'Cita',
        pide_personas: false,
        captura_historial_clinico: false,
        habitaciones_unidades: [],
        promociones: [],
      }));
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
        promociones: [],
      }));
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
      const servicios = serviciosText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const notificar_telefonos = notificarText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const habitaciones_unidades = habitacionesText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.updatePanelMe({
        business_profile: {
          ...tenant.business_profile,
          reservas: { ...settings, servicios, habitaciones_unidades, promociones: promocionesConfig },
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Reservas, Citas y Tratamientos</h1>
          <p className="text-sm text-slate-500">
            Controla horarios libres, citas individuales, tratamientos recurrentes (ej. brackets 2 veces al mes) y recordatorios
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge value={mode.toUpperCase()} />
          <button
            type="button"
            onClick={() => {
              setPlanProposals([]);
              setPlanOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3.5 py-2 text-xs font-medium text-violet-800 hover:bg-violet-100"
          >
            <Icon icon="lucide:calendar-range" className="h-4 w-4" />
            Programar tratamiento / citas
          </button>
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Icon icon="lucide:plus" className="h-4 w-4" />
            Nueva reserva
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Reservas para hoy" value={stats.hoy} icon="lucide:calendar" tone="sky" />
        <StatCard label="Próximas activas" value={stats.proximas} icon="lucide:calendar-clock" tone="emerald" />
        <StatCard label="Pendientes de confirmar" value={stats.pendientes} icon="lucide:clock" tone="slate" />
      </div>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

      <div className="flex gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('agenda')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
            tab === 'agenda' ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Icon icon="lucide:calendar-days" className="h-4 w-4" />
          Agenda de reservas
        </button>
        <button
          type="button"
          onClick={() => setTab('config')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
            tab === 'config' ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Icon icon="lucide:sliders-horizontal" className="h-4 w-4" />
          Horarios y Reglas
        </button>
      </div>

      {tab === 'agenda' ? (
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
                  {r.payment_status && r.payment_status !== 'NO_REQUIERE' && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${PAYMENT_BADGE[r.payment_status].cls}`}>
                        {PAYMENT_BADGE[r.payment_status].label}
                        {r.payment_amount ? ` · S/ ${r.payment_amount.toFixed(2)}` : ''}
                      </span>
                      {r.payment_status !== 'PAGADO' && r.status !== 'CANCELADA' && (
                        <button
                          type="button"
                          onClick={() => handleConfirmPayment(r)}
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                        >
                          <Icon icon="lucide:badge-check" className="h-3.5 w-3.5" />
                          Confirmar pago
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
                        {r.payment_status && r.payment_status !== 'NO_REQUIERE' && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${PAYMENT_BADGE[r.payment_status].cls}`}>
                              {PAYMENT_BADGE[r.payment_status].label}
                              {r.payment_amount ? ` · S/ ${r.payment_amount.toFixed(2)}` : ''}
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
                              Confirmar pago
                            </button>
                          )}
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
      ) : (
        <form onSubmit={handleSaveConfig} className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Contexto y reglas de reserva</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Tipo de negocio / contexto</label>
                <select
                  value={settings.tipo_reserva ?? 'general'}
                  onChange={(e) => applyVerticalPreset(e.target.value as ReservationVertical)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="clinica_medica">Consultorio / Centro Médico u Odontológico</option>
                  <option value="hotel_hospedaje">Hotel / Hospedaje (Pago obligatorio)</option>
                  <option value="restaurante">Restaurante / Mesas</option>
                  <option value="salon_servicio">Salón / Spa / Servicios</option>
                  <option value="general">General</option>
                </select>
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
                <label className="mb-1 block text-xs font-medium text-slate-700">Hora inicio</label>
                <input
                  type="time"
                  value={settings.hora_inicio}
                  onChange={(e) => setSettings({ ...settings, hora_inicio: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Hora fin</label>
                <input
                  type="time"
                  value={settings.hora_fin}
                  onChange={(e) => setSettings({ ...settings, hora_fin: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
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
                <label className="mb-1 block text-xs font-medium text-slate-700">Cupos simultáneos por hora</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={settings.capacidad}
                  onChange={(e) => setSettings({ ...settings, capacidad: Number(e.target.value) || 1 })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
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

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Servicios / Motivos disponibles (opcional, separados por coma)
              </label>
              <input
                type="text"
                value={serviciosText}
                onChange={(e) => setServiciosText(e.target.value)}
                placeholder="Ej. Limpieza dental, Control de Brackets, Consulta médica"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Teléfonos WhatsApp para notificar nuevas citas (odontólogo, médico, secretaria)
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
                Enviar recordatorio automático por WhatsApp antes de la cita
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(settings.captura_historial_clinico)}
                  onChange={(e) => setSettings({ ...settings, captura_historial_clinico: e.target.checked })}
                />
                Habilitar ficha e historial clínico de pacientes
              </label>
            </div>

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
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {settings.tipo_reserva === 'hotel_hospedaje' ? 'Tarifa / Adelanto por noche (S/)' : 'Monto de adelanto base (S/)'}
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
                  {settings.tipo_reserva === 'hotel_hospedaje' && (
                    <>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">Hora Check-in</label>
                        <input
                          type="time"
                          value={settings.hora_checkin || '14:00'}
                          onChange={(e) => setSettings({ ...settings, hora_checkin: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">Hora Check-out</label>
                        <input
                          type="time"
                          value={settings.hora_checkout || '12:00'}
                          onChange={(e) => setSettings({ ...settings, hora_checkout: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        />
                      </div>
                    </>
                  )}
                  {settings.tipo_reserva === 'hotel_hospedaje' && (
                    <div className="space-y-4 border-t border-slate-200 pt-4">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">Habitaciones / Unidades (una por línea o separadas por coma)</label>
                        <textarea
                          rows={3}
                          value={habitacionesText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHabitacionesText(val);
                            const unidades = val.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
                            setSettings({ ...settings, habitaciones_unidades: unidades });
                          }}
                          placeholder="Hab. 101, Hab. 102&#10;Hab. 201, Hab. 202&#10;Suite 301"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-xs"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">Estas unidades se usarán para asignar automáticamente habitaciones libres en reservas multi-noche.</p>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">Promociones / Paquetes (opcional)</label>
                        <div className="space-y-2">
                          {promocionesConfig.map((promo, idx) => (
                            <div key={idx} className="flex flex-wrap gap-2 items-start">
                              <input
                                type="text"
                                value={promo.nombre}
                                onChange={(e) => {
                                  const next = [...promocionesConfig];
                                  next[idx] = { ...promo, nombre: e.target.value };
                                  setPromocionesConfig(next);
                                  setSettings({ ...settings, promociones: next });
                                }}
                                placeholder="Nombre (ej. Promo Fin de Semana)"
                                className="flex-1 min-w-[150px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                              />
                              <input
                                type="text"
                                value={promo.descripcion ?? ''}
                                onChange={(e) => {
                                  const next = [...promocionesConfig];
                                  next[idx] = { ...promo, descripcion: e.target.value };
                                  setPromocionesConfig(next);
                                  setSettings({ ...settings, promociones: next });
                                }}
                                placeholder="Descripción"
                                className="flex-1 min-w-[150px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                              />
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={promo.precio}
                                onChange={(e) => {
                                  const next = [...promocionesConfig];
                                  next[idx] = { ...promo, precio: Number(e.target.value) || 0 };
                                  setPromocionesConfig(next);
                                  setSettings({ ...settings, promociones: next });
                                }}
                                placeholder="Precio"
                                className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                              />
                              <input
                                type="number"
                                min={1}
                                value={promo.noches ?? 1}
                                onChange={(e) => {
                                  const next = [...promocionesConfig];
                                  next[idx] = { ...promo, noches: Number(e.target.value) || 1 };
                                  setPromocionesConfig(next);
                                  setSettings({ ...settings, promociones: next });
                                }}
                                placeholder="Noches"
                                className="w-20 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = promocionesConfig.filter((_, i) => i !== idx);
                                  setPromocionesConfig(next);
                                  setSettings({ ...settings, promociones: next });
                                }}
                                className="text-rose-600 hover:text-rose-800 text-xs"
                                title="Eliminar"
                              >
                                <Icon icon="lucide:trash-2" className="h-4 w-4" />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              const newPromo: HotelPromotion = { nombre: '', descripcion: '', precio: 0, noches: 1 };
                              const next = [...promocionesConfig, newPromo];
                              setPromocionesConfig(next);
                              setSettings({ ...settings, promociones: next });
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                          >
                            <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                            Agregar promoción
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-xs font-medium text-slate-700">Política / indicación de pago</label>
                    <input
                      type="text"
                      value={settings.politica_pago ?? ''}
                      onChange={(e) => setSettings({ ...settings, politica_pago: e.target.value })}
                      placeholder="Ej. Abona el 50% o 1 noche por Yape/Plin y envía la captura por WhatsApp."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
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
              <label className="mb-1 block text-xs font-medium text-slate-700">Servicio / Motivo</label>
              <input
                type="text"
                value={newServicio}
                onChange={(e) => setNewServicio(e.target.value)}
                placeholder="Ej. Limpieza dental"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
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
                  <label className="mb-1 block text-xs font-medium text-slate-700">Promoción / Tarifa (opcional)</label>
                  <input
                    type="text"
                    value={newPromocion}
                    onChange={(e) => setNewPromocion(e.target.value)}
                    placeholder="Ej. Promo Fin de Semana"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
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

      <ClinicalHistoryModal
        open={medOpen}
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
