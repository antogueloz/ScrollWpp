import { useState, useEffect } from 'react';
import { Icon } from '@iconify/react';
import { api } from '../api/client';
import { ModalDialog } from './ModalDialog';

type OnboardingTipo = 'hotel' | 'medica' | 'reunion';

interface OnboardingWizardProps {
  open: boolean;
  onClose: () => void;
  onCompleted: () => void;
}

const OPTIONS: { value: OnboardingTipo; label: string; desc: string; icon: string; ejemplos: string[] }[] = [
  {
    value: 'hotel',
    label: 'Gestión Hotelera',
    desc: 'Hoteles, hostales, hospedajes, cabañas, apart-hoteles, resorts',
    icon: 'lucide:building-2',
    ejemplos: ['Habitaciones por noche', 'Check-in/Check-out', 'Pago obligatorio', 'Multi-noche'],
  },
  {
    value: 'medica',
    label: 'Gestión Médica',
    desc: 'Consultorios, clínicas, odontología, ópticas, psicología, veterinaria, fisioterapia',
    icon: 'lucide:stethoscope',
    ejemplos: ['Citas médicas 30 min', 'Historial clínico', 'Recetas/indicaciones', 'Planes de tratamiento'],
  },
  {
    value: 'reunion',
    label: 'Manejo de Reuniones / Sesiones',
    desc: 'Psicología, terapias, coaching, salones, spas, reuniones, talleres',
    icon: 'lucide:users',
    ejemplos: ['Sesiones 60 min', 'Agenda flexible', 'Recordatorios', 'Historial de sesiones'],
  },
];

export function OnboardingWizard({ open, onClose, onCompleted }: OnboardingWizardProps) {
  const [step, setStep] = useState<'select' | 'confirm' | 'loading'>('select');
  const [selected, setSelected] = useState<OnboardingTipo | null>(null);
  const [nombreNegocio, setNombreNegocio] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      setStep('select');
      setSelected(null);
      setError('');
    }
  }, [open]);

  async function handleSelect(tipo: OnboardingTipo) {
    setSelected(tipo);
    setStep('confirm');
  }

  async function handleConfirm() {
    if (!selected) return;
    setStep('loading');
    setLoading(true);
    setError('');
    try {
      await api.completeOnboarding(selected, nombreNegocio.trim() || undefined);
      setStep('select');
      onCompleted();
    } catch (err) {
      setError((err as Error).message);
      setStep('confirm');
    } finally {
      setLoading(false);
    }
  }

  return (
    <ModalDialog
      open={open}
      onClose={() => !loading && onClose()}
      title="Configuración inicial de Reservas"
      maxWidthClass="max-w-lg"
    >
      {step === 'select' && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Selecciona el tipo de negocio para configurar automáticamente horarios, reglas y campos necesarios:
          </p>
          <div className="grid grid-cols-1 gap-3">
            {OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelect(opt.value)}
                className="relative p-4 rounded-xl border-2 border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50 transition-all text-left group"
              >
                <div className="flex items-start gap-3">
                  <div className="flex-shrink-0 w-12 h-12 rounded-lg bg-slate-100 flex items-center justify-center group-hover:bg-blue-100 transition-colors">
                    <Icon icon={opt.icon} className="h-6 w-6 text-slate-600 group-hover:text-blue-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-slate-900">{opt.label}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">{opt.desc}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {opt.ejemplos.map((ej, i) => (
                        <span key={i} className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          {ej}
                        </span>
                      ))}
                    </div>
                  </div>
                  <Icon icon="lucide:chevron-right" className="h-5 w-5 text-slate-400 group-hover:text-blue-500 mt-1" />
                </div>
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500 text-center">
            Podrás ajustar toda la configuración después en <strong>Horarios y Reglas</strong>
          </p>
        </div>
      )}

      {step === 'confirm' && selected && (
        <div className="space-y-4">
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                <Icon icon={OPTIONS.find(o => o.value === selected)!.icon} className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <h4 className="font-semibold text-blue-900">{OPTIONS.find(o => o.value === selected)!.label}</h4>
                <p className="text-sm text-blue-700">Se configurará automáticamente con valores recomendados</p>
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nombre de tu negocio (opcional)</label>
            <input
              type="text"
              value={nombreNegocio}
              onChange={(e) => setNombreNegocio(e.target.value)}
              placeholder="Ej. Hotel Los Andes, Clínica Dental Smile..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-slate-500">Se usará en tickets, recordatorios y comunicaciones</p>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <strong>Se configurará automáticamente:</strong>
            <ul className="mt-2 space-y-1 text-xs list-disc list-inside">
              {selected === 'hotel' && (
                <>
                  <li>Horario 08:00-22:00, todos los días</li>
                  <li>Pago/adelanto obligatorio, multi-noche</li>
                  <li>5 habitaciones de ejemplo + 2 promos</li>
                  <li>Check-in 14:00 / Check-out 11:00</li>
                </>
              )}
              {selected === 'medica' && (
                <>
                  <li>Horario 08:00-19:00, Lun-Vie</li>
                  <li>Citas 30 min, historial clínico activo</li>
                  <li>Motivo consulta, diagnóstico, recetas</li>
                  <li>Planes de tratamiento (brackets, etc.)</li>
                </>
              )}
              {selected === 'reunion' && (
                <>
                  <li>Horario 09:00-20:00, Lun-Sáb</li>
                  <li>Sesiones 60 min, auto-confirmación</li>
                  <li>Historial de sesiones activado</li>
                  <li>Recordatorios WhatsApp automáticos</li>
                </>
              )}
            </ul>
          </div>

          {error && <p className="text-sm text-rose-600 text-center">{error}</p>}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => setStep('select')}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Volver
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={loading}
              className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
            >
              {loading ? 'Configurando...' : 'Confirmar y empezar'}
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}