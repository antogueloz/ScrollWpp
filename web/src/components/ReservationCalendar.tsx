import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from './AppIcon';
import {
  api,
  type Reservation,
  type ReservationPaymentStatus,
  type ReservationSettings,
  type ReservationVertical,
  type HotelPromotion,
} from '../api/client';
import { ModalDialog } from './ModalDialog';
import { StatusBadge } from './StatusBadge';

const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const DIAS_CORTO = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** 5 colores elegantes derivados de la marca (fondo pastel + borde y texto de contraste). */
const PALETA = [
  { bg: '#e0f2fe', border: '#0284c7', text: '#075985', dot: '#0284c7' },
  { bg: '#e0e7ff', border: '#4f46e5', text: '#3730a3', dot: '#4f46e5' },
  { bg: '#ede9fe', border: '#7c3aed', text: '#5b21b6', dot: '#7c3aed' },
  { bg: '#fef3c7', border: '#d97706', text: '#92400e', dot: '#d97706' },
  { bg: '#ffe4e6', border: '#e11d48', text: '#9f1239', dot: '#e11d48' },
];

const PX_HORA = 64;
const ROW_HEADER = 56;
const STATUS_OPTIONS: Reservation['status'][] = ['PENDIENTE', 'CONFIRMADA', 'COMPLETADA', 'CANCELADA', 'NO_ASISTIO'];

const PAYMENT_BADGE: Record<ReservationPaymentStatus, { label: string; cls: string }> = {
  NO_REQUIERE: { label: '', cls: '' },
  PENDIENTE_PAGO: { label: 'Pendiente pago', cls: 'bg-amber-100 text-amber-800' },
  COMPROBANTE_RECIBIDO: { label: 'Voucher recibido', cls: 'bg-blue-100 text-blue-800' },
  PAGADO: { label: 'Pagado', cls: 'bg-emerald-100 text-emerald-800' },
};

type CalendarSettings = Required<ReservationSettings> & {
  habitaciones_unidades?: string[];
  promociones?: HotelPromotion[];
};

interface ReservationCalendarProps {
  settings: CalendarSettings;
  etiqueta: string;
  tipoReserva: ReservationVertical;
  refreshToken?: unknown;
  onSlotClick: (fecha: string, hora: string) => void;
  onStatusChange: (id: string, status: Reservation['status']) => Promise<void> | void;
  onRemind: (r: Reservation) => void;
  onConfirmPayment: (r: Reservation) => void;
  onOpenHistory: (r: Reservation) => void;
  onError: (message: string) => void;
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function ymd(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseYmd(value: string) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfWeek(date: Date) {
  const base = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dow = (base.getDay() + 6) % 7; // lunes = 0
  return addDays(base, -dow);
}

function toMin(hora: string) {
  const [h, m] = hora.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function fromMin(min: number) {
  const clamped = Math.max(0, Math.min(min, 24 * 60));
  return `${pad(Math.floor(clamped / 60))}:${pad(clamped % 60)}`;
}

function hashKey(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) % 100000;
  return hash;
}

interface Entry {
  r: Reservation;
  key: string;
  start: number;
  end: number;
  stay: boolean;
  dayLabel?: string;
  color: (typeof PALETA)[number];
}

function packLanes(items: Entry[]) {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Array<Entry & { lane: number; lanes: number }> = [];
  let cluster: Array<Entry & { lane: number }> = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;

  const flush = () => {
    const lanesCount = Math.max(1, ...cluster.map((c) => c.lane + 1));
    cluster.forEach((c) => out.push({ ...c, lanes: lanesCount }));
    cluster = [];
    laneEnds = [];
    clusterEnd = -1;
  };

  for (const item of sorted) {
    if (cluster.length > 0 && item.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = item.end;
    cluster.push({ ...item, lane });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return out;
}

export function ReservationCalendar({
  settings,
  etiqueta,
  tipoReserva,
  refreshToken,
  onSlotClick,
  onStatusChange,
  onRemind,
  onConfirmPayment,
  onOpenHistory,
  onError,
}: ReservationCalendarProps) {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [items, setItems] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKey, setFilterKey] = useState('');
  const [selected, setSelected] = useState<Reservation | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [mobileDayKey, setMobileDayKey] = useState(() => ymd(new Date()));

  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const from = ymd(addDays(weekStart, -31));
      const res = await api.listReservations({ from, to: ymd(weekEnd) });
      setItems(res.items);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [weekStart, weekEnd, onError]);

  useEffect(() => {
    load();
  }, [load, refreshToken]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const dayFrom = toMin(settings.hora_inicio || '09:00');
  const dayTo = toMin(settings.hora_fin || '20:00');

  const entries = useMemo(() => {
    const inWeek = items.filter((r) => {
      const start = parseYmd(r.fecha).getTime();
      const end = parseYmd(r.fecha_salida || r.fecha).getTime();
      return start <= weekEnd.getTime() && end >= weekStart.getTime();
    });

    const keys = Array.from(
      new Set(inWeek.filter((r) => r.status !== 'CANCELADA').map((r) => r.customer_name || r.codigo)),
    ).sort((a, b) => a.localeCompare(b, 'es'));
    const colorOf = (r: Reservation) => {
      const key = r.customer_name || r.codigo;
      const idx = keys.indexOf(key);
      const base = idx >= 0 ? idx : hashKey(key);
      return { ...PALETA[base % PALETA.length], key };
    };

    const byDay = new Map<string, Entry[]>();

    for (const r of inWeek) {
      const color = colorOf(r);
      const isStay = tipoReserva === 'hotel_hospedaje' || Boolean(r.noches && r.noches > 1);
      const stayStart = parseYmd(r.fecha);
      const stayEnd = parseYmd(r.fecha_salida || r.fecha);

      if (isStay && stayEnd > stayStart) {
        for (let d = new Date(stayStart); d <= stayEnd; d = addDays(d, 1)) {
          const key = ymd(d);
          const first = key === ymd(stayStart);
          const last = key === ymd(stayEnd);
          const start = first ? Math.min(toMin(r.hora), toMin(settings.hora_checkin || '14:00')) : dayFrom;
          const end = last ? Math.max(toMin(settings.hora_checkout || '12:00'), dayFrom + 60) : dayTo;
          const list = byDay.get(key) ?? [];
          list.push({
            r,
            key: r.customer_name || r.codigo,
            start,
            end: Math.max(end, start + 60),
            stay: true,
            dayLabel: first ? 'Llegada' : last ? 'Salida' : 'Estadía',
            color,
          });
          byDay.set(key, list);
        }
      } else {
        const key = r.fecha;
        const list = byDay.get(key) ?? [];
        const start = toMin(r.hora);
        list.push({
          r,
          key: r.customer_name || r.codigo,
          start,
          end: start + Math.max(15, r.duracion_min || settings.duracion_min || 60),
          stay: false,
          color,
        });
        byDay.set(key, list);
      }
    }
    return byDay;
  }, [items, weekStart, weekEnd, tipoReserva, settings.hora_checkin, settings.hora_checkout, settings.duracion_min, dayFrom, dayTo]);

  const range = useMemo(() => {
    let min = dayFrom;
    let max = dayTo;
    const weekKeys = new Set(days.map(ymd));
    entries.forEach((list, key) => {
      if (!weekKeys.has(key)) return;
      list.forEach((e) => {
        min = Math.min(min, e.start);
        max = Math.max(max, e.end);
      });
    });
    const startHour = Math.max(0, Math.floor(min / 60));
    const endHour = Math.min(24, Math.max(startHour + 1, Math.ceil(max / 60)));
    return { startHour, endHour };
  }, [entries, days, dayFrom, dayTo]);

  const hours = useMemo(
    () => Array.from({ length: range.endHour - range.startHour }, (_, i) => range.startHour + i),
    [range],
  );

  const legend = useMemo(() => {
    const keys = new Set<string>();
    const weekKeys = new Set(days.map(ymd));
    entries.forEach((list, key) => {
      if (!weekKeys.has(key)) return;
      list.forEach((e) => keys.add(e.key));
    });
    return Array.from(keys).sort((a, b) => a.localeCompare(b, 'es')).map((key) => {
      const flat: Entry[] = [];
      entries.forEach((list) => list.forEach((e) => {
        if (e.key === key) flat.push(e);
      }));
      return { key, color: flat[0]?.color ?? PALETA[0] };
    });
  }, [entries, days]);

  const totalWeek = useMemo(() => {
    const weekKeys = new Set(days.map(ymd));
    let count = 0;
    entries.forEach((list, key) => {
      if (weekKeys.has(key)) count += list.filter((e) => !e.stay).length + (list[0]?.stay ? 1 : 0);
    });
    return count;
  }, [entries, days]);

  const gridHeight = hours.length * PX_HORA;
  const step = Math.max(15, Math.min(60, settings.duracion_min || 30));
  const todayKey = ymd(new Date());

  function shiftWeek(delta: number) {
    setWeekStart((prev) => {
      const next = addDays(prev, delta * 7);
      const nextKeys = Array.from({ length: 7 }, (_, i) => ymd(addDays(next, i)));
      if (nextKeys.includes(todayKey)) {
        setMobileDayKey(todayKey);
      } else {
        setMobileDayKey(nextKeys[0]);
      }
      return next;
    });
  }

  function selectFirstSlot(fecha: string) {
    const base = parseYmd(fecha);
    const nowDate = new Date();
    let hour = range.startHour;
    if (ymd(base) === ymd(nowDate)) {
      const current = nowDate.getHours() * 60 + nowDate.getMinutes();
      const nextSlot = Math.ceil((current + 1) / step) * step;
      hour = Math.max(range.startHour, Math.floor(nextSlot / 60));
    }
    onSlotClick(fecha, fromMin(hour * 60));
  }

  function handleStatus(value: Reservation['status']) {
    if (!selected) return;
    onStatusChange(selected.id, value);
    setSelected({ ...selected, status: value });
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => shiftWeek(-1)}
              aria-label="Semana anterior"
              className="inline-flex items-center justify-center rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
            >
              <Icon icon="lucide:chevron-left" className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => shiftWeek(1)}
              aria-label="Semana siguiente"
              className="inline-flex items-center justify-center rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
            >
              <Icon icon="lucide:chevron-right" className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setWeekStart(startOfWeek(new Date()));
              setMobileDayKey(todayKey);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Hoy
          </button>
          <div className="text-sm font-semibold text-slate-900">
            {weekStart.getDate()} {MESES[weekStart.getMonth()]} – {weekEnd.getDate()} {MESES[weekEnd.getMonth()]}{' '}
            {weekEnd.getFullYear()}
          </div>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
            {totalWeek} {etiqueta.toLowerCase()}(s)
          </span>
        </div>
        <div className="flex items-center gap-2">
          {loading && <span className="text-xs text-slate-400">Cargando agenda...</span>}
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
            Actualizar
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 px-4 py-2.5">
        <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Colores por cliente</span>
        <button
          type="button"
          onClick={() => setFilterKey('')}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
            filterKey === '' ? 'border-slate-800 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          Todos
        </button>
        {legend.slice(0, 8).map((l) => (
          <button
            key={l.key}
            type="button"
            onClick={() => setFilterKey((prev) => (prev === l.key ? '' : l.key))}
            className={`inline-flex max-w-[11rem] items-center gap-1.5 truncate rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
              filterKey === l.key ? 'ring-2 ring-offset-1' : ''
            }`}
            style={{
              backgroundColor: l.color.bg,
              borderColor: l.color.border,
              color: l.color.text,
            }}
            title={l.key}
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: l.color.dot }} />
            <span className="truncate">{l.key}</span>
          </button>
        ))}
        {legend.length > 8 && <span className="text-[11px] text-slate-400">+{legend.length - 8} más</span>}
      </div>

      {/* Vista diaria nativa en móviles (< md) */}
      <div className="md:hidden">
        <div className="grid grid-cols-7 gap-1 border-b border-slate-200 bg-slate-50/70 p-2">
          {days.map((d, idx) => {
            const key = ymd(d);
            const active = mobileDayKey === key;
            const isToday = key === todayKey;
            const dayItems = (entries.get(key) ?? []).filter(
              (e) => e.r.status !== 'CANCELADA' && (!filterKey || e.key === filterKey),
            );
            return (
              <button
                key={key}
                type="button"
                onClick={() => setMobileDayKey(key)}
                className={`flex flex-col items-center justify-center rounded-xl py-1.5 px-1 transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : isToday
                      ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200'
                      : 'bg-white text-slate-700 border border-slate-200/80'
                }`}
              >
                <span className={`text-[10px] font-medium uppercase ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                  {DIAS_CORTO[idx]}
                </span>
                <span className="mt-0.5 text-sm font-bold tabular-nums">{d.getDate()}</span>
                <span
                  className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                    dayItems.length > 0 ? (active ? 'bg-emerald-400' : 'bg-blue-500') : 'bg-transparent'
                  }`}
                />
              </button>
            );
          })}
        </div>

        <div className="p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                {DIAS[(parseYmd(mobileDayKey).getDay() + 6) % 7]} {parseYmd(mobileDayKey).getDate()}{' '}
                {MESES[parseYmd(mobileDayKey).getMonth()]}
              </div>
              <div className="text-[11px] text-slate-500">
                {(entries.get(mobileDayKey) ?? []).filter((e) => !filterKey || e.key === filterKey).length} registro(s)
              </div>
            </div>
            <button
              type="button"
              onClick={() => selectFirstSlot(mobileDayKey)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-blue-500"
            >
              <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
              Agendar
            </button>
          </div>

          {(() => {
            const list = [...(entries.get(mobileDayKey) ?? [])]
              .filter((e) => !filterKey || e.key === filterKey)
              .sort((a, b) => a.start - b.start);
            if (list.length === 0) {
              return (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
                  No hay {etiqueta.toLowerCase()}s programadas para este día. Pulsa <strong>Agendar</strong> para crear una.
                </div>
              );
            }
            return (
              <div className="space-y-2">
                {list.map((entry, idx) => {
                  const canceled = entry.r.status === 'CANCELADA';
                  const pending = entry.r.status === 'PENDIENTE';
                  return (
                    <button
                      key={`${entry.r.id}-${idx}`}
                      type="button"
                      onClick={() => setSelected(entry.r)}
                      className={`w-full text-left rounded-xl border p-3 transition shadow-2xs ${
                        canceled ? 'opacity-60 line-through' : ''
                      }`}
                      style={{
                        backgroundColor: canceled ? '#f8fafc' : entry.color.bg,
                        borderColor: canceled ? '#cbd5e1' : entry.color.border,
                        borderStyle: pending ? 'dashed' : 'solid',
                        color: canceled ? '#64748b' : entry.color.text,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold tabular-nums opacity-90">
                            <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: entry.color.dot }} />
                            <span>
                              {entry.dayLabel ? `${entry.dayLabel} · ` : ''}
                              {entry.r.hora} ({entry.r.duracion_min} min)
                            </span>
                          </div>
                          <div className="mt-1 truncate text-sm font-semibold">
                            {entry.r.customer_name || entry.r.codigo}
                          </div>
                          <div className="mt-0.5 truncate text-xs opacity-85">
                            {entry.r.servicio || etiqueta}
                            {entry.r.habitacion_unidad ? ` · Hab. ${entry.r.habitacion_unidad}` : ''}
                          </div>
                        </div>
                        <StatusBadge value={entry.r.status} />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </div>

      <div className="hidden md:block overflow-x-auto">
        <div className="min-w-[860px]">
          {/* Cabecera de días */}
          <div
            className="grid border-b border-slate-200 bg-white"
            style={{ gridTemplateColumns: `64px repeat(7, minmax(0, 1fr))` }}
          >
            <div className="border-r border-slate-100" />
            {days.map((day, idx) => {
              const key = ymd(day);
              const isToday = key === todayKey;
              return (
                <div key={key} className={`px-2 py-2.5 text-center ${idx > 0 ? 'border-l border-slate-100' : ''}`}>
                  <div className={`text-[11px] font-medium uppercase tracking-wide ${isToday ? 'text-blue-600' : 'text-slate-400'}`}>
                    {DIAS_CORTO[idx]}
                  </div>
                  <div
                    className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold ${
                      isToday ? 'bg-blue-600 text-white' : 'text-slate-800'
                    }`}
                  >
                    {day.getDate()}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Rejilla de horas */}
          <div className="grid" style={{ gridTemplateColumns: `64px repeat(7, minmax(0, 1fr))` }}>
            <div className="relative border-r border-slate-100" style={{ height: gridHeight }}>
              {hours.map((h, i) => (
                <div
                  key={h}
                  className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-slate-400"
                  style={{ top: i * PX_HORA + (i === 0 ? 8 : 0) }}
                >
                  {pad(h)}:00
                </div>
              ))}
            </div>

            {days.map((day, idx) => {
              const key = ymd(day);
              const dayEntries = (entries.get(key) ?? []).filter((e) => !filterKey || e.key === filterKey);
              const packed = packLanes(dayEntries);
              const isToday = key === todayKey;
              const slots: number[] = [];
              for (let m = range.startHour * 60; m < range.endHour * 60; m += step) slots.push(m);

              return (
                <div
                  key={key}
                  className={`relative ${idx > 0 ? 'border-l border-slate-100' : ''} ${isToday ? 'bg-blue-50/30' : ''}`}
                  style={{ height: gridHeight }}
                >
                  {hours.map((h, i) => (
                    <div
                      key={h}
                      className="absolute inset-x-0 border-t border-slate-100"
                      style={{ top: i * PX_HORA }}
                    />
                  ))}

                  {/* Zonas libres para agendar con un clic */}
                  {slots.map((m) => {
                    const top = ((m - range.startHour * 60) / 60) * PX_HORA;
                    const height = (step / 60) * PX_HORA;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onSlotClick(key, fromMin(m))}
                        aria-label={`Agendar ${etiqueta.toLowerCase()} el ${key} a las ${fromMin(m)}`}
                        className="group absolute inset-x-0 z-0 flex items-start justify-end px-1 pt-0.5 hover:bg-blue-50/70"
                        style={{ top, height }}
                      >
                        <Icon
                          icon="lucide:plus"
                          className="h-3 w-3 text-blue-500 opacity-0 transition group-hover:opacity-100"
                        />
                      </button>
                    );
                  })}

                  {/* Citas y reservas */}
                  {packed.map((e, i) => {
                    const top = ((e.start - range.startHour * 60) / 60) * PX_HORA;
                    const rawHeight = ((e.end - e.start) / 60) * PX_HORA;
                    const height = Math.max(e.stay ? 44 : 34, rawHeight - (e.stay ? 6 : 4));
                    const width = 100 / e.lanes;
                    const cancelled = e.r.status === 'CANCELADA';
                    const pending = e.r.status === 'PENDIENTE';
                    return (
                      <button
                        key={`${e.r.id}-${i}`}
                        type="button"
                        onClick={() => setSelected(e.r)}
                        className={`absolute z-10 overflow-hidden rounded-lg px-2 py-1 text-left shadow-sm transition hover:shadow-md ${
                          cancelled ? 'opacity-50' : ''
                        }`}
                        style={{
                          top: top + 1,
                          height,
                          left: `calc(${e.lane * width}% + 3px)`,
                          width: `calc(${width}% - 6px)`,
                          backgroundColor: e.color.bg,
                          borderLeft: `3px solid ${e.color.border}`,
                          color: e.color.text,
                          outline: pending ? `1px dashed ${e.color.border}` : undefined,
                        }}
                        title={`${e.r.hora} · ${e.r.customer_name || 'Sin nombre'} · ${e.r.servicio || etiqueta} · ${e.r.status}`}
                      >
                        <div className={`truncate text-[11px] font-semibold ${cancelled ? 'line-through' : ''}`}>
                          {e.r.customer_name || e.r.codigo}
                        </div>
                        {height > 46 && (
                          <div className="truncate text-[10px] opacity-80">
                            {e.stay
                              ? `${e.dayLabel ?? ''} · ${e.r.habitacion_unidad || 'Hab.'}`
                              : `${e.r.hora} · ${e.r.servicio || etiqueta}`}
                          </div>
                        )}
                        {height > 74 && e.r.servicio && (
                          <div className="truncate text-[10px] opacity-70">
                            {e.r.hora} · {e.r.duracion_min} min · {e.r.status.toLowerCase()}
                          </div>
                        )}
                        {height > 104 && e.r.payment_status && e.r.payment_status !== 'NO_REQUIERE' && (
                          <div className="mt-0.5 truncate text-[10px] font-medium opacity-80">
                            {PAYMENT_BADGE[e.r.payment_status].label}
                            {e.r.payment_amount ? ` · S/ ${e.r.payment_amount.toFixed(2)}` : ''}
                          </div>
                        )}
                      </button>
                    );
                  })}

                  {/* Línea de la hora actual */}
                  {isToday && (
                    <div
                      className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                      style={{
                        top: Math.max(
                          0,
                          Math.min(
                            ((now.getHours() * 60 + now.getMinutes() - range.startHour * 60) / 60) * PX_HORA,
                            gridHeight,
                          ),
                        ),
                      }}
                    >
                      <span className="-ml-1 h-2 w-2 rounded-full bg-rose-500" />
                      <span className="h-px flex-1 bg-rose-500/70" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2.5 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <Icon icon="lucide:mouse-pointer-click" className="h-3.5 w-3.5 text-blue-500" />
          Haz clic en un espacio libre para agendar. Haz clic en un bloque para ver o cambiar la cita.
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Icon icon="lucide:minus" className="h-3.5 w-3.5" />
          Borde discontinuo = pendiente de confirmar
        </span>
      </div>

      <ModalDialog
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${etiqueta} ${selected.codigo}` : etiqueta}
        maxWidthClass="max-w-lg"
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-900">{selected.customer_name || 'Sin nombre'}</div>
                <div className="text-xs text-slate-500">
                  {DIAS[(parseYmd(selected.fecha).getDay() + 6) % 7]} {selected.fecha} · {selected.hora} ·{' '}
                  {selected.duracion_min} min
                </div>
              </div>
              <StatusBadge value={selected.status} />
            </div>

            <dl className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Servicio / motivo</dt>
                <dd className="text-slate-800">{selected.servicio || etiqueta}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">DNI / Teléfono</dt>
                <dd className="text-slate-800">
                  {selected.customer_dni || 'Sin DNI'} · {selected.customer_phone || 'Sin teléfono'}
                </dd>
              </div>
              {(tipoReserva === 'hotel_hospedaje' || selected.habitacion_unidad) && (
                <div>
                  <dt className="text-[11px] font-medium text-slate-500">Habitación</dt>
                  <dd className="text-slate-800">{selected.habitacion_unidad || 'Sin asignar'}</dd>
                </div>
              )}
              {(selected.noches ?? 1) > 1 && (
                <div>
                  <dt className="text-[11px] font-medium text-slate-500">Estadía</dt>
                  <dd className="text-slate-800">
                    {selected.noches} noches{selected.fecha_salida ? ` · salida ${selected.fecha_salida}` : ''}
                  </dd>
                </div>
              )}
              {selected.motivo_consulta && (
                <div className="col-span-2">
                  <dt className="text-[11px] font-medium text-slate-500">Motivo de consulta</dt>
                  <dd className="text-slate-800">{selected.motivo_consulta}</dd>
                </div>
              )}
              {selected.notas && (
                <div className="col-span-2">
                  <dt className="text-[11px] font-medium text-slate-500">Notas</dt>
                  <dd className="text-slate-800">{selected.notas}</dd>
                </div>
              )}
            </dl>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selected.status}
                aria-label="Cambiar estado de la cita"
                onChange={(e) => handleStatus(e.target.value as Reservation['status'])}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onRemind(selected)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
              >
                <Icon icon={selected.reminded_at ? 'lucide:check' : 'lucide:bell-ring'} className="h-3.5 w-3.5" />
                {selected.reminded_at ? 'Recordado' : 'Recordar'}
              </button>
              {selected.payment_status && selected.payment_status !== 'NO_REQUIERE' && selected.payment_status !== 'PAGADO' && (
                <button
                  type="button"
                  onClick={() => onConfirmPayment(selected)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                >
                  <Icon icon="lucide:badge-check" className="h-3.5 w-3.5" />
                  Confirmar pago
                </button>
              )}
              {selected.customer_id && (tipoReserva === 'clinica_medica' || settings.captura_historial_clinico) && (
                <button
                  type="button"
                  onClick={() => onOpenHistory(selected)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100"
                >
                  <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                  Historial clínico
                </button>
              )}
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
