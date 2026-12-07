import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import { api, type ProductDemandItem } from '../api/client';

const REASON_META: Record<ProductDemandItem['reason'], { label: string; cls: string }> = {
  sin_modelo: { label: 'Sin modelo', cls: 'bg-amber-100 text-amber-800' },
  agotado: { label: 'Agotado', cls: 'bg-rose-100 text-rose-800' },
  stock_insuficiente: { label: 'Stock insuficiente', cls: 'bg-orange-100 text-orange-800' },
};

const STATUS_META: Record<ProductDemandItem['status'], { label: string; cls: string }> = {
  pendiente: { label: 'Pendiente', cls: 'bg-slate-100 text-slate-700' },
  por_comprar: { label: 'Por comprar', cls: 'bg-emerald-100 text-emerald-800' },
  guardado: { label: 'Guardado', cls: 'bg-blue-100 text-blue-800' },
  descartado: { label: 'Descartado', cls: 'bg-slate-200 text-slate-600' },
};

export function ProductDemandPanel() {
  const [items, setItems] = useState<ProductDemandItem[]>([]);
  const [pending, setPending] = useState(0);
  const [filter, setFilter] = useState<'abiertos' | 'all'>('abiertos');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.listProductDemand(filter);
      setItems(res.items);
      setPending(res.pending);
    } catch {
      /* ignorar error transitorio */
    }
  }, [filter]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  async function updateStatus(labelKey: string, status: ProductDemandItem['status']) {
    setBusyKey(labelKey);
    try {
      await api.setProductDemandStatus(labelKey, status);
      await load();
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="rounded-xl border border-amber-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
            <Icon icon="lucide:package-search" className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Productos solicitados por clientes (sin stock)</h2>
              {pending > 0 && (
                <span className="rounded-full bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                  {pending} pendiente{pending === 1 ? '' : 's'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Modelos o cantidades que los clientes pidieron y no tuviste disponibles. Decide si comprarlos, guardarlos o descartarlos.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setFilter('abiertos')}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              filter === 'abiertos' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Abiertos
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              filter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Todos
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-3 text-center text-xs text-slate-500">
          Aún no hay pedidos de productos que no tengas en catálogo.
        </p>
      ) : (
        <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-100">
          {items.map((item) => {
            const reasonMeta = REASON_META[item.reason] ?? REASON_META.sin_modelo;
            const statusMeta = STATUS_META[item.status] ?? STATUS_META.pendiente;
            const isBusy = busyKey === item.label_key;
            return (
              <div key={item.label_key} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{item.label}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${reasonMeta.cls}`}>
                      {reasonMeta.label}
                    </span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.cls}`}>
                      {statusMeta.label}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {item.requests} solicitud{item.requests === 1 ? '' : 'es'} · total {item.total_qty} unid.
                    {item.customers.length > 0 ? ` · Clientes: ${item.customers.join(', ')}` : ''}
                    {` · Último: ${new Date(item.last_at).toLocaleString('es-PE')}`}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => updateStatus(item.label_key, 'por_comprar')}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <Icon icon="lucide:shopping-cart" className="h-3.5 w-3.5" />
                    Por comprar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => updateStatus(item.label_key, 'guardado')}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                  >
                    <Icon icon="lucide:bookmark" className="h-3.5 w-3.5" />
                    Guardar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => updateStatus(item.label_key, 'descartado')}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <Icon icon="lucide:x" className="h-3.5 w-3.5" />
                    Descartar
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
