import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '@iconify/react';
import {
  api,
  modeToArmFlags,
  type PublicTenantAiConfig,
  type SystemStatusReport,
  type TenantAiProvider,
  type TenantSummary,
} from '../../api/client';
import { StatCard } from '../../components/StatCard';
import { StatusBadge } from '../../components/StatusBadge';
import { ModalDialog } from '../../components/ModalDialog';

const QUICK_AI_PROVIDERS: Array<{ id: TenantAiProvider; label: string; subtitle: string; placeholder: string }> = [
  { id: 'gemini', label: 'Google Gemini', subtitle: 'Rápida y económica', placeholder: 'AIzaSy...' },
  { id: 'anthropic', label: 'Anthropic Claude', subtitle: 'Alta precisión en texto', placeholder: 'sk-ant-api03-...' },
  { id: 'openai', label: 'OpenAI (ChatGPT)', subtitle: 'GPT-4o Mini / GPT-4.1', placeholder: 'sk-proj-...' },
];

export function PanelOverview() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const [session, setSession] = useState<{
    configured: boolean;
    sessionId?: string;
    online?: boolean;
    state?: string;
    phone?: string;
    pushName?: string;
    connectedAt?: string;
    qrDataUri?: string;
    error?: string;
  } | null>(null);
  const [sysStatus, setSysStatus] = useState<SystemStatusReport | null>(null);
  const [aiCfg, setAiCfg] = useState<PublicTenantAiConfig | null>(null);
  const [aiInputs, setAiInputs] = useState<Record<TenantAiProvider, string>>({ gemini: '', anthropic: '', openai: '', openrouter: '' });
  const [aiSaving, setAiSaving] = useState(false);
  const [aiMsg, setAiMsg] = useState('');
  const [aiErr, setAiErr] = useState('');
  const [showAiKeys, setShowAiKeys] = useState(false);

  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [starting, setStarting] = useState(false);
  const [syncingChats, setSyncingChats] = useState(false);
  const [togglingAutoReply, setTogglingAutoReply] = useState(false);
  const [proformaCount, setProformaCount] = useState(0);
  const [convCount, setConvCount] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [isFirstSession, setIsFirstSession] = useState(() => sessionStorage.getItem('arm_first_welcome_tenant') === tenant.id);
  const [welcomeDismissed, setWelcomeDismissed] = useState(() => sessionStorage.getItem('arm_welcome_dismissed') === tenant.id);
  const sessionSeqRef = useRef(0);

  useEffect(() => {
    if (tenant.first_session_auto) {
      sessionStorage.setItem('arm_first_welcome_tenant', tenant.id);
      setIsFirstSession(true);
    } else {
      setIsFirstSession(sessionStorage.getItem('arm_first_welcome_tenant') === tenant.id);
    }
    setWelcomeDismissed(sessionStorage.getItem('arm_welcome_dismissed') === tenant.id);
  }, [tenant.id, tenant.first_session_auto]);

  const loadSession = useCallback(async () => {
    const seq = ++sessionSeqRef.current;
    try {
      const s = await api.getSessionStatus();
      if (seq !== sessionSeqRef.current) return;
      setSession(s);
      if (s.online) {
        setActionErr('');
        setActionMsg((prev) => (prev.includes('QR') ? '' : prev));
      }
    } catch {
      /* ignorar */
    }
  }, []);

  useEffect(() => {
    loadSession();
    api.getPanelSystemStatus().then(setSysStatus).catch(() => {});
    api.getPanelAiSettings().then(setAiCfg).catch(() => {});
    api.listProformas().then((p) => setProformaCount(p.length)).catch(() => {});
    api.listConversations().then((c) => setConvCount(c.length)).catch(() => {});
  }, [loadSession]);

  // Auto-polling: detecta vinculación de QR en vivo sin necesidad de refrescar la página
  useEffect(() => {
    const intervalMs = session?.online ? 12000 : 3500;
    const timer = setInterval(() => {
      if (!starting) {
        loadSession();
      }
      api.listConversations().then((c) => setConvCount(c.length)).catch(() => {});
    }, intervalMs);
    return () => clearInterval(timer);
  }, [loadSession, session?.online, starting]);

  async function handleStartSession() {
    setStarting(true);
    setActionMsg('');
    setActionErr('');
    ++sessionSeqRef.current;
    try {
      const res = await api.startSession();
      if (!res.ok) {
        setActionErr(res.error || 'No se pudo iniciar la sesión en OpenWA.');
        await loadSession();
      } else {
        if (res.session) {
          ++sessionSeqRef.current;
          setSession(res.session);
        } else {
          await loadSession();
        }
        if (res.uuid?.startsWith('mock-')) {
          setActionMsg('Sesión lista en Modo Mock local (sin contenedor OpenWA activo). Usa el Simulador de Chat para probar.');
        } else if (res.session?.online) {
          setActionMsg('WhatsApp conectado y en línea.');
        } else if (res.session?.qrDataUri) {
          setActionMsg('Código QR generado. Escanéalo desde WhatsApp > Dispositivos vinculados.');
        } else {
          setActionMsg('Iniciando sesión en OpenWA... el código QR aparecerá automáticamente en unos segundos.');
        }
      }
    } catch (err) {
      setActionErr((err as Error).message);
    } finally {
      setStarting(false);
    }
  }

  async function handleSyncChats() {
    setSyncingChats(true);
    setActionMsg('');
    setActionErr('');
    try {
      const [res] = await Promise.all([
        api.syncOpenWaChats(),
        new Promise((r) => setTimeout(r, 650)),
      ]);
      const hora = new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (!res.ok) {
        setActionErr(`No se pudieron cargar los chats (${hora}): ${res.error || 'Error al consultar OpenWA.'}`);
      } else {
        const scanned = res.scannedChats ?? 0;
        const total = res.totalConversations ?? 0;
        if (res.importedChats > 0 || res.importedMessages > 0) {
          setActionMsg(
            `Carga completada (${hora}): se importaron ${res.importedChats} chat(s) nuevos y ${res.importedMessages} mensaje(s) de ${scanned} conversaciones revisadas. Total en bandeja: ${total}.`,
          );
        } else if (scanned > 0) {
          setActionMsg(
            `Verificación completada (${hora}): se revisaron ${scanned} chats recientes de tu WhatsApp y todos ya estaban cargados (${total} conversaciones listas en tu bandeja).`,
          );
        } else {
          setActionMsg(
            `Conectado (${hora}), pero WhatsApp aún no reporta chats individuales recientes en esta sesión.`,
          );
        }
        const list = await api.listConversations();
        setConvCount(list.length);
      }
    } catch (err) {
      setActionErr(`No se pudieron cargar los chats: ${(err as Error).message}`);
    } finally {
      setSyncingChats(false);
    }
  }

  const autoReplyPaused = Boolean(tenant.enabled_tools?.pausar_auto_respuesta);

  async function handleToggleAutoReply() {
    setTogglingAutoReply(true);
    setActionErr('');
    try {
      await api.updatePanelMe({
        enabled_tools: {
          ...tenant.enabled_tools,
          pausar_auto_respuesta: !autoReplyPaused,
        },
      });
      await refreshTenant();
    } catch (err) {
      setActionErr((err as Error).message);
    } finally {
      setTogglingAutoReply(false);
    }
  }

  async function handleSaveQuickAi(e: FormEvent) {
    e.preventDefault();
    setAiSaving(true);
    setAiMsg('');
    setAiErr('');
    try {
      const providersPayload: Record<string, { apiKey?: string }> = {};
      (['gemini', 'anthropic', 'openai'] as TenantAiProvider[]).forEach((p) => {
        if (aiInputs[p].trim()) {
          providersPayload[p] = { apiKey: aiInputs[p].trim() };
        }
      });
      if (Object.keys(providersPayload).length === 0) {
        setAiErr('Ingresa al menos una API Key en alguno de los campos para guardar.');
        setAiSaving(false);
        return;
      }
      const updated = await api.savePanelAiSettings({ providers: providersPayload });
      setAiCfg(updated);
      setAiInputs({ gemini: '', anthropic: '', openai: '', openrouter: '' });
      await refreshTenant();
      setAiMsg(`APIs guardadas correctamente. Tienes ${updated.configuredCount} IA(s) activas con respaldo automático.`);
    } catch (err) {
      setAiErr((err as Error).message);
    } finally {
      setAiSaving(false);
    }
  }

  function dismissWelcome() {
    sessionStorage.setItem('arm_welcome_dismissed', tenant.id);
    setWelcomeDismissed(true);
  }

  const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
  const showWelcome = isFirstSession && !welcomeDismissed;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Resumen del negocio</h1>
          <p className="text-sm text-slate-500">Conexión WhatsApp por QR, tus 3 APIs de IA y métricas rápidas</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {armFlags.ventas && <StatusBadge value="VENTAS" />}
          {armFlags.reservas && <StatusBadge value="RESERVAS" />}
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            aria-label="Instrucciones de inicio y conexión"
            title="Ver instrucciones de inicio y conexión"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-600 transition hover:bg-slate-200/70 hover:text-blue-600"
          >
            <Icon icon="mdi:comment-question" className="h-7 w-7" />
          </button>
        </div>
      </div>

      {/* Mensaje de bienvenida: solo visible en la primera sesión de la empresa */}
      {showWelcome && (
        <section className="rounded-xl border border-blue-200 bg-gradient-to-br from-blue-50 via-white to-violet-50 p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
                <Icon icon="lucide:sparkles" className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Bienvenido a ARM Scroll, {tenant.name}
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Esta guía inicial aparece solo en tu primer ingreso. Si necesitas consultarla después, haz clic en el icono <strong>?</strong> arriba a la derecha.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissWelcome}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Icon icon="lucide:check" className="h-3.5 w-3.5 text-emerald-600" />
              Entendido, cerrar
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200/80 bg-white p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${session?.online ? 'bg-emerald-600 text-white' : 'bg-blue-100 text-blue-700'}`}>
                  1
                </span>
                Conecta tu WhatsApp (QR)
              </div>
              <p className="mt-1.5 text-slate-600">
                Haz clic en <strong>Conectar / Generar QR</strong> abajo y escanéalo desde WhatsApp en tu celular (Dispositivos vinculados). Tu número quedará asociado automáticamente.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-white p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${(aiCfg?.configuredCount ?? 0) > 0 ? 'bg-emerald-600 text-white' : 'bg-violet-100 text-violet-700'}`}>
                  2
                </span>
                Ingresa tus APIs de IA
              </div>
              <p className="mt-1.5 text-slate-600">
                Al costado tienes los 3 espacios libres para <strong>Gemini, Claude y OpenAI</strong>. Ingresa 1, 2 o las 3; si una agota sus tokens, cambia sola a la siguiente.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-white p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-teal-100 text-[11px] font-bold text-teal-700">
                  3
                </span>
                {armFlags.ventas && armFlags.reservas
                  ? 'Carga productos y horarios'
                  : armFlags.reservas
                    ? 'Configura tus horarios y citas'
                    : 'Revisa tu catálogo de productos'}
              </div>
              <p className="mt-1.5 text-slate-600">
                {armFlags.ventas && (
                  <span>
                    En <strong>Catálogo y Precios</strong> verás qué datos necesita cada producto (código, nombre, categoría, precio de venta y stock).{' '}
                  </span>
                )}
                {armFlags.reservas && (
                  <span>
                    En <strong>Reservas y Citas</strong> define días, horarios, tratamientos recurrentes y teléfonos de aviso.
                  </span>
                )}
              </p>
            </div>
          </div>
        </section>
      )}

      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${armFlags.ventas && armFlags.reservas ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        {armFlags.ventas && (
          <StatCard label="Productos sincronizados" value={tenant.catalog?.items_count ?? 0} icon="lucide:package" tone="sky" />
        )}
        {armFlags.ventas && (
          <StatCard label="Proformas emitidas" value={proformaCount} icon="lucide:file-text" tone="emerald" />
        )}
        {armFlags.reservas && (
          <StatCard
            label="Reservas activas"
            value={tenant.reservation_stats?.proximas ?? 0}
            icon="lucide:calendar-clock"
            tone="sky"
          />
        )}
        {!armFlags.ventas && armFlags.reservas && (
          <StatCard label="Citas para hoy" value={tenant.reservation_stats?.hoy ?? 0} icon="lucide:calendar" tone="emerald" />
        )}
        <StatCard label="Cartera de clientes" value={tenant.customers_count ?? 0} icon="lucide:users" tone="slate" />
        <StatCard label="Conversaciones" value={convCount} icon="lucide:messages-square" tone="slate" />
      </div>

      {sysStatus && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Conectividad de APIs y Servicios</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
              <div className="font-medium text-slate-700">Backend & SQLite</div>
              <div className="mt-1 text-emerald-700">En línea ({sysStatus.api.sqliteEngine})</div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
              <div className="font-medium text-slate-700">Gateway OpenWA</div>
              <div className={`mt-1 ${sysStatus.openwa.reachable || sysStatus.openwa.mode === 'mock' ? 'text-emerald-700' : 'text-amber-700'}`}>
                {sysStatus.openwa.statusText}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
              <div className="font-medium text-slate-700">Motor PDF</div>
              <div className="mt-1 text-slate-700">
                {sysStatus.pdf.gotenbergReachable ? 'Gotenberg activo' : 'Fallback local listo'}
              </div>
            </div>
            <Link to="/panel/ia" className="block rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs hover:border-violet-300">
              <div className="font-medium text-slate-700">
                Motor IA ({tenant.ai_effective?.providerLabel ?? sysStatus.ai.providerLabel})
              </div>
              <div className={`mt-1 ${tenant.ai_effective?.configured ? 'text-emerald-700' : 'text-slate-600'}`}>
                {tenant.ai_effective?.configured
                  ? `${aiCfg?.configuredCount ? `${aiCfg.configuredCount} propia(s)` : 'Modo prueba global'} · ${tenant.ai_effective.modelPrimary}`
                  : 'Sin API key (configurar)'}
              </div>
            </Link>
          </div>
        </section>
      )}

      {/* Fila principal: QR de WhatsApp + Tus 3 Motores de IA */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Conexión WhatsApp (OpenWA)</h2>
            {session?.online ? <StatusBadge value="ACTIVO" /> : <StatusBadge value={session?.state ?? 'PENDIENTE'} />}
          </div>

          <p className="mt-2 text-xs text-slate-500">
            Sesión asignada: <code className="rounded bg-slate-100 px-1.5 py-0.5">{tenant.openwa_session_id ?? 'Sin asignar'}</code>
          </p>

          {syncingChats && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-800">
              <Icon icon="lucide:loader-2" className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
              <span>Cargando y verificando tus conversaciones recientes desde WhatsApp...</span>
            </div>
          )}
          {actionMsg && !syncingChats && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <span>{actionMsg}</span>
              <Link to="/panel/conversaciones" className="font-semibold text-emerald-900 underline hover:text-emerald-700">
                Ver conversaciones
              </Link>
            </div>
          )}
          {(actionErr || (session?.error && !session?.qrDataUri && !session?.online && !starting)) && !syncingChats && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {actionErr || session?.error}
            </div>
          )}

          {session?.online && (
            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-emerald-100 p-2 text-emerald-700">
                  <Icon icon="lucide:smartphone" className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-semibold text-emerald-900">Dispositivo vinculado y en línea</div>
                  <div className="mt-1 text-emerald-800">
                    Titular: <span className="font-medium">{session.pushName || 'Cuenta vinculada'}</span>
                    {session.phone ? ` (+${session.phone})` : ''}
                  </div>
                  {session.connectedAt && (
                    <div className="mt-0.5 text-emerald-700">
                      Conectado desde: {new Date(session.connectedAt).toLocaleString('es-PE')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {(starting || session?.state === 'initializing' || session?.state === 'created') && !session?.qrDataUri && !session?.online && (
            <div className="mt-4 flex flex-col items-center justify-center rounded-lg border border-blue-200 bg-blue-50/70 p-6 text-center">
              <Icon icon="lucide:loader-2" className="h-7 w-7 animate-spin text-blue-600" />
              <p className="mt-2 text-xs font-medium text-blue-900">
                Generando código QR de WhatsApp, espera unos segundos...
              </p>
            </div>
          )}

          {session?.qrDataUri && !session.online && (
            <div className="mt-4 flex flex-col items-center rounded-lg border border-slate-200 bg-slate-50 p-4">
              <img src={session.qrDataUri} alt="Código QR de vinculación WhatsApp" className="h-52 w-52 rounded bg-white p-2 shadow-xs" />
              <p className="mt-2 text-center text-xs text-slate-600">
                Escanea este código QR desde WhatsApp &gt; Dispositivos vinculados. El panel detectará la conexión automáticamente.
              </p>
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {!session?.online && (
              <button
                type="button"
                onClick={handleStartSession}
                disabled={starting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
              >
                <Icon icon="lucide:qr-code" className="h-4 w-4" />
                {starting ? 'Iniciando sesión...' : session?.qrDataUri ? 'Regenerar QR' : 'Conectar / Generar QR'}
              </button>
            )}
            {session?.online && (
              <button
                type="button"
                onClick={handleSyncChats}
                disabled={syncingChats}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                <Icon icon={syncingChats ? 'lucide:loader-2' : 'lucide:download'} className={`h-4 w-4 ${syncingChats ? 'animate-spin' : ''}`} />
                {syncingChats ? 'Cargando chats...' : 'Importar chats recientes de WhatsApp'}
              </button>
            )}
            <button
              type="button"
              onClick={loadSession}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
              Actualizar estado
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-800">Respuestas automáticas del Bot en WhatsApp real</div>
              <div className="text-[11px] text-slate-500">
                {autoReplyPaused
                  ? 'Modo Seguro: los mensajes reales llegan al panel pero el bot NO responde solo.'
                  : 'Activas: el bot responde automáticamente a nuevos chats entrantes.'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleAutoReply}
              disabled={togglingAutoReply}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                autoReplyPaused
                  ? 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <Icon icon={autoReplyPaused ? 'lucide:pause-circle' : 'lucide:bot'} className="h-3.5 w-3.5" />
              {autoReplyPaused ? 'Pausada (solo recibir)' : 'Activa'}
            </button>
          </div>
        </section>

        {/* Tarjeta directa con las APIs libres al lado del QR */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Tus APIs de Inteligencia Artificial</h2>
              <p className="text-xs text-slate-500">
                Ingresa tus claves oficiales (OpenAI, Gemini o Claude). Si se agota una, pasa a la siguiente automáticamente.
              </p>
            </div>
            <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700">
              {aiCfg?.configuredCount
                ? `${aiCfg.configuredCount} propia(s) activa(s)`
                : tenant.ai_effective?.configured
                  ? `Prueba global (${tenant.ai_effective.providerLabel})`
                  : '0 activas'}
            </span>
          </div>

          <form onSubmit={handleSaveQuickAi} className="mt-4 space-y-3">
            {QUICK_AI_PROVIDERS.map((p) => {
              const info = aiCfg?.providers[p.id];
              const isExhausted = info?.status === 'exhausted';
              return (
                <div key={p.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="sm:w-44 shrink-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <span>{p.label}</span>
                        {info?.hasApiKey && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              isExhausted ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isExhausted ? 'Sin tokens' : 'Activa'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {info?.hasApiKey ? `Guardada: ${info.maskedKey}` : p.subtitle}
                      </div>
                    </div>
                    <input
                      type={showAiKeys ? 'text' : 'password'}
                      value={aiInputs[p.id]}
                      onChange={(e) => setAiInputs({ ...aiInputs, [p.id]: e.target.value })}
                      placeholder={info?.hasApiKey ? 'Nueva key (vacío para conservar)' : p.placeholder}
                      aria-label={`API Key de ${p.label}`}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-violet-500"
                    />
                  </div>
                </div>
              );
            })}

            {aiMsg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{aiMsg}</div>}
            {aiErr && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{aiErr}</div>}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowAiKeys((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
                >
                  <Icon icon={showAiKeys ? 'lucide:eye-off' : 'lucide:eye'} className="h-3.5 w-3.5" />
                  {showAiKeys ? 'Ocultar' : 'Mostrar claves'}
                </button>
                <Link to="/panel/ia" className="text-xs font-medium text-violet-700 hover:underline">
                  Opciones avanzadas y prueba
                </Link>
              </div>
              <button
                type="submit"
                disabled={aiSaving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-60"
              >
                <Icon icon="lucide:save" className="h-3.5 w-3.5" />
                {aiSaving ? 'Guardando...' : 'Guardar APIs de IA'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Accesos rápidos */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-base font-semibold text-slate-900">Accesos rápidos</h2>
        <div className="mt-4 grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <Link
            to="/panel/conversaciones"
            className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-3 text-sm hover:bg-blue-50"
          >
            <span className="flex items-center gap-2 font-medium text-blue-900">
              <Icon icon="lucide:flask-conical" className="h-4 w-4 text-blue-600" />
              Probar respuestas del bot en el Simulador de Chat
            </span>
            <Icon icon="lucide:chevron-right" className="h-4 w-4 text-blue-500" />
          </Link>
          <Link
            to="/panel/negocio"
            className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-sm hover:bg-slate-50"
          >
            <span className="flex items-center gap-2 font-medium text-slate-800">
              <Icon icon="lucide:store" className="h-4 w-4 text-blue-600" />
              Logo, cuentas Yape/Plin/Bancos y grupo del dueño
            </span>
            <Icon icon="lucide:chevron-right" className="h-4 w-4 text-slate-400" />
          </Link>
          {armFlags.reservas && (
            <Link
              to="/panel/reservas"
              className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50/40 px-4 py-3 text-sm hover:bg-teal-50"
            >
              <span className="flex items-center gap-2 font-medium text-teal-900">
                <Icon icon="lucide:calendar-clock" className="h-4 w-4 text-teal-600" />
                Agenda de reservas, tratamientos y recordatorios
              </span>
              <Icon icon="lucide:chevron-right" className="h-4 w-4 text-teal-500" />
            </Link>
          )}
          {armFlags.ventas && (
            <Link
              to="/panel/fuente-datos"
              className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-sm hover:bg-slate-50"
            >
              <span className="flex items-center gap-2 font-medium text-slate-800">
                <Icon icon="lucide:database" className="h-4 w-4 text-blue-600" />
                Conectar Excel, MySQL o Access y sincronizar
              </span>
              <Icon icon="lucide:chevron-right" className="h-4 w-4 text-slate-400" />
            </Link>
          )}
          <Link
            to="/panel/clientes"
            className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-sm hover:bg-slate-50"
          >
            <span className="flex items-center gap-2 font-medium text-slate-800">
              <Icon icon="lucide:users" className="h-4 w-4 text-blue-600" />
              Banco / Cartera de Clientes ({tenant.customers_count ?? 0})
            </span>
            <Icon icon="lucide:chevron-right" className="h-4 w-4 text-slate-400" />
          </Link>
          {armFlags.ventas && (
            <Link
              to="/panel/catalogo"
              className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-sm hover:bg-slate-50"
            >
              <span className="flex items-center gap-2 font-medium text-slate-800">
                <Icon icon="lucide:package" className="h-4 w-4 text-blue-600" />
                Catálogo de productos y precios de venta
              </span>
              <Icon icon="lucide:chevron-right" className="h-4 w-4 text-slate-400" />
            </Link>
          )}
        </div>
      </section>

      <ModalDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title={`Instrucciones de inicio y conexión — ${tenant.name}`}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4 text-xs text-slate-700">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="font-semibold text-slate-900">1. Cómo conectar tu WhatsApp por QR</div>
            <p className="mt-1 text-slate-600">
              Pulsa <strong>Conectar / Generar QR</strong> en la tarjeta de WhatsApp, abre WhatsApp en tu celular, entra a <strong>Dispositivos vinculados &gt; Vincular un dispositivo</strong> y escanea el código. El sistema detecta tu número automáticamente.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="font-semibold text-slate-900">2. Cómo funcionan tus 3 APIs de IA</div>
            <p className="mt-1 text-slate-600">
              Puedes ingresar 1, 2 o las 3 APIs oficiales (<strong>Google Gemini</strong>, <strong>Anthropic Claude</strong> u <strong>OpenAI</strong>). Si la principal se queda sin tokens, el sistema cambia automáticamente a la siguiente sin detener la atención.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="font-semibold text-slate-900">
              3. {armFlags.reservas && !armFlags.ventas ? 'Cómo gestionar reservas y tratamientos' : 'Cómo gestionar tu catálogo y proformas'}
            </div>
            <p className="mt-1 text-slate-600">
              {armFlags.ventas && (
                <span>
                  En <strong>Catálogo y Precios</strong> agrega o sincroniza productos con código SKU, nombre claro, categoría, precio de venta y stock. En <strong>Proformas y Ventas</strong> verás todas las cotizaciones y ventas cerradas.{' '}
                </span>
              )}
              {armFlags.reservas && (
                <span>
                  En <strong>Reservas y Citas</strong> configura tus horarios de atención, programa tratamientos recurrentes y envía recordatorios por WhatsApp.
                </span>
              )}
            </p>
          </div>
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              Entendido
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
