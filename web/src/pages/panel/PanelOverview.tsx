import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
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
import { resolveVerticalTheme } from '../../constants/verticalTheme';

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
    mockMode?: boolean;
    disconnectedRecently?: boolean;
  } | null>(null);
  const [disconnectedAlert, setDisconnectedAlert] = useState('');
  const wasOnlineRef = useRef(false);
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
      const isRealOnline = Boolean(s.online && s.state === 'ready' && !s.mockMode);
      if (s.disconnectedRecently || (wasOnlineRef.current && !isRealOnline)) {
        setDisconnectedAlert(
          s.error ||
            'Tu sesión de WhatsApp se desconectó o fue cerrada desde el celular. Vuelve a escanear el código QR para reconectar.',
        );
        refreshTenant().catch(() => {});
      } else if (isRealOnline) {
        setDisconnectedAlert('');
        setActionErr('');
        setActionMsg((prev) => (prev.includes('QR') ? '' : prev));
      }
      wasOnlineRef.current = isRealOnline;
      setSession(s);
    } catch {
      /* ignorar */
    }
  }, [refreshTenant]);

  useEffect(() => {
    loadSession();
    api.getPanelSystemStatus().then(setSysStatus).catch(() => {});
    api.getPanelAiSettings().then(setAiCfg).catch(() => {});
    api.listProformas().then((p) => setProformaCount(p.length)).catch(() => {});
    api.listConversations().then((c) => setConvCount(c.length)).catch(() => {});
  }, [loadSession]);

  // Auto-polling: detecta vinculación de QR o cierre desde WhatsApp en tiempo real
  useEffect(() => {
    const isRealOnline = Boolean(session?.online && !session?.mockMode);
    const intervalMs = isRealOnline ? 5000 : 3500;
    const timer = setInterval(() => {
      if (!starting) {
        loadSession();
      }
      api.listConversations().then((c) => setConvCount(c.length)).catch(() => {});
    }, intervalMs);
    return () => clearInterval(timer);
  }, [loadSession, session?.online, session?.mockMode, starting]);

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
        if (res.mockMode || res.session?.mockMode) {
          setActionMsg(
            res.message ||
              'OpenWA no está configurado en este servidor. Todo negocio nuevo inicia sin WhatsApp vinculado; configura OPENWA_BASE_URL para vincular un celular o prueba el bot en el Simulador de Chat.',
          );
        } else if (res.session?.online && res.session?.state === 'ready') {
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
  const isWhatsAppConnected = Boolean(session?.online && session?.state === 'ready' && !session?.mockMode);
  const sessionStateLower = String(session?.state || '').toLowerCase();
  const isWhatsAppDisconnected =
    !isWhatsAppConnected &&
    (Boolean(disconnectedAlert) ||
      ['disconnected', 'logged_out', 'closed', 'unpaired', 'conflict', 'failed', 'error', 'action_required'].includes(
        sessionStateLower,
      ));

  const theme = resolveVerticalTheme(tenant);

  return (
    <div className="section-responsive">
      <div className="page-header">
        <div>
          <h1 className="text-responsive-xl font-semibold text-slate-900">Resumen del negocio</h1>
          <p className="text-sm text-slate-500">Conexión WhatsApp por QR, tus 3 APIs de IA y métricas rápidas</p>
        </div>
        <div className="action-bar-group">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${theme.headerBadgePillClass}`}>
            <Icon icon={theme.icon} className={`h-3.5 w-3.5 shrink-0 ${theme.headerBadgeIconClass}`} />
            {theme.badgeLabel}
          </span>
          {armFlags.ventas && <StatusBadge value="VENTAS" />}
          {armFlags.reservas && <StatusBadge value="RESERVAS" />}
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            aria-label="Instrucciones de inicio y conexión"
            title="Ver instrucciones de inicio y conexión"
            className="icon-btn"
          >
            <Icon icon="lucide:help-circle" className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Mensaje de bienvenida: solo visible en la primera sesión de la empresa */}
      {showWelcome && (
        <section className="card relative overflow-hidden" style={{ boxShadow: 'var(--shadow-lg)' }}>
          {/* Decorative top accent bar */}
          <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${theme.welcomeBarGradient}`} />
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 relative z-10">
            <div className="flex items-start gap-3">
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-lg ${theme.welcomeIconGradient}`}>
                <Icon icon="lucide:sparkles" className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Bienvenido a ARM Scroll, {tenant.name}
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Esta guía inicial aparece solo en tu primer ingreso. Si necesitas consultarla después, haz clic en el icono <strong>?</strong> arriba a la derecha.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissWelcome}
              className="btn-secondary btn-sm touch-target"
            >
              <Icon icon="lucide:check" className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Entendido, cerrar
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="card-compact">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${theme.welcomeStep1Class}`}>
                  1
                </span>
                Conecta tu WhatsApp (QR)
              </div>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                Haz clic en <strong>Conectar / Generar QR</strong> abajo y escanéalo desde WhatsApp en tu celular (Dispositivos vinculados). Tu número quedará asociado automáticamente.
              </p>
            </div>

            <div className="card-compact">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${theme.welcomeStep2Class}`}>
                  2
                </span>
                Ingresa tus APIs de IA
              </div>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                Al costado tienes los 3 espacios libres para <strong>Gemini, Claude y OpenAI</strong>. Ingresa 1, 2 o las 3; si una agota sus tokens, cambia sola a la siguiente.
              </p>
            </div>

            <div className="card-compact">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${theme.welcomeStep3Class}`}>
                  3
                </span>
                {armFlags.ventas && armFlags.reservas
                  ? 'Carga productos y horarios'
                  : armFlags.reservas
                    ? 'Configura tus horarios y citas'
                    : 'Revisa tu catálogo de productos'}
              </div>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                {armFlags.ventas && (
                  <span>
                    En <strong>Inventario y Catálogo</strong> verás qué datos necesita cada producto (código, nombre, categoría, precio de venta y stock).{' '}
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

      <div className="stats-grid">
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
          <StatCard label="Citas para hoy" value={tenant.reservation_stats?.hoy ?? 0} icon="lucide:calendar" tone="blue" />
        )}
        <StatCard label="Cartera de clientes" value={tenant.customers_count ?? 0} icon="lucide:users" tone="slate" />
        <StatCard label="Conversaciones" value={convCount} icon="lucide:messages-square" tone="slate" />
      </div>

      {sysStatus && (
        <section className="card">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Conectividad de APIs y Servicios</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="card-compact">
              <div className="font-medium text-slate-700 dark:text-slate-300">Backend & SQLite</div>
              <div className="mt-1 text-emerald-700 dark:text-emerald-400">En línea ({sysStatus.api.sqliteEngine})</div>
            </div>
            <div className="card-compact">
              <div className="font-medium text-slate-700 dark:text-slate-300">Gateway OpenWA</div>
              <div className={`mt-1 ${sysStatus.openwa.reachable || sysStatus.openwa.mode === 'mock' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                {sysStatus.openwa.statusText}
              </div>
            </div>
            <div className="card-compact">
              <div className="font-medium text-slate-700 dark:text-slate-300">Motor PDF</div>
              <div className="mt-1 text-slate-700 dark:text-slate-300">
                {sysStatus.pdf.gotenbergReachable ? 'Gotenberg activo' : 'Fallback local listo'}
              </div>
            </div>
            <Link to="/panel/ia" className="card-compact hover:border-violet-300 dark:hover:border-violet-700">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Motor IA ({tenant.ai_effective?.providerLabel ?? sysStatus.ai.providerLabel})
              </div>
              <div className={`mt-1 ${tenant.ai_effective?.configured ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>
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
            {isWhatsAppConnected ? (
              <StatusBadge value="ACTIVO" />
            ) : isWhatsAppDisconnected ? (
              <StatusBadge value="DESCONECTADO" />
            ) : (
              <StatusBadge value={session?.mockMode ? 'SIN VINCULAR' : session?.state ?? 'SIN VINCULAR'} />
            )}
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
          {(actionErr || (!isWhatsAppDisconnected && session?.error && !session?.qrDataUri && !isWhatsAppConnected && !starting)) && !syncingChats && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {actionErr || session?.error}
            </div>
          )}

          {isWhatsAppConnected && session && (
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

          {isWhatsAppDisconnected && (
            <div className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3.5">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-rose-100 p-2 text-rose-700">
                  <Icon icon="lucide:wifi-off" className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-semibold text-rose-900">WhatsApp desconectado — Sesión cerrada</div>
                  <p className="mt-1 text-rose-800">
                    {disconnectedAlert ||
                      session?.error ||
                      'La sesión se cerró o desvinculó desde WhatsApp en tu celular. Pulsa "Reconectar / Generar QR" para volver a vincular.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {!isWhatsAppConnected && !isWhatsAppDisconnected && session?.mockMode && !starting && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-slate-200 p-2 text-slate-600">
                  <Icon icon="lucide:smartphone-nfc" className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-semibold text-slate-800">WhatsApp sin vincular</div>
                  <p className="mt-1 text-slate-600">
                    Todo negocio nuevo inicia vacío y sin dispositivo vinculado. En este entorno local no hay servidor OpenWA conectado (usa el{' '}
                    <Link to="/panel/conversaciones" className="font-semibold text-blue-700 underline">
                      Simulador de Chat
                    </Link>{' '}
                    o configura <code className="rounded bg-slate-200 px-1">OPENWA_BASE_URL</code> para escanear un QR real).
                  </p>
                </div>
              </div>
            </div>
          )}

          {!isWhatsAppConnected &&
            !isWhatsAppDisconnected &&
            !session?.mockMode &&
            !session?.qrDataUri &&
            !starting &&
            !['initializing', 'created', 'starting'].includes(sessionStateLower) && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                <div className="font-semibold text-slate-900">WhatsApp sin vincular</div>
                <p className="mt-1 text-slate-600">
                  Pulsa <strong>Conectar / Generar QR</strong> y escanea el código desde WhatsApp &gt; Dispositivos vinculados para activar tu número.
                </p>
              </div>
            )}

          {(starting || sessionStateLower === 'initializing' || sessionStateLower === 'created' || sessionStateLower === 'starting') &&
            !session?.qrDataUri &&
            !isWhatsAppConnected &&
            !session?.mockMode && (
              <div className="mt-4 flex flex-col items-center justify-center rounded-lg border border-blue-200 bg-blue-50/70 p-6 text-center">
                <Icon icon="lucide:loader-2" className="h-7 w-7 animate-spin text-blue-600" />
                <p className="mt-2 text-xs font-medium text-blue-900">
                  Generando código QR de WhatsApp, espera unos segundos...
                </p>
              </div>
            )}

          {session?.qrDataUri && !isWhatsAppConnected && !session?.mockMode && (
            <div className="mt-4 flex flex-col items-center rounded-lg border border-slate-200 bg-slate-50 p-4">
              <img src={session.qrDataUri} alt="Código QR de vinculación WhatsApp" className="h-52 w-52 rounded bg-white p-2 shadow-xs" />
              <p className="mt-2 text-center text-xs text-slate-600">
                Escanea este código QR desde WhatsApp &gt; Dispositivos vinculados. El panel detectará la conexión automáticamente.
              </p>
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {!isWhatsAppConnected && (
              <button
                type="button"
                onClick={handleStartSession}
                disabled={starting}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60 ${
                  isWhatsAppDisconnected ? 'bg-rose-600 hover:bg-rose-500' : 'bg-blue-600 hover:bg-blue-500'
                }`}
              >
                <Icon icon="lucide:qr-code" className="h-4 w-4" />
                {starting
                  ? 'Iniciando sesión...'
                  : isWhatsAppDisconnected
                    ? 'Reconectar / Generar QR'
                    : session?.qrDataUri
                      ? 'Regenerar QR'
                      : 'Conectar / Generar QR'}
              </button>
            )}
            {isWhatsAppConnected && (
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
        <section className="card">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Tus APIs de Inteligencia Artificial</h2>
              <p className="text-xs text-slate-500">
                Ingresa tus claves oficiales (OpenAI, Gemini o Claude). Si se agota una, pasa a la siguiente automáticamente.
              </p>
            </div>
            <span className="badge bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400 w-full sm:w-auto text-center sm:text-left">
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
                <div key={p.id} className="card-compact">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="sm:w-44 shrink-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                        <span>{p.label}</span>
                        {info?.hasApiKey && (
                          <span
                            className={`badge ${
                              isExhausted ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400'
                            }`}
                          >
                            {isExhausted ? 'Sin tokens' : 'Activa'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {info?.hasApiKey ? `Guardada: ${info.maskedKey}` : p.subtitle}
                      </div>
                    </div>
                    <input
                      type={showAiKeys ? 'text' : 'password'}
                      value={aiInputs[p.id]}
                      onChange={(e) => setAiInputs({ ...aiInputs, [p.id]: e.target.value })}
                      placeholder={info?.hasApiKey ? 'Nueva key (vacío para conservar)' : p.placeholder}
                      aria-label={`API Key de ${p.label}`}
                      className="form-input text-xs"
                    />
                  </div>
                </div>
              );
            })}

            {aiMsg && <div className="alert alert-success">{aiMsg}</div>}
            {aiErr && <div className="alert alert-warning">{aiErr}</div>}

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowAiKeys((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 touch-target"
                >
                  <Icon icon={showAiKeys ? 'lucide:eye-off' : 'lucide:eye'} className="h-3.5 w-3.5" />
                  {showAiKeys ? 'Ocultar' : 'Mostrar claves'}
                </button>
                <Link to="/panel/ia" className="text-xs font-medium text-violet-700 hover:underline touch-target">
                  Opciones avanzadas y prueba
                </Link>
              </div>
              <button
                type="submit"
                disabled={aiSaving}
                className="btn btn-primary btn-sm w-full sm:w-auto touch-target"
              >
                <Icon icon="lucide:save" className="h-3.5 w-3.5" />
                {aiSaving ? 'Guardando...' : 'Guardar APIs de IA'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Accesos rápidos */}
      <section className="card">
        <h2 className="text-base font-semibold text-slate-900">Accesos rápidos</h2>
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Link
            to="/panel/conversaciones"
            className="card-hover flex items-center justify-between gap-3 p-4 border border-blue-200 bg-blue-50/50"
          >
            <span className="flex items-center gap-2 font-medium text-blue-900">
              <Icon icon="lucide:flask-conical" className="h-4 w-4 text-blue-600" />
              Probar respuestas del bot en el Simulador de Chat
            </span>
            <Icon icon="lucide:chevron-right" className="h-4 w-4 text-blue-500" />
          </Link>
          <Link
            to="/panel/negocio"
            className="card-hover flex items-center justify-between gap-3 p-4"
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
              className="card-hover flex items-center justify-between gap-3 p-4 border border-teal-200 bg-teal-50/40"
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
              className="card-hover flex items-center justify-between gap-3 p-4"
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
            className="card-hover flex items-center justify-between gap-3 p-4"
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
              className="card-hover flex items-center justify-between gap-3 p-4"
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
        <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <div className="font-semibold text-slate-900 dark:text-white">1. Cómo conectar tu WhatsApp por QR</div>
            <p className="mt-1 text-slate-600 dark:text-slate-400">
              Pulsa <strong>Conectar / Generar QR</strong> en la tarjeta de WhatsApp, abre WhatsApp en tu celular, entra a <strong>Dispositivos vinculados &gt; Vincular un dispositivo</strong> y escanea el código. El sistema detecta tu número automáticamente.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <div className="font-semibold text-slate-900 dark:text-white">2. Cómo funcionan tus 3 APIs de IA</div>
            <p className="mt-1 text-slate-600 dark:text-slate-400">
              Puedes ingresar 1, 2 o las 3 APIs oficiales (<strong>Google Gemini</strong>, <strong>Anthropic Claude</strong> u <strong>OpenAI</strong>). Si la principal se queda sin tokens, el sistema cambia automáticamente a la siguiente sin detener la atención.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <div className="font-semibold text-slate-900 dark:text-white">
              3. {armFlags.reservas && !armFlags.ventas ? 'Cómo gestionar reservas y tratamientos' : 'Cómo gestionar tu catálogo y proformas'}
            </div>
            <p className="mt-1 text-slate-600 dark:text-slate-400">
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
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 transition-colors"
            >
              Entendido
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
