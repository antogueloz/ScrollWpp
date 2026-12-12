import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { api, setToken, modeToArmFlags, type PanelNotification, type Proforma, type TenantSummary } from '../../api/client';
import { ModalDialog } from '../../components/ModalDialog';
import { StatusBadge } from '../../components/StatusBadge';
import { OnboardingWizard } from '../../components/OnboardingWizard';

const NAV_ITEMS = [
  { to: '/panel', label: 'Resumen y WhatsApp', icon: 'lucide:layout-dashboard', end: true, requires: 'all' as const },
  { to: '/panel/negocio', label: 'Perfil y Pagos', icon: 'lucide:store', requires: 'all' as const },
  { to: '/panel/fuente-datos', label: 'Fuente de Datos', icon: 'lucide:database', requires: 'ventas' as const },
  { to: '/panel/catalogo', label: 'Catálogo y Precios', icon: 'lucide:package', requires: 'ventas' as const },
  { to: '/panel/proformas', label: 'Proformas PDF', icon: 'lucide:file-text', requires: 'ventas' as const },
  { to: '/panel/reservas', label: 'Reservas y Citas', icon: 'lucide:calendar-clock', requires: 'reservas' as const },
  { to: '/panel/historiales', label: 'Historiales Médicos', icon: 'lucide:stethoscope', requires: 'medical' as const },
  { to: '/panel/clientes', label: 'Cartera de Clientes', icon: 'lucide:users', requires: 'all' as const },
  { to: '/panel/ia', label: 'Mi Motor de IA', icon: 'lucide:sparkles', requires: 'all' as const },
  { to: '/panel/conversaciones', label: 'Conversaciones y Test', icon: 'lucide:messages-square', requires: 'all' as const },
];

export function PanelLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [tenant, setTenant] = useState<TenantSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<PanelNotification[]>([]);
  const [pendingVouchers, setPendingVouchers] = useState<Proforma[]>([]);
  const [voucherBusyId, setVoucherBusyId] = useState('');
  const [voucherFeedback, setVoucherFeedback] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await api.listNotifications();
      setNotifications(res.items);
      setPendingVouchers(res.pending_vouchers ?? []);
      setUnreadCount(res.unread);
    } catch {
      /* ignorar */
    }
  }, []);

  async function handleSuperVoucherDecision(p: Proforma, action: 'confirm' | 'not_yet') {
    setVoucherBusyId(p.id);
    setVoucherFeedback('');
    try {
      const res = await api.confirmProformaPayment(p.id, action);
      setVoucherFeedback(
        action === 'confirm'
          ? `Depósito de ${p.numero} confirmado: pedido marcado como PAGADO y PARA ENVIAR.${res.needsAddress ? ' Se solicitó la dirección de envío al cliente por WhatsApp.' : ''}`
          : `Se informó a ${p.customer_name || p.numero} que estamos confirmando la operación y se solicitó al administrador comunicarse con el cliente.`,
      );
      await refreshNotifications();
    } catch (err) {
      setVoucherFeedback((err as Error).message);
    } finally {
      setVoucherBusyId('');
    }
  }

  const refreshTenant = useCallback(async () => {
    try {
      const me = await api.panelMe();
      setTenant(me);
      setUnreadCount(me.unread_notifications ?? 0);
    } catch {
      setToken('panel', null);
      navigate('/panel/login', { replace: true });
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    refreshTenant();
    refreshNotifications();
  }, [refreshTenant, refreshNotifications]);

  useEffect(() => {
    const timer = setInterval(() => {
      refreshNotifications();
    }, 10000);
    return () => clearInterval(timer);
  }, [refreshNotifications]);

  async function openNotifications() {
    setNotifOpen(true);
    await refreshNotifications();
    if (unreadCount > 0) {
      await api.markNotificationsRead().catch(() => {});
      setUnreadCount(0);
    }
  }

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (drawerOpen && !dialog.open) dialog.showModal();
    else if (!drawerOpen && dialog.open) dialog.close();
  }, [drawerOpen]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  function logout() {
    sessionStorage.removeItem('arm_first_welcome_tenant');
    sessionStorage.removeItem('arm_welcome_dismissed');
    setToken('panel', null);
    navigate('/panel/login', { replace: true });
  }

  // Onboarding check - must be before early return for Rules of Hooks
  useEffect(() => {
    if (tenant && !loading) {
      const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
      if (armFlags.reservas && !tenant.onboarding_completed) {
        setOnboardingOpen(true);
      }
    }
  }, [tenant, loading]);

  if (loading || !tenant) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Cargando panel de empresa...
      </div>
    );
  }

  const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
  const resCfg = tenant.business_profile?.reservas;
  const isMedicalTenant =
    armFlags.reservas &&
    (resCfg?.tipo_reserva === 'clinica_medica' ||
      Boolean(resCfg?.captura_historial_clinico) ||
      /cl[ií]nic|consultori|m[eé]dic|odontol|dental|salud/i.test(`${tenant.business_profile?.rubro ?? ''} ${tenant.name}`));
  const visibleNavItems = NAV_ITEMS.filter(
    (item) =>
      item.requires === 'all' ||
      (item.requires === 'ventas' && armFlags.ventas) ||
      (item.requires === 'reservas' && armFlags.reservas) ||
      (item.requires === 'medical' && isMedicalTenant),
  );

  const navLinks = (
    <nav aria-label="Menú del panel" className="flex flex-col gap-1 p-3">
      {visibleNavItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
              isActive ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          <Icon icon={item.icon} className="h-4 w-4 shrink-0" />
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );

  const footerActions = (
    <div className="space-y-1.5 border-t border-slate-200 p-3">
      <button
        type="button"
        onClick={openNotifications}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
      >
        <span className="flex items-center gap-2">
          <Icon icon="lucide:bell" className="h-4 w-4 text-blue-600" />
          {armFlags.reservas ? 'Alertas y Reservas' : 'Notificaciones y Alertas'}
        </span>
        {unreadCount > 0 && (
          <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{unreadCount}</span>
        )}
      </button>
      <button
        type="button"
        onClick={logout}
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50"
      >
        <Icon icon="lucide:log-out" className="h-4 w-4" />
        Cerrar sesión
      </button>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 lg:flex-row">
      {/* Barra superior móvil */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <div className="min-w-0 flex items-center gap-3">
          <div className="flex-shrink-0 h-8 w-8 rounded-lg bg-slate-100 overflow-hidden border border-slate-200 flex items-center justify-center">
            {tenant.logo_url ? (
              <img src={tenant.logo_url} alt={tenant.name} className="h-full w-full object-cover" />
            ) : (
              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider select-none">[Image 1]</span>
            )}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">{tenant.name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <StatusBadge value={tenant.plan} />
              <StatusBadge value={tenant.status} />
              {armFlags.ventas && <StatusBadge value="VENTAS" />}
              {armFlags.reservas && <StatusBadge value="RESERVAS" />}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openNotifications}
            aria-label="Ver alertas y notificaciones"
            className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-100"
          >
            <Icon icon="lucide:bell" className="h-5 w-5" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            aria-label="Abrir menú de navegación"
          aria-expanded={drawerOpen}
          aria-controls="panel-mobile-drawer"
          onClick={() => setDrawerOpen(true)}
          className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-100"
        >
          <Icon icon="lucide:menu" className="h-5 w-5" />
        </button>
        </div>
      </header>

      {/* Drawer móvil nativo con <dialog> */}
      <dialog
        ref={drawerRef}
        id="panel-mobile-drawer"
        aria-label="Navegación del panel"
        onClose={() => setDrawerOpen(false)}
        className="m-0 h-dvh max-h-none w-[min(20rem,85vw)] max-w-none bg-transparent p-0"
      >
        <div className="flex h-full flex-col bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex-shrink-0 h-8 w-8 rounded-lg bg-slate-100 overflow-hidden border border-slate-200 flex items-center justify-center">
                {tenant.logo_url ? (
                  <img src={tenant.logo_url} alt={tenant.name} className="h-full w-full object-cover" />
                ) : (
                  <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider select-none">[Image 1]</span>
                )}
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">{tenant.name}</div>
                <div className="mt-1 flex items-center gap-1.5">
                  <StatusBadge value={tenant.plan} />
                  <StatusBadge value={tenant.status} />
                </div>
              </div>
            </div>
            <button
              type="button"
              autoFocus
              aria-label="Cerrar menú"
              onClick={() => setDrawerOpen(false)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <Icon icon="lucide:x" className="h-5 w-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">{navLinks}</div>
          {footerActions}
        </div>
      </dialog>

      {/* Sidebar escritorio */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white">
        <div className="border-b border-slate-200 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex-shrink-0 h-10 w-10 rounded-lg bg-slate-100 overflow-hidden border border-slate-200 flex items-center justify-center">
              {tenant.logo_url ? (
                <img src={tenant.logo_url} alt={tenant.name} className="h-full w-full object-cover" />
              ) : (
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider select-none">[Image 1]</span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900 truncate">{tenant.name}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <StatusBadge value={tenant.plan} />
                <StatusBadge value={tenant.status} />
                {armFlags.ventas && <StatusBadge value="VENTAS" />}
                {armFlags.reservas && <StatusBadge value="RESERVAS" />}
              </div>
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">{navLinks}</div>
        {footerActions}
      </aside>

      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-5xl">
          {tenant.ai_effective?.allExhausted && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900">
              <div className="flex items-center gap-2">
                <Icon icon="lucide:alert-triangle" className="h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  Tus motores de IA configurados se quedaron sin tokens o cuota. El bot responde temporalmente en modo básico.
                </span>
              </div>
              <Link
                to="/panel/ia"
                className="rounded-lg bg-rose-600 px-3 py-1 font-medium text-white hover:bg-rose-500"
              >
                Revisar Mi Motor de IA
              </Link>
            </div>
          )}
          {pendingVouchers.length > 0 && (
            <div className="mb-5 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
                  <Icon icon="lucide:bell-ring" className="h-5 w-5 text-amber-600" />
                  SUPER NOTIFICACIÓN DE PAGO: {pendingVouchers.length} voucher(s) por confirmar
                </div>
                <Link
                  to="/panel/proformas"
                  className="text-xs font-semibold text-amber-900 underline hover:text-amber-700"
                >
                  Ir a Proformas y Despachos
                </Link>
              </div>
              <div className="mt-3 space-y-2.5">
                {pendingVouchers.map((pv) => (
                  <div
                    key={pv.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white p-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-semibold text-slate-900">
                        {pv.numero} · {pv.customer_name || pv.customer_phone || 'Cliente'} ({pv.currency_symbol} {pv.total.toFixed(2)})
                      </div>
                      <div className="text-slate-600">
                        Método: <span className="font-medium">{pv.payment_method || 'Voucher'}</span>
                        {pv.payment_ref ? ` · Ref: ${pv.payment_ref}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {pv.voucher_path && (
                        <button
                          type="button"
                          onClick={() => api.openProformaVoucher(pv.id, pv.numero).catch(() => {})}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                          Ver Voucher
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={voucherBusyId === pv.id}
                        onClick={() => handleSuperVoucherDecision(pv, 'confirm')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                      >
                        <Icon icon="lucide:check-circle-2" className="h-3.5 w-3.5" />
                        Confirmar depósito
                      </button>
                      <button
                        type="button"
                        disabled={voucherBusyId === pv.id}
                        onClick={() => handleSuperVoucherDecision(pv, 'not_yet')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-100 px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-200 disabled:opacity-60"
                      >
                        <Icon icon="lucide:clock" className="h-3.5 w-3.5" />
                        Aún no llega
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {voucherFeedback && (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
              <span>{voucherFeedback}</span>
              <button type="button" onClick={() => setVoucherFeedback('')} className="text-emerald-700 hover:underline">
                Cerrar
              </button>
            </div>
          )}
          <Outlet context={{ tenant, refreshTenant }} />
        </div>
      </main>

      <ModalDialog
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title={armFlags.reservas ? 'Notificaciones, Citas y Alertas' : 'Notificaciones y Alertas'}
      >
        <div className="max-h-96 space-y-2.5 overflow-y-auto">
          {notifications.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">No hay alertas registradas todavía.</p>
          ) : (
            notifications.map((n) => (
              <div key={n.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  <span className="text-[11px] text-slate-400">{new Date(n.created_at).toLocaleString('es-PE')}</span>
                </div>
                <div className="mt-1 whitespace-pre-wrap text-slate-700">{n.body}</div>
                {n.kind === 'demanda' && (
                  <Link
                    to="/panel/catalogo"
                    onClick={() => setNotifOpen(false)}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    <Icon icon="lucide:package-search" className="h-3.5 w-3.5" />
                    Ver productos solicitados
                  </Link>
                )}
              </div>
            ))
          )}
        </div>
      </ModalDialog>
      <OnboardingWizard
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onCompleted={() => {
          setOnboardingOpen(false);
          refreshTenant();
        }}
      />
    </div>
  );
}
