import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, setToken, modeToArmFlags, type PanelNotification, type Proforma, type Reservation, type TenantSummary } from '../../api/client';
import { ModalDialog } from '../../components/ModalDialog';
import { StatusBadge } from '../../components/StatusBadge';
import { OnboardingWizard } from '../../components/OnboardingWizard';
import { resolveVerticalTheme } from '../../constants/verticalTheme';

const NAV_ITEMS = [
  { to: '/panel', label: 'Resumen y WhatsApp', icon: 'lucide:layout-dashboard', end: true, requires: 'all' as const },
  { to: '/panel/negocio', label: 'Perfil y Pagos', icon: 'lucide:store', requires: 'all' as const },
  { to: '/panel/fuente-datos', label: 'Fuente de Datos', icon: 'lucide:database', requires: 'ventas' as const },
  { to: '/panel/catalogo', label: 'Inventario y Catálogo', icon: 'lucide:package', requires: 'ventas' as const },
  { to: '/panel/proformas', label: 'Proformas PDF', icon: 'lucide:file-text', requires: 'ventas' as const },
  { to: '/panel/reservas', label: 'Reservas y Citas', icon: 'lucide:calendar-clock', requires: 'reservas' as const },
  { to: '/panel/historiales', label: 'Historiales Médicos', icon: 'lucide:stethoscope', requires: 'medical' as const },
  { to: '/panel/clientes', label: 'Cartera de Clientes', icon: 'lucide:users', requires: 'all' as const },
  { to: '/panel/reportes', label: 'Reportes', icon: 'lucide:bar-chart-3', requires: 'all' as const },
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
  const [pendingResVouchers, setPendingResVouchers] = useState<Reservation[]>([]);
  const [voucherBusyId, setVoucherBusyId] = useState('');
  const [voucherFeedback, setVoucherFeedback] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const dismissedOnboardingTenantRef = useRef<string | null>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await api.listNotifications();
      setNotifications(res.items);
      setPendingVouchers(res.pending_vouchers ?? []);
      setPendingResVouchers(res.pending_reservation_vouchers ?? []);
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

  async function handleResVoucherDecision(r: Reservation, action: 'confirm' | 'reject') {
    setVoucherBusyId(r.id);
    setVoucherFeedback('');
    try {
      if (action === 'confirm') {
        const res = await api.confirmReservationPayment(r.id, { notify_customer: true });
        setVoucherFeedback(
          res.ok
            ? `Pago aceptado para ${r.codigo}. La reserva quedó CONFIRMADA automáticamente${res.whatsappSent ? ' y se notificó al cliente por WhatsApp.' : '.'}`
            : (res.message || 'No se pudo confirmar la reserva.'),
        );
      } else {
        const res = await api.rejectReservationPayment(r.id);
        setVoucherFeedback(
          res.ok
            ? `Se marcó el pago de ${r.codigo} como no verificado y se solicitó nueva captura al cliente.`
            : (res.message || 'No se pudo rechazar el comprobante.'),
        );
      }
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
    }, 5000);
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
      if (!tenant.onboarding_completed && dismissedOnboardingTenantRef.current !== tenant.id) {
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
  const whatsappAlerts = notifications.filter((n) => n.kind === 'whatsapp' && n.is_read === 0);
  const resCfg = tenant.business_profile?.reservas;
  const isMedicalTenant =
    armFlags.reservas &&
    (resCfg?.tipo_reserva === 'clinica_medica' ||
      Boolean(resCfg?.captura_historial_clinico) ||
      /cl[ií]nic|consultori|m[eé]dic|odontol|dental|psicol|salud/i.test(`${tenant.business_profile?.rubro ?? ''} ${tenant.name}`));
  const theme = resolveVerticalTheme(tenant);
  const reservasLabel =
    resCfg?.tipo_reserva === 'restaurante'
      ? 'Mesas y Carta'
      : resCfg?.tipo_reserva === 'hotel_hospedaje'
        ? 'Reservas y Habitaciones'
        : resCfg?.tipo_reserva === 'barber_estetica'
          ? 'Citas y Servicios'
          : 'Reservas y Citas';
  const visibleNavItems = NAV_ITEMS.filter(
    (item) =>
      item.requires === 'all' ||
      (item.requires === 'ventas' && armFlags.ventas) ||
      (item.requires === 'reservas' && armFlags.reservas) ||
      (item.requires === 'medical' && isMedicalTenant),
  ).map((item) => (item.to === '/panel/reservas' ? { ...item, label: reservasLabel } : item));

  const navLinks = (
    <nav aria-label="Menú del panel" className="flex flex-col gap-1 p-3">
      {visibleNavItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition touch-target ${
              isActive ? theme.navActiveClass : theme.navInactiveClass
            }`
          }
        >
          {({ isActive }) => (
            <>
              <Icon icon={item.icon} className={`h-4 w-4 shrink-0 ${isActive ? theme.navIconActiveClass : ''}`} />
              <span>{item.label}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );

  const footerActions = (
    <div className={`space-y-1.5 border-t p-3 safe-area-bottom ${theme.footerBorderClass}`}>
      <button
        type="button"
        onClick={openNotifications}
        className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-xs font-medium transition touch-target ${theme.footerNotifClass}`}
      >
        <span className="flex items-center gap-2">
          <Icon icon="lucide:bell" className={`h-4 w-4 ${theme.footerNotifIconClass}`} />
          {armFlags.reservas ? 'Alertas y Reservas' : 'Notificaciones y Alertas'}
        </span>
        {unreadCount > 0 && (
          <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{unreadCount}</span>
        )}
      </button>
      <button
        type="button"
        onClick={logout}
        className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition touch-target ${theme.footerLogoutClass}`}
      >
        <Icon icon="lucide:log-out" className="h-4 w-4" />
        Cerrar sesión
      </button>
    </div>
  );

  return (
    <div data-vertical-theme={theme.key} className={`flex min-h-[100dvh] w-full max-w-full flex-col overflow-x-hidden transition-colors duration-200 lg:flex-row ${theme.pageBg}`}>
      {/* Mobile Top Bar */}
      <header className={`header-responsive safe-area-top ${theme.mobileHeaderClass}`} role="banner">
        <div className={`h-1 w-full bg-gradient-to-r ${theme.topAccentGradient}`} />
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 flex items-center gap-3">
            <div className="flex-shrink-0 h-8 w-8 rounded-lg bg-slate-100 overflow-hidden border border-slate-200/70 flex items-center justify-center">
              {tenant.logo_url ? (
                <img src={tenant.logo_url} alt={tenant.name} className="h-full w-full object-cover" />
              ) : (
                <div className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${theme.avatarGradient}`}>
                  <span className="text-[10px] font-semibold text-white uppercase tracking-wider select-none">
                    {tenant.name.charAt(0).toUpperCase()}
                  </span>
                </div>
              )}
            </div>
            <div className="min-w-0">
              <div className={`text-sm font-semibold truncate ${theme.sidebarTitleClass}`}>{tenant.name}</div>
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
              className={`relative inline-flex items-center justify-center rounded-lg border p-2 transition touch-target ${theme.mobileIconBtnClass}`}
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
              className={`inline-flex items-center justify-center rounded-lg border p-2 transition touch-target ${theme.mobileIconBtnClass}`}
            >
              <Icon icon="lucide:menu" className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      <dialog
        ref={drawerRef}
        id="panel-mobile-drawer"
        aria-label="Navegación del panel"
        onClose={() => setDrawerOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setDrawerOpen(false);
        }}
        className="mobile-drawer-panel"
      >
        <div className={`flex h-full flex-col overflow-hidden rounded-l-2xl shadow-2xl ${theme.mobileDrawerSurfaceClass}`}>
          <div className={`h-1 w-full bg-gradient-to-r ${theme.topAccentGradient}`} />
          <div className={`flex items-center justify-between border-b px-4 py-3.5 ${theme.sidebarHeaderBorder}`}>
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex-shrink-0 h-8 w-8 rounded-lg bg-slate-100 overflow-hidden border border-slate-200/70 flex items-center justify-center">
                {tenant.logo_url ? (
                  <img src={tenant.logo_url} alt={tenant.name} className="h-full w-full object-cover" />
                ) : (
                  <div className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${theme.avatarGradient}`}>
                    <span className="text-[10px] font-semibold text-white uppercase tracking-wider select-none">
                      {tenant.name.charAt(0).toUpperCase()}
                    </span>
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className={`text-sm font-semibold truncate ${theme.sidebarTitleClass}`}>{tenant.name}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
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
              className={`rounded-lg p-1.5 transition touch-target ${theme.navInactiveClass}`}
            >
              <Icon icon="lucide:x" className="h-5 w-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">{navLinks}</div>
          {footerActions}
        </div>
      </dialog>

      {/* Desktop Sidebar */}
      <aside className={`sidebar-desktop ${theme.sidebarClass}`} role="navigation" aria-label="Menú principal">
        <div className={`h-1.5 w-full shrink-0 bg-gradient-to-r ${theme.topAccentGradient}`} />
        <div className={`border-b px-4 py-4 ${theme.sidebarHeaderBorder}`}>
          <div className="flex items-center gap-3">
            <div className="flex-shrink-0 h-10 w-10 rounded-lg bg-slate-100 overflow-hidden border border-slate-200/70 flex items-center justify-center">
              {tenant.logo_url ? (
                <img src={tenant.logo_url} alt={tenant.name} className="h-full w-full object-cover" />
              ) : (
                <div className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${theme.avatarGradient}`}>
                  <span className="text-[10px] font-semibold text-white uppercase tracking-wider select-none">
                    {tenant.name.charAt(0).toUpperCase()}
                  </span>
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className={`text-sm font-semibold truncate ${theme.sidebarTitleClass}`}>{tenant.name}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <StatusBadge value={tenant.plan} />
                <StatusBadge value={tenant.status} />
                {armFlags.ventas && <StatusBadge value="VENTAS" />}
                {armFlags.reservas && <StatusBadge value="RESERVAS" />}
              </div>
              <div className="mt-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${theme.sidebarBadgePillClass}`}>
                  <Icon icon={theme.icon} className="h-3 w-3 shrink-0" />
                  <span className="truncate">{theme.badgeLabel}</span>
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">{navLinks}</div>
        {footerActions}
      </aside>

      <main className="main-responsive" role="main">
        <div className="mx-auto w-full max-w-7xl">
          {/* WhatsApp Alert Banner */}
          {whatsappAlerts.length > 0 && (
            <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border-2 border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-950 shadow-xs" role="alert">
              <div className="flex items-start gap-2.5">
                <Icon icon="lucide:wifi-off" className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <div>
                  <div className="font-bold text-rose-900">{whatsappAlerts[0].title}</div>
                  <div className="mt-0.5 text-rose-800">{whatsappAlerts[0].body}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <Link
                  to="/panel"
                  className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500 touch-target"
                >
                  Reconectar WhatsApp (QR)
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    api.markNotificationsRead().then(refreshNotifications).catch(() => {});
                  }}
                  className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 font-medium text-rose-700 hover:bg-rose-100 touch-target"
                >
                  Entendido
                </button>
              </div>
            </div>
          )}

          {/* AI Exhausted Banner */}
          {tenant.ai_effective?.allExhausted && (
            <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900" role="alert">
              <div className="flex items-center gap-2">
                <Icon icon="lucide:alert-triangle" className="h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  Tus motores de IA configurados se quedaron sin tokens o cuota. El bot responde temporalmente en modo básico.
                </span>
              </div>
              <Link
                to="/panel/ia"
                className="rounded-lg bg-rose-600 px-3 py-1 font-medium text-white hover:bg-rose-500 touch-target w-full sm:w-auto text-center"
              >
                Revisar Mi Motor de IA
              </Link>
            </div>
          )}

          {/* Pending Vouchers Banner */}
          {pendingVouchers.length > 0 && (
            <div className="mb-5 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 shadow-sm" role="region" aria-label="Vouchers pendientes de confirmar">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-amber-200 pb-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
                  <Icon icon="lucide:bell-ring" className="h-5 w-5 text-amber-600" />
                  <span>SUPER NOTIFICACIÓN DE PAGO: {pendingVouchers.length} voucher(s) por confirmar</span>
                </div>
                <Link
                  to="/panel/proformas"
                  className="text-xs font-semibold text-amber-900 underline hover:text-amber-700 w-full sm:w-auto text-center sm:text-right"
                >
                  Ir a Proformas y Despachos
                </Link>
              </div>
              <div className="mt-3 space-y-2.5">
                {pendingVouchers.map((pv) => (
                  <div
                    key={pv.id}
                    className="rounded-lg border border-amber-200 bg-white p-3 text-xs"
                  >
                    <div className="space-y-0.5 mb-3">
                      <div className="font-semibold text-slate-900 flex flex-wrap gap-2">
                        <span>{pv.numero}</span>
                        <span>·</span>
                        <span>{pv.customer_name || pv.customer_phone || 'Cliente'}</span>
                        <span className="text-emerald-700 font-mono">({pv.currency_symbol} {pv.total.toFixed(2)})</span>
                      </div>
                      <div className="text-slate-600">
                        Método: <span className="font-medium">{pv.payment_method || 'Voucher'}</span>
                        {pv.payment_ref ? ` · Ref: ${pv.payment_ref}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 card-actions border-t-0 pt-0">
                      {pv.voucher_path && (
                        <button
                          type="button"
                          onClick={() => api.openProformaVoucher(pv.id, pv.numero).catch(() => {})}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 touch-target"
                        >
                          <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                          Ver Voucher
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={voucherBusyId === pv.id}
                        onClick={() => handleSuperVoucherDecision(pv, 'confirm')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 touch-target"
                      >
                        <Icon icon="lucide:check-circle-2" className="h-3.5 w-3.5" />
                        Confirmar depósito
                      </button>
                      <button
                        type="button"
                        disabled={voucherBusyId === pv.id}
                        onClick={() => handleSuperVoucherDecision(pv, 'not_yet')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-100 px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-200 disabled:opacity-60 touch-target"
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

          {/* Pending Reservation Vouchers Banner */}
          {pendingResVouchers.length > 0 && (
            <div className="mb-5 rounded-xl border-2 border-emerald-400 bg-emerald-50 p-4 shadow-sm" role="region" aria-label="Pagos de reservas por validar">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-emerald-200 pb-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-950">
                  <Icon icon="lucide:bell-ring" className="h-5 w-5 text-emerald-700" />
                  <span>RECEPCIÓN — {pendingResVouchers.length} captura(s) de pago de reserva por validar</span>
                </div>
                <Link
                  to="/panel/reservas"
                  className="text-xs font-semibold text-emerald-900 underline hover:text-emerald-700 w-full sm:w-auto text-center sm:text-right"
                >
                  Ir a Reservas y Citas
                </Link>
              </div>
              <div className="mt-3 space-y-2.5">
                {pendingResVouchers.map((rv) => {
                  const extras = (() => {
                    try {
                      const arr = JSON.parse(rv.extras_json || '[]');
                      return Array.isArray(arr) ? arr : [];
                    } catch {
                      return [];
                    }
                  })();
                  return (
                    <div key={rv.id} className="rounded-lg border border-emerald-200 bg-white p-3 text-xs">
                      <div className="space-y-0.5 mb-3">
                        <div className="font-semibold text-slate-900 flex flex-wrap gap-2">
                          <span>{rv.codigo}</span>
                          <span>·</span>
                          <span>{rv.customer_name || rv.customer_phone || 'Cliente'}</span>
                          {rv.payment_amount ? (
                            <span className="text-emerald-700 font-mono">
                              ({tenant.currency_symbol || 'S/'} {rv.payment_amount.toFixed(2)})
                            </span>
                          ) : null}
                        </div>
                        <div className="text-slate-600">
                          {rv.fecha} · {rv.hora}
                          {rv.servicio ? ` · ${rv.servicio}` : ''}
                          {rv.payment_ref ? ` · Ref: ${rv.payment_ref}` : ''}
                        </div>
                        {extras.length > 0 && (
                          <div className="text-[11px] text-slate-500">
                            Extras: {extras.map((ex: { nombre: string; cantidad: number }) => `${ex.cantidad}x ${ex.nombre}`).join(', ')}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {rv.voucher_path && (
                          <button
                            type="button"
                            onClick={() => api.openReservationVoucher(rv.id, rv.codigo).catch(() => {})}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 touch-target"
                          >
                            <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                            Ver captura
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={voucherBusyId === rv.id}
                          onClick={() => handleResVoucherDecision(rv, 'confirm')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 touch-target"
                        >
                          <Icon icon="lucide:check-circle-2" className="h-3.5 w-3.5" />
                          Aceptar pago y confirmar reserva
                        </button>
                        <button
                          type="button"
                          disabled={voucherBusyId === rv.id}
                          onClick={() => handleResVoucherDecision(rv, 'reject')}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60 touch-target"
                        >
                          <Icon icon="lucide:x-circle" className="h-3.5 w-3.5" />
                          No llegó / Rechazar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {voucherFeedback && (
            <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900" role="status">
              <span>{voucherFeedback}</span>
              <button type="button" onClick={() => setVoucherFeedback('')} className="text-emerald-700 hover:underline touch-target w-full sm:w-auto">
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
              <div
                key={n.id}
                className={`rounded-lg border p-3 text-xs ${
                  n.kind === 'whatsapp' ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-semibold ${n.kind === 'whatsapp' ? 'text-rose-900' : 'text-slate-900'}`}>
                    {n.title}
                  </span>
                  <span className="text-[11px] text-slate-400">{new Date(n.created_at).toLocaleString('es-PE')}</span>
                </div>
                <div className={`mt-1 whitespace-pre-wrap ${n.kind === 'whatsapp' ? 'text-rose-800' : 'text-slate-700'}`}>
                  {n.body}
                </div>
                {n.kind === 'whatsapp' && (
                  <Link
                    to="/panel"
                    onClick={() => setNotifOpen(false)}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline"
                  >
                    <Icon icon="lucide:qr-code" className="h-3.5 w-3.5" />
                    Ir a Resumen y WhatsApp para reconectar
                  </Link>
                )}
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
        tenant={tenant}
        onClose={() => {
          dismissedOnboardingTenantRef.current = tenant.id;
          setOnboardingOpen(false);
        }}
        onCompleted={() => {
          dismissedOnboardingTenantRef.current = tenant.id;
          setOnboardingOpen(false);
          refreshTenant();
        }}
      />
    </div>
  );
}
