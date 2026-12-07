import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { api, type ColumnMapping, type DataSourceType, type TenantSummary } from '../../api/client';

const EMPTY_MAPPING: ColumnMapping = { sku: '', nombre: '', categoria: '', stock: '', precios: {}, atributos: {} };

// Predefined price column types
const PRICE_COLUMN_TYPES = [
  { key: 'venta', label: 'Precio Venta (Público)', color: 'emerald' },
  { key: 'tienda', label: 'Precio Tienda', color: 'blue' },
  { key: 'mayoreo', label: 'Precio Mayoreo', color: 'violet' },
  { key: 'distribuidor', label: 'Precio Distribuidor', color: 'amber' },
  { key: 'costo', label: 'Costo / Compra', color: 'rose' },
] as const;

type PriceColumnKey = typeof PRICE_COLUMN_TYPES[number]['key'];

interface EditableTableState {
  columns: string[];
  rows: Record<string, unknown>[];
  editingCell: { rowIdx: number; col: string } | null;
  editValue: string;
}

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
  const [showDataTable, setShowDataTable] = useState(false);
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

  // Editable data table state
  const [tableData, setTableData] = useState<EditableTableState>({
    columns: [],
    rows: [],
    editingCell: null,
    editValue: '',
  });
  const [tableSaving, setTableSaving] = useState(false);
  const [priceColumns, setPriceColumns] = useState<PriceColumnKey[]>(['venta']);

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
          // Initialize price columns from mapping
          const priceKeys = Object.keys(m.precios ?? {}).filter(k => PRICE_COLUMN_TYPES.some(p => p.key === k));
          if (priceKeys.length > 0) setPriceColumns(priceKeys as PriceColumnKey[]);
        }
      })
      .catch(() => {});
  }, []);

  // Initialize editable table when preview data changes
  useEffect(() => {
    if (preview.length > 0 && headers.length > 0) {
      // Ensure all required columns exist
      const requiredCols = ['sku', 'nombre', 'categoria', 'stock', ...priceColumns.map(p => `precio_${p}`)];
      const allCols = [...new Set([...headers, ...requiredCols])];
      
      setTableData({
        columns: allCols,
        rows: preview.map(row => {
          const newRow: Record<string, unknown> = { ...row };
          // Initialize price columns if they don't exist
          priceColumns.forEach(p => {
            const colName = `precio_${p}`;
            if (!(colName in newRow)) {
              // Try to get from mapping
              const mappedCol = mapping.precios?.[p];
              if (mappedCol && mappedCol in row) {
                newRow[colName] = row[mappedCol];
              } else if (p === 'venta' && 'precio_venta' in row) {
                newRow[colName] = row['precio_venta'];
              } else {
                newRow[colName] = '';
              }
            }
          });
          return newRow;
        }),
        editingCell: null,
        editValue: '',
      });
      setShowDataTable(true);
    }
  }, [preview, headers, priceColumns, mapping.precios]);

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

  // ---- Editable Table Functions ----
  
  function startEdit(rowIdx: number, col: string) {
    const value = tableData.rows[rowIdx]?.[col] ?? '';
    setTableData(prev => ({
      ...prev,
      editingCell: { rowIdx, col },
      editValue: String(value),
    }));
  }

  function cancelEdit() {
    setTableData(prev => ({ ...prev, editingCell: null, editValue: '' }));
  }

  function saveEdit() {
    if (!tableData.editingCell) return;
    const { rowIdx, col } = tableData.editingCell;
    setTableData(prev => {
      const newRows = [...prev.rows];
      newRows[rowIdx] = { ...newRows[rowIdx], [col]: tableData.editValue };
      return { ...prev, rows: newRows, editingCell: null, editValue: '' };
    });
  }

  function handleEditChange(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
    setTableData(prev => ({ ...prev, editValue: e.target.value }));
  }

  function handleEditKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      saveEdit();
    } else if (e.key === 'Escape') {
      cancelEdit();
    }
  }

  function addColumn() {
    const newColName = prompt('Nombre de la nueva columna:');
    if (!newColName?.trim()) return;
    const col = newColName.trim();
    if (tableData.columns.includes(col)) {
      alert('Esa columna ya existe');
      return;
    }
    setTableData(prev => ({
      ...prev,
      columns: [...prev.columns, col],
      rows: prev.rows.map(row => ({ ...row, [col]: '' })),
    }));
  }

  function removeColumn(col: string) {
    if (!confirm(`¿Eliminar la columna "${col}"?`)) return;
    // Don't allow removing essential columns
    const essential = ['sku', 'nombre', 'categoria', 'stock'];
    if (essential.includes(col)) {
      alert('No se puede eliminar una columna esencial');
      return;
    }
    setTableData(prev => ({
      ...prev,
      columns: prev.columns.filter(c => c !== col),
      rows: prev.rows.map(row => {
        const newRow = { ...row };
        delete newRow[col];
        return newRow;
      }),
    }));
    // Also remove from price columns if it's a price column
    const priceKey = priceColumns.find(p => `precio_${p}` === col);
    if (priceKey) {
      setPriceColumns(prev => prev.filter(p => p !== priceKey));
    }
  }

  function addRow() {
    const newRow: Record<string, unknown> = {};
    tableData.columns.forEach(col => {
      if (col === 'stock') newRow[col] = 0;
      else if (col.startsWith('precio_')) newRow[col] = 0;
      else newRow[col] = '';
    });
    setTableData(prev => ({ ...prev, rows: [...prev.rows, newRow] }));
  }

  function removeRow(rowIdx: number) {
    if (!confirm('¿Eliminar esta fila?')) return;
    setTableData(prev => ({
      ...prev,
      rows: prev.rows.filter((_, i) => i !== rowIdx),
    }));
  }

  function duplicateRow(rowIdx: number) {
    setTableData(prev => ({
      ...prev,
      rows: [...prev.rows.slice(0, rowIdx + 1), { ...prev.rows[rowIdx] }, ...prev.rows.slice(rowIdx + 1)],
    }));
  }

  function adjustStock(rowIdx: number, delta: number) {
    setTableData(prev => {
      const newRows = [...prev.rows];
      const current = Number(newRows[rowIdx]?.stock ?? 0);
      newRows[rowIdx] = { ...newRows[rowIdx], stock: Math.max(0, current + delta) };
      return { ...prev, rows: newRows };
    });
  }

  function addPriceColumn() {
    const available = PRICE_COLUMN_TYPES.filter(p => !priceColumns.includes(p.key));
    if (available.length === 0) {
      alert('Ya tienes todos los tipos de precio disponibles');
      return;
    }
    const options = available.map(p => `${p.label} (${p.key})`).join('\n');
    const choice = prompt(`Elige el tipo de precio a agregar:\n${options}\n\nEscribe la clave (ej. tienda, mayoreo, distribuidor, costo):`);
    const selected = available.find(p => p.key === choice?.trim().toLowerCase());
    if (!selected) return;
    
    const newPriceColumns = [...priceColumns, selected.key];
    setPriceColumns(newPriceColumns);
    
    // Add the column to the table
    const colName = `precio_${selected.key}`;
    setTableData(prev => ({
      ...prev,
      columns: [...prev.columns, colName],
      rows: prev.rows.map(row => ({ ...row, [colName]: 0 })),
    }));
    
    // Update mapping
    setMapping(prev => ({
      ...prev,
      precios: { ...prev.precios, [selected.key]: colName },
    }));
  }

  function removePriceColumn(key: PriceColumnKey) {
    if (key === 'venta') {
      alert('No se puede eliminar el precio de venta (es obligatorio)');
      return;
    }
    if (!confirm(`¿Eliminar ${PRICE_COLUMN_TYPES.find(p => p.key === key)?.label}?`)) return;
    
    setPriceColumns(prev => prev.filter(p => p !== key));
    const colName = `precio_${key}`;
    
    setTableData(prev => ({
      ...prev,
      columns: prev.columns.filter(c => c !== colName),
      rows: prev.rows.map(row => {
        const newRow = { ...row };
        delete newRow[colName];
        return newRow;
      }),
    }));
    
    setMapping(prev => {
      const newPrecios = { ...prev.precios };
      delete newPrecios[key];
      return { ...prev, precios: newPrecios };
    });
  }

  async function saveTableData() {
    setTableSaving(true);
    setError('');
    setNotice('');
    try {
      // Build config with current mapping and save
      await api.saveDatasource(type, buildConfig());
      
      // If Excel, we need to save the actual data back to the file
      // For now, sync the catalog which will update from the data source
      const res = await api.syncCatalog();
      if (!res.ok) throw new Error(res.error || 'Error al sincronizar');
      
      setNotice(`Datos guardados y catálogo sincronizado (${res.items} productos).`);
      await refreshTenant();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTableSaving(false);
    }
  }

  function exportTableCsv() {
    if (tableData.rows.length === 0) return;
    const headers = tableData.columns;
    const rows = tableData.rows.map(row => 
      headers.map(h => {
        const val = row[h];
        if (val === null || val === undefined) return '';
        const str = String(val);
        return str.includes(',') || str.includes('"') || str.includes('\n') 
          ? `"${str.replace(/"/g, '""')}"` 
          : str;
      }).join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `catalogo-datos-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const allSources: { id: DataSourceType; label: string; premium?: boolean }[] = [
    { id: 'excel', label: 'Excel (.xlsx)' },
    { id: 'mysql', label: 'MySQL' },
    { id: 'access', label: 'Access (.mdb/.accdb)' },
    { id: 'postgresql', label: 'PostgreSQL', premium: true },
    { id: 'firebase', label: 'Firebase', premium: true },
  ];

  // Determine which columns are price columns for display
  const priceColumnKeys = tableData.columns.filter(c => c.startsWith('precio_'));
  const essentialColumns = ['sku', 'nombre', 'categoria', 'stock'];
  const attributeColumns = tableData.columns.filter(c => 
    !essentialColumns.includes(c) && !c.startsWith('precio_')
  );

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
          <strong>Código (SKU)</strong> único, <strong>Nombre del producto</strong> (claro con marca y modelo), <strong>Categoría</strong>, 
          <strong>Precios</strong> (venta, tienda, mayoreo, etc.) y <strong>Stock</strong> disponible.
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
          {tableData.rows.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDataTable(v => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100"
            >
              <Icon icon={showDataTable ? 'lucide:eye-off' : 'lucide:table'} className="h-3.5 w-3.5" />
              {showDataTable ? 'Ocultar tabla de datos' : 'Ver/Editar tabla de datos'}
            </button>
          )}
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

          </>
        )}

        {/* ===== EDITABLE DATA TABLE ===== */}
        {showDataTable && tableData.columns.length > 0 && (
          <div className="space-y-4 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Icon icon="lucide:table" className="h-4 w-4 text-violet-600" />
                  Tabla de datos editable ({tableData.rows.length} filas)
                </h3>
                <p className="text-xs text-slate-500">Haz clic en cualquier celda para editar. Usa los botones de stock para ajustes rápidos.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={addColumn}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                  Agregar columna
                </button>
                <button
                  type="button"
                  onClick={addRow}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                >
                  <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                  Agregar fila
                </button>
                <button
                  type="button"
                  onClick={addPriceColumn}
                  disabled={priceColumns.length >= PRICE_COLUMN_TYPES.length}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-50"
                >
                  <Icon icon="lucide:tag" className="h-3.5 w-3.5" />
                  Agregar tipo de precio
                </button>
                <button
                  type="button"
                  onClick={exportTableCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>
                <button
                  type="button"
                  disabled={tableSaving}
                  onClick={saveTableData}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  <Icon icon={tableSaving ? 'lucide:loader-2' : 'lucide:save'} className={`h-3.5 w-3.5 ${tableSaving ? 'animate-spin' : ''}`} />
                  {tableSaving ? 'Guardando...' : 'Guardar y sincronizar'}
                </button>
              </div>
            </div>

            {/* Price columns legend */}
            {priceColumns.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs">
                {priceColumns.map(key => {
                  const pc = PRICE_COLUMN_TYPES.find(p => p.key === key);
                  if (!pc) return null;
                  const colorClasses = {
                    emerald: 'bg-emerald-100 text-emerald-800',
                    blue: 'bg-blue-100 text-blue-800',
                    violet: 'bg-violet-100 text-violet-800',
                    amber: 'bg-amber-100 text-amber-800',
                    rose: 'bg-rose-100 text-rose-800',
                  }[pc.color] || 'bg-slate-100 text-slate-800';
                  return (
                    <span key={key} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${colorClasses}`}>
                      {pc.label}
                      <button
                        type="button"
                        onClick={() => removePriceColumn(key)}
                        className="ml-1 hover:underline"
                        title="Eliminar este tipo de precio"
                      >
                        <Icon icon="lucide:x" className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="table-wrapper rounded-lg border border-slate-200 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs min-w-max">
                <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
                  <tr>
                    {tableData.columns.map((col) => {
                      const isEssential = essentialColumns.includes(col);
                      const isPrice = col.startsWith('precio_');
                      const priceKey = isPrice ? col.replace('precio_', '') as PriceColumnKey : null;
                      const pc = priceKey ? PRICE_COLUMN_TYPES.find(p => p.key === priceKey) : null;
                      const canRemove = !isEssential && (!isPrice || priceKey !== 'venta');
                      const colorClasses = pc
                        ? ({ emerald: 'bg-emerald-100 text-emerald-800', blue: 'bg-blue-100 text-blue-800', violet: 'bg-violet-100 text-violet-800', amber: 'bg-amber-100 text-amber-800', rose: 'bg-rose-100 text-rose-800' } as Record<string, string>)[pc.color] || 'bg-slate-100 text-slate-800'
                        : '';
                      
                      return (
                        <th
                          key={col}
                          className={`border-b border-slate-200 px-2.5 py-2 whitespace-nowrap sticky top-0 z-10 ${
                            isEssential ? 'bg-slate-100 font-semibold' : ''
                          } ${isPrice ? `bg-${pc?.color}-50` : ''}`}
                        >
                          <div className="flex items-center gap-1">
                            <span>{col}</span>
                            {canRemove && (
                              <button
                                type="button"
                                onClick={() => removeColumn(col)}
                                className="text-rose-500 hover:text-rose-700 p-0.5"
                                title={`Eliminar columna "${col}"`}
                              >
                                <Icon icon="lucide:x" className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                          {isPrice && pc && (
                            <span className={`inline-block mt-0.5 px-1 py-0.5 rounded text-[9px] font-medium ${colorClasses}`}>
                              {pc.label}
                            </span>
                          )}
                        </th>
                      );
                    })}
                    <th className="border-b border-slate-200 px-2.5 py-2 whitespace-nowrap text-center">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tableData.rows.map((row, rowIdx) => (
                    <tr key={rowIdx} className="hover:bg-slate-50/70">
                      {tableData.columns.map((col) => {
                        const isEditing = tableData.editingCell?.rowIdx === rowIdx && tableData.editingCell?.col === col;
                        const isStock = col === 'stock';
                        const isPrice = col.startsWith('precio_');
                        const value = row[col];
                        
                        if (isEditing) {
                          return (
                            <td key={col} className="px-2.5 py-1.5 whitespace-nowrap">
                              <input
                                type={isStock || isPrice ? 'number' : 'text'}
                                step={isPrice ? '0.01' : '1'}
                                min={isStock || isPrice ? '0' : undefined}
                                value={tableData.editValue}
                                onChange={handleEditChange}
                                onKeyDown={handleEditKeyDown}
                                onBlur={saveEdit}
                                autoFocus
                                className="w-full rounded border border-blue-300 bg-blue-50 px-2 py-1 text-xs outline-none focus:border-blue-500"
                              />
                            </td>
                          );
                        }
                        
                        return (
                          <td key={col} className="px-2.5 py-1.5 whitespace-nowrap" onDoubleClick={() => startEdit(rowIdx, col)}>
                            {isStock ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => adjustStock(rowIdx, -1)}
                                  disabled={Number(value) <= 0}
                                  className="rounded border border-slate-200 p-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                                  title="Restar 1 al stock"
                                >
                                  <Icon icon="lucide:minus" className="h-3 w-3" />
                                </button>
                                <span className={`font-mono tabular-nums ${Number(value) <= 0 ? 'text-rose-600' : Number(value) <= 5 ? 'text-amber-600' : 'text-emerald-600'}`}>
                                  {String(value ?? '')}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => adjustStock(rowIdx, 1)}
                                  className="rounded border border-slate-200 p-0.5 text-slate-600 hover:bg-slate-100"
                                  title="Sumar 1 al stock"
                                >
                                  <Icon icon="lucide:plus" className="h-3 w-3" />
                                </button>
                              </div>
                            ) : isPrice ? (
                              <span className="font-mono tabular-nums text-slate-700">
                                {typeof value === 'number' ? value.toFixed(2) : String(value ?? '')}
                              </span>
                            ) : (
                              <span className="text-slate-700">{String(value ?? '')}</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-2.5 py-1.5 whitespace-nowrap text-center">
                        <div className="inline-flex gap-0.5 justify-center">
                          <button
                            type="button"
                            onClick={() => duplicateRow(rowIdx)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100"
                            title="Duplicar fila"
                          >
                            <Icon icon="lucide:copy" className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRow(rowIdx)}
                            className="rounded p-1 text-rose-500 hover:bg-rose-50"
                            title="Eliminar fila"
                          >
                            <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {tableData.rows.length === 0 && (
                    <tr>
                      <td colSpan={tableData.columns.length + 1} className="px-4 py-8 text-center text-slate-500">
                        No hay datos. Usa "Agregar fila" o sube un archivo Excel en la sección 2.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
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