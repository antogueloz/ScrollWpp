import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { api, type CatalogItem, type CatalogPdfConfig, type TenantSummary, type VolumeDiscountRule } from '../../api/client';
import { ModalDialog } from '../../components/ModalDialog';
import { ProductDemandPanel } from '../../components/ProductDemandPanel';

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
  const [precio, setPrecio] = useState('');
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

  // Importación rápida de Excel / CSV
  const [importOpen, setImportOpen] = useState(false);
  const [importCat, setImportCat] = useState('');
  const [importingExcel, setImportingExcel] = useState(false);
  const [importErr, setImportErr] = useState('');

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
    setPrecio('');
    setStock('10');
    setIsService(false);
    setError('');
    setModalOpen(true);
  }

  function openEdit(it: CatalogItem) {
    const p = getSellingPrice(it);
    setEditingSku(it.sku);
    setSku(it.sku);
    setNombre(it.nombre);
    setCatInput(it.categoria || 'General');
    setMarcaInput(it.atributos?.marca || it.atributos?.Marca || '');
    setModeloInput(it.atributos?.modelo || it.atributos?.Modelo || '');
    setCalidadInput(it.atributos?.calidad || it.atributos?.Calidad || '');
    setExtraAttrs(it.atributos ?? {});
    setPrecio(p !== null ? String(p) : '');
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

      await api.saveCatalogItem({
        sku: sku.trim(),
        nombre: nombre.trim(),
        categoria: catInput.trim() || 'General',
        precio_venta: Number(precio) || 0,
        stock: isService ? null : Number(stock || 0),
        atributos: mergedAttrs,
      });
      setModalOpen(false);
      setNotice(editingSku ? `Producto "${nombre.trim()}" actualizado.` : `Producto "${nombre.trim()}" agregado al catálogo.`);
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

  async function handleQuickExcelImport(e: ChangeEvent<HTMLInputElement>) {
    const uploaded = e.target.files?.[0];
    e.target.value = '';
    if (!uploaded) return;
    setImportingExcel(true);
    setImportErr('');
    setError('');
    setNotice('');
    try {
      const res = await api.uploadDatasourceFile(uploaded, {
        defaultCategoria: importCat.trim() || undefined,
        autoSync: true,
      });
      if (res.autoSynced) {
        setImportOpen(false);
        setNotice(
          `Listo: se detectaron e importaron ${res.syncedItems ?? 0} productos automáticamente${
            res.defaultCategoria ? ` (categoría base: ${res.defaultCategoria})` : ''
          }.`,
        );
        await Promise.all([load(), refreshTenant()]);
      } else {
        setImportErr(
          res.syncError ||
            'Se subió el archivo, pero no se pudo detectar la columna de nombre o precio. Revisa en Fuente de Datos.',
        );
      }
    } catch (err) {
      setImportErr((err as Error).message);
    } finally {
      setImportingExcel(false);
    }
  }

  function downloadSampleCsv() {
    const csv = [
      'CODIGO,MARCA,MODELO,CALIDAD,CATEGORIA,PRECIO,STOCK',
      'PAN-SAM-A15-INCELL,Samsung,A15,Incell C/M,PANTALLAS,60.00,24',
      'PAN-SAM-A21S-ORIG,Samsung,A21s,Original,PANTALLAS,115.00,12',
      'PAN-XI-RN12-OLED,Xiaomi,Redmi Note 12,OLED,PANTALLAS,140.00,8',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-catalogo-ejemplo.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Catálogo de Productos y Servicios</h1>
          <p className="text-sm text-slate-500">
            Catálogo con precio de venta al público, listo para responder consultas, hacer cuentas y generar proformas PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setConfigOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Icon icon="lucide:sliders-horizontal" className="h-4 w-4 text-blue-600" />
            Catálogo PDF y Descuentos
            {discountRules.filter((r) => r.activo).length > 0 && (
              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                {discountRules.filter((r) => r.activo).length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => api.openCatalogPdf(tenant.slug).catch((e) => setError((e as Error).message))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100"
          >
            <Icon icon="lucide:eye" className="h-4 w-4" />
            Vista previa PDF
          </button>
          <button
            type="button"
            onClick={() => {
              setImportErr('');
              setImportOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
          >
            <Icon icon="lucide:file-up" className="h-4 w-4" />
            Importar Excel
          </button>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Icon icon="lucide:plus" className="h-4 w-4" />
            Nuevo producto
          </button>
        </div>
      </div>

      {configOpen && (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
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
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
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
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                Solo Marca, Modelo y Precio
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Checkboxes de columnas del Catálogo PDF */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">Columnas permitidas en el Catálogo PDF</span>
                <label className="flex items-center gap-1.5 text-xs font-medium text-blue-700">
                  <input
                    type="checkbox"
                    checked={pdfCfg.habilitado}
                    onChange={(e) => setPdfCfg((p) => ({ ...p, habilitado: e.target.checked }))}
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
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 hover:border-blue-300"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(pdfCfg[opt.key as keyof CatalogPdfConfig])}
                      onChange={(e) => setPdfCfg((p) => ({ ...p, [opt.key]: e.target.checked }))}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Reglas de descuentos por cantidad */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Icon icon="lucide:percent" className="h-3.5 w-3.5 text-emerald-600" />
                  Descuentos por cantidad / volumen
                </span>
                <button
                  type="button"
                  onClick={addDiscountRule}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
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
                    <div key={rule.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-xs sm:grid-cols-12 sm:items-center">
                      <div className="sm:col-span-3">
                        <select
                          value={rule.aplica_a}
                          onChange={(e) => {
                            const val = e.target.value as VolumeDiscountRule['aplica_a'];
                            setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, aplica_a: val } : r)));
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                        >
                          <option value="categoria">Categoría</option>
                          <option value="todo">Todo el catálogo</option>
                          <option value="sku">Producto (SKU)</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        {rule.aplica_a === 'todo' ? (
                          <span className="text-[11px] text-slate-400">Aplica a todo</span>
                        ) : (
                          <input
                            list={rule.aplica_a === 'categoria' ? 'catalog-cats-list' : undefined}
                            value={rule.valor_filtro ?? ''}
                            onChange={(e) =>
                              setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, valor_filtro: e.target.value } : r)))
                            }
                            placeholder={rule.aplica_a === 'categoria' ? 'Ej. Pantallas' : 'Ej. SCR-A15'}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-1 sm:col-span-2">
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
                          className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <span className="text-[10px] text-slate-500">unid+</span>
                      </div>
                      <div className="flex items-center gap-1 sm:col-span-3">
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
                          className="w-16 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <select
                          value={rule.tipo_descuento}
                          onChange={(e) => {
                            const val = e.target.value as VolumeDiscountRule['tipo_descuento'];
                            setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, tipo_descuento: val } : r)));
                          }}
                          className="w-full rounded border border-slate-300 px-1.5 py-1 text-[11px]"
                        >
                          <option value="porcentaje">% total</option>
                          <option value="monto_fijo_unidad">{tenant.currency_symbol} c/u</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-end gap-1 sm:col-span-1">
                        <input
                          type="checkbox"
                          checked={rule.activo}
                          title="Regla activa"
                          onChange={(e) =>
                            setDiscountRules((prev) => prev.map((r, i) => (i === idx ? { ...r, activo: e.target.checked } : r)))
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setDiscountRules((prev) => prev.filter((_, i) => i !== idx))}
                          title="Quitar regla"
                          className="rounded p-1 text-rose-600 hover:bg-rose-50"
                        >
                          <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                        </button>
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

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => api.openCatalogPdf(tenant.slug).catch((e) => setError((e as Error).message))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
              Descargar vista previa PDF
            </button>
            <button
              type="button"
              disabled={savingCfg}
              onClick={handleSaveCatalogConfig}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
            >
              <Icon icon="lucide:save" className="h-3.5 w-3.5" />
              {savingCfg ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
        </section>
      )}

      <ProductDemandPanel />

      {/* Guía rápida de requisitos de cada producto */}
      <section className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 text-xs text-slate-700">
        <div className="flex items-center gap-2 font-semibold text-blue-900">
          <Icon icon="lucide:info" className="h-4 w-4 text-blue-600" />
          Guía rápida: ¿Qué debe tener cada producto nuevo?
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-lg bg-white/80 p-2.5">
            <div className="font-semibold text-slate-900">1. Código (SKU)</div>
            <div className="text-[11px] text-slate-600">Identificador único (ej. PROD-001).</div>
          </div>
          <div className="rounded-lg bg-white/80 p-2.5">
            <div className="font-semibold text-slate-900">2. Nombre claro</div>
            <div className="text-[11px] text-slate-600">Modelo y marca tal como lo buscan por WhatsApp.</div>
          </div>
          <div className="rounded-lg bg-white/80 p-2.5">
            <div className="font-semibold text-slate-900">3. Categoría</div>
            <div className="text-[11px] text-slate-600">Familia o rubro para ordenar el catálogo.</div>
          </div>
          <div className="rounded-lg bg-white/80 p-2.5">
            <div className="font-semibold text-slate-900">4. Precio de venta</div>
            <div className="text-[11px] text-slate-600">Precio final al público para proformas.</div>
          </div>
          <div className="rounded-lg bg-white/80 p-2.5">
            <div className="font-semibold text-slate-900">5. Stock</div>
            <div className="text-[11px] text-slate-600">Unidades disponibles (o marca Servicio).</div>
          </div>
        </div>
      </section>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">{error}</div>}

      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
            <Icon icon="lucide:search" className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar producto, servicio o código..."
              className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-9 text-sm"
            />
          </div>
          <select
            value={categoria}
            onChange={(e) => {
              setCategoria(e.target.value);
              setPage(1);
            }}
            aria-label="Filtrar por categoría"
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
          >
            <option value="">Todas las categorías ({total})</option>
            {categorias.map((c) => (
              <option key={c.categoria} value={c.categoria}>
                {c.categoria} ({c.count})
              </option>
            ))}
          </select>
        </div>

        <div className="divide-y divide-slate-100 md:hidden">
          {items.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">No hay productos en el catálogo.</div>
          ) : (
            items.map((it) => {
              const price = getSellingPrice(it);
              return (
                <div key={it.sku} className="space-y-1.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-medium text-slate-900">{it.nombre}</div>
                    <span className="shrink-0 font-mono text-xs text-slate-500">{it.sku}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {it.categoria} · Stock: {it.stock === null ? 'Servicio' : it.stock}
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-sm font-semibold text-emerald-700 tabular-nums">
                      {price !== null ? `${tenant.currency_symbol} ${price.toFixed(2)}` : 'Consultar'}
                    </span>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => openEdit(it)} className="rounded border border-slate-200 px-2 py-1 text-xs">
                        Editar
                      </button>
                      <button type="button" onClick={() => handleDelete(it)} className="rounded border border-rose-200 px-2 py-1 text-xs text-rose-600">
                        Quitar
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div tabIndex={0} role="region" aria-label="Tabla de catálogo" className="table-wrapper hidden md:block">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="border-b border-slate-200 px-4 py-3">Código</th>
                <th className="border-b border-slate-200 px-4 py-3">Producto / Servicio</th>
                <th className="border-b border-slate-200 px-4 py-3">Categoría</th>
                <th className="border-b border-slate-200 px-4 py-3 text-right">Stock</th>
                <th className="border-b border-slate-200 px-4 py-3 text-right">Precio de venta</th>
                <th className="border-b border-slate-200 px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No hay productos en el catálogo. Usa "Nuevo producto" o importa desde Fuente de Datos.
                  </td>
                </tr>
              ) : (
                items.map((it) => {
                  const price = getSellingPrice(it);
                  return (
                    <tr key={it.sku} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{it.sku}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        <div>{it.nombre}</div>
                        {Object.keys(it.atributos).length > 0 && (
                          <div className="text-[11px] font-normal text-slate-400">
                            {Object.entries(it.atributos).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{it.categoria}</td>
                      <td className="px-4 py-2.5 text-right text-xs tabular-nums">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {it.stock !== null && (
                            <button
                              type="button"
                              onClick={() => adjustStock(it, -1)}
                              disabled={it.stock <= 0}
                              title="Restar 1 al stock"
                              className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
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
                              className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"
                            >
                              <Icon icon="lucide:plus" className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right text-xs font-semibold text-emerald-700 tabular-nums">
                        {price !== null ? `${tenant.currency_symbol} ${price.toFixed(2)}` : 'Consultar'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(it)}
                            title="Editar producto"
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                          >
                            <Icon icon="lucide:pencil" className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(it)}
                            title="Eliminar producto"
                            className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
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

        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
          <span>Total: {total} registros</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40"
            >
              Anterior
            </button>
            <span className="px-2 py-1 tabular-nums">Página {page}</span>
            <button
              type="button"
              disabled={page * 25 >= total}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40"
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
              <label className="mb-1 block text-xs font-medium text-slate-700">Código (SKU) *</label>
              <input
                required
                disabled={Boolean(editingSku)}
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Ej. PROD-001"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Categoría</label>
              <input
                value={catInput}
                onChange={(e) => setCatInput(e.target.value)}
                placeholder="Ej. Repuestos, Calzado..."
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
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Precio de venta ({tenant.currency_symbol}) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={precio}
                onChange={(e) => setPrecio(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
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

      <ModalDialog
        open={importOpen}
        onClose={() => !importingExcel && setImportOpen(false)}
        title="Importar catálogo desde Excel (.xlsx o .csv)"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-slate-700">
            <p className="font-semibold text-blue-900">Detección automática en 1 clic</p>
            <p className="mt-1">
              Sube tu Excel tal como lo tienes: solo necesita una columna con el <strong>Modelo o Nombre</strong> y otra con el <strong>Precio</strong>. También detecta automáticamente Marca, Calidad, Stock, Código y Categoría en cualquier fila o pestaña.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Categoría de estos productos (opcional, ej. PANTALLAS)
            </label>
            <input
              type="text"
              value={importCat}
              onChange={(e) => setImportCat(e.target.value)}
              placeholder="Ej. PANTALLAS (dejar vacío si tu Excel ya tiene columna o pestañas)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          {importErr && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{importErr}</div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={downloadSampleCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
              Descargar plantilla ejemplo
            </button>

            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 ${
                importingExcel ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <Icon icon={importingExcel ? 'lucide:loader-2' : 'lucide:upload'} className={`h-4 w-4 ${importingExcel ? 'animate-spin' : ''}`} />
              {importingExcel ? 'Importando...' : 'Elegir Excel (.xlsx / .csv) e importar'}
              <input
                type="file"
                accept=".xlsx,.csv"
                disabled={importingExcel}
                onChange={handleQuickExcelImport}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
