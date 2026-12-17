import { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import {
  api,
  type CustomerRecord,
  type MedicalRecordWithPatient,
  type MedicalTreatmentWithPatient,
  type TenantSummary,
} from '../../api/client';
import { ClinicalHistoryModal } from '../../components/ClinicalHistoryModal';

export function PanelMedicalRecords() {
  const { tenant } = useOutletContext<{ tenant: TenantSummary }>();
  const [items, setItems] = useState<MedicalRecordWithPatient[]>([]);
  const [treatments, setTreatments] = useState<MedicalTreatmentWithPatient[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [recRes, trtRes, custRes] = await Promise.all([
        api.listAllMedicalRecords(q.trim() || undefined),
        api.listAllMedicalTreatments(q.trim() || undefined),
        api.listCustomers().catch(() => ({ items: [] })),
      ]);
      setItems(recRes.items);
      setTreatments(trtRes.items ?? []);
      setCustomers(custRes.items ?? []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  function openPatientHistory(customerId: string) {
    setSelectedCustomerId(customerId);
    setModalOpen(true);
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Historiales Médicos y Tratamientos</h1>
          <p className="text-xs text-slate-500">
            Registro clínico centralizado de pacientes: diagnósticos, tratamientos, alergias y controles programados.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
          Actualizar
        </button>
      </header>

      {error && <div className="rounded-lg bg-rose-50 px-4 py-2 text-xs text-rose-700">{error}</div>}

      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3">
        <div className="relative flex-1 min-w-0 sm:min-w-[240px] sm:max-w-md">
          <Icon icon="lucide:search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por paciente, DNI, especialidad, diagnóstico o tratamiento..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-10 text-sm outline-none focus:border-blue-500"
          />
        </div>
        {customers.length > 0 && (
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) openPatientHistory(e.target.value);
            }}
            className="w-full sm:w-auto rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 outline-none focus:border-blue-500"
          >
            <option value="">+ Abrir ficha / diagrama de paciente...</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name || c.wa_id} {c.dni_ruc ? `(DNI ${c.dni_ruc})` : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800">
            <Icon icon="lucide:clipboard-list" className="h-4 w-4 text-violet-600" />
            Planes de Tratamiento ({treatments.length})
          </h2>
        </div>
        {loading ? (
          <div className="p-6 text-center text-sm text-slate-500">Cargando planes de tratamiento...</div>
        ) : treatments.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No hay planes de tratamiento registrados. Créalos desde la ficha clínica de cada paciente.
          </div>
        ) : (
          <>
            {/* Vista móvil tratamientos */}
            <div className="md:hidden divide-y divide-slate-100">
              {treatments.map((t) => {
                const pct = t.sesiones_totales > 0 ? Math.round((t.sesiones_realizadas / t.sesiones_totales) * 100) : 0;
                const saldo = Math.max(0, Number(t.costo_total) - Number(t.monto_abonado));
                return (
                  <div key={t.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">{t.nombre}</div>
                        {t.especialidad && <div className="text-[11px] text-slate-500">{t.especialidad}</div>}
                      </div>
                      <span
                        className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-medium ${
                          t.estado === 'COMPLETADO'
                            ? 'bg-emerald-50 text-emerald-700'
                            : t.estado === 'EN_CURSO'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {t.estado.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      <span className="font-medium text-slate-800">{t.customer_name || 'Paciente'}</span>
                      {t.customer_dni ? ` · DNI ${t.customer_dni}` : ''}
                      {t.profesional ? ` · ${t.profesional}` : ''}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-2 text-xs">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                        <span className="tabular-nums text-slate-600">
                          {t.sesiones_realizadas}/{t.sesiones_totales}
                        </span>
                      </div>
                      <div className="text-right text-xs tabular-nums">
                        <span className="text-slate-600">S/ {Number(t.costo_total).toFixed(2)}</span>
                        {' · '}
                        <span className={saldo > 0 ? 'font-medium text-rose-600' : 'text-emerald-700'}>
                          Saldo: S/ {saldo.toFixed(2)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openPatientHistory(t.customer_id)}
                      className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100"
                    >
                      <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                      Ver ficha
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Vista escritorio tratamientos */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="border-b border-slate-200 px-4 py-3">Tratamiento</th>
                    <th className="border-b border-slate-200 px-4 py-3">Paciente</th>
                    <th className="border-b border-slate-200 px-4 py-3">Profesional</th>
                    <th className="border-b border-slate-200 px-4 py-3">Avance</th>
                    <th className="border-b border-slate-200 px-4 py-3">Costo / Saldo</th>
                    <th className="border-b border-slate-200 px-4 py-3">Estado</th>
                    <th className="border-b border-slate-200 px-4 py-3 text-right">Ficha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {treatments.map((t) => {
                    const pct = t.sesiones_totales > 0 ? Math.round((t.sesiones_realizadas / t.sesiones_totales) * 100) : 0;
                    const saldo = Math.max(0, Number(t.costo_total) - Number(t.monto_abonado));
                    return (
                      <tr key={t.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 text-xs font-semibold text-slate-800">
                          {t.nombre}
                          {t.especialidad && <div className="font-normal text-slate-500">{t.especialidad}</div>}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="font-medium text-slate-800">{t.customer_name || 'Paciente'}</div>
                          <div className="text-slate-500">{t.customer_dni ? `DNI ${t.customer_dni}` : ''}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">{t.profesional || '—'}</td>
                        <td className="px-4 py-3 text-xs">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                              <div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.min(100, pct)}%` }} />
                            </div>
                            <span className="tabular-nums text-slate-600">
                              {t.sesiones_realizadas}/{t.sesiones_totales}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums text-slate-600">
                          <div>S/ {Number(t.costo_total).toFixed(2)}</div>
                          <div className={saldo > 0 ? 'font-medium text-rose-600' : 'text-emerald-700'}>
                            Saldo: S/ {saldo.toFixed(2)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                              t.estado === 'COMPLETADO'
                                ? 'bg-emerald-50 text-emerald-700'
                                : t.estado === 'EN_CURSO'
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {t.estado.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openPatientHistory(t.customer_id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
                          >
                            <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                            Ver ficha
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Cargando historiales clínicos...</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No hay registros clínicos todavía. Puedes registrar evoluciones desde cada cita en Reservas o desde Cartera de Clientes.
          </div>
        ) : (
          <>
            {/* Vista móvil historiales clínicos */}
            <div className="md:hidden divide-y divide-slate-100">
              {items.map((r) => (
                <div key={r.id} className="p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">{r.customer_name || 'Paciente'}</div>
                      <div className="text-[11px] text-slate-500">
                        {r.customer_dni ? `DNI ${r.customer_dni}` : 'Sin DNI'}
                        {r.customer_phone ? ` · ${r.customer_phone}` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-700">
                      {r.fecha}
                    </span>
                  </div>
                  {(r.customer_alergias || r.antecedentes_alergias) && (
                    <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                      <Icon icon="lucide:alert-triangle" className="h-3 w-3" />
                      Alergias: {r.customer_alergias || r.antecedentes_alergias}
                    </span>
                  )}
                  <div className="text-xs text-slate-700">
                    <span className="font-medium">{r.especialidad || 'Consulta'}</span>
                    {r.profesional && <span className="text-slate-500"> · {r.profesional}</span>}
                  </div>
                  {(r.motivo_consulta || r.diagnostico || r.tratamiento) && (
                    <div className="space-y-0.5 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
                      {r.motivo_consulta && (
                        <div>
                          <span className="font-medium text-slate-700">Motivo:</span> {r.motivo_consulta}
                        </div>
                      )}
                      {r.diagnostico && (
                        <div>
                          <span className="font-medium text-slate-700">Dx:</span> {r.diagnostico}
                        </div>
                      )}
                      {r.tratamiento && (
                        <div>
                          <span className="font-medium text-slate-700">Tx:</span> {r.tratamiento}
                        </div>
                      )}
                    </div>
                  )}
                  {r.proxima_cita && (
                    <div className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                      <Icon icon="lucide:calendar-check" className="h-3 w-3" />
                      Control: {r.proxima_cita}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => openPatientHistory(r.customer_id)}
                    className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100"
                  >
                    <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                    Ver ficha
                  </button>
                </div>
              ))}
            </div>

            {/* Vista escritorio historiales clínicos */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="border-b border-slate-200 px-4 py-3">Fecha</th>
                    <th className="border-b border-slate-200 px-4 py-3">Paciente</th>
                    <th className="border-b border-slate-200 px-4 py-3">Especialidad / Doctor</th>
                    <th className="border-b border-slate-200 px-4 py-3">Motivo y Diagnóstico</th>
                    <th className="border-b border-slate-200 px-4 py-3">Tratamiento / Control</th>
                    <th className="border-b border-slate-200 px-4 py-3 text-right">Ficha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 text-xs font-medium text-slate-800 tabular-nums">{r.fecha}</td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-semibold text-slate-900">{r.customer_name || 'Paciente'}</div>
                        <div className="text-slate-500">
                          {r.customer_dni ? `DNI ${r.customer_dni}` : 'Sin DNI'}
                          {r.customer_phone ? ` · ${r.customer_phone}` : ''}
                        </div>
                        {(r.customer_alergias || r.antecedentes_alergias) && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                            <Icon icon="lucide:alert-triangle" className="h-3 w-3" />
                            Alergias: {r.customer_alergias || r.antecedentes_alergias}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div className="font-medium">{r.especialidad || 'Consulta'}</div>
                        {r.profesional && <div className="text-slate-500">{r.profesional}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {r.motivo_consulta && (
                          <div>
                            <span className="font-medium text-slate-700">Motivo:</span> {r.motivo_consulta}
                          </div>
                        )}
                        {r.diagnostico && (
                          <div>
                            <span className="font-medium text-slate-700">Dx:</span> {r.diagnostico}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {r.tratamiento && <div>{r.tratamiento}</div>}
                        {r.proxima_cita && (
                          <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-emerald-700">
                            <Icon icon="lucide:calendar-check" className="h-3 w-3" />
                            Control: {r.proxima_cita}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openPatientHistory(r.customer_id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
                        >
                          <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                          Ver ficha
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <ClinicalHistoryModal
        open={modalOpen}
        tenantRubro={tenant.business_profile?.rubro}
        onClose={() => setModalOpen(false)}
        customerId={selectedCustomerId}
        onSaved={load}
      />
    </div>
  );
}
