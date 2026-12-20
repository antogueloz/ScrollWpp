import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import {
  api,
  setToken,
  modeToArmFlags,
  armFlagsToMode,
  type AiUsageRow,
  type BusinessMode,
  type PublicAiSettings,
  type PublicTenantAiConfig,
  type SavedBackupInfo,
  type SuperAdminReportsResponse,
  type SystemStatusReport,
  type TenantSummary,
} from '../../api/client';
import { ModalDialog } from '../../components/ModalDialog';
import { StatCard } from '../../components/StatCard';
import { StatusBadge } from '../../components/StatusBadge';
import {
  BUSINESS_RUBRO_PRESETS,
  findBusinessRubroPreset,
  isKnownDropdownRubro,
} from '../../constants/businessRubros';
import { useTheme } from '../../context/ThemeContext';

interface TenantFormState {
  id?: string;
  name: string;
  slug: string;
  ruc: string;
  rubro: string;
  email: string;
  emailManuallyEdited: boolean;
  panel_password: string;
  contacto_telefono: string;
  contacto_email: string;
  currency_usd: boolean; // false = S/, true = $
  plan: 'BASE' | 'PREMIUM';
  billing_cycle: 'PRUEBA' | 'MENSUAL' | 'TRIMESTRAL' | 'ANUAL' | 'PERSONALIZADO';
  status: 'ACTIVO' | 'PRUEBA' | 'VENCIDO' | 'SUSPENDIDO';
  valid_from: string;
  valid_until: string;
  igv_enabled: boolean;
  igv_rate: number;
  modo_negocio: BusinessMode;
  reserva_etiqueta: string;
  reserva_servicios: string;
  reserva_duracion: number;
  reserva_inicio: string;
  reserva_fin: string;
  existing_profile?: TenantSummary['business_profile'];
}

interface CredentialsModalState {
  name: string;
  slug: string;
  email: string;
  password: string;
  modo: BusinessMode;
  validUntil: string | null;
  toPhone: string;
  toEmail: string;
  copiedField?: 'message' | 'link' | 'password' | 'user' | null;
}

const OPENROUTER_PRESETS = [
  { tag: 'Auto Free (Recomendado)', primary: 'openrouter/free', fallback: 'google/gemma-4-26b-a4b-it:free' },
  { tag: 'Nemotron Free', primary: 'nvidia/nemotron-3.5-lightning:free', fallback: 'openrouter/free' },
  { tag: 'GPT-4o Mini', primary: 'openai/gpt-4o-mini', fallback: 'openrouter/free' },
];

const CYCLE_DAYS: Record<string, number> = {
  PRUEBA: 7,
  MENSUAL: 30,
  TRIMESTRAL: 90,
  ANUAL: 365,
};

const todayIso = () => new Date().toISOString().slice(0, 10);
const addDaysFrom = (baseIso: string, days: number) => {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(baseIso) ? new Date(`${baseIso}T12:00:00`) : new Date();
  return new Date(base.getTime() + days * 86400000).toISOString().slice(0, 10);
};

function compactHandle(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 32) || 'empresa'
  );
}

function generateSecurePassword(len = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

function makeEmptyForm(): TenantFormState {
  const from = todayIso();
  return {
    name: '',
    slug: '',
    ruc: '',
    rubro: '',
    email: '',
    emailManuallyEdited: false,
    panel_password: generateSecurePassword(10),
    contacto_telefono: '',
    contacto_email: '',
    currency_usd: false,
    plan: 'BASE',
    billing_cycle: 'MENSUAL',
    status: 'ACTIVO',
    valid_from: from,
    valid_until: addDaysFrom(from, 30),
    igv_enabled: false,
    igv_rate: 0.18,
    modo_negocio: 'ventas',
    reserva_etiqueta: 'Cita',
    reserva_servicios: '',
    reserva_duracion: 30,
    reserva_inicio: '09:00',
    reserva_fin: '19:00',
  };
}

function formatModeLabel(mode?: BusinessMode): string {
  if (mode === 'reservas') return 'ARM Reservas';
  if (mode === 'mixto') return 'ARM Ventas + Reservas';
  return 'ARM Ventas';
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback para HTTP/móvil o portapapeles restringido
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function buildDirectLoginUrl(c: Pick<CredentialsModalState, 'slug' | 'email'>): string {
  const userParam = (c.slug || c.email).trim();
  return `${window.location.origin}/panel/login?u=${encodeURIComponent(userParam)}`;
}

function buildWelcomeMessage(c: CredentialsModalState): string {
  const directUrl = buildDirectLoginUrl(c);
  const lines = [
    `*Accesos a ARM Scroll — ${c.name}*`,
    `Servicio: ${formatModeLabel(c.modo)}`,
    c.validUntil ? `Vigencia: hasta ${c.validUntil}` : '',
    '',
    '1) Ingresa con este enlace (tu usuario ya viene cargado):',
    directUrl,
    '',
    '2) Copia y pega tu contraseña:',
    c.password,
    '',
    `Identificador: ${c.slug || c.email}`,
    '',
    'Primeros pasos al ingresar:',
    '• En "Resumen y WhatsApp", escanea el código QR con el celular de tu negocio.',
    '• En "Mi Motor de IA", ingresa tu API Key de Gemini, Claude u OpenAI.',
  ];
  return lines.filter((l, idx) => l !== '' || lines[idx - 1] !== '').join('\n').replace(/\n{3,}/g, '\n\n');
}

function getTrialBadge(cycle: string, validUntil: string | null): { label: string; className: string } | null {
  if (cycle === 'PRUEBA') {
    const daysLeft = validUntil ? Math.ceil((new Date(validUntil).getTime() - Date.now()) / 86400000) : 7;
    return {
      label: `Prueba ${daysLeft > 0 ? `${daysLeft}d` : 'Vencida'}`,
      className: daysLeft > 0 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',
    };
  }
  return null;
}

export function SuperAdminDashboard() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<'empresas' | 'reportes' | 'herramientas'>('empresas');
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [reports, setReports] = useState<SuperAdminReportsResponse | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [sysStatus, setSysStatus] = useState<SystemStatusReport | null>(null);

  // Motor interno OpenRouter (solo para pruebas del Super Admin)
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<PublicAiSettings | null>(null);
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [aiShowKey, setAiShowKey] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState('');
  const [aiTestTone, setAiTestTone] = useState<'idle' | 'ok' | 'error'>('idle');
  const [aiTestVerified, setAiTestVerified] = useState(false);

  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<TenantFormState>(makeEmptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [credentialsModal, setCredentialsModal] = useState<CredentialsModalState | null>(null);
  const [renewTarget, setRenewTarget] = useState<{ tenant: TenantSummary; days: number; until: string } | null>(null);
  const [usageTarget, setUsageTarget] = useState<{ tenantName: string; rows: AiUsageRow[] } | null>(null);
  const [backupMsg, setBackupMsg] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [savedBackups, setSavedBackups] = useState<SavedBackupInfo[]>([]);
  const [showBackupTools, setShowBackupTools] = useState(false);
  const globalRestoreInputRef = useRef<HTMLInputElement>(null);
  const [appVersion, setAppVersion] = useState<string>('1.3.0');
  const [restoreDialog, setRestoreDialog] = useState<
    | { kind: 'upload'; file: File; mode: 'merge' | 'replace' }
    | { kind: 'saved'; filename: string; mode: 'merge' | 'replace' }
    | null
  >(null);
  const [clearDataTarget, setClearDataTarget] = useState<TenantSummary | null>(null);
  const [clearDataBusy, setClearDataBusy] = useState(false);

  // Modal cambio de credenciales Super Admin
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accEmail, setAccEmail] = useState('');
  const [accCurrentPass, setAccCurrentPass] = useState('');
  const [accNewPass, setAccNewPass] = useState('');
  const [accSaving, setAccSaving] = useState(false);
  const [accMsg, setAccMsg] = useState('');
  const [accErr, setAccErr] = useState('');

  // Modal controles IA de prueba y Simulador por tenant
  const [tenantAiControlsOpen, setTenantAiControlsOpen] = useState(false);
  const [tenantAiControlsTarget, setTenantAiControlsTarget] = useState<{ id: string; name: string } | null>(null);
  const [tenantAiConfig, setTenantAiConfig] = useState<PublicTenantAiConfig | null>(null);
  const [tenantAiLoading, setTenantAiLoading] = useState(false);
  const [tenantAiSaving, setTenantAiSaving] = useState(false);
  const [tenantAiMsg, setTenantAiMsg] = useState('');
  const [tenantAiExpiresDays, setTenantAiExpiresDays] = useState('7');

  const loadSavedBackups = useCallback(async () => {
    try {
      const res = await api.listSuperSavedBackups();
      setSavedBackups(res.items ?? []);
    } catch {
      setSavedBackups([]);
    }
  }, []);

  useEffect(() => {
    void loadSavedBackups();
    api
      .getHealth()
      .then((h) => {
        if (h?.version) setAppVersion(h.version);
      })
      .catch(() => {
        /* mantener fallback */
      });
  }, [loadSavedBackups]);

  async function handleCreateGlobalSnapshot() {
    setBackupBusy(true);
    setError('');
    setBackupMsg('');
    try {
      const res = await api.createSuperGlobalBackup();
      setBackupMsg(`Copia global guardada en el servidor: ${res.backup.filename}.`);
      await loadSavedBackups();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleSaveTenantSnapshot(tenantId: string, slug: string) {
    setBackupBusy(true);
    setError('');
    setBackupMsg('');
    try {
      const res = await api.createSuperTenantBackup(tenantId);
      setBackupMsg(`Copia de la empresa ${slug} guardada en el servidor: ${res.backup.filename}.`);
      await loadSavedBackups();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleDownloadSavedBackup(filename: string) {
    setError('');
    try {
      await api.downloadSuperSavedBackup(filename);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDeleteSavedBackup(filename: string) {
    if (!window.confirm('¿Eliminar esta copia de seguridad del servidor?')) return;
    setError('');
    try {
      await api.deleteSuperSavedBackup(filename);
      await loadSavedBackups();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const loadTenants = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [list, status] = await Promise.all([
        api.listTenants(),
        api.getSuperSystemStatus().catch(() => null),
      ]);
      setTenants(list);
      if (status) setSysStatus(status);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.toLowerCase().includes('no autenticado') || msg.toLowerCase().includes('token')) {
        setToken('super', null);
        navigate('/super-admin/login', { replace: true });
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  const loadReports = useCallback(async () => {
    setReportsLoading(true);
    try {
      const data = await api.getSuperAdminReports();
      setReports(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReportsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTenants();
  }, [loadTenants]);

  useEffect(() => {
    if (activeTab === 'reportes' && !reports) {
      loadReports();
    }
  }, [activeTab, reports, loadReports]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        (t.email ?? '').toLowerCase().includes(q) ||
        (t.ruc ?? '').includes(q) ||
        (t.phone ?? '').includes(q) ||
        (t.business_profile?.rubro ?? '').toLowerCase().includes(q),
    );
  }, [tenants, query]);

  const stats = useMemo(() => {
    const activos = tenants.filter((t) => t.status === 'ACTIVO' || t.status === 'PRUEBA').length;
    const waLinked = tenants.filter((t) => t.whatsapp_online || Boolean(t.phone)).length;
    const porVencer = tenants.filter((t) => t.status === 'VENCIDO' || (t.days_left !== null && t.days_left <= 5)).length;
    const enPrueba = tenants.filter((t) => t.status === 'PRUEBA').length;
    return { total: tenants.length, activos, waLinked, porVencer, enPrueba };
  }, [tenants]);

  function openCreate() {
    setForm(makeEmptyForm());
    setFormError('');
    setFormOpen(true);
  }

  function openEdit(t: TenantSummary) {
    const res = t.business_profile?.reservas ?? {};
    const matchedPreset = findBusinessRubroPreset(t.business_profile?.rubro);
    setForm({
      id: t.id,
      name: t.name,
      slug: t.slug,
      ruc: t.ruc ?? '',
      rubro: matchedPreset ? matchedPreset.rubro : (t.business_profile?.rubro ?? ''),
      email: t.email ?? `${compactHandle(t.name)}@scroll.com`,
      emailManuallyEdited: true,
      panel_password: '',
      contacto_telefono: t.business_profile?.contacto_telefono ?? '',
      contacto_email: t.business_profile?.contacto_email ?? '',
      currency_usd: t.currency_symbol === '$',
      plan: t.plan,
      billing_cycle: t.billing_cycle,
      status: t.status,
      valid_from: t.valid_from ?? todayIso(),
      valid_until: t.valid_until ?? '',
      igv_enabled: t.igv_enabled,
      igv_rate: t.igv_rate,
      modo_negocio: t.business_profile?.modo_negocio ?? 'ventas',
      reserva_etiqueta: res.etiqueta || matchedPreset?.etiqueta || 'Cita',
      reserva_servicios: Array.isArray(res.servicios) && res.servicios.length > 0
        ? res.servicios.join(', ')
        : (matchedPreset?.servicios.join(', ') ?? ''),
      reserva_duracion: res.duracion_min ?? matchedPreset?.duracion_min ?? 30,
      reserva_inicio: res.hora_inicio || matchedPreset?.hora_inicio || '09:00',
      reserva_fin: res.hora_fin || matchedPreset?.hora_fin || '19:00',
      existing_profile: t.business_profile,
    });
    setFormError('');
    setFormOpen(true);
  }

  function handleRubroChange(nextRubro: string) {
    const preset = findBusinessRubroPreset(nextRubro);
    setForm((prev) => {
      if (!preset) return { ...prev, rubro: nextRubro };
      return {
        ...prev,
        rubro: preset.rubro,
        reserva_etiqueta: preset.etiqueta,
        reserva_duracion: preset.duracion_min,
        reserva_inicio: preset.hora_inicio,
        reserva_fin: preset.hora_fin,
        reserva_servicios: preset.servicios.join(', '),
      };
    });
  }

  function handleNameChange(name: string) {
    setForm((prev) => {
      if (prev.id || prev.emailManuallyEdited) {
        return { ...prev, name };
      }
      const autoEmail = name.trim() ? `${compactHandle(name)}@scroll.com` : '';
      return { ...prev, name, email: autoEmail };
    });
  }

  function handleCycleChange(cycle: TenantFormState['billing_cycle']) {
    setForm((prev) => {
      const days = CYCLE_DAYS[cycle];
      const nextUntil = days ? addDaysFrom(prev.valid_from || todayIso(), days) : prev.valid_until;
      const nextStatus = cycle === 'PRUEBA' ? 'PRUEBA' : prev.status === 'PRUEBA' ? 'ACTIVO' : prev.status;
      return { ...prev, billing_cycle: cycle, valid_until: nextUntil, status: nextStatus };
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const armFlags = modeToArmFlags(form.modo_negocio);
      const serviciosArr = form.reserva_servicios
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const nextProfile: Record<string, unknown> = {
        ...(form.existing_profile ?? {}),
        rubro: armFlags.reservas ? (form.rubro.trim() || undefined) : (form.id ? form.existing_profile?.rubro : undefined),
        modo_negocio: form.modo_negocio,
        contacto_telefono: form.contacto_telefono.trim() || undefined,
        contacto_email: form.contacto_email.trim() || undefined,
        onboarding_completed: form.id ? Boolean(form.existing_profile?.onboarding_completed) : false,
      };

      if (armFlags.reservas) {
        const preset = findBusinessRubroPreset(form.rubro);
        const existingPreset = findBusinessRubroPreset(form.existing_profile?.rubro);
        const shouldApplyPreset = Boolean(preset) && (!form.id || existingPreset?.id !== preset?.id);
        const prevRes = form.existing_profile?.reservas ?? {};
        nextProfile.reservas = {
          ...prevRes,
          ...(shouldApplyPreset && preset
            ? {
                tipo_reserva: preset.tipo_reserva,
                captura_historial_clinico: preset.captura_historial_clinico,
                requiere_pago: preset.requiere_pago,
                pide_personas: preset.pide_personas,
                auto_confirmar: preset.auto_confirmar,
                dias: preset.dias,
                ...(preset.tipo === 'hotel'
                  ? {
                      hora_checkin: prevRes.hora_checkin ?? '14:00',
                      hora_checkout: prevRes.hora_checkout ?? '11:00',
                      habitaciones_unidades: prevRes.habitaciones_unidades?.length
                        ? prevRes.habitaciones_unidades
                        : ['Hab. 101', 'Hab. 102', 'Hab. 201', 'Hab. 202', 'Suite 301'],
                    }
                  : {}),
                ...(preset.tipo === 'barber'
                  ? {
                      capacidad: prevRes.capacidad ?? 2,
                      servicios_catalogo: prevRes.servicios_catalogo?.length
                        ? prevRes.servicios_catalogo
                        : [
                            { nombre: 'Corte Fade / Degradado', categoria: 'Cortes', precio: 35, duracion_min: 40, descripcion: 'Degradado moderno con navaja y acabado profesional', activo: true },
                            { nombre: 'Corte Clásico / Tijera', categoria: 'Cortes', precio: 30, duracion_min: 30, descripcion: 'Corte clásico con lavado y peinado', activo: true },
                            { nombre: 'Tratamiento y Perfilado de Barba', categoria: 'Barba', precio: 25, duracion_min: 30, descripcion: 'Perfilado con navaja, toalla caliente e hidratación', activo: true },
                            { nombre: 'Manicure Tradicional / Gel', categoria: 'Manicure & Pedicure', precio: 40, duracion_min: 45, descripcion: 'Limpieza, cutícula, esmaltado o acabado gel', activo: true },
                            { nombre: 'Limpieza Facial Profunda', categoria: 'Estética Facial', precio: 80, duracion_min: 60, descripcion: 'Exfoliación, extracción suave, mascarilla e hidratación', activo: true },
                          ],
                      promociones: prevRes.promociones?.length
                        ? prevRes.promociones
                        : [
                            { nombre: 'Combo Corte + Barba VIP', descripcion: 'Corte degradado o clásico + perfilado de barba con toalla caliente', precio: 55, tipo_habitacion: 'Corte Fade / Degradado', servicios_incluidos: ['Corte Fade / Degradado', 'Tratamiento y Perfilado de Barba', 'Toalla caliente'], vigencia: 'Todos los días', activo: true },
                          ],
                    }
                  : {}),
                ...(preset.tipo === 'restaurante'
                  ? {
                      capacidad: prevRes.capacidad ?? 8,
                      platillos_menu: prevRes.platillos_menu?.length
                        ? prevRes.platillos_menu
                        : [
                            { nombre: 'Ceviche Clásico', categoria: 'Entradas', precio: 34, descripcion: 'Pesca del día marinada en limón, camote glaseado, choclo y cancha', activo: true },
                            { nombre: 'Causa Limeña de Pollo', categoria: 'Entradas', precio: 22, descripcion: 'Papa amarilla prensada con ají amarillo, palta y pollo deshilachado', activo: true },
                            { nombre: 'Lomo Saltado Clásico', categoria: 'Platos de Fondo', precio: 42, descripcion: 'Lomo fino salteado al wok con cebolla, tomate, papas fritas y arroz', activo: true },
                            { nombre: 'Arroz con Mariscos', categoria: 'Platos de Fondo', precio: 45, descripcion: 'Arroz meloso con mixtura de mariscos y salsa criolla', activo: true },
                            { nombre: 'Chicha Morada (Jarra 1L)', categoria: 'Bebidas', precio: 18, descripcion: 'Maíz morado natural con piña, canela y limón', activo: true },
                            { nombre: 'Suspiro a la Limeña', categoria: 'Postres', precio: 16, descripcion: 'Manjar blanco artesanal coronado con merengue al oporto', activo: true },
                          ],
                      adicionales_menu: prevRes.adicionales_menu?.length
                        ? prevRes.adicionales_menu
                        : [
                            { nombre: 'Porción de papas fritas', categoria: 'Guarnición', precio: 10, activo: true },
                            { nombre: 'Porción de arroz blanco', categoria: 'Guarnición', precio: 6, activo: true },
                            { nombre: 'Extra palta / aguacate', categoria: 'Porción Extra', precio: 8, activo: true },
                            { nombre: 'Crema huancaína / ají de la casa', categoria: 'Salsa / Crema', precio: 5, activo: true },
                            { nombre: 'Gaseosa personal 500ml', categoria: 'Bebida', precio: 6, activo: true },
                          ],
                      promociones: prevRes.promociones?.length
                        ? prevRes.promociones
                        : [
                            { nombre: 'Menú Ejecutivo del Día', descripcion: 'Entrada + plato de fondo + refresco natural', precio: 28, tipo_habitacion: 'Lomo Saltado Clásico', servicios_incluidos: ['Entrada del día', 'Plato de fondo', 'Refresco'], vigencia: 'Lun-Vie 12:00 a 16:00', personas: 1, activo: true },
                          ],
                    }
                  : {}),
              }
            : {}),
          etiqueta: form.reserva_etiqueta.trim() || preset?.etiqueta || 'Cita',
          servicios: serviciosArr,
          duracion_min: Number(form.reserva_duracion) || preset?.duracion_min || 30,
          hora_inicio: form.reserva_inicio || preset?.hora_inicio || '09:00',
          hora_fin: form.reserva_fin || preset?.hora_fin || '19:00',
          dias: (shouldApplyPreset && preset ? preset.dias : prevRes.dias) ?? [1, 2, 3, 4, 5, 6],
          capacidad: (shouldApplyPreset && preset?.tipo === 'barber' ? 2 : shouldApplyPreset && preset?.tipo === 'restaurante' ? 8 : prevRes.capacidad) ?? 1,
          zona_horaria: prevRes.zona_horaria ?? 'America/Lima',
        };
      }

      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        ruc: form.ruc.trim() || null,
        email: form.email.trim() || undefined,
        currency_usd: form.currency_usd,
        plan: form.plan,
        billing_cycle: form.billing_cycle,
        status: form.status,
        valid_from: form.valid_from || null,
        valid_until: form.valid_until || null,
        igv_enabled: form.igv_enabled,
        igv_rate: form.igv_rate,
        business_profile: nextProfile,
      };
      if (form.slug.trim()) payload.slug = form.slug.trim();
      if (form.panel_password.trim()) payload.panel_password = form.panel_password.trim();

      if (form.id) {
        await api.updateTenant(form.id, payload);
        setFormOpen(false);
      } else {
        const res = await api.createTenant(payload);
        if (form.contacto_telefono.trim() || form.contacto_email.trim()) {
          try {
            await api.sendTenantCredentials(res.tenant.id, {
              via: ['whatsapp', 'email'],
              password: res.panelPassword,
              origin: window.location.origin,
            });
          } catch (e) {
            console.warn('No se pudieron enviar credenciales automáticamente:', e);
          }
        }
        setFormOpen(false);
        setCredentialsModal({
          name: res.tenant.name,
          slug: res.tenant.slug,
          email: res.tenant.email || `${compactHandle(res.tenant.name)}@scroll.com`,
          password: res.panelPassword,
          modo: res.tenant.business_profile?.modo_negocio ?? 'ventas',
          validUntil: res.tenant.valid_until,
          toPhone: form.contacto_telefono.trim(),
          toEmail: form.contacto_email.trim(),
          copiedField: null,
        });
      }
      await loadTenants();
      if (reports) loadReports();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleArmFlag(t: TenantSummary, key: 'ventas' | 'reservas', checked: boolean) {
    const current = modeToArmFlags(t.business_profile?.modo_negocio);
    const next = { ...current, [key]: checked };
    if (!next.ventas && !next.reservas) return;
    const nextMode = armFlagsToMode(next);
    try {
      await api.updateTenant(t.id, {
        business_profile: { ...(t.business_profile ?? {}), modo_negocio: nextMode },
      });
      await loadTenants();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggleStatus(t: TenantSummary) {
    try {
      if (t.status === 'SUSPENDIDO') await api.activateTenant(t.id);
      else await api.suspendTenant(t.id);
      await loadTenants();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleResetAndShareCredentials(t: TenantSummary) {
    try {
      const { password } = await api.resetTenantPassword(t.id);
      const contactPhone = t.business_profile?.contacto_telefono?.trim();
      const contactEmail = t.business_profile?.contacto_email?.trim();
      if (contactPhone || contactEmail) {
        try {
          await api.sendTenantCredentials(t.id, {
            via: ['whatsapp', 'email'],
            password,
            origin: window.location.origin,
          });
        } catch (e) {
          console.warn('No se pudieron enviar credenciales automáticamente:', e);
        }
      }
      setCredentialsModal({
        name: t.name,
        slug: t.slug,
        email: t.email || `${compactHandle(t.name)}@scroll.com`,
        password,
        modo: t.business_profile?.modo_negocio ?? 'ventas',
        validUntil: t.valid_until,
        toPhone: contactPhone || '',
        toEmail: contactEmail || '',
        copiedField: null,
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleRenew(e: FormEvent) {
    e.preventDefault();
    if (!renewTarget) return;
    try {
      await api.renewTenant(
        renewTarget.tenant.id,
        renewTarget.until ? { until: renewTarget.until } : { days: renewTarget.days, fromToday: false },
      );
      setRenewTarget(null);
      await loadTenants();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDelete(t: TenantSummary) {
    if (!window.confirm(`Eliminar permanentemente "${t.name}" y todos sus datos?`)) return;
    await api.deleteTenant(t.id);
    await loadTenants();
    if (reports) loadReports();
  }

  async function openUsage(id: string, tenantName: string) {
    const rows = await api.getTenantUsage(id);
    setUsageTarget({ tenantName, rows });
  }

  function resetAiVerification() {
    setAiTestVerified(false);
    if (aiTestTone !== 'idle') {
      setAiTestTone('idle');
      setAiTestMsg('');
    }
  }

  async function openAiTestModal() {
    setAiModalOpen(true);
    setAiTestMsg('');
    setAiTestTone('idle');
    setAiTestVerified(false);
    try {
      const cfg = await api.getAiSettings();
      setAiSettings(cfg);
      setOpenRouterKey('');
    } catch (err) {
      setAiTestTone('error');
      setAiTestMsg((err as Error).message);
    }
  }

  async function handleSaveOpenRouter(andTest: boolean) {
    if (!aiSettings) return;
    setAiSaving(true);
    setAiTestMsg('');
    setAiTestTone('idle');
    setAiTestVerified(false);
    try {
      const updated = await api.saveAiSettings({
        activeProvider: 'openrouter',
        maxTurnsPerDay: aiSettings.maxTurnsPerDay,
        providers: {
          openrouter: {
            modelPrimary: aiSettings.providers.openrouter.modelPrimary,
            modelFallback: aiSettings.providers.openrouter.modelFallback,
            ...(openRouterKey.trim() ? { apiKey: openRouterKey.trim() } : {}),
          },
        },
      });
      setAiSettings(updated);
      setOpenRouterKey('');
      const s = await api.getSuperSystemStatus().catch(() => null);
      if (s) setSysStatus(s);
      if (andTest) {
        const res = await api.testAiConnection('openrouter');
        if (res.ok) {
          setAiTestTone('ok');
          setAiTestVerified(true);
          setAiTestMsg(`OpenRouter conectado (${res.model}) en ${res.latencyMs}ms: "${res.reply}"`);
        } else {
          setAiTestTone('error');
          setAiTestVerified(false);
          setAiTestMsg(`Error en OpenRouter: ${res.error}`);
        }
      } else {
        setAiTestTone('ok');
        setAiTestMsg('Configuración de OpenRouter para pruebas guardada.');
      }
    } catch (err) {
      setAiTestTone('error');
      setAiTestVerified(false);
      setAiTestMsg((err as Error).message);
    } finally {
      setAiSaving(false);
    }
  }

  async function openAccountModal() {
    setAccMsg('');
    setAccErr('');
    setAccCurrentPass('');
    setAccNewPass('');
    setAccountModalOpen(true);
    try {
      const info = await api.getSuperAccount();
      setAccEmail(info.email || '');
    } catch {
      /* ignorar */
    }
  }

  async function handleSaveAccount(e: FormEvent) {
    e.preventDefault();
    setAccSaving(true);
    setAccMsg('');
    setAccErr('');
    try {
      const res = await api.updateSuperAccount({
        current_password: accCurrentPass,
        new_email: accEmail.trim(),
        new_password: accNewPass,
      });
      setAccCurrentPass('');
      setAccNewPass('');
      setAccMsg(`Credenciales actualizadas para ${res.email}.`);
    } catch (err) {
      setAccErr((err as Error).message);
    } finally {
      setAccSaving(false);
    }
  }

  async function openTenantAiControls(tenant: TenantSummary) {
    setTenantAiControlsTarget({ id: tenant.id, name: tenant.name });
    setTenantAiMsg('');
    setTenantAiLoading(true);
    try {
      const cfg = await api.getTenantAiSettings(tenant.id);
      setTenantAiConfig(cfg);
      setTenantAiExpiresDays('7');
    } catch (err) {
      setTenantAiMsg((err as Error).message);
    } finally {
      setTenantAiLoading(false);
    }
    setTenantAiControlsOpen(true);
  }

  async function handleSaveTenantAiTest() {
    if (!tenantAiControlsTarget) return;
    setTenantAiSaving(true);
    setTenantAiMsg('');
    try {
      const res = await api.setTenantAiTest(tenantAiControlsTarget.id, true, parseInt(tenantAiExpiresDays) || 7);
      if (res.ok) {
        setTenantAiMsg(`IA de prueba habilitada por ${tenantAiExpiresDays} día(s).`);
        if (tenantAiConfig) setTenantAiConfig({ ...tenantAiConfig, ai_test_enabled: true, ai_test_expires_at: res.expiresAt });
      }
    } catch (err) {
      setTenantAiMsg((err as Error).message);
    } finally {
      setTenantAiSaving(false);
    }
  }

  async function handleDisableTenantAiTest() {
    if (!tenantAiControlsTarget) return;
    setTenantAiSaving(true);
    setTenantAiMsg('');
    try {
      const res = await api.setTenantAiTest(tenantAiControlsTarget.id, false);
      if (res.ok) {
        setTenantAiMsg('IA de prueba deshabilitada. La empresa debe usar sus propias APIs.');
        if (tenantAiConfig) setTenantAiConfig({ ...tenantAiConfig, ai_test_enabled: false, ai_test_expires_at: null });
      }
    } catch (err) {
      setTenantAiMsg((err as Error).message);
    } finally {
      setTenantAiSaving(false);
    }
  }

  async function handleToggleTenantSimulator() {
    if (!tenantAiControlsTarget || !tenantAiConfig) return;
    setTenantAiSaving(true);
    setTenantAiMsg('');
    try {
      const res = await api.setTenantSimulator(tenantAiControlsTarget.id, !tenantAiConfig.simulator_enabled);
      if (res.ok) {
        const newState = !tenantAiConfig.simulator_enabled;
        setTenantAiMsg(`Simulador ${newState ? 'habilitado' : 'deshabilitado'}.`);
        setTenantAiConfig({ ...tenantAiConfig, simulator_enabled: newState });
      }
    } catch (err) {
      setTenantAiMsg((err as Error).message);
    } finally {
      setTenantAiSaving(false);
    }
  }

  async function handleDownloadGlobalBackup() {
    setBackupBusy(true);
    setError('');
    setBackupMsg('');
    try {
      await api.downloadSuperPlatformBackup();
      setBackupMsg('Backup global completo (.db) descargado correctamente.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  }

  function handleRestoreGlobalBackup(file: File | null) {
    if (!file) return;
    setRestoreDialog({ kind: 'upload', file, mode: 'merge' });
  }

  function handleRestoreSavedGlobalBackup(filename: string) {
    setRestoreDialog({ kind: 'saved', filename, mode: 'merge' });
  }

  async function executeGlobalRestore() {
    if (!restoreDialog) return;
    setBackupBusy(true);
    setError('');
    setBackupMsg('');
    try {
      const res =
        restoreDialog.kind === 'upload'
          ? await api.restoreSuperPlatformBackup(restoreDialog.file, restoreDialog.mode)
          : await api.restoreSuperSavedBackup(restoreDialog.filename, restoreDialog.mode);
      setBackupMsg(res.message || 'Respaldo global procesado correctamente.');
      setRestoreDialog(null);
      await Promise.all([loadTenants(), loadSavedBackups()]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  }

  async function executeClearTenantData() {
    if (!clearDataTarget) return;
    setClearDataBusy(true);
    setError('');
    setBackupMsg('');
    try {
      const res = await api.clearTenantData(clearDataTarget.id);
      setBackupMsg(res.message || `Datos operativos de "${clearDataTarget.name}" vaciados correctamente.`);
      setClearDataTarget(null);
      await Promise.all([loadTenants(), loadSavedBackups()]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setClearDataBusy(false);
    }
  }

  const armFlagsForm = modeToArmFlags(form.modo_negocio);

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {/* Dropdown Herramientas del Sistema */}
      <div className="relative" onMouseEnter={() => setShowBackupTools(true)} onMouseLeave={() => setShowBackupTools(false)}>
        <button
          type="button"
          onClick={() => setShowBackupTools((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
        >
          <Icon icon="lucide:settings" className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          Herramientas
        </button>
        {showBackupTools && (
          <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-30 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg py-1 min-w-[200px]">
            <button
              type="button"
              disabled={backupBusy}
              onClick={handleDownloadGlobalBackup}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 disabled:opacity-60"
            >
              <Icon icon="lucide:database-backup" className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Backup Global (.db)
            </button>
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => {
                setShowBackupTools(false);
                globalRestoreInputRef.current?.click();
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 disabled:opacity-60"
            >
              <Icon icon="lucide:upload" className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              Restaurar Backup (.zip / .db)
            </button>
            <hr className="my-1 border-slate-200 dark:border-slate-700" />
            <button
              type="button"
              onClick={openAiTestModal}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50"
            >
              <Icon icon="lucide:flask-conical" className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
              OpenRouter (Testeo)
            </button>
          </div>
        )}
      </div>

      <a
        href="/panel/login"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
      >
        <Icon icon="lucide:external-link" className="h-3.5 w-3.5" />
        Panel Empresa
      </a>
      <button
        type="button"
        onClick={openAccountModal}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
      >
        <Icon icon="lucide:key-round" className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
        Mi Clave
      </button>
      <button
        type="button"
        onClick={logout}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
      >
        <Icon icon="lucide:log-out" className="h-3.5 w-3.5" />
        Salir
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
        title={theme === 'light' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
      >
        <Icon icon={theme === 'light' ? 'lucide:moon' : 'lucide:sun'} className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
        {theme === 'light' ? 'Oscuro' : 'Claro'}
      </button>
    </div>
  );

  function logout() {
    setToken('super', null);
    navigate('/super-admin/login', { replace: true });
  }

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-slate-50 dark:bg-slate-950 transition-colors duration-200">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex-shrink-0 h-10 w-10 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden border border-slate-200 dark:border-slate-700 flex items-center justify-center">
              <img src="/logo-scroll.jpeg" alt="ARM Scroll Logo" className="h-full w-full object-cover" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-semibold text-slate-900 dark:text-white">Super Admin — ARM Scroll</h1>
                <span className="inline-flex items-center rounded-full border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 text-[10px] font-semibold font-mono text-emerald-700 dark:text-emerald-300">
                  v{appVersion}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Empresas, licencias, credenciales y reportes de uso</p>
            </div>
          </div>
          {headerActions}
        </div>

        {/* Pestañas principales - ahora 3 tabs */}
        <div className="mx-auto flex max-w-7xl gap-2 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar whitespace-nowrap">
          <button
            type="button"
            onClick={() => setActiveTab('empresas')}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition ${
              activeTab === 'empresas'
                ? 'border-emerald-600 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
            }`}
          >
            <Icon icon="lucide:building-2" className="h-4 w-4" />
            Empresas
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reportes')}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition ${
              activeTab === 'reportes'
                ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
            }`}
          >
            <Icon icon="lucide:bar-chart-3" className="h-4 w-4" />
            Reportes
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('herramientas')}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition ${
              activeTab === 'herramientas'
                ? 'border-amber-600 text-amber-600 dark:border-amber-400 dark:text-amber-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
            }`}
          >
            <Icon icon="lucide:wrench" className="h-4 w-4" />
            Herramientas
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <input
          ref={globalRestoreInputRef}
          type="file"
          accept=".zip,.db,.sqlite,.sqlite3,application/zip,application/x-zip-compressed,application/octet-stream"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = '';
            void handleRestoreGlobalBackup(f);
          }}
        />
        {error && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 px-4 py-3 text-xs text-rose-800 dark:text-rose-300">{error}</div>
        )}
        {backupMsg && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/30 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300">{backupMsg}</div>
        )}

        {/* ===== TAB: EMPRESAS ===== */}
        {activeTab === 'empresas' && (
          <>
            {/* Stats mejorados con badge de prueba */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label="Empresas registradas" value={stats.total} icon="lucide:building-2" />
              <StatCard label="WhatsApp vinculados" value={stats.waLinked} icon="lucide:qr-code" tone="emerald" />
              <StatCard label="En prueba (7 días)" value={stats.enPrueba} icon="lucide:clock" tone="emerald" />
              <StatCard label="Por vencer/vencidas" value={stats.porVencer} icon="lucide:alert-circle" tone="rose" />
              <StatCard
                label="OpenRouter (Testeo)"
                value={sysStatus?.ai.configured ? 'Configurado' : 'Sin clave'}
                icon="lucide:flask-conical"
                tone={sysStatus?.ai.configured ? 'sky' : 'slate'}
              />
            </div>

            {/* Search + Create */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 sm:gap-3">
              <div className="relative flex-1 sm:max-w-sm">
                <Icon icon="lucide:search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  type="search"
                  placeholder="Buscar por nombre, rubro, usuario, RUC o teléfono..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 py-2 pr-3 pl-10 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 outline-none focus:border-emerald-500 dark:focus:border-emerald-400"
                />
              </div>
              <button
                type="button"
                onClick={openCreate}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-emerald-500 dark:hover:bg-emerald-500"
              >
                <Icon icon="lucide:plus" className="h-4 w-4" />
                Nueva Empresa
              </button>
            </div>

            {loading ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Cargando empresas y sincronizando estados de WhatsApp...
              </div>
            ) : filtered.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No se encontraron empresas.
              </div>
            ) : (
              <>
                {/* Vista móvil y tablet en tarjetas */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                  {filtered.map((t) => {
                    const flags = modeToArmFlags(t.business_profile?.modo_negocio);
                    const trialBadge = getTrialBadge(t.billing_cycle, t.valid_until);
                    return (
                      <div key={t.id} className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-xs dark:shadow-slate-900/50">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">{t.name}</div>
                              {trialBadge && (
                                <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${trialBadge.className}`}>
                                  {trialBadge.label}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">{t.business_profile?.rubro || 'Sin rubro definido'}</div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Usuario: {t.email || '—'}</div>
                          </div>
                          <StatusBadge value={t.status} />
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={flags.ventas}
                              onChange={(e) => toggleArmFlag(t, 'ventas', e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 dark:text-blue-400"
                            />
                            ARM Ventas
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={flags.reservas}
                              onChange={(e) => toggleArmFlag(t, 'reservas', e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-violet-600 dark:text-violet-400"
                            />
                            ARM Reservas
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-700 pt-2 text-xs">
                          <div className="text-slate-600 dark:text-slate-400">
                            {t.phone ? (
                              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                                <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                                +{t.phone}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">Pendiente QR</span>
                            )}
                          </div>
                          <div className="text-slate-600 dark:text-slate-400">
                            {t.plan} · {t.valid_until || 'Sin límite'}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => handleResetAndShareCredentials(t)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                          >
                            <Icon icon="lucide:key-round" className="h-3.5 w-3.5" />
                            Accesos
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenewTarget({ tenant: t, days: 30, until: '' })}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                          >
                            <Icon icon="lucide:calendar-plus" className="h-3.5 w-3.5" />
                            Renovar
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(t)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                          >
                            <Icon icon="lucide:pencil" className="h-3.5 w-3.5" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleStatus(t)}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 dark:border-amber-800/60 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/30"
                          >
                            <Icon icon={t.status === 'SUSPENDIDO' ? 'lucide:play-circle' : 'lucide:pause-circle'} className="h-3.5 w-3.5" />
                            {t.status === 'SUSPENDIDO' ? 'Activar' : 'Suspender'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setClearDataTarget(t)}
                            className="inline-flex items-center gap-1 rounded-md border border-orange-200 dark:border-orange-800/60 px-2.5 py-1 text-xs font-medium text-orange-700 dark:text-orange-300 hover:bg-orange-50 dark:hover:bg-orange-900/30"
                          >
                            <Icon icon="lucide:eraser" className="h-3.5 w-3.5" />
                            Vaciar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(t)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-800/60 px-2.5 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30"
                          >
                            <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                            Eliminar
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Vista escritorio en tabla limpia */}
                <div className="hidden overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs dark:shadow-slate-900/50 lg:block">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Empresa / Actividad</th>
                          <th className="px-4 py-3">Tipo de ARM</th>
                          <th className="px-4 py-3">WhatsApp (QR)</th>
                          <th className="px-4 py-3">Licencia y Periodo</th>
                          <th className="px-4 py-3">Estado</th>
                          <th className="px-4 py-3 text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                        {filtered.map((t) => {
                          const flags = modeToArmFlags(t.business_profile?.modo_negocio);
                          const trialBadge = getTrialBadge(t.billing_cycle, t.valid_until);
                          return (
                            <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <div className="font-medium text-slate-900 dark:text-white">{t.name}</div>
                                  {trialBadge && (
                                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${trialBadge.className}`}>
                                      {trialBadge.label}
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {t.business_profile?.rubro || 'Sin actividad definida'}
                                  {t.ruc ? ` · RUC ${t.ruc}` : ''}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Usuario: {t.email || '—'}</div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-col gap-1 text-xs">
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300">
                                    <input
                                      type="checkbox"
                                      checked={flags.ventas}
                                      onChange={(e) => toggleArmFlag(t, 'ventas', e.target.checked)}
                                      className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 dark:text-blue-400"
                                    />
                                    ARM Ventas
                                  </label>
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300">
                                    <input
                                      type="checkbox"
                                      checked={flags.reservas}
                                      onChange={(e) => toggleArmFlag(t, 'reservas', e.target.checked)}
                                      className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-violet-600 dark:text-violet-400"
                                    />
                                    ARM Reservas
                                  </label>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-xs">
                                {t.phone ? (
                                  <div>
                                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                                      <span
                                        className={`h-2 w-2 rounded-full ${t.whatsapp_online ? 'bg-emerald-500' : 'bg-amber-400'}`}
                                      />
                                      +{t.phone}
                                    </span>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {t.whatsapp_online ? 'Sesión activa' : 'Vinculado'}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                                    <Icon icon="lucide:qr-code" className="h-3 w-3" />
                                    Pendiente escanear QR
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-xs">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <StatusBadge value={t.plan} />
                                  <span className="font-medium text-slate-700 dark:text-slate-300">{t.billing_cycle}</span>
                                </div>
                                <div className="mt-1 text-slate-600 dark:text-slate-400">
                                  {t.valid_until ? `Hasta ${t.valid_until}` : 'Sin vencimiento'}
                                  {t.days_left !== null && (
                                    <span className={`ml-1 ${t.days_left <= 5 ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500'}`}>
                                      ({t.days_left}d)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <StatusBadge value={t.status} />
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    title="Descargar backup de esta empresa (.zip)"
                                    onClick={() =>
                                      api.downloadSuperTenantBackup(t.id, t.slug).catch((err) => setError((err as Error).message))
                                    }
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-sky-50 dark:hover:bg-sky-900/30 hover:text-sky-700 dark:hover:text-sky-400"
                                  >
                                    <Icon icon="lucide:hard-drive-download" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Guardar copia de esta empresa en el servidor"
                                    disabled={backupBusy}
                                    onClick={() => handleSaveTenantSnapshot(t.id, t.slug)}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 hover:text-emerald-700 dark:hover:text-emerald-400 disabled:opacity-50"
                                  >
                                    <Icon icon="lucide:database-backup" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Generar nueva clave y enviar credenciales"
                                    onClick={() => handleResetAndShareCredentials(t)}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-700 dark:hover:text-blue-400"
                                  >
                                    <Icon icon="lucide:key-round" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Renovar periodo"
                                    onClick={() => setRenewTarget({ tenant: t, days: 30, until: '' })}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 hover:text-emerald-700 dark:hover:text-emerald-400"
                                  >
                                    <Icon icon="lucide:calendar-plus" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Configurar IA de prueba (OpenRouter) y Simulador"
                                    onClick={() => openTenantAiControls(t)}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-violet-50 dark:hover:bg-violet-900/30 hover:text-violet-700 dark:hover:text-violet-400"
                                  >
                                    <Icon icon="lucide:cpu" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Editar empresa"
                                    onClick={() => openEdit(t)}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/50"
                                  >
                                    <Icon icon="lucide:pencil" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title={t.status === 'SUSPENDIDO' ? 'Activar' : 'Suspender'}
                                    onClick={() => toggleStatus(t)}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-amber-50 dark:hover:bg-amber-900/30 hover:text-amber-700 dark:hover:text-amber-400"
                                  >
                                    <Icon icon={t.status === 'SUSPENDIDO' ? 'lucide:play-circle' : 'lucide:pause-circle'} className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Vaciar datos operativos de la empresa (crea backup previo)"
                                    onClick={() => setClearDataTarget(t)}
                                    className="rounded-lg p-1.5 text-slate-600 dark:text-slate-400 hover:bg-orange-50 dark:hover:bg-orange-900/30 hover:text-orange-700 dark:hover:text-orange-400"
                                  >
                                    <Icon icon="lucide:eraser" className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Eliminar"
                                    onClick={() => handleDelete(t)}
                                    className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-900/30 hover:text-rose-600 dark:hover:text-rose-400"
                                  >
                                    <Icon icon="lucide:trash-2" className="h-4 w-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {/* ===== TAB: REPORTES ===== */}
        {activeTab === 'reportes' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">Uso de herramientas y consumo por empresa</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Seguimiento de WhatsApp, motores de IA configurados por cada cliente, proformas, reservas y cartera.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadReports}
                  disabled={reportsLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 disabled:opacity-60"
                >
                  <Icon icon="lucide:refresh-cw" className={`h-3.5 w-3.5 ${reportsLoading ? 'animate-spin' : ''}`} />
                  Actualizar reporte
                </button>
                <button
                  type="button"
                  disabled={!reports}
                  onClick={() => {
                    if (!reports) return;
                    const esc = (v: unknown) => {
                      const s = String(v ?? '').replace(/\r?\n/g, ' ');
                      return /[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                    };
                    const lines = [
                      ['Empresa', 'Rubro', 'Modo', 'WhatsApp', 'Estado WA', 'IAs Configuradas', 'Catalogo', 'Chats', 'Mensajes', 'Proformas', 'Total Proformas', 'Reservas', 'Reservas Activas', 'Cartera', 'Tokens IA 30d'].join(','),
                      ...reports.companies.map((c) =>
                        [
                          c.name,
                          c.rubro || '',
                          formatModeLabel(c.modo_negocio),
                          c.whatsapp.phone || '',
                          c.whatsapp.online ? 'Activo' : c.whatsapp.phone ? 'Vinculado' : 'Sin vincular',
                          `${c.ai.configuredCount}/3`,
                          c.usage.catalogItems,
                          c.usage.conversations,
                          c.usage.messagesIn + c.usage.messagesOut,
                          c.usage.proformasCount,
                          c.usage.proformasTotal.toFixed(2),
                          c.usage.reservationsCount,
                          c.usage.reservationsActive,
                          c.usage.customersCount,
                          c.ai.totalTokens30d,
                        ]
                          .map(esc)
                          .join(','),
                      ),
                    ];
                    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `reporte-global-armscroll-${new Date().toISOString().slice(0, 10)}.csv`;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 5000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>
              </div>
            </div>

            {reportsLoading && !reports ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Calculando métricas de uso...
              </div>
            ) : reports ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCard label="WhatsApp activos" value={`${reports.totals.whatsappConnected}/${reports.totals.totalTenants}`} icon="lucide:smartphone" tone="emerald" />
                  <StatCard label="Conversaciones" value={reports.totals.totalConversations} icon="lucide:messages-square" />
                  <StatCard label="Proformas emitidas" value={reports.totals.totalProformas} icon="lucide:file-text" tone="sky" />
                  <StatCard label="Reservas agendadas" value={reports.totals.totalReservations} icon="lucide:calendar-clock" />
                  <StatCard label="Clientes en cartera" value={reports.totals.totalCustomers} icon="lucide:users" />
                  <StatCard
                    label="Tokens IA (30d)"
                    value={reports.totals.aiTokens30d.toLocaleString('es-PE')}
                    icon="lucide:cpu"
                    tone={reports.totals.tenantsAiExhausted > 0 ? 'rose' : 'slate'}
                  />
                </div>

                {/* Vista móvil y tablet en tarjetas */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                  {reports.companies.map((c) => (
                    <div key={c.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-xs space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">{c.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {c.rubro || 'Sin rubro'} · {formatModeLabel(c.modo_negocio)}
                          </div>
                        </div>
                        {c.whatsapp.phone ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                            <span className={`h-1.5 w-1.5 rounded-full ${c.whatsapp.online ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                            +{c.whatsapp.phone}
                          </span>
                        ) : (
                          <span className="shrink-0 text-[10px] text-slate-400">Sin WA</span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-900/50 p-2">
                          <div className="text-[10px] text-slate-500">Chats</div>
                          <div className="font-semibold text-slate-900 dark:text-white">{c.usage.conversations}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-900/50 p-2">
                          <div className="text-[10px] text-slate-500">Proformas</div>
                          <div className="font-semibold text-slate-900 dark:text-white">{c.usage.proformasCount}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-900/50 p-2">
                          <div className="text-[10px] text-slate-500">Reservas</div>
                          <div className="font-semibold text-slate-900 dark:text-white">{c.usage.reservationsCount}</div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-700 pt-2">
                        <span className="text-slate-500 dark:text-slate-400">
                          Cartera: <strong className="text-slate-800 dark:text-slate-200">{c.usage.customersCount}</strong> · Catálogo: <strong className="text-slate-800 dark:text-slate-200">{c.usage.catalogItems}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => openUsage(c.id, c.name)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30"
                        >
                          {c.ai.totalTokens30d.toLocaleString('es-PE')} tok.
                          <Icon icon="lucide:activity" className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Vista escritorio en tabla */}
                <div className="hidden overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs dark:shadow-slate-900/50 lg:block">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Empresa / Servicio</th>
                          <th className="px-4 py-3">WhatsApp</th>
                          <th className="px-4 py-3">IAs de la Empresa</th>
                          <th className="px-4 py-3 text-right">Catálogo</th>
                          <th className="px-4 py-3 text-right">Chats / Msgs</th>
                          <th className="px-4 py-3 text-right">Proformas</th>
                          <th className="px-4 py-3 text-right">Reservas</th>
                          <th className="px-4 py-3 text-right">Cartera</th>
                          <th className="px-4 py-3 text-right">IA (30d)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                        {reports.companies.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {c.rubro || 'Sin rubro'} · {formatModeLabel(c.modo_negocio)}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {c.whatsapp.phone ? (
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                                  <span className={`h-2 w-2 rounded-full ${c.whatsapp.online ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                                  +{c.whatsapp.phone}
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">Sin vincular</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="font-medium text-slate-700 dark:text-slate-300">{c.ai.configuredCount}/3</span>
                                {c.ai.activeProviders.map((p) => {
                                  const exhausted = c.ai.exhaustedProviders.includes(p);
                                  return (
                                    <span
                                      key={p}
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                        exhausted
                                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
                                          : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                      }`}
                                    >
                                      {p === 'anthropic' ? 'Claude' : p === 'gemini' ? 'Gemini' : p === 'openrouter' ? 'OpenRouter' : 'OpenAI'}
                                    </span>
                                  );
                                })}
                                {c.ai.allExhausted && (
                                  <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                    Sin tokens
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">{c.usage.catalogItems}</td>
                            <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">
                              {c.usage.conversations} / {c.usage.messagesIn + c.usage.messagesOut}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">
                              {c.usage.proformasCount}
                              {c.usage.proformasTotal > 0 && (
                                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                  S/ {c.usage.proformasTotal.toFixed(0)}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">
                              {c.usage.reservationsCount}
                              {c.usage.reservationsActive > 0 && (
                                <div className="text-[10px] text-emerald-600 dark:text-emerald-400">{c.usage.reservationsActive} activas</div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">{c.usage.customersCount}</td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openUsage(c.id, c.name)}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30"
                              >
                                {c.ai.totalTokens30d.toLocaleString('es-PE')}
                                <Icon icon="lucide:activity" className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* ===== TAB: HERRAMIENTAS ===== */}
        {activeTab === 'herramientas' && (
          <div className="space-y-6">
            {/* Backups Guardados */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-xs dark:shadow-slate-900/50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Icon icon="lucide:database-backup" className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    Copias de Seguridad Guardadas
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Backups completos de la plataforma (global) o de empresas individuales, guardados en el servidor y disponibles para descargar o restaurar.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={handleCreateGlobalSnapshot}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Icon icon="lucide:save" className="h-3.5 w-3.5" />
                  {backupBusy ? 'Procesando...' : 'Crear backup global completo'}
                </button>
              </div>
              {savedBackups.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                  Aún no hay copias guardadas en el servidor. Crea una copia global o guarda la copia de una empresa específica.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/50 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Archivo</th>
                        <th className="px-3 py-2">Tipo</th>
                        <th className="px-3 py-2">Fecha</th>
                        <th className="px-3 py-2">Tamaño</th>
                        <th className="px-3 py-2 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                      {savedBackups.map((b) => (
                        <tr key={b.filename} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-300">{b.filename}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                b.kind === 'GLOBAL'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                  : 'bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400'
                              }`}
                            >
                              {b.kind === 'GLOBAL' ? 'Global' : `Empresa${b.slug ? `: ${b.slug}` : ''}`}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{new Date(b.createdAt).toLocaleString()}</td>
                          <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{(b.sizeBytes / 1024).toFixed(0)} KB</td>
                          <td className="px-3 py-2 text-right">
                            {b.kind === 'GLOBAL' && (
                              <button
                                type="button"
                                disabled={backupBusy}
                                onClick={() => handleRestoreSavedGlobalBackup(b.filename)}
                                className="mr-2 inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 disabled:opacity-50"
                              >
                                <Icon icon="lucide:rotate-ccw" className="h-3.5 w-3.5" />
                                Restaurar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDownloadSavedBackup(b.filename)}
                              className="mr-2 inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
                            >
                              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                              Descargar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSavedBackup(b.filename)}
                              className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300"
                            >
                              <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                              Eliminar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Acciones de Backup Directas */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-xs dark:shadow-slate-900/50 space-y-3">
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Icon icon="lucide:hard-drive-download" className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Acciones Rápidas de Backup
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Descargar la base SQLite o restaurar un backup global completo (<code className="rounded bg-slate-100 dark:bg-slate-700 px-1">.zip</code> o <code className="rounded bg-slate-100 dark:bg-slate-700 px-1">.db</code>).
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={handleDownloadGlobalBackup}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 disabled:opacity-60"
                >
                  <Icon icon="lucide:download" className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  <span>Descargar Backup Global (.db)</span>
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => globalRestoreInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 disabled:opacity-60"
                >
                  <Icon icon="lucide:upload" className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                  <span>Restaurar Backup Global (.zip / .db)</span>
                </button>
              </div>
            </section>

            {/* IA de Pruebas (OpenRouter) */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-xs dark:shadow-slate-900/50 space-y-3">
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Icon icon="lucide:flask-conical" className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                Motor IA Interno (OpenRouter) - Solo Pruebas
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Configura la API Key de OpenRouter para pruebas del sistema. Cada empresa usa sus propias APIs (Claude, Gemini, OpenAI) desde su panel.</p>
              <button
                type="button"
                onClick={openAiTestModal}
                className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500"
              >
                <Icon icon="lucide:flask-conical" className="h-4 w-4" />
                Abrir Configuración OpenRouter
              </button>
            </section>

            {/* Info del Sistema */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-xs dark:shadow-slate-900/50">
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-3">
                <Icon icon="lucide:info" className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                Información del Sistema
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Entorno</div>
                  <div className="mt-1 text-slate-900 dark:text-white font-mono">{import.meta.env.MODE}</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Versión App</div>
                  <div className="mt-1 text-slate-900 dark:text-white font-mono">v{appVersion}</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Total Empresas</div>
                  <div className="mt-1 text-slate-900 dark:text-white font-semibold">{stats.total}</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
                  <div className="font-medium text-slate-700 dark:text-slate-300">OpenRouter</div>
                  <div className="mt-1 text-slate-900 dark:text-white font-mono">
                    {sysStatus?.ai.configured ? 'Configurado' : 'Sin clave'}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* ===== MODALES ===== */}

      {/* Modal Crear / Editar Empresa */}
      <ModalDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={form.id ? `Editar empresa — ${form.name}` : 'Registrar nueva empresa'}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {formError && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{formError}</div>
          )}

          {/* 1. Datos del negocio */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">1. Datos del negocio</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Nombre comercial *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="Ej. Rudy Store o Clínica Dental Sonrisa"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 outline-none focus:border-emerald-500 dark:focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">RUC (opcional)</label>
                <input
                  value={form.ruc}
                  onChange={(e) => setForm({ ...form, ruc: e.target.value })}
                  placeholder="20123456789"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Moneda</label>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.currency_usd}
                      onChange={(e) => setForm({ ...form, currency_usd: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-600 dark:text-emerald-400"
                    />
                    <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      {form.currency_usd ? 'Dólares ($)' : 'Soles (S/)'}
                    </span>
                  </label>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
              <Icon icon="lucide:qr-code" className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                El número de WhatsApp operativo del negocio se cargará automáticamente cuando la empresa escanee su código QR en su panel.
              </span>
            </div>
          </div>

          {/* 2. Tipo de ARM */}
          <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">2. Tipo de ARM (servicios contratados)</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                  armFlagsForm.ventas ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/30' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={armFlagsForm.ventas}
                  onChange={(e) => {
                    const next = { ...armFlagsForm, ventas: e.target.checked };
                    if (!next.ventas && !next.reservas) return;
                    setForm({ ...form, modo_negocio: armFlagsToMode(next) });
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-600 dark:text-emerald-400"
                />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">ARM Ventas</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Catálogo, cuentas y cierre comercial con proformas PDF.</p>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                  armFlagsForm.reservas ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-900/30' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={armFlagsForm.reservas}
                  onChange={(e) => {
                    const next = { ...armFlagsForm, reservas: e.target.checked };
                    if (!next.ventas && !next.reservas) return;
                    setForm({ ...form, modo_negocio: armFlagsToMode(next) });
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-violet-600 dark:text-violet-400"
                />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">ARM Reservas</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Citas, fecha más libre, cartera de clientes y notificaciones.</p>
                </div>
              </label>
            </div>

            {armFlagsForm.reservas && (
              <div className="space-y-3 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/50 dark:bg-violet-900/20 p-3.5">
                <div className="text-xs font-semibold text-violet-900 dark:text-violet-300">Configuración inicial para Reservas / Citas</div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Actividad / Rubro del negocio (opcional)</label>
                  <select
                    value={form.rubro}
                    onChange={(e) => handleRubroChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white outline-none focus:border-violet-500 dark:focus:border-violet-400"
                  >
                    <option value="">-- Lo define el cliente al ingresar (opcional) --</option>
                    {form.rubro && !isKnownDropdownRubro(form.rubro) && (
                      <option value={form.rubro}>{form.rubro} (actual)</option>
                    )}
                    {BUSINESS_RUBRO_PRESETS.map((p) => (
                      <option key={p.id} value={p.rubro}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Opcional: puedes pre-asignarlo ahora o dejarlo vacío para que el cliente elija su categoría al ingresar por primera vez.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Qué reserva el cliente</label>
                    <input
                      value={form.reserva_etiqueta}
                      onChange={(e) => setForm({ ...form, reserva_etiqueta: e.target.value })}
                      placeholder="Cita odontológica, Cita médica, Mesa..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Duración (min)</label>
                    <input
                      type="number"
                      min={10}
                      max={240}
                      value={form.reserva_duracion}
                      onChange={(e) => setForm({ ...form, reserva_duracion: Number(e.target.value) || 30 })}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Abre</label>
                      <input
                        type="time"
                        value={form.reserva_inicio}
                        onChange={(e) => setForm({ ...form, reserva_inicio: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Cierra</label>
                      <input
                        type="time"
                        value={form.reserva_fin}
                        onChange={(e) => setForm({ ...form, reserva_fin: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                      />
                    </div>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Servicios iniciales (separados por coma)
                  </label>
                  <input
                    value={form.reserva_servicios}
                    onChange={(e) => setForm({ ...form, reserva_servicios: e.target.value })}
                    placeholder="Ej. Consulta general, Limpieza dental, Ortodoncia"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 3. Licencia y periodo */}
          <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">3. Licencia y periodo comprado</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Plan</label>
                <select
                  value={form.plan}
                  onChange={(e) => setForm({ ...form, plan: e.target.value as 'BASE' | 'PREMIUM' })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  <option value="BASE">BASE</option>
                  <option value="PREMIUM">PREMIUM</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Periodo</label>
                <select
                  value={form.billing_cycle}
                  onChange={(e) => handleCycleChange(e.target.value as TenantFormState['billing_cycle'])}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  <option value="PRUEBA">PRUEBA (7 días)</option>
                  <option value="MENSUAL">MENSUAL (30 días)</option>
                  <option value="TRIMESTRAL">TRIMESTRAL (90 días)</option>
                  <option value="ANUAL">ANUAL (365 días)</option>
                  <option value="PERSONALIZADO">PERSONALIZADO</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Estado</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as TenantFormState['status'] })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  <option value="ACTIVO">ACTIVO</option>
                  <option value="PRUEBA">PRUEBA</option>
                  <option value="SUSPENDIDO">SUSPENDIDO</option>
                  <option value="VENCIDO">VENCIDO</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Vence el</label>
                <input
                  type="date"
                  value={form.valid_until}
                  onChange={(e) => setForm({ ...form, valid_until: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
            </div>
            {/* Mostrar info de prueba si aplica */}
            {form.billing_cycle === 'PRUEBA' && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <Icon icon="lucide:info" className="h-3.5 w-3.5 inline-block mr-1" />
                <strong>Periodo de prueba:</strong> 7 días gratis. La empresa tendrá acceso completo. Al vencer, pasar a plan MENSUAL o superior.
              </div>
            )}
          </div>

          {/* 4. Credenciales y envío al dueño */}
          <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              4. Credenciales de acceso y contacto del dueño
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Usuario de acceso al panel</label>
                <input
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value, emailManuallyEdited: true })}
                  placeholder="rudystore@scroll.com"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {form.id ? 'Nueva contraseña (opcional)' : 'Contraseña segura generada'}
                </label>
                <div className="flex gap-1.5">
                  <input
                    value={form.panel_password}
                    onChange={(e) => setForm({ ...form, panel_password: e.target.value })}
                    placeholder={form.id ? 'Dejar vacío para mantener' : 'Contraseña'}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, panel_password: generateSecurePassword(10) })}
                    title="Generar otra contraseña segura"
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
                    Generar
                  </button>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">WhatsApp del dueño (para enviar accesos)</label>
                <input
                  value={form.contacto_telefono}
                  onChange={(e) => setForm({ ...form, contacto_telefono: e.target.value })}
                  placeholder="51987654321"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Correo del dueño (Gmail / Hotmail)</label>
                <input
                  type="email"
                  value={form.contacto_email}
                  onChange={(e) => setForm({ ...form, contacto_email: e.target.value })}
                  placeholder="dueno@gmail.com o dueno@hotmail.com"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-700 pt-4">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {saving ? 'Guardando...' : form.id ? 'Guardar cambios' : 'Crear empresa y generar accesos'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Modal de entrega de credenciales */}
      <ModalDialog
        open={Boolean(credentialsModal)}
        onClose={() => setCredentialsModal(null)}
        title={`Credenciales listas — ${credentialsModal?.name ?? ''}`}
        maxWidthClass="max-w-xl"
      >
        {credentialsModal && (() => {
          const directUrl = buildDirectLoginUrl(credentialsModal);
          const welcomeMsg = buildWelcomeMessage(credentialsModal);
          const phoneDigits = credentialsModal.toPhone.replace(/[^\d]/g, '');
          const waHref = phoneDigits
            ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(welcomeMsg)}`
            : `https://wa.me/?text=${encodeURIComponent(welcomeMsg)}`;
          const handleCopy = async (field: 'message' | 'link' | 'password' | 'user', value: string) => {
            await copyTextToClipboard(value);
            setCredentialsModal({ ...credentialsModal, copiedField: field });
            window.setTimeout(() => {
              setCredentialsModal((prev) => (prev && prev.copiedField === field ? { ...prev, copiedField: null } : prev));
            }, 2200);
          };
          return (
            <div className="space-y-4">
              {/* Enlace directo con usuario ya cargado */}
              <div className="rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-3">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                  <Icon icon="lucide:link-2" className="h-3.5 w-3.5" />
                  Enlace directo (usuario ya cargado, sin abrir Gmail)
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="flex-1 select-all break-all rounded-lg border border-blue-200/80 dark:border-blue-800/50 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                    {directUrl}
                  </code>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopy('link', directUrl)}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500"
                    >
                      <Icon icon={credentialsModal.copiedField === 'link' ? 'lucide:check' : 'lucide:copy'} className="h-3.5 w-3.5" />
                      {credentialsModal.copiedField === 'link' ? 'Copiado' : 'Copiar enlace'}
                    </button>
                    <a
                      href={directUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-slate-700"
                    >
                      <Icon icon="lucide:external-link" className="h-3.5 w-3.5" />
                      Abrir
                    </a>
                  </div>
                </div>
              </div>

              {/* Contraseña e Identificador con copiado en 1 clic */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Contraseña segura</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('password', credentialsModal.password)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                    >
                      <Icon icon={credentialsModal.copiedField === 'password' ? 'lucide:check' : 'lucide:copy'} className="h-3 w-3" />
                      {credentialsModal.copiedField === 'password' ? 'Copiada' : 'Copiar clave'}
                    </button>
                  </div>
                  <div className="mt-1 select-all font-mono text-sm font-semibold text-slate-900 dark:text-white">{credentialsModal.password}</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Identificador / Usuario</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('user', credentialsModal.slug || credentialsModal.email)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                    >
                      <Icon icon={credentialsModal.copiedField === 'user' ? 'lucide:check' : 'lucide:copy'} className="h-3 w-3" />
                      {credentialsModal.copiedField === 'user' ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                  <div className="mt-1 select-all font-mono text-sm font-semibold text-slate-900 dark:text-white">{credentialsModal.slug || credentialsModal.email}</div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">WhatsApp destino (opcional)</label>
                <input
                  value={credentialsModal.toPhone}
                  onChange={(e) => setCredentialsModal({ ...credentialsModal, toPhone: e.target.value })}
                  placeholder="51987654321"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Mensaje listo para WhatsApp (sin correo @ para no abrir Gmail)</label>
                <textarea
                  readOnly
                  rows={8}
                  value={welcomeMsg}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 font-mono text-[11px] text-slate-800 dark:text-slate-200"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <a
                  href={waHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                  Enviar por WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() => handleCopy('message', welcomeMsg)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Icon icon={credentialsModal.copiedField === 'message' ? 'lucide:check' : 'lucide:copy'} className="h-3.5 w-3.5" />
                  {credentialsModal.copiedField === 'message' ? 'Mensaje copiado' : 'Copiar mensaje'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy('password', credentialsModal.password)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Icon icon={credentialsModal.copiedField === 'password' ? 'lucide:check' : 'lucide:key-round'} className="h-3.5 w-3.5" />
                  {credentialsModal.copiedField === 'password' ? 'Contraseña copiada' : 'Copiar solo contraseña'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 dark:border-slate-700/70 pt-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Opcional por correo:</span>
                <a
                  href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(credentialsModal.toEmail)}&su=${encodeURIComponent(`Accesos a ARM Scroll — ${credentialsModal.name}`)}&body=${encodeURIComponent(welcomeMsg)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-rose-600 dark:hover:text-rose-400"
                >
                  Gmail
                </a>
                <span>·</span>
                <a
                  href={`https://outlook.live.com/mail/0/deeplink/compose?to=${encodeURIComponent(credentialsModal.toEmail)}&subject=${encodeURIComponent(`Accesos a ARM Scroll — ${credentialsModal.name}`)}&body=${encodeURIComponent(welcomeMsg)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-blue-600 dark:hover:text-blue-400"
                >
                  Outlook
                </a>
              </div>
            </div>
          );
        })()}
      </ModalDialog>

      {/* Modal Renovar licencia */}
      <ModalDialog open={Boolean(renewTarget)} onClose={() => setRenewTarget(null)} title={`Renovar periodo — ${renewTarget?.tenant.name ?? ''}`}>
        {renewTarget && (
          <form onSubmit={handleRenew} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {[30, 90, 365].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setRenewTarget({ ...renewTarget, days: d, until: '' })}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    !renewTarget.until && renewTarget.days === d
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  +{d} días
                </button>
              ))}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">O definir fecha exacta</label>
              <input
                type="date"
                value={renewTarget.until}
                onChange={(e) => setRenewTarget({ ...renewTarget, until: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenewTarget(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                Cancelar
              </button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500">
                Confirmar renovación
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Modal Consumo IA diario */}
      <ModalDialog open={Boolean(usageTarget)} onClose={() => setUsageTarget(null)} title={`Consumo diario de IA — ${usageTarget?.tenantName ?? ''}`}>
        {usageTarget && (
          <div className="max-h-80 overflow-y-auto">
            {usageTarget.rows.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">Sin consumo registrado todavía.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2">Día</th>
                    <th className="py-2">Proveedor / Modelo</th>
                    <th className="py-2 text-right">Consultas</th>
                    <th className="py-2 text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {usageTarget.rows.map((r, i) => (
                    <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-1.5 text-slate-600 dark:text-slate-400">{r.day}</td>
                      <td className="py-1.5 font-mono text-[11px] text-slate-800 dark:text-slate-200">{r.model}</td>
                      <td className="py-1.5 text-right">{r.requests}</td>
                      <td className="py-1.5 text-right">{(r.prompt_tokens + r.completion_tokens).toLocaleString('es-PE')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </ModalDialog>

      {/* Modal OpenRouter Interno (Solo Testeo del Super Admin) */}
      <ModalDialog
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        title="OpenRouter — Motor Interno de Pruebas"
        maxWidthClass="max-w-lg"
      >
        {!aiSettings ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">Cargando...</div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-900/30 px-3 py-2 text-xs text-violet-900 dark:text-violet-300">
              Este motor es únicamente para pruebas internas del sistema. Cada empresa configura sus propias APIs oficiales (Claude, Gemini y OpenAI) desde su panel.
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                API Key de OpenRouter {aiSettings.providers.openrouter.hasApiKey ? `(actual: ${aiSettings.providers.openrouter.maskedKey})` : ''}
              </label>
              <div className="relative">
                <input
                  type={aiShowKey ? 'text' : 'password'}
                  value={openRouterKey}
                  onChange={(e) => {
                    setOpenRouterKey(e.target.value);
                    resetAiVerification();
                  }}
                  placeholder={aiSettings.providers.openrouter.hasApiKey ? 'Dejar vacío para conservar la actual' : 'sk-or-v1-...'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 py-1.5 pr-9 pl-3 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
                <button
                  type="button"
                  onClick={() => setAiShowKey((v) => !v)}
                  className="absolute top-2 right-2.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                >
                  <Icon icon={aiShowKey ? 'lucide:eye-off' : 'lucide:eye'} className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Modelo principal</label>
                <input
                  value={aiSettings.providers.openrouter.modelPrimary}
                  onChange={(e) => {
                    setAiSettings({
                      ...aiSettings,
                      providers: {
                        ...aiSettings.providers,
                        openrouter: { ...aiSettings.providers.openrouter, modelPrimary: e.target.value },
                      },
                    });
                    resetAiVerification();
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Modelo de respaldo</label>
                <input
                  value={aiSettings.providers.openrouter.modelFallback}
                  onChange={(e) => {
                    setAiSettings({
                      ...aiSettings,
                      providers: {
                        ...aiSettings.providers,
                        openrouter: { ...aiSettings.providers.openrouter, modelFallback: e.target.value },
                      },
                    });
                    resetAiVerification();
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {OPENROUTER_PRESETS.map((p) => (
                <button
                  key={p.tag}
                  type="button"
                  onClick={() => {
                    setAiSettings({
                      ...aiSettings,
                      providers: {
                        ...aiSettings.providers,
                        openrouter: { ...aiSettings.providers.openrouter, modelPrimary: p.primary, modelFallback: p.fallback },
                      },
                    });
                    resetAiVerification();
                  }}
                  className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] text-slate-700 dark:text-slate-300 hover:border-violet-400 hover:bg-violet-50 dark:hover:bg-violet-900/30"
                >
                  {p.tag}
                </button>
              ))}
            </div>

            {aiTestMsg && (
              <div
                className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium ${
                  aiTestTone === 'ok'
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300'
                    : aiTestTone === 'error'
                      ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                }`}
              >
                {aiTestTone === 'ok' && <Icon icon="lucide:check-circle-2" className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
                {aiTestTone === 'error' && <Icon icon="lucide:alert-circle" className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />}
                <span>{aiTestMsg}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-700 pt-3">
              <button
                type="button"
                onClick={() => handleSaveOpenRouter(false)}
                disabled={aiSaving}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                Guardar
              </button>
              {aiTestVerified && !aiSaving ? (
                <button
                  type="button"
                  onClick={() => setAiModalOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Icon icon="lucide:check" className="h-3.5 w-3.5" />
                  Conectado · Listo
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSaveOpenRouter(true)}
                  disabled={aiSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-60"
                >
                  {aiSaving && <Icon icon="lucide:loader-2" className="h-3.5 w-3.5 animate-spin" />}
                  {aiSaving ? 'Probando...' : 'Guardar y Probar'}
                </button>
              )}
            </div>
          </div>
        )}
      </ModalDialog>

      <ModalDialog open={accountModalOpen} onClose={() => setAccountModalOpen(false)} title="Cambiar credenciales de Super Admin" maxWidthClass="max-w-md">
        <form onSubmit={handleSaveAccount} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Correo de administrador</label>
            <input
              type="email"
              required
              value={accEmail}
              onChange={(e) => setAccEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Contraseña actual</label>
            <input
              type="password"
              required
              value={accCurrentPass}
              onChange={(e) => setAccCurrentPass(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Nueva contraseña (mín. 8 caracteres)</label>
            <input
              type="password"
              required
              minLength={8}
              value={accNewPass}
              onChange={(e) => setAccNewPass(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400"
            />
          </div>
          {accErr && <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{accErr}</div>}
          {accMsg && <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">{accMsg}</div>}
          <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-700 pt-3">
            <button
              type="button"
              onClick={() => setAccountModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              Cerrar
            </button>
            <button
              type="submit"
              disabled={accSaving}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {accSaving ? 'Guardando...' : 'Actualizar clave'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Modal Controles IA de prueba y Simulador por Tenant */}
      <ModalDialog
        open={tenantAiControlsOpen}
        onClose={() => setTenantAiControlsOpen(false)}
        title={tenantAiControlsTarget ? `Controles IA y Simulador — ${tenantAiControlsTarget.name}` : 'Controles IA y Simulador'}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          {tenantAiLoading ? (
            <div className="flex items-center justify-center py-8">
              <Icon icon="lucide:loader-2" className="h-6 w-6 animate-spin text-emerald-600 dark:text-emerald-400" />
              <span className="ml-2 text-sm text-slate-600 dark:text-slate-400">Cargando configuración...</span>
            </div>
          ) : tenantAiConfig ? (
            <>
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-900/30 p-3.5 text-xs text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-300">
                  <Icon icon="lucide:info" className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Controla el acceso a la IA de prueba (OpenRouter) y el Simulador de mensajes.
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">
                  <strong>IA de prueba:</strong> Permite usar la API de OpenRouter configurada globalmente. Útil para demos o trial de 1-7 días.
                  <br />
                  <strong>Simulador:</strong> Permite probar el bot desde el panel sin WhatsApp real.
                </p>
              </div>

              {/* Estado actual */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">IA de prueba (OpenRouter)</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${tenantAiConfig.ai_test_enabled ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300'}`}>
                      {tenantAiConfig.ai_test_enabled ? 'HABILITADA' : 'DESHABILITADA'}
                    </span>
                  </div>
                  {tenantAiConfig.ai_test_enabled && tenantAiConfig.ai_test_expires_at && (
                    <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                      Expira: <span className="font-mono">{new Date(tenantAiConfig.ai_test_expires_at).toLocaleString('es-PE')}</span>
                    </div>
                  )}
                  {!tenantAiConfig.ai_test_enabled && (
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">La empresa debe usar sus propias APIs (Gemini, Claude, OpenAI).</div>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Simulador de mensajes</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${tenantAiConfig.simulator_enabled ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300'}`}>
                      {tenantAiConfig.simulator_enabled ? 'HABILITADO' : 'DESHABILITADO'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {tenantAiConfig.simulator_enabled ? 'La empresa puede probar el bot desde "Conversaciones y Simulador".' : 'El simulador está oculto en el panel de la empresa.'}
                  </div>
                </div>
              </div>

              {/* Acciones IA de prueba */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4">
                <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Control de IA de prueba (OpenRouter)</h4>
                {tenantAiConfig.ai_test_enabled ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Extender por:</label>
                      <select
                        value={tenantAiExpiresDays}
                        onChange={(e) => setTenantAiExpiresDays(e.target.value)}
                        className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="1">1 día</option>
                        <option value="3">3 días</option>
                        <option value="7">7 días</option>
                        <option value="14">14 días</option>
                        <option value="30">30 días</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={tenantAiSaving}
                      onClick={handleSaveTenantAiTest}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
                      Extender acceso
                    </button>
                    <button
                      type="button"
                      disabled={tenantAiSaving}
                      onClick={handleDisableTenantAiTest}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-60"
                    >
                      <Icon icon="lucide:x-circle" className="h-3.5 w-3.5" />
                      Deshabilitar IA de prueba
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Duración inicial:</label>
                      <select
                        value={tenantAiExpiresDays}
                        onChange={(e) => setTenantAiExpiresDays(e.target.value)}
                        className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="1">1 día</option>
                        <option value="3">3 días</option>
                        <option value="7">7 días</option>
                        <option value="14">14 días</option>
                        <option value="30">30 días</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={tenantAiSaving}
                      onClick={handleSaveTenantAiTest}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      <Icon icon="lucide:play-circle" className="h-3.5 w-3.5" />
                      Habilitar IA de prueba
                    </button>
                  </div>
                )}
              </div>

              {/* Acciones Simulador */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4">
                <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Control de Simulador de mensajes</h4>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={tenantAiSaving}
                    onClick={handleToggleTenantSimulator}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${tenantAiConfig.simulator_enabled
                      ? 'border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50'
                      : 'border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'} disabled:opacity-60`}
                  >
                    <Icon icon={tenantAiConfig.simulator_enabled ? 'lucide:eye-off' : 'lucide:eye'} className="h-3.5 w-3.5" />
                    {tenantAiConfig.simulator_enabled ? 'Deshabilitar Simulador' : 'Habilitar Simulador'}
                  </button>
                </div>
              </div>

              {tenantAiMsg && (
                <div className={`rounded-lg px-3 py-2 text-xs ${tenantAiMsg.includes('Error') || tenantAiMsg.includes('error') ? 'border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300' : 'border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300'}`}>
                  {tenantAiMsg}
                </div>
              )}

              <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setTenantAiControlsOpen(false)}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                >
                  Cerrar
                </button>
              </div>
            </>
          ) : (
            <div className="text-center py-8 text-slate-500 dark:text-slate-400">No se pudo cargar la configuración.</div>
          )}
        </div>
      </ModalDialog>
      {/* Modal Restauración Segura de Backup Global */}
      <ModalDialog
        open={Boolean(restoreDialog)}
        onClose={() => !backupBusy && setRestoreDialog(null)}
        title="Restauración segura de respaldo global"
        maxWidthClass="max-w-lg"
      >
        {restoreDialog && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3">
              <div className="text-slate-500 dark:text-slate-400">Archivo seleccionado</div>
              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white break-all">
                {restoreDialog.kind === 'upload' ? restoreDialog.file.name : restoreDialog.filename}
              </div>
            </div>

            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-900/20 p-3 text-emerald-800 dark:text-emerald-300">
              Antes de aplicar cualquier cambio, el sistema guardará automáticamente una copia de seguridad completa de tu base actual en el servidor.
            </div>

            <div className="space-y-2">
              <label
                className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition ${
                  restoreDialog.mode === 'merge'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="restore-mode"
                  checked={restoreDialog.mode === 'merge'}
                  onChange={() => setRestoreDialog({ ...restoreDialog, mode: 'merge' })}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Fusión segura (Recomendado — no borra lo actual)
                  </div>
                  <div className="mt-0.5 text-slate-600 dark:text-slate-400">
                    Conserva intactas todas las empresas ya registradas (como tus cuentas activas y sesiones WhatsApp) y solo agrega empresas o registros del backup que aún no existan.
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition ${
                  restoreDialog.mode === 'replace'
                    ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-900/20'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="restore-mode"
                  checked={restoreDialog.mode === 'replace'}
                  onChange={() => setRestoreDialog({ ...restoreDialog, mode: 'replace' })}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-rose-700 dark:text-rose-300">
                    Reemplazo completo
                  </div>
                  <div className="mt-0.5 text-slate-600 dark:text-slate-400">
                    Sustituye toda la base de datos por la del backup (se crea copia previa automática por seguridad).
                  </div>
                </div>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => setRestoreDialog(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={executeGlobalRestore}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 font-medium text-white disabled:opacity-60 ${
                  restoreDialog.mode === 'merge' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                <Icon icon="lucide:rotate-ccw" className="h-3.5 w-3.5" />
                {backupBusy
                  ? 'Procesando...'
                  : restoreDialog.mode === 'merge'
                    ? 'Fusionar sin borrar actuales'
                    : 'Reemplazar base de datos'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Modal Vaciar Datos Operativos de Empresa */}
      <ModalDialog
        open={Boolean(clearDataTarget)}
        onClose={() => !clearDataBusy && setClearDataTarget(null)}
        title={clearDataTarget ? `Vaciar datos — ${clearDataTarget.name}` : 'Vaciar empresa'}
        maxWidthClass="max-w-lg"
      >
        {clearDataTarget && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-orange-200 dark:border-orange-800/60 bg-orange-50 dark:bg-orange-900/20 p-3 text-orange-900 dark:text-orange-200">
              <div className="font-semibold">¿Qué se vaciará?</div>
              <p className="mt-1">
                Se eliminará todo el catálogo cargado, cartera de clientes, proformas, reservas, conversaciones/mensajes, historiales clínicos, notificaciones y archivos operativos (PDFs, vouchers y Excel) de{' '}
                <span className="font-semibold">{clearDataTarget.name}</span>.
              </p>
            </div>

            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-900/20 p-3 text-emerald-800 dark:text-emerald-300">
              <div className="font-semibold">¿Qué se conserva intacto?</div>
              <p className="mt-1">
                La empresa, su correo/contraseña de ingreso, licencia y plan, perfil de negocio, logo y sesión de WhatsApp vinculada. Además, se guardará automáticamente un backup previo en{' '}
                <span className="font-semibold">Copias de Seguridad Guardadas</span>.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                disabled={clearDataBusy}
                onClick={() => setClearDataTarget(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={clearDataBusy}
                onClick={executeClearTenantData}
                className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-1.5 font-medium text-white hover:bg-orange-500 disabled:opacity-60"
              >
                <Icon icon="lucide:eraser" className="h-3.5 w-3.5" />
                {clearDataBusy ? 'Vaciando...' : 'Confirmar y vaciar datos'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}