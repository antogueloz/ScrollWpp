import { useEffect, useState, type ChangeEvent } from 'react';
import { Icon } from './AppIcon';
import { api, modeToArmFlags, type TenantSummary } from '../api/client';
import {
  BUSINESS_RUBRO_PRESETS,
  findBusinessRubroPreset,
  type BusinessRubroPreset,
} from '../constants/businessRubros';
import { ModalDialog } from './ModalDialog';

interface OnboardingWizardProps {
  open: boolean;
  tenant: TenantSummary;
  onClose: () => void;
  onCompleted: () => void;
}

type WizardStep = 'select' | 'details' | 'confirm';

export function OnboardingWizard({
  open,
  tenant,
  onClose,
  onCompleted,
}: OnboardingWizardProps) {
  const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
  const needsCategoryStep = armFlags.reservas;
  const assignedPreset = findBusinessRubroPreset(tenant.business_profile?.rubro);

  const [step, setStep] = useState<WizardStep>(needsCategoryStep ? 'select' : 'details');
  const [selected, setSelected] = useState<BusinessRubroPreset | null>(assignedPreset ?? null);

  // Datos básicos / faltantes
  const [nombreNegocio, setNombreNegocio] = useState('');
  const [ruc, setRuc] = useState('');
  const [telefonoDueno, setTelefonoDueno] = useState('');
  const [contactoEmail, setContactoEmail] = useState('');
  const [direccion, setDireccion] = useState('');
  const [rubroVentas, setRubroVentas] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  const [error, setError] = useState('');
  const [logoWarning, setLogoWarning] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const preset = findBusinessRubroPreset(tenant.business_profile?.rubro);
    setStep(needsCategoryStep ? 'select' : 'details');
    setSelected(preset ?? null);
    setNombreNegocio(tenant.name ?? '');
    setRuc(tenant.ruc ?? '');
    setTelefonoDueno(tenant.business_profile?.contacto_telefono || tenant.phone || '');
    setContactoEmail(tenant.business_profile?.contacto_email || '');
    setDireccion(tenant.business_profile?.direccion || '');
    setRubroVentas(tenant.business_profile?.rubro || '');
    setLogoFile(null);
    setLogoPreview(tenant.logo_url ?? null);
    setError('');
    setLogoWarning('');
  }, [open, tenant, needsCategoryStep]);

  useEffect(() => {
    return () => {
      if (logoPreview && logoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(logoPreview);
      }
    };
  }, [logoPreview]);

  function handleSelectCategory(preset: BusinessRubroPreset) {
    setSelected(preset);
    setError('');
    setStep('details');
  }

  function handleLogoSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (logoPreview && logoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(logoPreview);
    }
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
  }

  function handleContinueToConfirm() {
    if (!nombreNegocio.trim()) {
      setError('Ingresa el nombre comercial de tu negocio.');
      return;
    }
    if (ruc.trim() && !/^\d{8,11}$/.test(ruc.trim())) {
      setError('El RUC/DNI debe tener entre 8 y 11 dígitos numéricos.');
      return;
    }
    setError('');
    setStep('confirm');
  }

  async function handleConfirm() {
    if (needsCategoryStep && !selected) {
      setStep('select');
      return;
    }
    setLoading(true);
    setError('');
    setLogoWarning('');
    try {
      await api.completeOnboarding({
        tipo: needsCategoryStep && selected ? selected.tipo : 'ventas',
        medico_subtipo: needsCategoryStep && selected ? selected.medico_subtipo : undefined,
        rubro: needsCategoryStep && selected
          ? selected.rubro
          : (rubroVentas.trim() || undefined),
        nombre_negocio: nombreNegocio.trim() || undefined,
        ruc: ruc.trim() || undefined,
        telefono_dueno: telefonoDueno.trim() || undefined,
        contacto_email: contactoEmail.trim() || undefined,
        direccion: direccion.trim() || undefined,
      });

      if (logoFile) {
        try {
          await api.uploadLogo(logoFile);
        } catch (logoErr) {
          setLogoWarning(
            `Los datos de tu negocio ya se guardaron, pero el logo no pudo subirse (${(logoErr as Error).message}). Puedes subirlo luego desde Perfil y Pagos.`,
          );
          return;
        }
      }
      onCompleted();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const stepsMeta = needsCategoryStep
    ? [
        { id: 'select' as const, num: 1, label: 'Tipo de negocio' },
        { id: 'details' as const, num: 2, label: 'Datos faltantes' },
        { id: 'confirm' as const, num: 3, label: 'Confirmar' },
      ]
    : [
        { id: 'details' as const, num: 1, label: 'Datos del negocio' },
        { id: 'confirm' as const, num: 2, label: 'Confirmar' },
      ];

  const currentStepIndex = stepsMeta.findIndex((s) => s.id === step);
  const missingRuc = !tenant.ruc;
  const missingLogo = !tenant.logo_url;
  const missingOwnerPhone = !(tenant.business_profile?.contacto_telefono || tenant.phone);

  return (
    <ModalDialog
      open={open}
      onClose={() => !loading && onClose()}
      title="Configuración inicial de tu negocio"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        {/* Indicador de pasos */}
        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 px-3 py-2">
          {stepsMeta.map((s, idx) => {
            const active = idx === currentStepIndex;
            const done = idx < currentStepIndex;
            return (
              <div key={s.id} className="flex items-center gap-1.5 text-xs">
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                    active
                      ? 'bg-blue-600 text-white'
                      : done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {done ? <Icon icon="lucide:check" className="h-3 w-3" /> : s.num}
                </span>
                <span
                  className={
                    active
                      ? 'font-semibold text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {s.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Paso 1 (Reservas/Mixto): Elegir categoría */}
        {step === 'select' && needsCategoryStep && (
          <div className="space-y-3">
            <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-900/20 px-3 py-2 text-xs text-blue-800 dark:text-blue-300">
              {assignedPreset
                ? <>El administrador pre-asignó <strong>{assignedPreset.label}</strong>. Puedes confirmarlo o elegir el rubro que mejor se adapte a tu negocio.</>
                : 'Selecciona el rubro de tu negocio para configurar automáticamente horarios, reglas, rol de la IA y campos necesarios.'}
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {BUSINESS_RUBRO_PRESETS.map((opt) => {
                const isPreselected = assignedPreset?.id === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectCategory(opt)}
                    className={`relative p-3.5 rounded-xl border-2 transition-all text-left group ${
                      isPreselected
                        ? 'border-blue-500 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-900/30'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-700/60 flex items-center justify-center group-hover:bg-blue-100 dark:group-hover:bg-blue-900/40 transition-colors">
                        <Icon
                          icon={opt.icon}
                          className="h-5 w-5 text-slate-600 dark:text-slate-300 group-hover:text-blue-600 dark:group-hover:text-blue-400"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="font-semibold text-sm text-slate-900 dark:text-white">{opt.label}</h4>
                          {isPreselected && (
                            <span className="rounded-full bg-blue-100 dark:bg-blue-800/60 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-200">
                              Pre-seleccionado
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{opt.desc}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {opt.ejemplos.map((ej, i) => (
                            <span
                              key={i}
                              className="text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300"
                            >
                              {ej}
                            </span>
                          ))}
                        </div>
                      </div>
                      <Icon
                        icon="lucide:chevron-right"
                        className="h-5 w-5 text-slate-400 dark:text-slate-500 group-hover:text-blue-500 dark:group-hover:text-blue-400 mt-1"
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Paso 2 (o Paso 1 en Ventas): Completar datos faltantes */}
        {step === 'details' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-900/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              Completa la información básica faltante de tu negocio (RUC, logo y teléfono del dueño). Esta ficha quedará sincronizada con el administrador.
            </div>

            {/* Logo */}
            <div>
              <div className="mb-1.5 flex items-center gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Logo o imagen del negocio
                </label>
                {missingLogo && !logoFile && (
                  <span className="rounded bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    Faltante
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                {logoPreview ? (
                  <img
                    src={logoPreview}
                    alt="Vista previa logo"
                    className="h-14 w-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-white object-contain p-1"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-600 text-[10px] text-slate-400">
                    Sin logo
                  </div>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50">
                  <Icon icon="lucide:upload" className="h-3.5 w-3.5" />
                  {logoPreview ? 'Cambiar imagen' : 'Subir PNG / JPG / WEBP'}
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.svg,.webp"
                    onChange={handleLogoSelect}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nombre comercial *
                </label>
                <input
                  type="text"
                  value={nombreNegocio}
                  onChange={(e) => setNombreNegocio(e.target.value)}
                  placeholder="Ej. Hotel Kazua, Clínica Dental Smile..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">RUC</label>
                  {missingRuc && !ruc.trim() && (
                    <span className="rounded bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                      Faltante
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={ruc}
                  onChange={(e) => setRuc(e.target.value)}
                  maxLength={11}
                  placeholder="20123456789"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Teléfono / WhatsApp del dueño
                  </label>
                  {missingOwnerPhone && !telefonoDueno.trim() && (
                    <span className="rounded bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                      Faltante
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={telefonoDueno}
                  onChange={(e) => setTelefonoDueno(e.target.value)}
                  placeholder="51987654321"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>

              {!needsCategoryStep && (
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Rubro o giro comercial (opcional)
                  </label>
                  <input
                    type="text"
                    value={rubroVentas}
                    onChange={(e) => setRubroVentas(e.target.value)}
                    placeholder="Ej. Ferretería, Importadora de repuestos, Tienda de ropa..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Correo de contacto (opcional)
                </label>
                <input
                  type="email"
                  value={contactoEmail}
                  onChange={(e) => setContactoEmail(e.target.value)}
                  placeholder="contacto@empresa.com"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dirección (opcional)
                </label>
                <input
                  type="text"
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                  placeholder="Av. Principal 123"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>
            </div>

            {error && <p className="text-xs text-rose-600 dark:text-rose-400 text-center">{error}</p>}

            <div className="flex gap-2 pt-1">
              {needsCategoryStep && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('select');
                  }}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50"
                >
                  Volver
                </button>
              )}
              <button
                type="button"
                onClick={handleContinueToConfirm}
                className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
              >
                Continuar
              </button>
            </div>
          </div>
        )}

        {/* Paso 3 (o Paso 2 en Ventas): Resumen y confirmación */}
        {step === 'confirm' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/30 p-4">
              <div className="flex items-center gap-3">
                {logoPreview ? (
                  <img src={logoPreview} alt="Logo" className="h-10 w-10 rounded-lg border border-blue-200 bg-white object-contain p-0.5" />
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center">
                    <Icon icon={selected?.icon || 'lucide:store'} className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                  </div>
                )}
                <div>
                  <h4 className="font-semibold text-blue-900 dark:text-blue-300">
                    {nombreNegocio.trim() || tenant.name}
                  </h4>
                  <p className="text-xs text-blue-700 dark:text-blue-400">
                    {needsCategoryStep && selected
                      ? <>Categoría: <strong>{selected.rubro}</strong></>
                      : <>Modo: <strong>ARM Ventas{rubroVentas.trim() ? ` · ${rubroVentas.trim()}` : ''}</strong></>}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs space-y-1 text-slate-700 dark:text-slate-300">
              <div className="font-semibold text-slate-900 dark:text-white mb-1">Información del negocio a guardar:</div>
              <div>RUC: <strong>{ruc.trim() || 'No registrado'}</strong></div>
              <div>Teléfono dueño: <strong>{telefonoDueno.trim() || 'No registrado'}</strong></div>
              <div>Logo: <strong>{logoFile ? logoFile.name : logoPreview ? 'Ya cargado' : 'Sin logo'}</strong></div>
              {contactoEmail.trim() && <div>Correo: <strong>{contactoEmail.trim()}</strong></div>}
              {direccion.trim() && <div>Dirección: <strong>{direccion.trim()}</strong></div>}
            </div>

            {needsCategoryStep && selected && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-3 text-sm text-amber-800 dark:text-amber-300">
                <strong>Se configurará automáticamente:</strong>
                <ul className="mt-2 space-y-1 text-xs list-disc list-inside">
                  {selected.resumen.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                  <li>
                    Rubro y rol IA: <strong>{selected.rubro}</strong>
                  </li>
                </ul>
              </div>
            )}

            {error && <p className="text-sm text-rose-600 dark:text-rose-400 text-center">{error}</p>}
            {logoWarning && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-3 text-xs text-amber-800 dark:text-amber-300 text-center">
                {logoWarning}
              </div>
            )}

            <div className="flex gap-2 pt-2">
              {logoWarning ? (
                <button
                  type="button"
                  onClick={onCompleted}
                  className="flex-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
                >
                  Ir al panel (subir logo después)
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setStep('details')}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 disabled:opacity-60"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirm}
                    disabled={loading}
                    className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                  >
                    {loading ? 'Guardando...' : 'Confirmar y empezar'}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
