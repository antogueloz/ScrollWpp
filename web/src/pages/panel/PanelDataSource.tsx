import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { api, type ColumnMapping, type DataSourceType, type TenantSummary } from '../../api/client';

const EMPTY_MAPPING: ColumnMapping = { sku: '', nombre: '', categoria: '', stock: '', precios: {}, atributos: {} };

export function PanelDataSource() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();

  const [type, setType] = useState<DataSourceType>(tenant.data_source_type ?? 'excel');
  const [allowedTypes, setAllowedTypes] = useState<DataSourceType[]>(['mysql', 'excel', 'access']);
  const [accessSupported, setAccessSupported] = useState(true);

  const [file, setFile] = useState('');
  const [sheet, setSheet] = useState('');
  const [headerRow, setHeaderRow] = useState(1);
  const [defaultCategoria, setDefaultCategoria] = useState('');
  const [showAdvancedMapping, setShowAdvancedMapping] = useState(false);
  const [syncedBanner, setSyncedBanner] = useState<{ count: number; categoria?: string } | null>(null);

  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('3306');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [database, setDatabase] = useState('');
  const [table, setTable] = useState('');

  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [headers, setHeaders] = useState<string[]>([]);
  const [preview, setPreview] = useState<Record<string, unknown>[]>([]);

  const [newAttrKey, setNewAttrKey] = useState('');
  const [newAttrCol, setNewAttrCol] = useState('');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getDatasource()
      .then((res) => {
        if (!res) return;
        setAllowedTypes(res.allowedTypes);
        setAccessSupported(res.accessSupportedOnPlatform);
        if (res.type) setType(res.type);
        const cfg = res.config ?? {};
        if (typeof cfg.file === 'string') setFile(cfg.file);
        if (typeof cfg.sheet === 'string') setSheet(cfg.sheet);
        if (typeof cfg.headerRow === 'number') setHeaderRow(cfg.headerRow);
        if (typeof cfg.defaultCategoria === 'string') setDefaultCategoria(cfg.defaultCategoria);
        if (res.type && res.type !== 'excel') setShowAdvancedMapping(true);
        if (typeof cfg.host === 'string') setHost(cfg.host);
        if (typeof cfg.port === 'number') setPort(String(cfg.port));
        if (typeof cfg.user === 'string') setUser(cfg.user);
        if (typeof cfg.password === 'string') setPassword(cfg.password);
        if (typeof cfg.database === 'string') setDatabase(cfg.database);
        if (typeof cfg.table === 'string') setTable(cfg.table);
        if (cfg.mapping && typeof cfg.mapping === 'object') {
          const m = cfg.mapping as ColumnMapping;
          setMapping({
            sku: m.sku ?? '',
            nombre: m.nombre ?? '',
            categoria: m.categoria ?? '',
            stock: m.stock ?? '',
            precios: m.precios ?? {},
            atributos: m.atributos ?? {},
          });
        }
      })
      .catch(() => {});
  }, []);

  function buildConfig(): Record<string, unknown> {
    if (type === 'excel') {
      return {
        type: 'excel',
        file,
        ...(sheet ? { sheet } : {}),
        headerRow: headerRow === 0 ? 0 : Number(headerRow) || 1,
        ...(defaultCategoria.trim() ? { defaultCategoria: defaultCategoria.trim() } : {}),
        allSheets: true,
        mapping,
      };
    }
    if (type === 'access') {
      return { type: 'access', file, table, mapping };
    }
    if (type === 'mysql' || type === 'postgresql') {
      return {
        type,
        host,
        port: Number(port) || (type === 'mysql' ? 3306 : 5432),
        user,
        password,
        database,
        table,
        mapping,
      };
    }
    return { type };
  }

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const uploaded = e.target.files?.[0];
    e.target.value = '';
    if (!uploaded) return;
    setBusy(true);
    setError('');
    setNotice('');
    setSyncedBanner(null);
    try {
      const res = await api.uploadDatasourceFile(uploaded, {
        defaultCategoria: defaultCategoria.trim() || undefined,
        autoSync: true,
      });
      setType(res.kind);
      setFile(res.storedPath);
      if (typeof res.headerRow === 'number') setHeaderRow(res.headerRow);
      if (res.defaultCategoria) setDefaultCategoria(res.defaultCategoria);
      setHeaders(res.headers);
      setPreview(res.preview);
      if (res.detectedMapping) setMapping(res.detectedMapping);

      if (res.autoSynced) {
        setSyncedBanner({ count: res.syncedItems ?? 0, categoria: res.defaultCategoria });
        setNotice(
          `Listo: se detectaron e importaron ${res.syncedItems ?? 0} productos automáticamente${
            res.defaultCategoria ? ` en la categoría "${res.defaultCategoria}"` : ''
          }.`,
        );
        await refreshTenant();
      } else if (res.syncError) {
        setShowAdvancedMapping(true);
        setError(`Archivo subido (${res.storedPath}), pero faltó mapear columnas: ${res.syncError}`);
      } else {
        setNotice(`Archivo subido (${res.storedPath}). Revisa el mapeo de columnas y guarda antes de sincronizar.`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTest() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.testDatasource(type, buildConfig());
      if (res.ok) setNotice('Conexión exitosa con la fuente de datos.');
      else setError(res.error || 'La conexión falló.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleInspect() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.inspectDatasource(type, buildConfig());
      setHeaders(res.headers);
      setPreview(res.preview);
      if (res.detectedMapping) setMapping(res.detectedMapping);
      setNotice(`Se detectaron ${res.headers.length} columnas automáticamente.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAndSync(syncAfter: boolean) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.saveDatasource(type, buildConfig());
      if (syncAfter) {
        const res = await api.syncCatalog();
        if (!res.ok) throw new Error(res.error || 'Error al sincronizar');
        setNotice(`Configuración guardada y catálogo sincronizado (${res.items} productos).`);
      } else {
        setNotice('Configuración de fuente de datos guardada.');
      }
      await refreshTenant();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const allSources: { id: DataSourceType; label: string; premium?: boolean }[] = [
    { id: 'excel', label: 'Excel (.xlsx)' },
    { id: 'mysql', label: 'MySQL' },
    { id: 'access', label: 'Access (.mdb/.accdb)' },
    { id: 'postgresql', label: 'PostgreSQL', premium: true },
    { id: 'firebase', label: 'Firebase', premium: true },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Fuente de datos y mapeo de columnas</h1>
        <p className="text-sm text-slate-500">
          Plan actual: <strong>{tenant.plan}</strong>. Conecta tu catálogo y normalízalo sin exponer tablas internas.
        </p>
      </div>

      <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 text-xs text-slate-700">
        <div className="flex items-center gap-1.5 font-semibold text-blue-900">
          <Icon icon="lucide:info" className="h-4 w-4 text-blue-600" />
          Recuerda qué debe tener cada producto nuevo en tu archivo o base de datos:
        </div>
        <p className="mt-1 text-slate-600">
          <strong>Código (SKU)</strong> único, <strong>Nombre del producto</strong> (claro con marca y modelo), <strong>Categoría</strong>, <strong>Precio de venta</strong> al público y <strong>Stock</strong> disponible.
        </p>
      </div>

      {notice && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <span>{notice}</span>
          {syncedBanner && (
            <Link
              to="/panel/catalogo"
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Ver {syncedBanner.count} productos en Catálogo
              <Icon icon="lucide:arrow-right" className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">1. Tipo de conector</h2>
        <div className="flex flex-wrap gap-2">
          {allSources.map((s) => {
            const allowed = allowedTypes.includes(s.id);
            const selected = type === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!allowed}
                onClick={() => {
                  setType(s.id);
                  if (s.id === 'mysql') setPort('3306');
                  if (s.id === 'postgresql') setPort('5432');
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  selected
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : allowed
                      ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      : 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                }`}
              >
                {s.label}
                {s.premium && !allowed && <Icon icon="lucide:lock" className="h-3.5 w-3.5" />}
              </button>
            );
          })}
        </div>
        {type === 'access' && !accessSupported && (
          <p className="mt-2 text-xs text-amber-700">
            Nota: este servidor corre en Linux; Access ADO solo funciona en Windows. Exporta tu tabla a Excel (.xlsx).
          </p>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-4 text-sm font-semibold text-slate-900">2. Parámetros de conexión o archivo</h2>

        {(type === 'excel' || type === 'access') && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
                <Icon icon={busy ? 'lucide:loader-2' : 'lucide:upload'} className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
                {type === 'excel' ? 'Subir archivo Excel (.xlsx / .csv) e importar' : 'Subir archivo .accdb / .mdb'}
                <input
                  type="file"
                  accept={type === 'excel' ? '.xlsx,.csv' : '.accdb,.mdb'}
                  disabled={busy}
                  onChange={handleUpload}
                  className="hidden"
                />
              </label>
              <span className="text-xs text-slate-500">Ruta actual: {file || 'ninguna'}</span>
            </div>

            {type === 'excel' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Categoría por defecto (opcional, ej. PANTALLAS)
                </label>
                <input
                  type="text"
                  value={defaultCategoria}
                  onChange={(e) => setDefaultCategoria(e.target.value)}
                  placeholder="Ej. PANTALLAS (se usa si tu Excel no tiene columna de categoría)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700">Ruta de archivo</label>
                <input type="text" value={file} onChange={(e) => setFile(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              </div>
              {type === 'excel' ? (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Fila de encabezados</label>
                  <input
                    type="number"
                    min={0}
                    value={headerRow}
                    onChange={(e) => setHeaderRow(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Nombre de tabla Access</label>
                  <input type="text" value={table} onChange={(e) => setTable(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
                </div>
              )}
            </div>
          </div>
        )}

        {(type === 'mysql' || type === 'postgresql') && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Host</label>
              <input type="text" value={host} onChange={(e) => setHost(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Puerto</label>
              <input type="text" value={port} onChange={(e) => setPort(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Base de datos</label>
              <input type="text" value={database} onChange={(e) => setDatabase(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Usuario</label>
              <input type="text" value={user} onChange={(e) => setUser(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Contraseña</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Tabla / Vista</label>
              <input type="text" value={table} onChange={(e) => setTable(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Icon icon="lucide:plug" className="h-3.5 w-3.5" />
            Probar conexión
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleInspect}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Icon icon="lucide:wand-sparkles" className="h-3.5 w-3.5" />
            Detectar columnas
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              3. Ajuste manual de columnas {type === 'excel' ? '(opcional — ya se detecta solo)' : ''}
            </h2>
          </div>
          {type === 'excel' && (
            <button
              type="button"
              onClick={() => setShowAdvancedMapping((v) => !v)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {showAdvancedMapping ? 'Ocultar ajuste manual' : 'Editar columnas manualmente'}
            </button>
          )}
        </div>

        {(showAdvancedMapping || type !== 'excel') && (
          <>

        {headers.length > 0 && (
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            <strong>Columnas detectadas:</strong> {headers.join(', ')}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          {(['sku', 'nombre', 'categoria', 'stock'] as const).map((field) => (
            <div key={field}>
              <label className="mb-1 block text-xs font-medium uppercase text-slate-600">{field}</label>
              <input
                type="text"
                value={mapping[field] ?? ''}
                onChange={(e) => setMapping({ ...mapping, [field]: e.target.value })}
                placeholder={`Columna para ${field}`}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          ))}
          <div>
            <label className="mb-1 block text-xs font-medium uppercase text-slate-600">Precio de venta</label>
            <input
              type="text"
              value={mapping.precios?.venta ?? Object.values(mapping.precios ?? {})[0] ?? ''}
              onChange={(e) =>
                setMapping({
                  ...mapping,
                  precios: e.target.value.trim() ? { venta: e.target.value } : {},
                })
              }
              placeholder="Ej. PRECIO_VENTA"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Atributos adicionales según el giro</h3>
          {Object.entries(mapping.atributos).map(([k, col]) => (
            <div key={k} className="flex items-center gap-2 text-xs">
              <span className="w-28 truncate rounded bg-slate-100 px-2 py-1 font-medium">{k}</span>
              <span className="text-slate-400">-&gt;</span>
              <span className="flex-1 truncate rounded border border-slate-200 px-2 py-1">{col}</span>
              <button
                type="button"
                onClick={() => {
                  const next = { ...mapping.atributos };
                  delete next[k];
                  setMapping({ ...mapping, atributos: next });
                }}
                className="text-rose-600 hover:underline"
              >
                Quitar
              </button>
            </div>
          ))}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <input
              type="text"
              placeholder="atributo (ej. marca, especialidad)"
              value={newAttrKey}
              onChange={(e) => setNewAttrKey(e.target.value)}
              className="w-40 rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <input
              type="text"
              placeholder="columna (ej. MARCA)"
              value={newAttrCol}
              onChange={(e) => setNewAttrCol(e.target.value)}
              className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <button
              type="button"
              onClick={() => {
                if (!newAttrKey.trim() || !newAttrCol.trim()) return;
                setMapping({ ...mapping, atributos: { ...mapping.atributos, [newAttrKey.trim()]: newAttrCol.trim() } });
                setNewAttrKey('');
                setNewAttrCol('');
              }}
              className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-white"
            >
              Agregar
            </button>
          </div>
        </div>

        {preview.length > 0 && (
          <div tabIndex={0} role="region" aria-label="Vista previa de registros" className="table-wrapper rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {headers.map((h) => (
                    <th key={h} className="border-b border-slate-200 px-2.5 py-2 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.map((row, idx) => (
                  <tr key={idx}>
                    {headers.map((h) => (
                      <td key={h} className="px-2.5 py-1.5 whitespace-nowrap text-slate-700">
                        {String(row[h] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

          </>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveAndSync(false)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Guardar configuración
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveAndSync(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
          >
            <Icon icon="lucide:refresh-cw" className="h-4 w-4" />
            Guardar y sincronizar catálogo
          </button>
        </div>
      </section>
    </div>
  );
}
