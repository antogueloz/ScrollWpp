import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, modeToArmFlags, type PanelReportResponse, type TenantSummary } from '../../api/client';
import { StatCard } from '../../components/StatCard';
import { resolveVerticalTheme } from '../../constants/verticalTheme';

type PeriodKey = '7' | '30' | '90' | '365' | 'all';

const PERIODS: Array<{ key: PeriodKey; label: string }> = [
  { key: '7', label: '7 días' },
  { key: '30', label: '30 días' },
  { key: '90', label: '90 días' },
  { key: 'all', label: 'Todo' },
];

function fmtMoney(currency: string, n: number): string {
  return `${currency} ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return /[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function PanelReports() {
  const { tenant } = useOutletContext<{ tenant: TenantSummary }>();
  const [period, setPeriod] = useState<PeriodKey>('30');
  const [report, setReport] = useState<PanelReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const theme = resolveVerticalTheme(tenant);
  const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
  const isMedical =
    armFlags.reservas &&
    (tenant.business_profile?.reservas?.tipo_reserva === 'clinica_medica' ||
      Boolean(tenant.business_profile?.reservas?.captura_historial_clinico) ||
      /cl[ií]nic|consultori|m[eé]dic|odontol|dental|psicol|salud/i.test(
        `${tenant.business_profile?.rubro ?? ''} ${tenant.name}`,
      ));

  const loadReport = useCallback(async (p: PeriodKey) => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getPanelReports(p);
      setReport(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(period);
  }, [period, loadReport]);

  function exportCsv() {
    if (!report) return;
    const rows: unknown[][] = [
      ['Reporte ARM Scroll', tenant.name],
      ['Periodo', `${report.period.from} a ${report.period.to}`],
      ['Modo', report.mode],
      [],
      ['RESUMEN GENERAL', 'Valor'],
      ['Clientes en cartera', report.overview.customersTotal],
      ['Clientes nuevos (periodo)', report.overview.customersNewPeriod],
      ['Conversaciones (periodo)', report.overview.conversationsPeriod],
      ['Mensajes recibidos', report.overview.messagesInPeriod],
      ['Mensajes enviados', report.overview.messagesOutPeriod],
      ['Consultas IA', report.overview.aiRequestsPeriod],
      ['Tokens IA', report.overview.aiTokensPeriod],
    ];

    if (armFlags.ventas) {
      rows.push(
        [],
        ['VENTAS / PROFORMAS', 'Valor'],
        ['Proformas emitidas', report.sales.proformasCount],
        ['Aceptadas / Pagadas', report.sales.proformasAccepted],
        ['Pendientes', report.sales.proformasPending],
        ['Rechazadas', report.sales.proformasRejected],
        [`Total cotizado (${report.currency})`, report.sales.revenueQuoted.toFixed(2)],
        [`Total confirmado (${report.currency})`, report.sales.revenueConfirmed.toFixed(2)],
        ['Tasa de conversión (%)', report.sales.conversionRate],
        ['Productos en catálogo', report.sales.catalogCount],
        ['Stock bajo (<=5)', report.sales.lowStockCount],
        ['Agotados', report.sales.outOfStockCount],
        [],
        ['TOP PRODUCTOS', 'Cantidad', `Importe (${report.currency})`],
        ...report.sales.topProducts.map((p) => [p.label, p.qty, p.amount.toFixed(2)]),
      );
    }

    if (armFlags.reservas) {
      rows.push(
        [],
        ['RESERVAS / CITAS', 'Valor'],
        ['Total reservas', report.reservations.total],
        ['Confirmadas', report.reservations.confirmed],
        ['Completadas', report.reservations.completed],
        ['Pendientes', report.reservations.pending],
        ['Canceladas', report.reservations.cancelled],
        ['No asistió', report.reservations.noShow],
        ['Tasa de asistencia (%)', report.reservations.attendanceRate],
        [`Ingresos estimados (${report.currency})`, report.reservations.revenueEstimated.toFixed(2)],
        [`Ingresos pagados (${report.currency})`, report.reservations.revenuePaid.toFixed(2)],
        [],
        ['TOP SERVICIOS / UNIDADES', 'Reservas', `Importe (${report.currency})`],
        ...report.reservations.topServices.map((s) => [s.label, s.count, s.amount.toFixed(2)]),
      );
    }

    if (isMedical) {
      rows.push(
        [],
        ['CLINICO / TRATAMIENTOS', 'Valor'],
        ['Historiales en periodo', report.reservations.medical.recordsPeriod],
        ['Tratamientos en curso', report.reservations.medical.activeTreatments],
        ['Tratamientos completados', report.reservations.medical.completedTreatments],
        [`Total facturado (${report.currency})`, report.reservations.medical.treatmentTotalBilled.toFixed(2)],
        [`Total abonado (${report.currency})`, report.reservations.medical.treatmentTotalPaid.toFixed(2)],
      );
    }

    const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reporte-${tenant.slug}-${report.period.to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const dailyData = useMemo(() => {
    if (!report) return [];
    const s = report.sales.dailySeries;
    const r = report.reservations.dailySeries;
    return s.map((item, idx) => {
      const rv = r[idx] ?? { count: 0, amount: 0 };
      const count =
        armFlags.ventas && armFlags.reservas
          ? item.count + rv.count
          : armFlags.reservas
            ? rv.count
            : item.count;
      const amount =
        armFlags.ventas && armFlags.reservas
          ? item.amount + rv.amount
          : armFlags.reservas
            ? rv.amount
            : item.amount;
      return { date: item.date, label: item.date.slice(5), count, amount };
    });
  }, [report, armFlags.ventas, armFlags.reservas]);

  const maxDailyCount = Math.max(1, ...dailyData.map((d) => d.count));

  const servicesTitle =
    tenant.business_profile?.reservas?.tipo_reserva === 'restaurante'
      ? 'Platillos / reservas más solicitados'
      : tenant.business_profile?.reservas?.tipo_reserva === 'hotel_hospedaje'
        ? 'Habitaciones y paquetes más reservados'
        : tenant.business_profile?.reservas?.tipo_reserva === 'barber_estetica'
          ? 'Servicios más agendados'
          : isMedical
            ? 'Consultas y especialidades'
            : 'Servicios más solicitados';

  return (
    <div className="section-responsive">
      <div className="page-header">
        <div className="page-header-title">
          <h1 className="text-responsive-xl font-semibold text-slate-900">Reportes y Estadísticas</h1>
          <p className="text-sm text-slate-500">
            Resumen operativo, ventas/reservas, clientes destacados y uso de WhatsApp e IA de {tenant.name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-xs">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPeriod(p.key)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  period === p.key ? 'btn-primary shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReport(period)}
            className="btn btn-secondary btn-sm touch-target"
          >
            <Icon icon="lucide:refresh-cw" className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={exportCsv}
            className="btn btn-primary btn-sm touch-target"
          >
            <Icon icon="lucide:download" className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error text-xs">{error}</div>
      )}

      {loading && !report ? (
        <div className="card py-12 text-center text-sm text-slate-500">
          Calculando reportes del negocio...
        </div>
      ) : report ? (
        <>
          {/* KPIs principales adaptados al tipo de negocio */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {armFlags.ventas ? (
              <>
                <StatCard
                  label="Ventas confirmadas"
                  value={fmtMoney(report.currency, report.sales.revenueConfirmed)}
                  icon="lucide:banknote"
                  tone="emerald"
                />
                <StatCard
                  label="Proformas emitidas"
                  value={report.sales.proformasCount}
                  icon="lucide:file-text"
                  tone="sky"
                />
                <StatCard
                  label="Tasa de cierre"
                  value={`${report.sales.conversionRate}%`}
                  icon="lucide:trending-up"
                />
                <StatCard
                  label="Stock bajo / agotado"
                  value={`${report.sales.lowStockCount} / ${report.sales.outOfStockCount}`}
                  icon="lucide:package-search"
                  tone={report.sales.outOfStockCount > 0 ? 'rose' : 'slate'}
                />
              </>
            ) : (
              <>
                <StatCard
                  label="Reservas del periodo"
                  value={report.reservations.total}
                  icon="lucide:calendar-clock"
                  tone="sky"
                />
                <StatCard
                  label="Ingresos pagados"
                  value={fmtMoney(report.currency, report.reservations.revenuePaid)}
                  icon="lucide:banknote"
                  tone="emerald"
                />
                <StatCard
                  label="Tasa de asistencia"
                  value={`${report.reservations.attendanceRate}%`}
                  icon="lucide:trending-up"
                />
                <StatCard
                  label="Clientes nuevos"
                  value={report.overview.customersNewPeriod}
                  icon="lucide:user-plus"
                />
              </>
            )}
          </div>

          {/* Si es modo mixto, mostrar también bloque de reservas */}
          {armFlags.ventas && armFlags.reservas && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Reservas del periodo"
                value={report.reservations.total}
                icon="lucide:calendar-clock"
                tone="sky"
              />
              <StatCard
                label="Ingresos reservas"
                value={fmtMoney(report.currency, report.reservations.revenuePaid)}
                icon="lucide:ticket"
                tone="emerald"
              />
              <StatCard
                label="Asistencia reservas"
                value={`${report.reservations.attendanceRate}%`}
                icon="lucide:check-circle-2"
              />
              <StatCard
                label="Clientes totales"
                value={report.overview.customersTotal}
                icon="lucide:users"
              />
            </div>
          )}

          {/* Gráfico de actividad de los últimos 14 días */}
          <section className="card space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Actividad últimos 14 días</h2>
                <p className="text-xs text-slate-500">
                  {armFlags.ventas && armFlags.reservas
                    ? 'Cantidad diaria de proformas y reservas registradas'
                    : armFlags.reservas
                      ? 'Cantidad diaria de reservas / citas registradas'
                      : 'Cantidad diaria de proformas generadas'}
                </p>
              </div>
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${theme.headerBadgePillClass}`}>
                <Icon icon={theme.icon} className="h-3 w-3" />
                {report.period.from} → {report.period.to}
              </span>
            </div>

            <div className="grid grid-cols-[repeat(14,minmax(0,1fr))] items-end gap-1 sm:gap-2 pt-2 h-36 sm:h-44">
              {dailyData.map((d) => {
                const pct = d.count > 0 ? Math.max(12, Math.round((d.count / maxDailyCount) * 100)) : 4;
                return (
                  <div
                    key={d.date}
                    className="flex h-full flex-col items-center justify-end gap-1"
                    title={`${d.date}: ${d.count} reg. · ${fmtMoney(report.currency, d.amount)}`}
                  >
                    <span className="text-[10px] font-semibold text-slate-600 tabular-nums leading-none">
                      {d.count > 0 ? d.count : ''}
                    </span>
                    <div
                      className="w-full rounded-t-md transition-all"
                      style={{
                        height: `${pct}%`,
                        backgroundColor: d.count > 0 ? 'var(--color-brand-primary)' : '#e2e8f0',
                      }}
                    />
                    <span className="text-[9px] text-slate-400 tabular-nums leading-none hidden sm:block">
                      {d.label}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between text-[10px] text-slate-400 sm:hidden">
              <span>{dailyData[0]?.label}</span>
              <span>{dailyData[Math.floor(dailyData.length / 2)]?.label}</span>
              <span>{dailyData[dailyData.length - 1]?.label}</span>
            </div>
          </section>

          {/* Desglose de estados + WhatsApp/IA */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {armFlags.ventas && (
              <section className="card space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">Estado de proformas y ventas</h2>
                {[
                  { label: 'Aceptadas / Pagadas', value: report.sales.proformasAccepted, color: 'bg-emerald-500' },
                  { label: 'Pendientes / Enviadas', value: report.sales.proformasPending, color: 'bg-amber-400' },
                  { label: 'Rechazadas', value: report.sales.proformasRejected, color: 'bg-rose-500' },
                ].map((row) => {
                  const pct = report.sales.proformasCount > 0 ? Math.round((row.value / report.sales.proformasCount) * 100) : 0;
                  return (
                    <div key={row.label} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-600">{row.label}</span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {row.value} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${row.color}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div>
                    <span className="text-slate-500">Total cotizado</span>
                    <div className="font-semibold text-slate-900 tabular-nums">{fmtMoney(report.currency, report.sales.revenueQuoted)}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Demanda sin stock</span>
                    <div className="font-semibold text-amber-700 tabular-nums">{report.sales.pendingDemandCount} solicitud(es)</div>
                  </div>
                </div>
              </section>
            )}

            {armFlags.reservas && (
              <section className="card space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">Estado de reservas y citas</h2>
                {[
                  { label: 'Confirmadas', value: report.reservations.confirmed, color: 'bg-emerald-500' },
                  { label: 'Completadas', value: report.reservations.completed, color: 'bg-blue-500' },
                  { label: 'Pendientes', value: report.reservations.pending, color: 'bg-amber-400' },
                  { label: 'Canceladas / No asistió', value: report.reservations.cancelled + report.reservations.noShow, color: 'bg-rose-500' },
                ].map((row) => {
                  const pct = report.reservations.total > 0 ? Math.round((row.value / report.reservations.total) * 100) : 0;
                  return (
                    <div key={row.label} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-600">{row.label}</span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {row.value} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${row.color}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div>
                    <span className="text-slate-500">Ingresos estimados</span>
                    <div className="font-semibold text-slate-900 tabular-nums">{fmtMoney(report.currency, report.reservations.revenueEstimated)}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Pagos confirmados</span>
                    <div className="font-semibold text-emerald-700 tabular-nums">{fmtMoney(report.currency, report.reservations.revenuePaid)}</div>
                  </div>
                </div>
              </section>
            )}

            {/* Resumen de WhatsApp & Motor IA */}
            <section className="card space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Atención por WhatsApp e IA</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Conversaciones</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{report.overview.conversationsPeriod}</div>
                  <div className="text-[11px] text-slate-400">Histórico: {report.overview.conversationsTotal}</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Mensajes (Ent. / Sal.)</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {report.overview.messagesInPeriod} / {report.overview.messagesOutPeriod}
                  </div>
                  <div className="text-[11px] text-slate-400">En el periodo</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Consultas IA</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{report.overview.aiRequestsPeriod}</div>
                  <div className="text-[11px] text-slate-400">Respuestas asistidas</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Tokens IA usados</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {report.overview.aiTokensPeriod.toLocaleString('es-PE')}
                  </div>
                  <div className="text-[11px] text-slate-400">Consumo acumulado</div>
                </div>
              </div>
            </section>
          </div>

          {/* Resumen clínico para consultorios */}
          {isMedical && (
            <section className="card space-y-3">
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Icon icon="lucide:stethoscope" className="h-4 w-4 text-sky-600" />
                Resumen clínico y tratamientos
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Consultas registradas</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{report.reservations.medical.recordsPeriod}</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Tratamientos activos</div>
                  <div className="mt-1 text-lg font-bold text-sky-700 tabular-nums">{report.reservations.medical.activeTreatments}</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Completados</div>
                  <div className="mt-1 text-lg font-bold text-emerald-700 tabular-nums">{report.reservations.medical.completedTreatments}</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-slate-500">Cobrado / Total</div>
                  <div className="mt-1 font-bold text-slate-900 tabular-nums">
                    {fmtMoney(report.currency, report.reservations.medical.treatmentTotalPaid)} / {fmtMoney(report.currency, report.reservations.medical.treatmentTotalBilled)}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Top Productos / Top Servicios + Clientes destacados */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {armFlags.ventas && (
              <section className="card space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">Productos más cotizados / vendidos</h2>
                {report.sales.topProducts.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-400">Aún no hay proformas en este periodo.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {report.sales.topProducts.map((p) => (
                      <div key={p.label} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0 truncate font-medium text-slate-800">{p.label}</div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="font-semibold text-slate-900">{fmtMoney(report.currency, p.amount)}</div>
                          <div className="text-[11px] text-slate-400">{p.qty} unid.</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {armFlags.reservas && (
              <section className="card space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">{servicesTitle}</h2>
                {report.reservations.topServices.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-400">Aún no hay reservas en este periodo.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {report.reservations.topServices.map((s) => (
                      <div key={s.label} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0 truncate font-medium text-slate-800">{s.label}</div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="font-semibold text-slate-900">{s.count} reserva(s)</div>
                          {s.amount > 0 && <div className="text-[11px] text-emerald-700">{fmtMoney(report.currency, s.amount)}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <section className="card space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Clientes frecuentes del periodo</h2>
              {report.topCustomers.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-400">Aún no hay actividad de clientes en este periodo.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {report.topCustomers.map((c) => (
                    <div key={c.key} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-800">{c.name}</div>
                        {c.phone && <div className="text-[11px] text-slate-400">+{c.phone}</div>}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="font-semibold text-slate-900">{c.count} operación(es)</div>
                        {c.amount > 0 && <div className="text-[11px] text-emerald-700">{fmtMoney(report.currency, c.amount)}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
