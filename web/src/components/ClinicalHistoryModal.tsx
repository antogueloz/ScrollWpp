import { useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import { api, type CustomerRecord, type MedicalRecord, type MedicalTreatment, type Reservation, type MedicalRecordAttachment } from '../api/client';
import { ModalDialog } from './ModalDialog';

interface ClinicalHistoryModalProps {
  open: boolean;
  onClose: () => void;
  customerId: string | null;
  initialReservation?: Reservation | null;
  onSaved?: () => void;
}

export function ClinicalHistoryModal({
  open,
  onClose,
  customerId,
  initialReservation,
  onSaved,
}: ClinicalHistoryModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [customer, setCustomer] = useState<CustomerRecord | null>(null);
  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [treatments, setTreatments] = useState<MedicalTreatment[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);

  // Ficha base del paciente
  const [fechaNac, setFechaNac] = useState('');
  const [grupoSang, setGrupoSang] = useState('');
  const [alergias, setAlergias] = useState('');
  const [antecedentes, setAntecedentes] = useState('');
  const [savingPatient, setSavingPatient] = useState(false);

  // Nueva evolución / consulta médica
  const [showNewForm, setShowNewForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [recFecha, setRecFecha] = useState(() => new Date().toISOString().slice(0, 10));
  const [recEsp, setRecEsp] = useState('');
  const [recProf, setRecProf] = useState('');
  const [recMotivo, setRecMotivo] = useState('');
  const [recDiag, setRecDiag] = useState('');
  const [recTrat, setRecTrat] = useState('');
  const [recInd, setRecInd] = useState('');
  const [recProx, setRecProx] = useState('');
  const [savingRec, setSavingRec] = useState(false);

  // Planes de tratamiento
  const [showTreatmentForm, setShowTreatmentForm] = useState(false);
  const [editingTreatmentId, setEditingTreatmentId] = useState<string | null>(null);
  const [trNombre, setTrNombre] = useState('');
  const [trEsp, setTrEsp] = useState('');
  const [trProf, setTrProf] = useState('');
  const [trDiag, setTrDiag] = useState('');
  const [trPlan, setTrPlan] = useState('');
  const [trSesiones, setTrSesiones] = useState('1');
  const [trCosto, setTrCosto] = useState('');
  const [trAbonado, setTrAbonado] = useState('');
  const [trFin, setTrFin] = useState('');
  const [savingTr, setSavingTr] = useState(false);

  // Adjuntos para registro clínico seleccionado
  const [selectedRecordForAttachments, setSelectedRecordForAttachments] = useState<MedicalRecord | null>(null);
  const [attachments, setAttachments] = useState<MedicalRecordAttachment[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');

  async function load() {
    if (!customerId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.customerMedicalHistory(customerId);
      setCustomer(res.customer);
      setRecords(res.records);
      setTreatments(res.treatments ?? []);
      setReservations(res.reservations);
      setFechaNac(res.customer.fecha_nacimiento ?? '');
      setGrupoSang(res.customer.grupo_sanguineo ?? '');
      setAlergias(res.customer.alergias ?? '');
      setAntecedentes(res.customer.antecedentes_medicos ?? '');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open || !customerId) return;
    setNotice('');
    setEditingId(null);
    if (initialReservation) {
      setShowNewForm(true);
      setRecFecha(initialReservation.fecha || new Date().toISOString().slice(0, 10));
      setRecEsp(initialReservation.servicio ?? '');
      setRecMotivo(initialReservation.motivo_consulta ?? '');
      setRecDiag('');
      setRecTrat('');
      setRecInd('');
      setRecProx('');
      setRecProf('');
    } else {
      setShowNewForm(false);
    }
    void load();
  }, [open, customerId, initialReservation?.id]);

  async function handleSavePatient(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    setSavingPatient(true);
    setError('');
    setNotice('');
    try {
      const res = await api.updateCustomer(customer.id, {
        fecha_nacimiento: fechaNac.trim() || null,
        grupo_sanguineo: grupoSang.trim() || null,
        alergias: alergias.trim() || null,
        antecedentes_medicos: antecedentes.trim() || null,
      });
      setCustomer(res.customer);
      setNotice('Ficha clínica del paciente actualizada.');
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingPatient(false);
    }
  }

  function startNewRecord() {
    setEditingId(null);
    setRecFecha(initialReservation?.fecha || new Date().toISOString().slice(0, 10));
    setRecEsp(initialReservation?.servicio ?? '');
    setRecProf('');
    setRecMotivo(initialReservation?.motivo_consulta ?? '');
    setRecDiag('');
    setRecTrat('');
    setRecInd('');
    setRecProx('');
    setShowNewForm(true);
  }

  function startEditRecord(r: MedicalRecord) {
    setEditingId(r.id);
    setRecFecha(r.fecha);
    setRecEsp(r.especialidad ?? '');
    setRecProf(r.profesional ?? '');
    setRecMotivo(r.motivo_consulta ?? '');
    setRecDiag(r.diagnostico ?? '');
    setRecTrat(r.tratamiento ?? '');
    setRecInd(r.indicaciones ?? '');
    setRecProx(r.proxima_cita ?? '');
    setShowNewForm(true);
  }

  async function handleSaveRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    setSavingRec(true);
    setError('');
    setNotice('');
    try {
      if (editingId) {
        await api.updateMedicalRecord(editingId, {
          fecha: recFecha,
          especialidad: recEsp.trim() || null,
          profesional: recProf.trim() || null,
          motivo_consulta: recMotivo.trim() || null,
          diagnostico: recDiag.trim() || null,
          tratamiento: recTrat.trim() || null,
          indicaciones: recInd.trim() || null,
          proxima_cita: recProx.trim() || null,
        });
        setNotice('Registro clínico actualizado.');
      } else {
        await api.createMedicalRecord(customer.id, {
          reservation_id: initialReservation?.id ?? null,
          fecha: recFecha,
          especialidad: recEsp.trim() || null,
          profesional: recProf.trim() || null,
          motivo_consulta: recMotivo.trim() || null,
          antecedentes_alergias: alergias.trim() || null,
          diagnostico: recDiag.trim() || null,
          tratamiento: recTrat.trim() || null,
          indicaciones: recInd.trim() || null,
          proxima_cita: recProx.trim() || null,
        });
        setNotice('Consulta registrada en el historial clínico.');
      }
      setShowNewForm(false);
      setEditingId(null);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingRec(false);
    }
  }

  async function handleDeleteRecord(recordId: string) {
    if (!window.confirm('¿Eliminar esta evolución del historial clínico?')) return;
    setError('');
    try {
      await api.deleteMedicalRecord(recordId);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // ── Adjuntos para registro clínico ──
  async function loadAttachments(record: MedicalRecord) {
    setSelectedRecordForAttachments(record);
    setAttachmentError('');
    try {
      const res = await api.listMedicalRecordAttachments(record.id);
      setAttachments(res.items);
    } catch (err) {
      setAttachmentError((err as Error).message);
    }
  }

  async function handleUploadAttachment(file: File) {
    if (!selectedRecordForAttachments) return;
    setUploadingAttachment(true);
    setAttachmentError('');
    try {
      const res = await api.uploadMedicalRecordAttachment(selectedRecordForAttachments.id, file);
      setAttachments((prev) => [res.attachment, ...prev]);
    } catch (err) {
      setAttachmentError((err as Error).message);
    } finally {
      setUploadingAttachment(false);
    }
  }

  async function handleDeleteAttachment(attachmentId: string) {
    if (!window.confirm('¿Eliminar este adjunto?')) return;
    setAttachmentError('');
    try {
      await api.deleteMedicalAttachment(attachmentId);
      setAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    } catch (err) {
      setAttachmentError((err as Error).message);
    }
  }

  function openAttachment(attachment: MedicalRecordAttachment) {
    api.openMedicalAttachment(attachment.id).catch((err) => setAttachmentError((err as Error).message));
  }

  function startNewTreatment() {
    setEditingTreatmentId(null);
    setTrNombre('');
    setTrEsp('');
    setTrProf('');
    setTrDiag('');
    setTrPlan('');
    setTrSesiones('1');
    setTrCosto('');
    setTrAbonado('');
    setTrFin('');
    setShowTreatmentForm(true);
  }

  function startEditTreatment(t: MedicalTreatment) {
    setEditingTreatmentId(t.id);
    setTrNombre(t.nombre);
    setTrEsp(t.especialidad ?? '');
    setTrProf(t.profesional ?? '');
    setTrDiag(t.diagnostico_base ?? '');
    setTrPlan(t.plan_detalle ?? '');
    setTrSesiones(String(t.sesiones_totales ?? 1));
    setTrCosto(String(t.costo_total ?? 0));
    setTrAbonado(String(t.monto_abonado ?? 0));
    setTrFin(t.fecha_fin_estimada ?? '');
    setShowTreatmentForm(true);
  }

  async function handleSaveTreatment(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    setSavingTr(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        nombre: trNombre.trim(),
        especialidad: trEsp.trim() || null,
        profesional: trProf.trim() || null,
        diagnostico_base: trDiag.trim() || null,
        plan_detalle: trPlan.trim() || null,
        sesiones_totales: Math.max(1, Number(trSesiones) || 1),
        costo_total: Math.max(0, Number(trCosto) || 0),
        monto_abonado: Math.max(0, Number(trAbonado) || 0),
        fecha_fin_estimada: trFin.trim() || null,
      };
      if (editingTreatmentId) {
        await api.updateMedicalTreatment(editingTreatmentId, payload);
        setNotice('Plan de tratamiento actualizado.');
      } else {
        await api.createMedicalTreatment(customer.id, payload);
        setNotice('Plan de tratamiento registrado.');
      }
      setShowTreatmentForm(false);
      setEditingTreatmentId(null);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingTr(false);
    }
  }

  async function handleTreatmentSession(t: MedicalTreatment) {
    if (t.sesiones_realizadas >= t.sesiones_totales) {
      window.confirm('Este plan ya completó todas sus sesiones. ¿Deseas marcar una sesión adicional?');
    }
    setError('');
    try {
      await api.advanceMedicalTreatmentSession(t.id);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleTreatmentPayment(t: MedicalTreatment) {
    const raw = window.prompt(`Monto abonado al plan "${t.nombre}" (${t.estado}):`, '');
    const amount = Number(raw);
    if (!raw || Number.isNaN(amount) || amount <= 0) return;
    setError('');
    try {
      await api.addMedicalTreatmentPayment(t.id, amount);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDeleteTreatment(treatmentId: string) {
    if (!window.confirm('¿Eliminar este plan de tratamiento del historial?')) return;
    setError('');
    try {
      await api.deleteMedicalTreatment(treatmentId);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={customer ? `Historial Clínico — ${customer.name || customer.wa_id}` : 'Historial Clínico'}
      maxWidthClass="max-w-3xl"
    >
      {loading && <p className="text-xs text-slate-500">Cargando ficha e historial clínico...</p>}
      {error && <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      {notice && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</p>}

      {customer && (
        <div className="space-y-4">
          {/* Resumen del paciente */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-800">{customer.name || customer.wa_id}</div>
              <div className="text-slate-500">
                {customer.dni_ruc ? `DNI: ${customer.dni_ruc}` : 'Sin DNI'} · Tel: {customer.phone || customer.wa_id}
                {customer.address ? ` · ${customer.address}` : ''}
              </div>
            </div>
            {alergias.trim() && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-semibold text-rose-800">
                <Icon icon="lucide:alert-triangle" className="h-3.5 w-3.5" />
                Alergias: {alergias}
              </span>
            )}
          </div>

          {/* Ficha clínica editable */}
          <form onSubmit={handleSavePatient} className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Icon icon="lucide:heart-pulse" className="h-4 w-4 text-rose-600" />
                Datos Clínicos del Paciente
              </h4>
              <button
                type="submit"
                disabled={savingPatient}
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-60"
              >
                {savingPatient ? 'Guardando...' : 'Guardar ficha'}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Fecha de nacimiento</label>
                <input
                  type="date"
                  value={fechaNac}
                  onChange={(e) => setFechaNac(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Grupo sanguíneo</label>
                <input
                  type="text"
                  value={grupoSang}
                  onChange={(e) => setGrupoSang(e.target.value)}
                  placeholder="Ej. O+"
                  className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Alergias conocidas</label>
                <input
                  type="text"
                  value={alergias}
                  onChange={(e) => setAlergias(e.target.value)}
                  placeholder="Ej. Penicilina, anestesia local, ninguna..."
                  className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Antecedentes médicos / odontológicos</label>
              <textarea
                rows={2}
                value={antecedentes}
                onChange={(e) => setAntecedentes(e.target.value)}
                placeholder="Hipertensión, diabetes, tratamientos previos, medicación actual..."
                className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
              />
            </div>
          </form>

          {/* Barra de acción nueva consulta */}
          <div className="flex items-center justify-between">
            <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Icon icon="lucide:stethoscope" className="h-4 w-4 text-blue-600" />
              Evoluciones y Consultas ({records.length})
            </h4>
            <button
              type="button"
              onClick={() => (showNewForm ? setShowNewForm(false) : startNewRecord())}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              <Icon icon={showNewForm ? 'lucide:x' : 'lucide:plus'} className="h-3.5 w-3.5" />
              {showNewForm ? 'Cerrar formulario' : 'Nueva consulta / evolución'}
            </button>
          </div>

          {showNewForm && (
            <form onSubmit={handleSaveRecord} className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 space-y-3">
              <div className="text-xs font-semibold text-blue-900">
                {editingId ? 'Editar evolución clínica' : 'Registrar nueva consulta / evolución'}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={recFecha}
                    onChange={(e) => setRecFecha(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Especialidad / Servicio</label>
                  <input
                    type="text"
                    value={recEsp}
                    onChange={(e) => setRecEsp(e.target.value)}
                    placeholder="Ej. Odontología, Medicina General"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Profesional / Doctor</label>
                  <input
                    type="text"
                    value={recProf}
                    onChange={(e) => setRecProf(e.target.value)}
                    placeholder="Ej. Dr. Carlos Ruiz"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Motivo de consulta / Síntomas</label>
                  <textarea
                    rows={2}
                    value={recMotivo}
                    onChange={(e) => setRecMotivo(e.target.value)}
                    placeholder="Dolor, control, limpieza..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Diagnóstico</label>
                  <textarea
                    rows={2}
                    value={recDiag}
                    onChange={(e) => setRecDiag(e.target.value)}
                    placeholder="Evaluación y diagnóstico..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Tratamiento / Procedimiento realizado</label>
                  <textarea
                    rows={2}
                    value={recTrat}
                    onChange={(e) => setRecTrat(e.target.value)}
                    placeholder="Profilaxis, curación, receta..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Indicaciones y próxima cita</label>
                  <input
                    type="text"
                    value={recInd}
                    onChange={(e) => setRecInd(e.target.value)}
                    placeholder="Indicaciones post-consulta..."
                    className="mb-1.5 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                  <input
                    type="date"
                    value={recProx}
                    onChange={(e) => setRecProx(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewForm(false)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingRec}
                  className="rounded bg-blue-600 px-3.5 py-1 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  {savingRec ? 'Guardando...' : editingId ? 'Actualizar registro' : 'Guardar en historial'}
                </button>
              </div>
            </form>
          )}

          {/* Lista cronológica */}
          {records.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              Aún no hay evoluciones registradas para este paciente.
            </div>
          ) : (
            <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
              {records.map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">{r.fecha}</span>
                      {r.especialidad && (
                        <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                          {r.especialidad}
                        </span>
                      )}
                      {r.profesional && <span className="text-slate-500">· {r.profesional}</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEditRecord(r)}
                        className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                        title="Editar"
                      >
                        <Icon icon="lucide:pencil" className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRecord(r.id)}
                        className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                        title="Eliminar"
                      >
                        <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {r.motivo_consulta && (
                      <div>
                        <span className="font-semibold text-slate-600">Motivo:</span> {r.motivo_consulta}
                      </div>
                    )}
                    {r.diagnostico && (
                      <div>
                        <span className="font-semibold text-slate-600">Diagnóstico:</span> {r.diagnostico}
                      </div>
                    )}
                    {r.tratamiento && (
                      <div>
                        <span className="font-semibold text-slate-600">Tratamiento:</span> {r.tratamiento}
                      </div>
                    )}
                    {r.indicaciones && (
                      <div>
                        <span className="font-semibold text-slate-600">Indicaciones:</span> {r.indicaciones}
                      </div>
                    )}
                  </div>
                  {r.proxima_cita && (
                    <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-700">
                      <Icon icon="lucide:calendar-check" className="h-3.5 w-3.5" />
                      Próximo control sugerido: {r.proxima_cita}
                    </div>
                  )}
                  {/* Adjuntos del registro */}
                  <div className="mt-2 border-t border-slate-100 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-600">
                        <Icon icon="lucide:paperclip" className="h-3.5 w-3.5 inline" />
                        Adjuntos ({attachments.filter(a => a.medical_record_id === r.id).length})
                      </span>
                      <button
                        type="button"
                        onClick={() => loadAttachments(r)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                        Ver/Subir
                      </button>
                    </div>
                    {selectedRecordForAttachments?.id === r.id && (
                      <div className="mt-2 space-y-1.5">
                        <label className="cursor-pointer inline-flex items-center gap-1.5 rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
                          <Icon icon="lucide:upload-cloud" className="h-4 w-4" />
                          Subir imagen/PDF (radiografía, foto, resultado lab...)
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf,image/tiff"
                            className="hidden"
                            onChange={(e) => e.target.files?.[0] && handleUploadAttachment(e.target.files[0])}
                            disabled={uploadingAttachment}
                          />
                        </label>
                        {attachmentError && <p className="text-[11px] text-rose-600">{attachmentError}</p>}
                        {attachments.filter(a => a.medical_record_id === r.id).length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {attachments.filter(a => a.medical_record_id === r.id).map((att) => (
                              <div key={att.id} className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 text-[11px]">
                                <Icon icon={att.mime_type.startsWith('image/') ? 'lucide:image' : 'lucide:file-text'} className="h-3.5 w-3.5 text-blue-600" />
                                <button
                                  type="button"
                                  onClick={() => openAttachment(att)}
                                  className="text-blue-600 hover:underline"
                                  title={att.filename}
                                >
                                  {att.filename.length > 30 ? att.filename.slice(0, 27) + '...' : att.filename}
                                </button>
                                <span className="text-slate-400">({(att.size_bytes / 1024).toFixed(1)} KB)</span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAttachment(att.id)}
                                  className="text-rose-500 hover:text-rose-700"
                                  title="Eliminar"
                                >
                                  <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Planes de tratamiento */}
          <div className="flex items-center justify-between">
            <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Icon icon="lucide:clipboard-list" className="h-4 w-4 text-violet-600" />
              Planes de Tratamiento ({treatments.length})
            </h4>
            <button
              type="button"
              onClick={() => (showTreatmentForm ? setShowTreatmentForm(false) : startNewTreatment())}
              className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500"
            >
              <Icon icon={showTreatmentForm ? 'lucide:x' : 'lucide:plus'} className="h-3.5 w-3.5" />
              {showTreatmentForm ? 'Cerrar formulario' : 'Nuevo plan de tratamiento'}
            </button>
          </div>

          {showTreatmentForm && (
            <form onSubmit={handleSaveTreatment} className="rounded-lg border border-violet-200 bg-violet-50/40 p-3.5 space-y-3">
              <div className="text-xs font-semibold text-violet-900">
                {editingTreatmentId ? 'Editar plan de tratamiento' : 'Registrar nuevo plan de tratamiento'}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Tratamiento *</label>
                  <input
                    type="text"
                    required
                    value={trNombre}
                    onChange={(e) => setTrNombre(e.target.value)}
                    placeholder="Ej. Ortodoncia, Rehabilitación"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Especialidad</label>
                  <input
                    type="text"
                    value={trEsp}
                    onChange={(e) => setTrEsp(e.target.value)}
                    placeholder="Ej. Ortodoncia"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Profesional</label>
                  <input
                    type="text"
                    value={trProf}
                    onChange={(e) => setTrProf(e.target.value)}
                    placeholder="Ej. Dra. María López"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Diagnóstico base</label>
                  <textarea
                    rows={2}
                    value={trDiag}
                    onChange={(e) => setTrDiag(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Plan detallado / fases</label>
                  <textarea
                    rows={2}
                    value={trPlan}
                    onChange={(e) => setTrPlan(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Sesiones totales</label>
                  <input
                    type="number"
                    min={1}
                    value={trSesiones}
                    onChange={(e) => setTrSesiones(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Costo total</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={trCosto}
                    onChange={(e) => setTrCosto(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Monto abonado</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={trAbonado}
                    onChange={(e) => setTrAbonado(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Fin estimado</label>
                  <input
                    type="date"
                    value={trFin}
                    onChange={(e) => setTrFin(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTreatmentForm(false)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingTr}
                  className="rounded bg-violet-600 px-3.5 py-1 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-60"
                >
                  {savingTr ? 'Guardando...' : editingTreatmentId ? 'Actualizar plan' : 'Guardar plan'}
                </button>
              </div>
            </form>
          )}

          {treatments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
              Sin planes de tratamiento registrados para este paciente.
            </div>
          ) : (
            <div className="space-y-2.5">
              {treatments.map((t) => {
                const pct = t.sesiones_totales > 0 ? Math.round((t.sesiones_realizadas / t.sesiones_totales) * 100) : 0;
                const saldo = Math.max(0, Number(t.costo_total) - Number(t.monto_abonado));
                return (
                  <div key={t.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-800">{t.nombre}</span>
                        {t.especialidad && (
                          <span className="rounded bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">
                            {t.especialidad}
                          </span>
                        )}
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
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTreatmentSession(t)}
                          className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                          title="Registrar sesión realizada"
                        >
                          +1 sesión
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTreatmentPayment(t)}
                          className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                          title="Registrar abono"
                        >
                          Abonar
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditTreatment(t)}
                          className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                          title="Editar"
                        >
                          <Icon icon="lucide:pencil" className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTreatment(t.id)}
                          className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                          title="Eliminar"
                        >
                          <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      <span className="text-[11px] font-medium text-slate-600 tabular-nums">
                        {t.sesiones_realizadas}/{t.sesiones_totales} sesiones
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                      <span>Costo: S/ {Number(t.costo_total).toFixed(2)}</span>
                      <span>Abonado: S/ {Number(t.monto_abonado).toFixed(2)}</span>
                      <span className={saldo > 0 ? 'font-semibold text-rose-600' : 'text-emerald-700'}>
                        Saldo: S/ {saldo.toFixed(2)}
                      </span>
                      {t.profesional && <span>· {t.profesional}</span>}
                      {t.fecha_fin_estimada && <span>Fin est.: {t.fecha_fin_estimada}</span>}
                    </div>
                    {t.plan_detalle && <div className="mt-1 text-[11px] text-slate-500">Plan: {t.plan_detalle}</div>}
                  </div>
                );
              })}
            </div>
          )}

          {reservations.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="mb-1.5 font-semibold text-slate-700">Citas vinculadas ({reservations.length})</div>
              <div className="flex flex-wrap gap-1.5">
                {reservations.slice(0, 8).map((res) => (
                  <span key={res.id} className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600">
                    {res.codigo} · {res.fecha} {res.hora} ({res.status})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
