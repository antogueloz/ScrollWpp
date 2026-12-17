import { useEffect, useState } from 'react';
import { Icon } from './AppIcon';
import {
  api,
  type BodyMapZoneEntry,
  type ClinicalChartData,
  type CustomerRecord,
  type MedicalRecord,
  type MedicalRecordAttachment,
  type MedicalTreatment,
  type OdontogramToothEntry,
  type Reservation,
} from '../api/client';
import { BodyMapChart } from './BodyMapChart';
import { ModalDialog } from './ModalDialog';
import { OdontogramChart } from './OdontogramChart';

interface ClinicalHistoryModalProps {
  open: boolean;
  onClose: () => void;
  customerId: string | null;
  initialReservation?: Reservation | null;
  tenantRubro?: string | null;
  onSaved?: () => void;
}

interface SlotSuggestionState {
  targetDate: string;
  targetDateLabel: string;
  slots: string[];
  nearestDays: Array<{ fecha: string; label: string; slots: string[] }>;
  recommendation: string;
}

function parseChartData(raw?: string | null): ClinicalChartData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ClinicalChartData;
    if (parsed && (parsed.kind === 'odontograma' || parsed.kind === 'cuerpo')) {
      return parsed;
    }
  } catch {
    /* ignorar JSON inválido */
  }
  return null;
}

function addDaysToToday(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + Math.max(0, Math.round(days)));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function ClinicalHistoryModal({
  open,
  onClose,
  customerId,
  initialReservation,
  tenantRubro,
  onSaved,
}: ClinicalHistoryModalProps) {
  const defaultChartMode: 'odontograma' | 'cuerpo' = /odontol|dental|dentist/i.test(tenantRubro ?? '')
    ? 'odontograma'
    : 'cuerpo';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastWaUrl, setLastWaUrl] = useState<string | null>(null);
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
  const [recReceta, setRecReceta] = useState('');
  const [recInd, setRecInd] = useState('');
  const [recProx, setRecProx] = useState('');
  const [recProxHora, setRecProxHora] = useState('09:00');
  const [recInDays, setRecInDays] = useState('');
  const [scheduleNowOnSave, setScheduleNowOnSave] = useState(false);
  const [recSlotSuggest, setRecSlotSuggest] = useState<SlotSuggestionState | null>(null);
  const [loadingRecSlots, setLoadingRecSlots] = useState(false);
  const [savingRec, setSavingRec] = useState(false);

  // Diagrama clínico interactivo (Odontograma / Mapa Corporal)
  const [chartMode, setChartMode] = useState<'odontograma' | 'cuerpo'>(defaultChartMode);
  const [teethData, setTeethData] = useState<OdontogramToothEntry[]>([]);
  const [bodyZonesData, setBodyZonesData] = useState<BodyMapZoneEntry[]>([]);
  const [pendingZonePhotos, setPendingZonePhotos] = useState<Array<{ zone: BodyMapZoneEntry; file: File; previewUrl: string }>>([]);
  const [expandedChartId, setExpandedChartId] = useState<string | null>(null);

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

  // Programar control desde un registro clínico
  const [followUpRecord, setFollowUpRecord] = useState<MedicalRecord | null>(null);
  const [fuFecha, setFuFecha] = useState('');
  const [fuHora, setFuHora] = useState('09:00');
  const [fuInDays, setFuInDays] = useState('');
  const [fuServicio, setFuServicio] = useState('');
  const [fuReceta, setFuReceta] = useState('');
  const [fuIndicaciones, setFuIndicaciones] = useState('');
  const [fuSlotSuggest, setFuSlotSuggest] = useState<SlotSuggestionState | null>(null);
  const [loadingFuSlots, setLoadingFuSlots] = useState(false);
  const [fuSaving, setFuSaving] = useState(false);

  // Programar sesiones de un plan de tratamiento
  const [scheduleTreatment, setScheduleTreatment] = useState<MedicalTreatment | null>(null);
  const [stFecha, setStFecha] = useState('');
  const [stHora, setStHora] = useState('08:00');
  const [stFrecuencia, setStFrecuencia] = useState<'semanal' | 'quincenal' | 'mensual' | 'dos_veces_mes'>('semanal');
  const [stSesiones, setStSesiones] = useState('4');
  const [stSaving, setStSaving] = useState(false);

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

  function resetChartState() {
    pendingZonePhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setChartMode(defaultChartMode);
    setTeethData([]);
    setBodyZonesData([]);
    setPendingZonePhotos([]);
  }

  useEffect(() => {
    if (!open || !customerId) return;
    setNotice('');
    setLastWaUrl(null);
    setEditingId(null);
    setFollowUpRecord(null);
    resetChartState();
    if (initialReservation) {
      setShowNewForm(true);
      setRecFecha(initialReservation.fecha || new Date().toISOString().slice(0, 10));
      setRecEsp(initialReservation.servicio ?? '');
      setRecMotivo(initialReservation.motivo_consulta ?? '');
      setRecDiag('');
      setRecTrat('');
      setRecReceta('');
      setRecInd('');
      setRecProx('');
      setRecProxHora('09:00');
      setRecInDays('');
      setScheduleNowOnSave(false);
      setRecSlotSuggest(null);
      setRecProf('');
    } else {
      setShowNewForm(false);
    }
    void load();
  }, [open, customerId, initialReservation?.id, defaultChartMode]);

  async function fetchSlotSuggestions(date: string, mode: 'record' | 'followup') {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    if (mode === 'record') setLoadingRecSlots(true);
    else setLoadingFuSlots(true);
    try {
      const res = await api.suggestReservationSlots({ date });
      if (mode === 'record') {
        setRecSlotSuggest(res);
        if (res.slots.length > 0 && !res.slots.includes(recProxHora)) {
          setRecProxHora(res.slots[0]);
        }
      } else {
        setFuSlotSuggest(res);
        if (res.slots.length > 0 && !res.slots.includes(fuHora)) {
          setFuHora(res.slots[0]);
        }
      }
    } catch {
      /* ignorar error puntual de sugerencia */
    } finally {
      if (mode === 'record') setLoadingRecSlots(false);
      else setLoadingFuSlots(false);
    }
  }

  function applyReturnInDays(days: number, mode: 'record' | 'followup') {
    const cleanDays = Math.max(0, Math.min(180, Math.round(days)));
    const target = addDaysToToday(cleanDays);
    if (mode === 'record') {
      setRecInDays(String(cleanDays));
      setRecProx(target);
      setScheduleNowOnSave(true);
      void fetchSlotSuggestions(target, 'record');
    } else {
      setFuInDays(String(cleanDays));
      setFuFecha(target);
      void fetchSlotSuggestions(target, 'followup');
    }
  }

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
    setRecEsp(initialReservation?.servicio ?? (defaultChartMode === 'odontograma' ? 'Odontología' : 'Medicina General'));
    setRecProf('');
    setRecMotivo(initialReservation?.motivo_consulta ?? '');
    setRecDiag('');
    setRecTrat('');
    setRecReceta('');
    setRecInd('');
    setRecProx('');
    setRecProxHora('09:00');
    setRecInDays('');
    setScheduleNowOnSave(false);
    setRecSlotSuggest(null);
    resetChartState();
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
    setRecReceta(r.receta_medica ?? '');
    setRecInd(r.indicaciones ?? '');
    setRecProx(r.proxima_cita ?? '');
    setRecProxHora('09:00');
    setRecInDays('');
    setScheduleNowOnSave(false);
    setRecSlotSuggest(null);

    pendingZonePhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPendingZonePhotos([]);
    const parsedChart = parseChartData(r.chart_data);
    if (parsedChart?.kind === 'odontograma') {
      setChartMode('odontograma');
      setTeethData(parsedChart.teeth ?? []);
      setBodyZonesData([]);
    } else if (parsedChart?.kind === 'cuerpo') {
      setChartMode('cuerpo');
      setBodyZonesData(parsedChart.zones ?? []);
      setTeethData([]);
    } else {
      setChartMode(defaultChartMode);
      setTeethData([]);
      setBodyZonesData([]);
    }
    setShowNewForm(true);
    if (r.proxima_cita) {
      void fetchSlotSuggestions(r.proxima_cita, 'record');
    }
  }

  function handleZoneImageAttach(zone: BodyMapZoneEntry, file: File) {
    if (editingId) {
      setUploadingAttachment(true);
      api
        .uploadMedicalRecordAttachment(editingId, file, `${zone.zoneLabel}: ${zone.finding}`)
        .then((res) => {
          setAttachments((prev) => [res.attachment, ...prev]);
          setNotice(`Imagen de ${zone.zoneLabel} adjuntada a la consulta.`);
        })
        .catch((err) => setError((err as Error).message))
        .finally(() => setUploadingAttachment(false));
      return;
    }
    const previewUrl = URL.createObjectURL(file);
    setPendingZonePhotos((prev) => {
      const prevSame = prev.find((p) => p.zone.zoneId === zone.zoneId);
      if (prevSame) URL.revokeObjectURL(prevSame.previewUrl);
      return [...prev.filter((p) => p.zone.zoneId !== zone.zoneId), { zone, file, previewUrl }];
    });
  }

  async function handleSaveRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    setSavingRec(true);
    setError('');
    setNotice('');
    setLastWaUrl(null);
    try {
      const chartPayload: ClinicalChartData | null =
        chartMode === 'odontograma'
          ? teethData.length > 0
            ? { kind: 'odontograma', teeth: teethData }
            : null
          : bodyZonesData.length > 0
            ? { kind: 'cuerpo', zones: bodyZonesData }
            : null;
      const chartDataStr = chartPayload ? JSON.stringify(chartPayload) : null;

      let savedRecord: MedicalRecord;
      if (editingId) {
        const res = await api.updateMedicalRecord(editingId, {
          fecha: recFecha,
          especialidad: recEsp.trim() || null,
          profesional: recProf.trim() || null,
          motivo_consulta: recMotivo.trim() || null,
          diagnostico: recDiag.trim() || null,
          tratamiento: recTrat.trim() || null,
          receta_medica: recReceta.trim() || null,
          indicaciones: recInd.trim() || null,
          proxima_cita: recProx.trim() || null,
          chart_data: chartDataStr,
        });
        savedRecord = res.record;
      } else {
        const res = await api.createMedicalRecord(customer.id, {
          reservation_id: initialReservation?.id ?? null,
          fecha: recFecha,
          especialidad: recEsp.trim() || null,
          profesional: recProf.trim() || null,
          motivo_consulta: recMotivo.trim() || null,
          antecedentes_alergias: alergias.trim() || null,
          diagnostico: recDiag.trim() || null,
          tratamiento: recTrat.trim() || null,
          receta_medica: recReceta.trim() || null,
          indicaciones: recInd.trim() || null,
          proxima_cita: recProx.trim() || null,
          chart_data: chartDataStr,
        });
        savedRecord = res.record;

        for (const item of pendingZonePhotos) {
          await api
            .uploadMedicalRecordAttachment(savedRecord.id, item.file, `${item.zone.zoneLabel}: ${item.zone.finding}`)
            .catch(() => {});
        }
      }

      if (scheduleNowOnSave && recProx && /^\d{4}-\d{2}-\d{2}$/.test(recProx)) {
        const fuRes = await api.scheduleMedicalFollowUp(savedRecord.id, {
          fecha: recProx,
          hora: recProxHora || '09:00',
          servicio: recEsp.trim() || null,
          receta_medica: recReceta.trim() || null,
          indicaciones: recInd.trim() || null,
          notify: true,
        });
        setLastWaUrl(fuRes.waMeUrl ?? null);
        setNotice(
          `Consulta guardada y próxima cita agendada (${fuRes.reservation.codigo}) para el ${fuRes.reservation.fecha} a las ${fuRes.reservation.hora}.` +
            (fuRes.whatsappSent
              ? ' Se envió la receta y fecha por WhatsApp al paciente.'
              : ' Listo para enviar por WhatsApp.'),
        );
      } else {
        setNotice(editingId ? 'Registro clínico actualizado.' : 'Consulta registrada en el historial clínico.');
      }

      setShowNewForm(false);
      setEditingId(null);
      resetChartState();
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

  function nextDate(base?: string | null): string {
    return base && /^\d{4}-\d{2}-\d{2}$/.test(base)
      ? base
      : addDaysToToday(6);
  }

  function startFollowUp(record: MedicalRecord) {
    const target = nextDate(record.proxima_cita);
    setFollowUpRecord(record);
    setFuFecha(target);
    setFuHora('09:00');
    setFuInDays('');
    setFuServicio(record.especialidad ?? '');
    setFuReceta(record.receta_medica ?? record.tratamiento ?? '');
    setFuIndicaciones(record.indicaciones ?? '');
    setFuSlotSuggest(null);
    void fetchSlotSuggestions(target, 'followup');
  }

  async function handleScheduleFollowUp(e: React.FormEvent) {
    e.preventDefault();
    if (!followUpRecord || !fuFecha || !fuHora) return;
    setFuSaving(true);
    setError('');
    setNotice('');
    setLastWaUrl(null);
    try {
      const res = await api.scheduleMedicalFollowUp(followUpRecord.id, {
        fecha: fuFecha,
        hora: fuHora,
        servicio: fuServicio.trim() || null,
        receta_medica: fuReceta.trim() || null,
        indicaciones: fuIndicaciones.trim() || null,
        notify: true,
      });
      setLastWaUrl(res.waMeUrl ?? null);
      setNotice(
        `Control agendado: ${res.reservation.codigo} para el ${res.reservation.fecha} a las ${res.reservation.hora}.` +
          (res.whatsappSent
            ? ' Se envió la medicina y próxima cita por WhatsApp al paciente.'
            : ' Listo para enviar la receta y cita por WhatsApp.'),
      );
      setFollowUpRecord(null);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setFuSaving(false);
    }
  }

  function startTreatmentSchedule(t: MedicalTreatment) {
    const remaining = Math.max(1, t.sesiones_totales - t.sesiones_realizadas);
    setScheduleTreatment(t);
    setStFecha(nextDate(t.fecha_fin_estimada));
    setStHora('08:00');
    setStFrecuencia('semanal');
    setStSesiones(String(remaining));
  }

  async function handleScheduleTreatment(e: React.FormEvent) {
    e.preventDefault();
    if (!scheduleTreatment || !stFecha || !stHora) return;
    setStSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.scheduleMedicalTreatmentSessions(scheduleTreatment.id, {
        startDate: stFecha,
        horaPreferida: stHora,
        frequency: stFrecuencia,
        sesiones: Math.max(1, Number(stSesiones) || 1),
        notify: true,
      });
      setNotice(
        `Se programaron ${res.created} sesiones del plan "${scheduleTreatment.nombre}".` +
          (res.errors.length ? ` Avisos: ${res.errors.join(' · ')}` : ''),
      );
      setScheduleTreatment(null);
      await load();
      onSaved?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setStSaving(false);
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

  const zonePreviewsMap: Record<string, string> = {};
  for (const item of pendingZonePhotos) {
    zonePreviewsMap[item.zone.zoneId] = item.previewUrl;
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={customer ? `Historial Clínico — ${customer.name || customer.wa_id}` : 'Historial Clínico'}
      maxWidthClass="max-w-4xl"
    >
      {loading && <p className="text-xs text-slate-500">Cargando ficha e historial clínico...</p>}
      {error && <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      {notice && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <span>{notice}</span>
          {lastWaUrl && (
            <a
              href={lastWaUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
            >
              <Icon icon="lucide:send" className="h-3 w-3" />
              Enviar por WhatsApp Web
            </a>
          )}
        </div>
      )}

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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-blue-900">
                  {editingId ? 'Editar evolución clínica' : 'Registrar nueva consulta / evolución'}
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChartMode('odontograma')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      chartMode === 'odontograma' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Odontograma
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('cuerpo')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      chartMode === 'cuerpo' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Mapa Corporal
                  </button>
                </div>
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

              {/* Diagrama interactivo: Odontograma o Mapa Corporal */}
              {chartMode === 'odontograma' ? (
                <OdontogramChart value={teethData} onChange={setTeethData} />
              ) : (
                <BodyMapChart
                  value={bodyZonesData}
                  onChange={setBodyZonesData}
                  onAttachZoneImage={handleZoneImageAttach}
                  zoneImagePreviews={zonePreviewsMap}
                />
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Motivo de consulta / Síntomas</label>
                  <textarea
                    rows={2}
                    value={recMotivo}
                    onChange={(e) => setRecMotivo(e.target.value)}
                    placeholder="Dolor, control, limpieza, sarpullido..."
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
                    placeholder="Profilaxis, curación, curación de herida..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Receta / Medicinas indicadas (se envía por WhatsApp)</label>
                  <textarea
                    rows={2}
                    value={recReceta}
                    onChange={(e) => setRecReceta(e.target.value)}
                    placeholder="Ej. Amoxicilina 500mg c/8h por 5 días, Ibuprofeno 400mg..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-700">Indicaciones para el paciente</label>
                <input
                  type="text"
                  value={recInd}
                  onChange={(e) => setRecInd(e.target.value)}
                  placeholder="Ej. No ingerir alimentos duros por 2 horas, aplicar crema cada 12h..."
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                />
              </div>

              {/* Próxima cita + Asistente IA de horarios disponibles */}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-950">
                    <Icon icon="lucide:sparkles" className="h-4 w-4 text-emerald-600" />
                    Próxima cita de control y Asistente de Horarios
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-slate-600">Regresar en:</span>
                    {[3, 6, 7, 15, 30].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => applyReturnInDays(d, 'record')}
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                          recInDays === String(d)
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        +{d} días
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={recInDays}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRecInDays(val);
                        const num = Number(val);
                        if (num >= 1) applyReturnInDays(num, 'record');
                      }}
                      placeholder="X"
                      className="w-14 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Fecha próxima cita</label>
                    <input
                      type="date"
                      value={recProx}
                      onChange={(e) => {
                        setRecProx(e.target.value);
                        setRecInDays('');
                        if (e.target.value) void fetchSlotSuggestions(e.target.value, 'record');
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Hora de control</label>
                    <input
                      type="time"
                      value={recProxHora}
                      onChange={(e) => setRecProxHora(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={!recProx || loadingRecSlots}
                      onClick={() => recProx && fetchSlotSuggestions(recProx, 'record')}
                      className="w-full rounded border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {loadingRecSlots ? 'Consultando...' : 'Consultar horarios libres'}
                    </button>
                  </div>
                </div>

                {recSlotSuggest && (
                  <div className="rounded border border-emerald-200 bg-white p-2.5 text-[11px] space-y-2">
                    <div className="font-medium text-emerald-900">{recSlotSuggest.recommendation}</div>
                    {recSlotSuggest.slots.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {recSlotSuggest.slots.map((slot) => (
                          <button
                            key={slot}
                            type="button"
                            onClick={() => setRecProxHora(slot)}
                            className={`rounded border px-2 py-0.5 text-xs font-medium ${
                              recProxHora === slot
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50'
                            }`}
                          >
                            {slot}
                          </button>
                        ))}
                      </div>
                    ) : (
                      recSlotSuggest.nearestDays.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {recSlotSuggest.nearestDays.map((nd) => (
                            <button
                              key={nd.fecha}
                              type="button"
                              onClick={() => {
                                setRecProx(nd.fecha);
                                if (nd.slots[0]) setRecProxHora(nd.slots[0]);
                                void fetchSlotSuggestions(nd.fecha, 'record');
                              }}
                              className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] text-blue-800 hover:bg-blue-100"
                            >
                              Usar {nd.label} ({nd.slots[0]})
                            </button>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                )}

                {recProx && (
                  <label className="flex items-center gap-2 text-xs font-medium text-emerald-950">
                    <input
                      type="checkbox"
                      checked={scheduleNowOnSave}
                      onChange={(e) => setScheduleNowOnSave(e.target.checked)}
                    />
                    Agendar esta próxima cita y enviar medicina + fecha/hora por WhatsApp al guardar
                  </label>
                )}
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
            <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
              {records.map((r) => {
                const parsedChart = parseChartData(r.chart_data);
                const chartCount = parsedChart
                  ? parsedChart.kind === 'odontograma'
                    ? parsedChart.teeth.length
                    : parsedChart.zones.length
                  : 0;
                return (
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
                        {chartCount > 0 && parsedChart && (
                          <button
                            type="button"
                            onClick={() => setExpandedChartId(expandedChartId === r.id ? null : r.id)}
                            className="inline-flex items-center gap-1 rounded bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 hover:bg-violet-100"
                          >
                            <Icon icon={parsedChart.kind === 'odontograma' ? 'lucide:smile' : 'lucide:accessibility'} className="h-3 w-3" />
                            {parsedChart.kind === 'odontograma' ? `Odontograma (${chartCount})` : `Mapa corporal (${chartCount})`}
                          </button>
                        )}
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
                      {r.receta_medica && (
                        <div>
                          <span className="font-semibold text-emerald-700">Receta / Medicinas:</span> {r.receta_medica}
                        </div>
                      )}
                      {r.indicaciones && (
                        <div>
                          <span className="font-semibold text-slate-600">Indicaciones:</span> {r.indicaciones}
                        </div>
                      )}
                    </div>

                    {expandedChartId === r.id && parsedChart && (
                      <div className="mt-2">
                        {parsedChart.kind === 'odontograma' ? (
                          <OdontogramChart value={parsedChart.teeth} readOnly />
                        ) : (
                          <BodyMapChart value={parsedChart.zones} readOnly />
                        )}
                      </div>
                    )}

                    {r.proxima_cita && (
                      <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-700">
                        <Icon icon="lucide:calendar-check" className="h-3.5 w-3.5" />
                        Próximo control sugerido: {r.proxima_cita}
                      </div>
                    )}
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => (followUpRecord?.id === r.id ? setFollowUpRecord(null) : startFollowUp(r))}
                        className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                      >
                        <Icon icon={followUpRecord?.id === r.id ? 'lucide:x' : 'lucide:calendar-plus'} className="h-3.5 w-3.5" />
                        {followUpRecord?.id === r.id ? 'Cerrar' : 'Agendar control y enviar receta por WhatsApp'}
                      </button>
                    </div>
                    {followUpRecord?.id === r.id && (
                      <form onSubmit={handleScheduleFollowUp} className="mt-2 rounded border border-emerald-200 bg-emerald-50/40 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-emerald-900">
                            Programar próxima cita y enviar medicina + fecha por WhatsApp
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] text-slate-600">En:</span>
                            {[3, 6, 7, 15].map((d) => (
                              <button
                                key={d}
                                type="button"
                                onClick={() => applyReturnInDays(d, 'followup')}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                  fuInDays === String(d)
                                    ? 'border-emerald-600 bg-emerald-600 text-white'
                                    : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
                                }`}
                              >
                                +{d}d
                              </button>
                            ))}
                            <input
                              type="number"
                              min={1}
                              max={180}
                              value={fuInDays}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFuInDays(val);
                                const num = Number(val);
                                if (num >= 1) applyReturnInDays(num, 'followup');
                              }}
                              placeholder="días"
                              className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Fecha *</label>
                            <input
                              type="date"
                              required
                              value={fuFecha}
                              onChange={(e) => {
                                setFuFecha(e.target.value);
                                setFuInDays('');
                                if (e.target.value) void fetchSlotSuggestions(e.target.value, 'followup');
                              }}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Hora *</label>
                            <input
                              type="time"
                              required
                              value={fuHora}
                              onChange={(e) => setFuHora(e.target.value)}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Especialidad / servicio</label>
                            <input
                              type="text"
                              value={fuServicio}
                              onChange={(e) => setFuServicio(e.target.value)}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          </div>
                        </div>

                        {loadingFuSlots ? (
                          <div className="text-[11px] text-slate-500">Buscando horarios disponibles...</div>
                        ) : (
                          fuSlotSuggest && (
                            <div className="rounded border border-emerald-200 bg-white p-2 text-[11px] space-y-1.5">
                              <div className="font-medium text-emerald-900">{fuSlotSuggest.recommendation}</div>
                              {fuSlotSuggest.slots.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {fuSlotSuggest.slots.map((slot) => (
                                    <button
                                      key={slot}
                                      type="button"
                                      onClick={() => setFuHora(slot)}
                                      className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                                        fuHora === slot
                                          ? 'border-emerald-600 bg-emerald-600 text-white'
                                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50'
                                      }`}
                                    >
                                      {slot}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                fuSlotSuggest.nearestDays.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {fuSlotSuggest.nearestDays.map((nd) => (
                                      <button
                                        key={nd.fecha}
                                        type="button"
                                        onClick={() => {
                                          setFuFecha(nd.fecha);
                                          if (nd.slots[0]) setFuHora(nd.slots[0]);
                                          void fetchSlotSuggestions(nd.fecha, 'followup');
                                        }}
                                        className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] text-blue-800 hover:bg-blue-100"
                                      >
                                        Usar {nd.label} ({nd.slots[0]})
                                      </button>
                                    ))}
                                  </div>
                                )
                              )}
                            </div>
                          )
                        )}

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Medicina / Receta a enviar</label>
                            <textarea
                              rows={2}
                              value={fuReceta}
                              onChange={(e) => setFuReceta(e.target.value)}
                              placeholder="Ej. Amoxicilina 500mg cada 8h..."
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Indicaciones</label>
                            <textarea
                              rows={2}
                              value={fuIndicaciones}
                              onChange={(e) => setFuIndicaciones(e.target.value)}
                              placeholder="Indicaciones para el paciente..."
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          </div>
                        </div>

                        <div className="flex justify-end gap-2">
                          <button type="button" onClick={() => setFollowUpRecord(null)} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700">
                            Cancelar
                          </button>
                          <button type="submit" disabled={fuSaving} className="rounded bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-60">
                            {fuSaving ? 'Agendando...' : 'Programar cita y enviar a WhatsApp'}
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Adjuntos del registro */}
                    <div className="mt-2 border-t border-slate-100 pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-600">
                          <Icon icon="lucide:paperclip" className="h-3.5 w-3.5 inline" />
                          Adjuntos ({attachments.filter((a) => a.medical_record_id === r.id).length})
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
                          {attachments.filter((a) => a.medical_record_id === r.id).length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {attachments
                                .filter((a) => a.medical_record_id === r.id)
                                .map((att) => (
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
                );
              })}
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
                          onClick={() => (scheduleTreatment?.id === t.id ? setScheduleTreatment(null) : startTreatmentSchedule(t))}
                          className="rounded border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100"
                          title="Programar las próximas sesiones"
                        >
                          <Icon icon="lucide:calendar-plus" className="mr-0.5 inline h-3 w-3" />
                          Agendar sesiones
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
                    {scheduleTreatment?.id === t.id && (
                      <form onSubmit={handleScheduleTreatment} className="mt-2 rounded border border-violet-200 bg-violet-50/50 p-2.5 space-y-2">
                        <div className="text-[11px] font-semibold text-violet-900">Programar sesiones del plan</div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Primera fecha *</label>
                            <input type="date" required value={stFecha} onChange={(e) => setStFecha(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Hora *</label>
                            <input type="time" required value={stHora} onChange={(e) => setStHora(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Frecuencia</label>
                            <select value={stFrecuencia} onChange={(e) => setStFrecuencia(e.target.value as typeof stFrecuencia)} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs">
                              <option value="semanal">Semanal</option>
                              <option value="quincenal">Quincenal</option>
                              <option value="mensual">Mensual</option>
                              <option value="dos_veces_mes">2 veces al mes</option>
                            </select>
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-medium text-slate-700">Sesiones</label>
                            <input type="number" min={1} max={24} value={stSesiones} onChange={(e) => setStSesiones(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                          </div>
                        </div>
                        <p className="text-[10px] text-slate-500">Si una fecha está ocupada, el sistema propone la más cercana con cupo.</p>
                        <div className="flex justify-end gap-2">
                          <button type="button" onClick={() => setScheduleTreatment(null)} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700">Cancelar</button>
                          <button type="submit" disabled={stSaving} className="rounded bg-violet-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-violet-500 disabled:opacity-60">
                            {stSaving ? 'Programando...' : 'Programar sesiones'}
                          </button>
                        </div>
                      </form>
                    )}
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
