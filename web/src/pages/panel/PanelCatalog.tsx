import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import {
  api,
  type CatalogItem,
  type CatalogPdfConfig,
  type PriceColumnMeta,
  type TenantSummary,
  type VolumeDiscountRule,
} from '../../api/client';
import { ModalDialog } from '../../components/ModalDialog';
import { ProductDemandPanel } from '../../components/ProductDemandPanel';
import { StatusBadge } from '../../components/StatusBadge';

export function PanelCatalog() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [categoria, setCategoria] = useState('');
  const [categorias, setCategorias] = useState<{ categoria: string; count: number }[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Modal nuevo / editar producto
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [sku, setSku] = useState('');
  const [nombre, setNombre] = useState('');
  const [catInput, setCatInput] = useState('General');
  const [marcaInput, setMarcaInput] = useState('');
  const [modeloInput, setModeloInput] = useState('');
  const [calidadInput, setCalidadInput] = useState('');
  const [extraAttrs, setExtraAttrs] = useState<Record<string, string>>({});
  const [formPrecios, setFormPrecios] = useState<Record<string, string>>({});
  const [priceMeta, setPriceMeta] = useState<Record<string, PriceColumnMeta>>({
    venta: { label: 'Precio de venta', tier: 'minoreo' },
  });
  const [stock, setStock] = useState('');
  const [isService, setIsService] = useState(false);
  const [saving, setSaving] = useState(false);

  // Configuración de Catálogo PDF y Descuentos por Cantidad
  const [configOpen, setConfigOpen] = useState(false);
  const [pdfCfg, setPdfCfg] = useState<Required<CatalogPdfConfig>>({
    habilitado: true,
    solo_con_stock: true,
    mostrar_marca: true,
    mostrar_modelo: true,
    mostrar_calidad: true,
    mostrar_stock: true,
    mostrar_precio: true,
    mostrar_descuentos: true,
    mostrar_sku: false,
    mostrar_nombre: false,
  });
  const [discountRules, setDiscountRules] = useState<VolumeDiscountRule[]>([]);
  const [savingCfg, setSavingCfg] = useState(false);

  useEffect(() => {
    const raw = tenant.business_profile?.catalogo_pdf ?? {};
    setPdfCfg({
      habilitado: raw.habilitado !== false,
      solo_con_stock: raw.solo_con_stock !== false,
      mostrar_marca: raw.mostrar_marca !== false,
      mostrar_modelo: raw.mostrar_modelo !== false,
      mostrar_calidad: raw.mostrar_calidad !== false,
      mostrar_stock: raw.mostrar_stock !== false,
      mostrar_precio: raw.mostrar_precio !== false,
      mostrar_descuentos: raw.mostrar_descuentos !== false,
      mostrar_sku: raw.mostrar_sku === true,
      mostrar_nombre: raw.mostrar_nombre === true,
    });
    setDiscountRules(Array.isArray(tenant.business_profile?.reglas_descuento) ? tenant.business_profile.reglas_descuento : []);
  }, [tenant]);

  const load = useCallback(async () => {
    const res = await api.getCatalog({ q: q.trim() || undefined, categoria: categoria || undefined, page });
    setItems(res.items);
    setTotal(res.total);
    setCategorias(res.categorias);
    if (res.priceMeta && Object.keys(res.priceMeta).length > 0) {
      setPriceMeta(res.priceMeta);
    }
  }, [q, categoria, page]);

  useEffect(() => {
    load();
  }, [load]);

  function getSellingPrice(it: CatalogItem): number | null {
    if (typeof it.precios?.venta === 'number') return it.precios.venta;
    const first = Object.values(it.precios ?? {})[0];
    return typeof first === 'number' ? first : null;
  }

  function openNew() {
    setEditingSku(null);
    setSku('');
    setNombre('');
    setCatInput('General');
    setMarcaInput('');
    setModeloInput('');
    setCalidadInput('');
    setExtraAttrs({});
    const initialPrecios: Record<string, string> = {};
    for (const key of Object.keys(priceMeta)) {
      initialPrecios[key] = '';
    }
    setFormPrecios(initialPrecios);
    setStock('10');
    setIsService(false);
    setError('');
    setModalOpen(true);
  }

  function openEdit(it: CatalogItem) {
    setEditingSku(it.sku);
    setSku(it.sku);
    setNombre(it.nombre);
    setCatInput(it.categoria || 'General');
    setMarcaInput(it.atributos?.marca || it.atributos?.Marca || '');
    setModeloInput(it.atributos?.modelo || it.atributos?.Modelo || '');
    setCalidadInput(it.atributos?.calidad || it.atributos?.Calidad || '');
    setExtraAttrs(it.atributos ?? {});
    const nextFormPrecios: Record<string, string> = {};
    const allKeys = new Set([...Object.keys(priceMeta), ...Object.keys(it.precios ?? {})]);
    for (const key of allKeys) {
      const val = it.precios?.[key];
      nextFormPrecios[key] = typeof val === 'number' ? String(val) : '';
    }
    setFormPrecios(nextFormPrecios);
    setIsService(it.stock === null);
    setStock(it.stock === null ? '' : String(it.stock));
    setError('');
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const mergedAttrs: Record<string, string> = { ...extraAttrs };
      if (marcaInput.trim()) mergedAttrs.marca = marcaInput.trim();
      else delete mergedAttrs.marca;
      if (modeloInput.trim()) mergedAttrs.modelo = modeloInput.trim();
      else delete mergedAttrs.modelo;
      if (calidadInput.trim()) mergedAttrs.calidad = calidadInput.trim();
      else delete mergedAttrs.calidad;

      const mergedPrecios: Record<string, number> = {};
      for (const [k, raw] of Object.entries(formPrecios)) {
        const val = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(val) && val >= 0) {
          mergedPrecios[k] = val;
        }
      }
      if (Object.keys(mergedPrecios).length === 0) {
        throw new Error('Ingresa al menos un precio válido para guardar el producto.');
      }
      const primaryPrice = mergedPrecios.venta ?? Object.values(mergedPrecios)[0] ?? 0;

      const res = await api.saveCatalogItem({
        ...(sku.trim() ? { sku: sku.trim() } : {}),
        nombre: nombre.trim(),
        categoria: catInput.trim() || 'General',
        precio_venta: primaryPrice,
        precios: mergedPrecios,
        stock: isService ? null : Number(stock || 0),
        atributos: mergedAttrs,
      });
      setModalOpen(false);
      setNotice(
        editingSku
          ? `Producto "${res.item.nombre}" actualizado.`
          : `Producto "${res.item.nombre}" agregado con SKU ${res.item.sku}.`,
      );
      await Promise.all([load(), refreshTenant()]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCatalogConfig() {
    setSavingCfg(true);
    setError('');
    setNotice('');
    try {
      const cleanRules = discountRules
        .map((r) => ({
          ...r,
          cantidad_minima: Math.max(1, Math.round(Number(r.cantidad_minima) || 1)),
          valor_descuento: Math.max(0, Number(r.valor_descuento) || 0),
          valor_filtro: r.aplica_a === 'todo' ? undefined : (r.valor_filtro ?? '').trim(),
        }))
        .filter((r) => r.valor_descuento > 0 && (r.aplica_a === 'todo' || Boolean(r.valor_filtro)));

      await api.updatePanelMe({
        business_profile: {
          ...tenant.business_profile,
          catalogo_pdf: pdfCfg,
          reglas_descuento: cleanRules,
        },
      });
      await refreshTenant();
      setNotice('Configuración de Catálogo PDF y Descuentos por Cantidad guardada.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingCfg(false);
    }
  }

  function addDiscountRule() {
    setDiscountRules((prev) => [
      ...prev,
      {
        id: `desc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        activo: true,
        aplica_a: 'categoria',
        valor_filtro: categorias[0]?.categoria || 'Pantallas',
        cantidad_minima: 30,
        tipo_descuento: 'porcentaje',
        valor_descuento: 10,
      },
    ]);
  }

  async function handleDelete(it: CatalogItem) {
    if (!window.confirm(`¿Eliminar "${it.nombre}" del catálogo?`)) return;
    try {
      await api.deleteCatalogItem(it.sku);
      setNotice(`Producto "${it.nombre}" eliminado.`);
      await Promise.all([load(), refreshTenant()]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function adjustStock(it: CatalogItem, delta: number) {
    if (it.stock === null) return;
    const next = Math.max(0, it.stock + delta);
    try {
      const res = await api.updateCatalogStock(it.sku, next);
      setItems((prev) => prev.map((row) => (row.sku === it.sku ? res.item : row)));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function stockBadge(stock: number | null) {
    if (stock === null) {
      return <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">Servicio</span>;
    }
    if (stock <= 0) {
      return <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">Agotado: 0</span>;
    }
    if (stock <= 5) {
      return <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Stock bajo: {stock}</span>;
    }
    return <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">{stock} unid.</span>;
  }

  return (
    <div className="section-responsive">
      <div className="page-header">
        <div>
          <h1 className="text-responsive-xl font-semibold text-slate-900">Inventario y Catálogo</h1>
          <p className="text-sm text-slate-500">
            Administra tus productos, stock y tarifas activas listas para cotizar y emitir proformas PDF. La estructura de archivos e importación se configura en Fuente de Datos.
          </p>
        </div>
        <div className="action-bar-group">
          <button
            type="button"
            onClick={() => setConfigOpen((v) => !v)}
            className="btn btn-secondary btn-sm touch-target"
          >
            <Icon icon="lucide:sliders-horizontal" className="h-4 w-4 text-blue-600" />
            Catálogo PDF y Descuentos
            {discountRules.filter((r) => r.activo).length > 0 && (
              <span className="badge bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 ml-1">
                {discountRules.filter((r) => r.activo).length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => api.openCatalogPdf(tenant.slug).catch((e) => setError((e as Error).message))}
            className="btn btn-secondary btn-sm touch-target border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
          >
            <Icon icon="lucide:eye" className="h-4 w-4" />
            Vista previa PDF
          </button>
          <Link
            to="/panel/fuente-datos"
            className="btn btn-secondary btn-sm touch-target"
          >
            <Icon icon="lucide:database" className="h-4 w-4 text-slate-500" />
            Fuente de Datos
          </Link>
          <button
            type="button"
            onClick={openNew}
            className="btn btn-primary btn-sm touch-target"
          >
            <Icon icon="lucide:plus" className="h-4 w-4" />
            Nuevo producto
          </button>
        </div>
      </div>

      {configOpen && (
        <section className="card space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Icon icon="lucide:file-spreadsheet" className="h-4 w-4 text-blue-600" />
                Catálogo PDF por WhatsApp y Descuentos por Cantidad
              </h2>
              <p className="text-xs text-slate-500">
                Define qué columnas puede enviar el chatbot en el PDF cuando el cliente pida catálogo, y configura descuentos automáticos por volumen.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setPdfCfg((p) => ({
                    ...p,
                    mostrar_marca: true,
                    mostrar_modelo: true,
                    mostrar_calidad: true,
                    mostrar_stock: true,
                    mostrar_precio: true,
                    mostrar_descuentos: true,
                  }))
                }
                className="btn btn-secondary btn-sm text-[11px] touch-target"
              >
                Todo (Marca, Modelo, Calidad, Stock, Precio)
              </button>
              <button
                type="button"
                onClick={() =>
                  setPdfCfg((p) => ({
                    ...p,
                    mostrar_marca: true,
                    mostrar_modelo: true,
                    mostrar_calidad: false,
                    mostrar_stock: false,
                    mostrar_precio: true,
                    mostrar_sku: false,
                    mostrar_nombre: false,
                  }))
                }
                className="btn btn-secondary btn-sm text-[11px] touch-target"
              >
                Solo Marca, Modelo y Precio
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Checkboxes de columnas del Catálogo PDF */}
            <div className="card-compact space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">Columnas permitidas en el Catálogo PDF</span>
                <label className="flex items-center gap-1.5 text-xs font-medium text-blue-700 touch-target">
                  <input
                    type="checkbox"
                    checked={pdfCfg.habilitado}
                    onChange={(e) => setPdfCfg((p) => ({ ...p, habilitado: e.target.checked }))}
                    className="h-4 w-4"
                  />
                  Enviar PDF al pedir catálogo
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-slate-700 sm:grid-cols-3">
                {[
                  { key: 'mostrar_marca', label: 'Marca' },
                  { key: 'mostrar_modelo', label: 'Modelo' },
                  { key: 'mostrar_calidad', label: 'Calidad' },
                  { key: 'mostrar_stock', label: 'Stock' },
                  { key: 'mostrar_precio', label: 'Precio' },
                  { key: 'mostrar_descuentos', label: 'Descuentos x cant.' },
                  { key: 'mostrar_sku', label: 'Código SKU' },
                  { key: 'mostrar_nombre', label: 'Nombre completo' },
                  { key: 'solo_con_stock', label: 'Ocultar agotados' },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 hover:border-blue-300 touch-target"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(pdfCfg[opt.key as keyof CatalogPdfConfig])}
                      onChange={(e) => setPdfCfg((p) => ({ ...p, [opt.key]: e.target.checked }))}
                      className="h-4 w-4"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Reglas de descuentos por cantidad */}
            <div className="card-compact space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Icon icon="lucide:percent" className="h-3.5 w-3.5 text-emerald-600" />
                  Descuentos por cantidad / volumen
                </span>
                <button
                  type="button"
                  onClick={addDiscountRule}
                  className="btn btn-secondary btn-sm border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 touch-target"
                >
                  <Icon icon="lucide:plus" className="h-3 w-3" />
                  Agregar regla
                </button>
              </div>

              {discountRules.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-white p-3 text-center text-xs text-slate-500">
                  No hay descuentos por volumen configurados. Ejemplo: si lleva 30 pantallas, 10% de descuento del total.
                </div>
              ) : (
                <div className="space-y-2">
                  {discountRules.map((rule, idx) => (
                    <div key={rule.id} className="card-compact p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Aplica a</label>
                          <select
                            value={rule.aplica_a}
                            onChange={(e) => {
                              const val = e.target.value as VolumeDiscountRule['aplica_a'];
                              setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, aplica_a: val } : r)));
                            }}
                            className="form-input text-xs"
                          >
                            <option value="categoria">Categoría</option>
                            <option value="todo">Todo el catálogo</option>
                            <option value="sku">Producto (SKU)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            {rule.aplica_a === 'todo' ? 'Aplica a todo' : 'Valor'}
                          </label>
                          {rule.aplica_a === 'todo' ? (
                            <span className="text-[11px] text-slate-400 block py-1.5">Aplica a todo el catálogo</span>
                          ) : (
                            <input
                              list={rule.aplica_a === 'categoria' ? 'catalog-cats-list' : undefined}
                              value={rule.valor_filtro ?? ''}
                              onChange={(e) =>
                                setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, valor_filtro: e.target.value } : r)))
                              }
                              placeholder={rule.aplica_a === 'categoria' ? 'Ej. Pantallas' : 'Ej. SCR-A15'}
                              className="form-input text-xs"
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Mínimo</label>
                          <input
                            type="number"
                            min={1}
                            value={rule.cantidad_minima}
                            onChange={(e) =>
                              setDiscountRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, cantidad_minima: Number(e.target.value) } : r)),
                              )
                            }
                            title="Cantidad mínima"
                            className="form-input text-xs flex-1"
                          />
                          <span className="text-[10px] text-slate-500 self-end">unid+</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Descuento</label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            value={rule.valor_descuento}
                            onChange={(e) =>
                              setDiscountRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, valor_descuento: Number(e.target.value) } : r)),
                              )
                            }
                            className="form-input text-xs w-16"
                          />
                          <select
                            value={rule.tipo_descuento}
                            onChange={(e) => {
                              const val = e.target.value as VolumeDiscountRule['tipo_descuento'];
                              setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, tipo_descuento: val } : r)));
                            }}
                            className="form-input text-[11px] flex-1"
                          >
                            <option value="porcentaje">% total</option>
                            <option value="monto_fijo_unidad">{tenant.currency_symbol} c/u</option>
                          </select>
                        </div>
                        <div className="flex items-center justify-end gap-2 sm:col-span-1">
                          <label className="flex items-center gap-1.5 touch-target">
                            <input
                              type="checkbox"
                              checked={rule.activo}
                              title="Regla activa"
                              onChange={(e) =>
                                setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, activo: e.target.checked } : r)))
                              }
                              className="h-4 w-4"
                            />
                            <span className="text-[11px] text-slate-600">Activa</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => setDiscountRules((prev) => prev.filter((_, i) => i !== idx))}
                            title="Quitar regla"
                            className="icon-btn-sm text-rose-600 hover:bg-rose-50"
                          >
                            <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <datalist id="catalog-cats-list">
                    {categorias.map((c) => (
                      <option key={c.categoria} value={c.categoria} />
                    ))}
                  </datalist>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => api.openCatalogPdf(tenant.slug).catch((e) => setError((e as Error).message))}
              className="btn btn-secondary btn-sm touch-target w-full sm:w-auto"
            >
              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
              Descargar vista previa PDF
            </button>
            <button
              type="button"
              disabled={savingCfg}
              onClick={handleSaveCatalogConfig}
              className="btn btn-primary btn-sm touch-target w-full sm:w-auto"
            >
              <Icon icon="lucide:save" className="h-3.5 w-3.5" />
              {savingCfg ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
        </section>
      )}

      <ProductDemandPanel />

      {/* Guía rápida de requisitos de cada producto */}
      <section className="card border-blue-200 bg-blue-50/60">
        <div className="flex items-center gap-2 font-semibold text-blue-900">
          <Icon icon="lucide:info" className="h-4 w-4 text-blue-600" />
          Guía rápida: ¿Qué debe tener cada producto nuevo?
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <div className="card-compact p-3">
            <div className="font-semibold text-slate-900">1. Código (SKU)</div>
            <div className="text-[11px] text-slate-600">Identificador único (ej. PROD-001).</div>
          </div>
          <div className="card-compact p-3">
            <div className="font-semibold text-slate-900">2. Nombre claro</div>
            <div className="text-[11px] text-slate-600">Modelo y marca tal como lo buscan por WhatsApp.</div>
          </div>
          <div className="card-compact p-3">
            <div className="font-semibold text-slate-900">3. Categoría</div>
            <div className="text-[11px] text-slate-600">Familia o rubro para ordenar el catálogo.</div>
          </div>
          <div className="card-compact p-3">
            <div className="font-semibold text-slate-900">4. Precio de venta</div>
            <div className="text-[11px] text-slate-600">Precio final al público para proformas.</div>
          </div>
          <div className="card-compact p-3">
            <div className="font-semibold text-slate-900">5. Stock</div>
            <div className="text-[11px] text-slate-600">Unidades disponibles (o marca Servicio).</div>
          </div>
        </div>
      </section>

      {notice && <div className="alert alert-success">{notice}</div>}
      {error && <div className="alert alert-warning">{error}</div>}

      <section className="card">
        <div className="action-bar border-b border-slate-200 pb-4">
          <div className="search-input">
            <Icon icon="lucide:search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar producto, servicio o código..."
              className="search-input-field"
            />
          </div>
          <select
            value={categoria}
            onChange={(e) => {
              setCategoria(e.target.value);
              setPage(1);
            }}
            aria-label="Filtrar por categoría"
            className="form-input w-full sm:w-auto"
          >
            <option value="">Todas las categorías ({total})</option>
            {categorias.map((c) => (
              <option key={c.categoria} value={c.categoria}>
                {c.categoria} ({c.count})
              </option>
            ))}
          </select>
        </div>

        <div className="table-responsive">
          {/* Mobile Cards View */}
          <div className="table-cards md:hidden space-y-3">
            {items.length === 0 ? (
              <div className="empty-state">
                <Icon icon="lucide:package" className="h-14 w-14" />
                <div className="empty-state-title">No hay productos en el catálogo</div>
                <div className="empty-state-description">Agrega tu primer producto o configura la fuente de datos</div>
              </div>
            ) : (
              items.map((it) => (
                <article key={it.sku} className="table-card">
                  <header className="table-card-header">
                    <div className="min-w-0">
                      <div className="table-card-title">{it.nombre}</div>
                      <div className="table-card-subtitle font-mono">{it.sku}</div>
                      {Object.keys(it.atributos).length > 0 && (
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {Object.entries(it.atributos).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                        </div>
                      )}
                    </div>
                    <StatusBadge value={it.categoria} />
                  </header>
                  <div className="table-card-body">
                    <div className="table-card-row">
                      <span className="table-card-label">Stock</span>
                      <span className="table-card-value inline-flex items-center gap-1.5">
                        {it.stock !== null && (
                          <button
                            type="button"
                            onClick={() => adjustStock(it, -1)}
                            disabled={it.stock <= 0}
                            title="Restar 1 al stock"
                            className="icon-btn-sm rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                          >
                            <Icon icon="lucide:minus" className="h-3 w-3" />
                          </button>
                        )}
                        {stockBadge(it.stock)}
                        {it.stock !== null && (
                          <button
                            type="button"
                            onClick={() => adjustStock(it, 1)}
                            title="Sumar 1 al stock"
                            className="icon-btn-sm rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <Icon icon="lucide:plus" className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    </div>
                    {Object.entries(priceMeta).map(([pKey, pInfo]) => {
                      const val = it.precios?.[pKey];
                      return (
                        <div key={pKey} className="table-card-row">
                          <span className="table-card-label">
                            {pInfo.label || pKey}{' '}
                            <span className="text-[10px] text-slate-400">
                              ({pInfo.tier === 'mayoreo' ? 'Mayoreo' : pInfo.tier === 'fijo' ? 'Fijo' : 'Minoreo'})
                            </span>
                          </span>
                          <span
                            className={`table-card-value font-semibold tabular-nums ${
                              pInfo.tier === 'mayoreo' ? 'text-violet-700' : 'text-emerald-700'
                            }`}
                          >
                            {typeof val === 'number' ? `${tenant.currency_symbol} ${val.toFixed(2)}` : '—'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <footer className="table-card-actions">
                    <button
                      type="button"
                      onClick={() => openEdit(it)}
                      className="btn btn-secondary btn-sm touch-target flex-1"
                    >
                      <Icon icon="lucide:pencil" className="h-3.5 w-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(it)}
                      className="btn btn-danger btn-sm touch-target flex-1"
                    >
                      <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                      Quitar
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
                  <th className="border-b border-slate-200 px-4 py-3">Código</th>
                  <th className="border-b border-slate-200 px-4 py-3">Producto / Servicio</th>
                  <th className="border-b border-slate-200 px-4 py-3">Categoría</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right">Stock</th>
                  {Object.entries(priceMeta).map(([pKey, pInfo]) => (
                    <th key={pKey} className="border-b border-slate-200 px-4 py-3 text-right">
                      <div>{pInfo.label || pKey}</div>
                      <div className="text-[10px] font-normal normal-case text-slate-400">
                        {pInfo.tier === 'mayoreo' ? 'Mayoreo' : pInfo.tier === 'fijo' ? 'Fijo' : 'Minoreo'}
                      </div>
                    </th>
                  ))}
                  <th className="border-b border-slate-200 px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5 + Object.keys(priceMeta).length} className="px-4 py-8 text-center text-slate-500">
                      {!q && !categoria ? (
                        <div className="space-y-3">
                          <div>No hay productos en el inventario todavía.</div>
                          <div className="flex flex-wrap justify-center gap-2">
                            <Link
                              to="/panel/fuente-datos"
                              className="btn btn-secondary btn-sm touch-target"
                            >
                              <Icon icon="lucide:database" className="h-3.5 w-3.5" />
                              Configurar Fuente de Datos
                            </Link>
                            <button
                              type="button"
                              onClick={openNew}
                              className="btn btn-primary btn-sm touch-target"
                            >
                              <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                              Agregar producto manual
                            </button>
                          </div>
                        </div>
                      ) : (
                        'No se encontraron productos que coincidan con tu búsqueda.'
                      )}
                    </td>
                  </tr>
                ) : (
                  items.map((it) => {
                    return (
                      <tr key={it.sku} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-400">{it.sku}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">
                          <div>{it.nombre}</div>
                          {Object.keys(it.atributos).length > 0 && (
                            <div className="text-[11px] font-normal text-slate-400 dark:text-slate-500">
                              {Object.entries(it.atributos).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">{it.categoria}</td>
                        <td className="px-4 py-2.5 text-right text-xs tabular-nums">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {it.stock !== null && (
                              <button
                                type="button"
                                onClick={() => adjustStock(it, -1)}
                                disabled={it.stock <= 0}
                                title="Restar 1 al stock"
                                className="icon-btn-sm text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-400 dark:hover:bg-slate-700"
                              >
                                <Icon icon="lucide:minus" className="h-3 w-3" />
                              </button>
                            )}
                            {stockBadge(it.stock)}
                            {it.stock !== null && (
                              <button
                                type="button"
                                onClick={() => adjustStock(it, 1)}
                                title="Sumar 1 al stock"
                                className="icon-btn-sm text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700"
                              >
                                <Icon icon="lucide:plus" className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>
                        {Object.keys(priceMeta).map((pKey) => {
                          const val = it.precios?.[pKey];
                          return (
                            <td
                              key={pKey}
                              className={`px-4 py-2.5 text-right text-xs font-semibold tabular-nums ${
                                priceMeta[pKey]?.tier === 'mayoreo' ? 'text-violet-700' : 'text-emerald-700'
                              }`}
                            >
                              {typeof val === 'number' ? `${tenant.currency_symbol} ${val.toFixed(2)}` : '—'}
                            </td>
                          );
                        })}
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(it)}
                              title="Editar producto"
                              className="icon-btn text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700"
                            >
                              <Icon icon="lucide:pencil" className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(it)}
                              title="Eliminar producto"
                              className="icon-btn text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-900/30"
                            >
                              <Icon icon="lucide:trash-2" className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="pagination border-t border-slate-200 px-4 py-3">
          <span className="text-xs text-slate-600 dark:text-slate-400">Total: {total} registros</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn btn-secondary btn-sm touch-target"
            >
              Anterior
            </button>
            <span className="flex items-center px-2 py-1 text-xs tabular-nums text-slate-600 dark:text-slate-400">Página {page}</span>
            <button
              type="button"
              disabled={page * 25 >= total}
              onClick={() => setPage((p) => p + 1)}
              className="btn btn-secondary btn-sm touch-target"
            >
              Siguiente
            </button>
          </div>
        </div>
      </section>

      <ModalDialog open={modalOpen} onClose={() => setModalOpen(false)} title={editingSku ? 'Editar producto' : 'Registrar nuevo producto'} maxWidthClass="max-w-lg">
        <form onSubmit={handleSave} className="space-y-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            Recuerda incluir código único, nombre claro con marca/modelo, categoría, precio de venta público y stock.
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Código (SKU) <span className="font-normal text-slate-400">(opcional)</span>
              </label>
              <input
                disabled={Boolean(editingSku)}
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Automático si lo dejas vacío (ej. PANT-HON-X5B)"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs disabled:bg-slate-100"
              />
              {!editingSku && (
                <p className="mt-1 text-[10px] text-slate-500">Si no tienes SKU, el sistema genera uno único automáticamente.</p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Categoría</label>
              <input
                value={catInput}
                onChange={(e) => setCatInput(e.target.value)}
                placeholder="Ej. Pantallas, Repuestos..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nombre del producto o servicio *</label>
            <input
              required
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej. Pantalla Samsung A15 Original"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Marca</label>
              <input
                value={marcaInput}
                onChange={(e) => setMarcaInput(e.target.value)}
                placeholder="Ej. Samsung"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Modelo</label>
              <input
                value={modeloInput}
                onChange={(e) => setModeloInput(e.target.value)}
                placeholder="Ej. A15"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Calidad</label>
              <input
                value={calidadInput}
                onChange={(e) => setCalidadInput(e.target.value)}
                placeholder="Ej. Original / OLED"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from(new Set([...Object.keys(priceMeta), ...Object.keys(formPrecios)])).map((k) => {
              const info = priceMeta[k];
              const label = info?.label || k;
              const tierLabel =
                info?.tier === 'mayoreo' ? 'Mayoreo / Importador' : info?.tier === 'fijo' ? 'Precio fijo' : 'Minoreo / Público';
              return (
                <div key={k}>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {label} ({tenant.currency_symbol}) — <span className="text-[10px] text-slate-500">{tierLabel}</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formPrecios[k] ?? ''}
                    onChange={(e) => setFormPrecios((prev) => ({ ...prev, [k]: e.target.value }))}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              );
            })}
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Stock disponible</label>
            <input
              type="number"
              min="0"
              disabled={isService}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              placeholder="10"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm disabled:bg-slate-100"
            />
            <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-600">
              <input type="checkbox" checked={isService} onChange={(e) => setIsService(e.target.checked)} />
              Es un servicio (sin stock físico)
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-700">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500">
              {saving ? 'Guardando...' : 'Guardar producto'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
