import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Icon } from '../../components/AppIcon';
import { api, type CatalogItem, type CustomerRecord, type Proforma } from '../../api/client';
import { ModalDialog } from '../../components/ModalDialog';
import { StatCard } from '../../components/StatCard';
import { StatusBadge } from '../../components/StatusBadge';

export function PanelProformas() {
  const [proformas, setProformas] = useState<Proforma[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [filterTab, setFilterTab] = useState<'all' | 'quotes' | 'sales'>('all');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Modal registrar proforma o venta manual
  const [modalOpen, setModalOpen] = useState(false);
  const [custSearch, setCustSearch] = useState('');
  const [custName, setCustName] = useState('');
  const [custDni, setCustDni] = useState('');
  const [custRuc, setCustRuc] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [saleStatus, setSaleStatus] = useState<'ENVIADA' | 'CERRADA'>('CERRADA');
  const [selectedSku, setSelectedSku] = useState('');
  const [selectedQty, setSelectedQty] = useState(1);
  const [lines, setLines] = useState<{ sku: string; nombre: string; cantidad: number; precio: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const [sendingId, setSendingId] = useState('');
  const [actionBusyId, setActionBusyId] = useState('');

  async function load() {
    setLoading(true);
    try {
      const [profs, cat, custs] = await Promise.all([
        api.listProformas(),
        api.getCatalog({ page: 1 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.listCustomers().catch(() => ({ items: [] as CustomerRecord[] })),
      ]);
      setProformas(profs);
      setCatalog(cat.items);
      if (cat.items.length > 0 && !selectedSku) setSelectedSku(cat.items[0].sku);
      setCustomers(custs.items);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleStatusChange(id: string, status: Proforma['status']) {
    try {
      const updated = await api.updateProformaStatus(id, status);
      setProformas((prev) => prev.map((p) => (p.id === id ? updated : p)));
      if (status === 'CERRADA' || status === 'ACEPTADA') {
        setNotice(`Registro ${updated.numero} marcado como venta realizada.`);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handlePaymentDecision(p: Proforma, action: 'confirm' | 'not_yet' | 'shipped') {
    setActionBusyId(p.id);
    setError('');
    setNotice('');
    try {
      const res = await api.confirmProformaPayment(p.id, action);
      setProformas((prev) => prev.map((row) => (row.id === p.id ? res.proforma : row)));
      if (action === 'confirm') {
        setNotice(
          `Depósito confirmado para ${p.numero} (PAGADO · PARA ENVIAR).${res.needsAddress ? ' Se solicitó dirección de envío al cliente por WhatsApp.' : ''}`,
        );
      } else if (action === 'not_yet') {
        setNotice(
          `Se informó a ${p.customer_name || p.numero} que estamos confirmando la operación y se alertó al administrador para comunicarse.`,
        );
      } else {
        setNotice(`Pedido ${p.numero} marcado como ENVIADO y cliente notificado.`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionBusyId('');
    }
  }

  async function handleSend(p: Proforma) {
    if (!p.customer_phone) {
      setError(`La proforma ${p.numero} no tiene WhatsApp del cliente. Regístralo en Cartera de clientes o créala con teléfono.`);
      return;
    }
    setSendingId(p.id);
    setError('');
    setNotice('');
    try {
      const res = await api.sendProforma(p.id);
      setNotice(`Proforma ${res.numero} enviada por WhatsApp a ${res.sent_to ?? p.customer_phone} (PDF con datos de la empresa y formas de pago).`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendingId('');
    }
  }

  function addLine() {
    const item = catalog.find((c) => c.sku === selectedSku);
    if (!item) return;
    const price = item.precios?.venta ?? Object.values(item.precios ?? {})[0] ?? 0;
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.sku === item.sku);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], cantidad: copy[idx].cantidad + Math.max(1, selectedQty) };
        return copy;
      }
      return [...prev, { sku: item.sku, nombre: item.nombre, cantidad: Math.max(1, selectedQty), precio: price }];
    });
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    if (lines.length === 0) {
      setError('Agrega al menos un producto.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.createManualProforma({
        customer_name: custName.trim(),
        customer_dni: custDni.trim(),
        customer_ruc: custRuc.trim() || null,
        customer_phone: custPhone.trim() || null,
        status: saleStatus,
        lines: lines.map((l) => ({ sku: l.sku, cantidad: l.cantidad })),
      });
      if (!res.ok) {
        setError(res.error || 'No se pudo registrar.');
      } else {
        setModalOpen(false);
        setCustName('');
        setCustDni('');
        setCustRuc('');
        setCustPhone('');
        setLines([]);
        setNotice(
          saleStatus === 'CERRADA'
            ? `Venta realizada ${res.proforma?.numero ?? ''} registrada correctamente.`
            : `Proforma ${res.proforma?.numero ?? ''} generada correctamente.`,
        );
        await load();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const metrics = useMemo(() => {
    const sales = proformas.filter((p) => p.status === 'ACEPTADA' || p.status === 'CERRADA');
    const activeQuotesCount = proformas.filter((p) => p.status === 'ENVIADA' || p.status === 'BORRADOR').length;
    const totalSales = sales.reduce((acc, p) => acc + p.total, 0);
    const symbol = proformas[0]?.currency_symbol || 'S/';
    return { totalProformas: proformas.length, activeQuotesCount, salesCount: sales.length, totalSales, symbol };
  }, [proformas]);

  const filtered = useMemo(() => {
    if (filterTab === 'sales') return proformas.filter((p) => p.status === 'ACEPTADA' || p.status === 'CERRADA');
    if (filterTab === 'quotes') return proformas.filter((p) => p.status === 'ENVIADA' || p.status === 'BORRADOR');
    return proformas;
  }, [proformas, filterTab]);

  const matchingCustomers = custSearch.trim()
    ? customers
        .filter(
          (c) =>
            (c.name ?? '').toLowerCase().includes(custSearch.toLowerCase()) ||
            (c.dni_ruc ?? '').includes(custSearch) ||
            (c.ruc ?? '').includes(custSearch),
        )
        .slice(0, 5)
    : [];

  return (
    <div className="section-responsive">
      <div className="page-header">
        <div>
          <h1 className="text-responsive-xl font-semibold text-slate-900">Proformas y Ventas Realizadas</h1>
          <p className="text-sm text-slate-500">
            Registro único de proformas emitidas y ventas cerradas con datos del comprador (Nombre, DNI y RUC si requiere)
          </p>
        </div>
        <div className="action-bar-group">
          <button
            type="button"
            onClick={load}
            className="btn btn-secondary btn-sm touch-target"
          >
            <Icon icon="lucide:refresh-cw" className="h-3.5 w-3.5" />
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="btn btn-primary btn-sm touch-target"
          >
            <Icon icon="lucide:plus" className="h-4 w-4" />
            Registrar proforma / venta
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <StatCard label="Proformas emitidas" value={metrics.totalProformas} icon="lucide:file-text" tone="sky" />
        <StatCard label="Ventas realizadas" value={metrics.salesCount} icon="lucide:check-circle-2" tone="emerald" />
        <StatCard
          label="Total ventas cerradas"
          value={`${metrics.symbol} ${metrics.totalSales.toFixed(2)}`}
          icon="lucide:banknote"
          tone="slate"
        />
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      {error && <div className="alert alert-warning">{error}</div>}

      <div className="tabs" role="tablist">
        {[
          { id: 'all', label: `Todas (${proformas.length})` },
          { id: 'quotes', label: `Proformas en curso (${metrics.activeQuotesCount})` },
          { id: 'sales', label: `Ventas realizadas (${metrics.salesCount})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={filterTab === t.id}
            onClick={() => setFilterTab(t.id as typeof filterTab)}
            className={`tab ${filterTab === t.id ? 'tab-active' : 'tab-inactive'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <section className="card">
        {/* Mobile Cards View */}
        <div className="table-cards md:hidden space-y-3">
          {loading ? (
            <div className="card animate-pulse">
              <div className="flex items-center justify-between">
                <div className="skeleton h-5 w-1/3 rounded" />
                <div className="skeleton h-5 w-1/4 rounded" />
              </div>
              <div className="skeleton h-4 w-1/2 rounded mt-2" />
              <div className="skeleton h-3 w-3/4 rounded mt-1" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <Icon icon="lucide:file-text" className="h-14 w-14" />
              <div className="empty-state-title">No hay registros en esta vista</div>
              <div className="empty-state-description">Crea tu primera proforma o venta</div>
            </div>
          ) : (
              filtered.map((p) => (
              <article key={p.id} className="table-card">
                <header className="table-card-header">
                  <div className="min-w-0">
                    <div className="table-card-title font-mono">{p.numero}</div>
                    <div className="table-card-subtitle font-mono">
                      {p.currency_symbol} {p.total.toFixed(2)} · {p.created_at.slice(0, 10)}
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1">
                    <StatusBadge value={p.status} />
                    {p.payment_status === 'EN_VERIFICACION' && <StatusBadge value="VOUCHER POR CONFIRMAR" />}
                    {p.payment_status === 'AUN_NO_LLEGA' && <StatusBadge value="VERIFICANDO PAGO" />}
                    {p.payment_status === 'PAGADO' && <StatusBadge value="PAGADO" />}
                    {p.payment_status === 'PAGADO' && p.dispatch_status !== 'ENVIADO' && <StatusBadge value="PARA ENVIAR" />}
                    {p.dispatch_status === 'ENVIADO' && <StatusBadge value="ENVIADO" />}
                  </div>
                </header>
                <div className="table-card-body">
                  <div className="table-card-row">
                    <span className="table-card-label">Cliente</span>
                    <span className="table-card-value truncate max-w-[60%]">
                      {p.customer_name ?? '-'}
                      {p.customer_dni ? ` · DNI ${p.customer_dni}` : ''}
                      {p.customer_ruc ? ` · RUC ${p.customer_ruc}` : ''}
                    </span>
                  </div>
                  <div className="table-card-row">
                    <span className="table-card-label">Ítems</span>
                    <span className="table-card-value truncate max-w-[65%]">
                      {p.items.map((it) => `${it.cantidad}x ${it.nombre}`).join(', ')}
                    </span>
                  </div>
                  {(p.payment_method || p.payment_ref) && (
                    <div className="table-card-row">
                      <span className="table-card-label">Pago</span>
                      <span className="table-card-value text-xs">
                        {p.payment_method || 'Voucher'}{p.payment_ref ? ` · Ref: ${p.payment_ref}` : ''}
                      </span>
                    </div>
                  )}
                  {p.payment_status === 'PAGADO' && (
                    <div className="table-card-row">
                      <span className="table-card-label">Despacho</span>
                      <span className="table-card-value text-xs">
                        {p.delivery_address || 'Solicitando dirección por WhatsApp'}
                      </span>
                    </div>
                  )}
                </div>
                <footer className="table-card-actions">
                  <select
                    value={p.status}
                    aria-label={`Estado de proforma ${p.numero}`}
                    onChange={(e) => handleStatusChange(p.id, e.target.value as Proforma['status'])}
                    className="form-input text-xs w-full sm:w-auto sm:flex-1"
                  >
                    <option value="ENVIADA">ENVIADA (Proforma)</option>
                    <option value="ACEPTADA">ACEPTADA (Venta)</option>
                    <option value="CERRADA">CERRADA (Venta)</option>
                    <option value="RECHAZADA">RECHAZADA</option>
                  </select>
                  {p.voucher_path && (
                    <button
                      type="button"
                      onClick={() => api.openProformaVoucher(p.id, p.numero).catch((err) => setError((err as Error).message))}
                      className="btn btn-secondary btn-sm touch-target flex-1"
                    >
                      <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                      Voucher
                    </button>
                  )}
                  {(p.payment_status === 'EN_VERIFICACION' || p.payment_status === 'AUN_NO_LLEGA' || p.status === 'ENVIADA') &&
                    p.payment_status !== 'PAGADO' && (
                      <button
                        type="button"
                        disabled={actionBusyId === p.id}
                        onClick={() => handlePaymentDecision(p, 'confirm')}
                        className="btn btn-success btn-sm touch-target flex-1 disabled:opacity-60"
                      >
                        <Icon icon="lucide:check-circle-2" className="h-3.5 w-3.5" />
                        Confirmar pago
                      </button>
                    )}
                  {p.payment_status === 'EN_VERIFICACION' && (
                    <button
                      type="button"
                      disabled={actionBusyId === p.id}
                      onClick={() => handlePaymentDecision(p, 'not_yet')}
                      className="btn btn-secondary btn-sm border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 touch-target flex-1 disabled:opacity-60"
                    >
                      <Icon icon="lucide:clock" className="h-3.5 w-3.5" />
                      Aún no llega
                    </button>
                  )}
                  {p.payment_status === 'PAGADO' && p.dispatch_status !== 'ENVIADO' && (
                    <button
                      type="button"
                      disabled={actionBusyId === p.id}
                      onClick={() => handlePaymentDecision(p, 'shipped')}
                      className="btn btn-primary btn-sm bg-indigo-600 hover:bg-indigo-500 touch-target flex-1 disabled:opacity-60"
                    >
                      <Icon icon="lucide:truck" className="h-3.5 w-3.5" />
                      Marcar Enviado
                    </button>
                  )}
                  {p.customer_phone && (
                    <button
                      type="button"
                      onClick={() => handleSend(p)}
                      disabled={sendingId === p.id}
                      title="Enviar proforma por WhatsApp"
                      className="btn btn-secondary btn-sm border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 touch-target flex-1"
                    >
                      <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                      {sendingId === p.id ? 'Enviando...' : 'WhatsApp'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => api.openProformaPdf(p.id, p.numero).catch((err) => setError((err as Error).message))}
                    className="btn btn-secondary btn-sm touch-target flex-1"
                  >
                    <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                    PDF
                  </button>
                </footer>
              </article>
            ))
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-700 dark:bg-slate-800">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="border-b border-slate-200 px-4 py-3">Número</th>
                <th className="border-b border-slate-200 px-4 py-3">Cliente / DNI / RUC</th>
                <th className="border-b border-slate-200 px-4 py-3">Ítems</th>
                <th className="border-b border-slate-200 px-4 py-3 text-right">Total</th>
                <th className="border-b border-slate-200 px-4 py-3">Estado</th>
                <th className="border-b border-slate-200 px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Cargando registros...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No hay proformas ni ventas en esta vista.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3 font-medium text-slate-900 tabular-nums dark:text-white">
                      <div>{p.numero}</div>
                      <div className="text-xs font-normal text-slate-400">{p.created_at.slice(0, 10)}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-medium text-slate-800 dark:text-white">{p.customer_name ?? '-'}</div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {p.customer_dni ? `DNI ${p.customer_dni}` : 'Sin DNI'}
                        {p.customer_ruc ? ` · RUC ${p.customer_ruc}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-400">{p.customer_phone}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {p.items.map((it) => `${it.cantidad}x ${it.nombre}`).join(', ')}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900 tabular-nums dark:text-white">
                      {p.currency_symbol} {p.total.toFixed(2)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge value={p.status} />
                        {p.payment_status === 'EN_VERIFICACION' && <StatusBadge value="VOUCHER POR CONFIRMAR" />}
                        {p.payment_status === 'AUN_NO_LLEGA' && <StatusBadge value="VERIFICANDO PAGO" />}
                        {p.payment_status === 'PAGADO' && <StatusBadge value="PAGADO" />}
                        {p.payment_status === 'PAGADO' && p.dispatch_status !== 'ENVIADO' && <StatusBadge value="PARA ENVIAR" />}
                        {p.dispatch_status === 'ENVIADO' && <StatusBadge value="ENVIADO" />}
                        <select
                          value={p.status}
                          aria-label={`Estado de proforma ${p.numero}`}
                          onChange={(e) => handleStatusChange(p.id, e.target.value as Proforma['status'])}
                          className="form-input text-xs w-auto"
                        >
                          <option value="ENVIADA">ENVIADA</option>
                          <option value="ACEPTADA">ACEPTADA</option>
                          <option value="CERRADA">CERRADA</option>
                          <option value="RECHAZADA">RECHAZADA</option>
                        </select>
                      </div>
                      {(p.payment_method || p.payment_ref) && (
                        <div className="mt-1 text-[11px] text-slate-500">
                          {p.payment_method || 'Pago'}{p.payment_ref ? ` · Ref: ${p.payment_ref}` : ''}
                        </div>
                      )}
                      {p.payment_status === 'PAGADO' && (
                        <div className="mt-1 text-[11px] text-slate-600">
                          {p.delivery_address ? `Envío: ${p.delivery_address}` : 'Solicitando dirección al cliente por WhatsApp'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {p.voucher_path && (
                          <button
                            type="button"
                            onClick={() => api.openProformaVoucher(p.id, p.numero).catch((err) => setError((err as Error).message))}
                            className="icon-btn"
                          >
                            <Icon icon="lucide:image" className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {(p.payment_status === 'EN_VERIFICACION' || p.payment_status === 'AUN_NO_LLEGA' || p.status === 'ENVIADA') &&
                          p.payment_status !== 'PAGADO' && (
                            <button
                              type="button"
                              disabled={actionBusyId === p.id}
                              onClick={() => handlePaymentDecision(p, 'confirm')}
                              title="Confirmar depósito y pasar a PARA ENVIAR"
                              className="btn btn-success btn-sm touch-target disabled:opacity-60"
                            >
                              <Icon icon="lucide:check-circle-2" className="h-3.5 w-3.5" />
                              Confirmar depósito
                            </button>
                          )}
                        {p.payment_status === 'EN_VERIFICACION' && (
                          <button
                            type="button"
                            disabled={actionBusyId === p.id}
                            onClick={() => handlePaymentDecision(p, 'not_yet')}
                            title="Aún no llega el depósito"
                            className="btn btn-secondary btn-sm border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 touch-target disabled:opacity-60"
                          >
                            <Icon icon="lucide:clock" className="h-3.5 w-3.5" />
                            Aún no llega
                          </button>
                        )}
                        {p.payment_status === 'PAGADO' && p.dispatch_status !== 'ENVIADO' && (
                          <button
                            type="button"
                            disabled={actionBusyId === p.id}
                            onClick={() => handlePaymentDecision(p, 'shipped')}
                            title="Marcar pedido como enviado"
                            className="btn btn-primary btn-sm bg-indigo-600 hover:bg-indigo-500 touch-target disabled:opacity-60"
                          >
                            <Icon icon="lucide:truck" className="h-3.5 w-3.5" />
                            Marcar Enviado
                          </button>
                        )}
                        {p.customer_phone && (
                          <button
                            type="button"
                            onClick={() => handleSend(p)}
                            disabled={sendingId === p.id}
                            title="Enviar proforma por WhatsApp"
                            className="btn btn-secondary btn-sm border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 touch-target disabled:opacity-60"
                          >
                            <Icon icon="lucide:send" className="h-3.5 w-3.5" />
                            {sendingId === p.id ? 'Enviando...' : 'Enviar'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => api.openProformaPdf(p.id, p.numero).catch((err) => setError((err as Error).message))}
                          className="btn btn-secondary btn-sm touch-target"
                        >
                          <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                          PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal registrar proforma o venta */}
      <ModalDialog open={modalOpen} onClose={() => setModalOpen(false)} title="Registrar proforma o venta realizada" maxWidthClass="max-w-xl">
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              ¿Cliente ya registrado? Búscalo por nombre o DNI
            </label>
            <input
              type="search"
              value={custSearch}
              onChange={(e) => setCustSearch(e.target.value)}
              placeholder="Buscar cliente..."
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            {matchingCustomers.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {matchingCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCustName(c.name ?? '');
                      setCustDni(c.dni_ruc ?? '');
                      setCustRuc(c.ruc ?? '');
                      setCustPhone(c.phone ?? c.wa_id);
                      setCustSearch('');
                    }}
                    className="flex w-full items-center justify-between rounded bg-white px-2.5 py-1 text-left text-xs hover:bg-blue-50"
                  >
                    <span className="font-medium text-slate-800">{c.name || c.wa_id}</span>
                    <span className="text-[11px] text-slate-500">
                      {c.dni_ruc ? `DNI ${c.dni_ruc}` : ''} {c.ruc ? `· RUC ${c.ruc}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nombre y Apellido *</label>
              <input
                required
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                placeholder="Ej. Carlos Mendoza"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">DNI (8 dígitos) *</label>
              <input
                required
                pattern="\d{8}"
                value={custDni}
                onChange={(e) => setCustDni(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="12345678"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">RUC (si requiere factura)</label>
              <input
                value={custRuc}
                onChange={(e) => setCustRuc(e.target.value.replace(/\D/g, '').slice(0, 11))}
                placeholder="20123456789 (opcional)"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">WhatsApp (opcional)</label>
              <input
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                placeholder="51987654321"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-3">
            <label className="block text-xs font-semibold text-slate-700">Productos</label>
            <div className="flex flex-wrap gap-2">
              <select
                value={selectedSku}
                onChange={(e) => setSelectedSku(e.target.value)}
                className="min-w-48 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {catalog.map((c) => (
                  <option key={c.sku} value={c.sku}>
                    {c.nombre} — S/ {(c.precios?.venta ?? Object.values(c.precios ?? {})[0] ?? 0).toFixed(2)}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                value={selectedQty}
                onChange={(e) => setSelectedQty(Number(e.target.value) || 1)}
                className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={addLine}
                className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
              >
                Agregar
              </button>
            </div>

            {lines.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                {lines.map((l) => (
                  <div key={l.sku} className="flex items-center justify-between py-1">
                    <span>
                      {l.cantidad}x {l.nombre}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">S/ {(l.cantidad * l.precio).toFixed(2)}</span>
                      <button
                        type="button"
                        onClick={() => setLines(lines.filter((x) => x.sku !== l.sku))}
                        className="text-rose-600 hover:underline"
                      >
                        Quitar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <select
              value={saleStatus}
              onChange={(e) => setSaleStatus(e.target.value as 'ENVIADA' | 'CERRADA')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
            >
              <option value="CERRADA">Registrar como Venta Realizada</option>
              <option value="ENVIADA">Registrar como Proforma (ENVIADA)</option>
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
              >
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
