import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import {
  api,
  type ColumnDataType,
  type ColumnMapping,
  type DataSourceType,
  type PriceColumnMeta,
  type PriceTierType,
  type TenantSummary,
} from '../../api/client';

const EMPTY_MAPPING: ColumnMapping = {
  sku: '',
  nombre: '',
  categoria: '',
  stock: '',
  precios: {},
  precios_meta: {},
  column_types: {},
  atributos: {},
};

const BASE_MAX_COLUMNS = 8;

type ColumnRole = 'nombre' | 'sku' | 'categoria' | 'stock' | 'precio' | 'atributo' | 'ignorar';

const DATA_TYPE_OPTIONS: { value: ColumnDataType; label: string }[] = [
  { value: 'texto', label: 'Texto / Letras' },
  { value: 'entero', label: 'Número entero' },
  { value: 'decimal', label: 'Decimal' },
  { value: 'porcentaje', label: 'Porcentaje (%)' },
  { value: 'precio', label: 'Precio (Moneda)' },
];

const ROLE_OPTIONS: { value: ColumnRole; label: string }[] = [
  { value: 'nombre', label: 'Producto / Modelo (principal)' },
  { value: 'sku', label: 'Código (SKU)' },
  { value: 'categoria', label: 'Categoría' },
  { value: 'stock', label: 'Stock / Cantidad' },
  { value: 'precio', label: 'Tarifa de precio' },
  { value: 'atributo', label: 'Atributo (Marca, Calidad, etc.)' },
  { value: 'ignorar', label: 'Ignorar columna' },
];

const TIER_LABELS: Record<PriceTierType, string> = {
  minoreo: 'Minoreo / Técnico',
  mayoreo: 'Mayoreo / Importador',
  fijo: 'Precio fijo establecido',
};

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function inferPriceKeyAndTier(col: string): { key: string; tier: PriceTierType } {
  const n = normalizeKey(col);
  if (/importador|importacion/.test(n)) return { key: 'importador', tier: 'mayoreo' };
  if (/mayoreo|mayorista|x_mayor|por_mayor/.test(n)) return { key: 'mayoreo', tier: 'mayoreo' };
  if (/fijo|establecido/.test(n)) return { key: 'fijo', tier: 'fijo' };
  if (/venta|minoreo|tecnico|pdv|publico/.test(n)) return { key: 'venta', tier: 'minoreo' };
  const clean = n.replace(/^precio_?/, '') || 'venta';
  return { key: clean, tier: 'minoreo' };
}

function countMappedColumns(m: ColumnMapping): number {
  const cols = new Set<string>();
  for (const c of [m.sku, m.nombre, m.categoria, m.stock]) {
    if (c && c.trim()) cols.add(c.trim());
  }
  for (const c of Object.values(m.precios ?? {})) {
    if (c && c.trim()) cols.add(c.trim());
  }
  for (const c of Object.values(m.atributos ?? {})) {
    if (c && c.trim()) cols.add(c.trim());
  }
  return cols.size;
}

function getMappedColumnsList(m: ColumnMapping): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (col?: string) => {
    const clean = (col ?? '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  push(m.sku);
  push(m.categoria);
  push(m.nombre);
  push(m.stock);
  for (const col of Object.values(m.precios ?? {})) push(col);
  for (const col of Object.values(m.atributos ?? {})) push(col);
  return out;
}

function getColumnAssignment(
  col: string,
  m: ColumnMapping,
): { role: ColumnRole; priceKey?: string; attrKey?: string; priceMeta?: PriceColumnMeta } {
  const clean = col.trim();
  if (m.nombre?.trim() === clean) return { role: 'nombre' };
  if (m.sku?.trim() === clean) return { role: 'sku' };
  if (m.categoria?.trim() === clean) return { role: 'categoria' };
  if (m.stock?.trim() === clean) return { role: 'stock' };

  for (const [priceKey, mappedCol] of Object.entries(m.precios ?? {})) {
    if (mappedCol?.trim() === clean) {
      const inferred = inferPriceKeyAndTier(clean || priceKey);
      const priceMeta = m.precios_meta?.[priceKey] ?? { label: clean, tier: inferred.tier };
      return { role: 'precio', priceKey, priceMeta };
    }
  }

  for (const [attrKey, mappedCol] of Object.entries(m.atributos ?? {})) {
    if (mappedCol?.trim() === clean) {
      return { role: 'atributo', attrKey };
    }
  }

  return { role: 'ignorar' };
}

function inferDataTypeForColumn(
  col: string,
  m: ColumnMapping,
  preview: Record<string, unknown>[],
): ColumnDataType {
  const saved = m.column_types?.[col];
  if (saved) return saved;
  const assignment = getColumnAssignment(col, m);
  if (assignment.role === 'precio') return 'precio';
  if (assignment.role === 'stock') return 'entero';
  if (assignment.role === 'sku' || assignment.role === 'nombre' || assignment.role === 'categoria') return 'texto';

  const n = normalizeKey(col);
  if (/porcent|descuento|desc|igv|iva|margen|pct/.test(n)) return 'porcentaje';
  if (/precio|pvp|costo|importe|monto|tarifa/.test(n)) return 'precio';

  const sample = preview.map((r) => r[col]).find((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (sample !== undefined) {
    const str = String(sample).trim();
    if (str.endsWith('%')) return 'porcentaje';
    const num = Number(str.replace(/,/g, '.'));
    if (!Number.isNaN(num) && /^-?\d+([.,]\d+)?$/.test(str)) {
      return Number.isInteger(num) ? 'entero' : 'decimal';
    }
  }
  return 'texto';
}

function stripColumnFromMapping(col: string, m: ColumnMapping): ColumnMapping {
  const clean = col.trim();
  const nextPrecios = { ...(m.precios ?? {}) };
  const nextPreciosMeta = { ...(m.precios_meta ?? {}) };
  for (const [k, v] of Object.entries(nextPrecios)) {
    if (v?.trim() === clean) {
      delete nextPrecios[k];
      delete nextPreciosMeta[k];
    }
  }
  const nextAttrs = { ...(m.atributos ?? {}) };
  for (const [k, v] of Object.entries(nextAttrs)) {
    if (v?.trim() === clean) {
      delete nextAttrs[k];
    }
  }
  return {
    sku: m.sku?.trim() === clean ? '' : m.sku ?? '',
    nombre: m.nombre?.trim() === clean ? '' : m.nombre ?? '',
    categoria: m.categoria?.trim() === clean ? '' : m.categoria ?? '',
    stock: m.stock?.trim() === clean ? '' : m.stock ?? '',
    precios: nextPrecios,
    precios_meta: nextPreciosMeta,
    column_types: { ...(m.column_types ?? {}) },
    atributos: nextAttrs,
  };
}

function assignColumnRole(
  col: string,
  role: ColumnRole,
  m: ColumnMapping,
  opts?: { dataType?: ColumnDataType; tier?: PriceTierType },
): ColumnMapping {
  const clean = col.trim();
  const next = stripColumnFromMapping(clean, m);
  const nextTypes: Record<string, ColumnDataType> = { ...(next.column_types ?? {}) };

  if (role === 'nombre') {
    next.nombre = clean;
    if (/^modelo/.test(normalizeKey(clean))) {
      next.atributos.modelo = clean;
    }
    nextTypes[clean] = opts?.dataType ?? 'texto';
  } else if (role === 'sku') {
    next.sku = clean;
    nextTypes[clean] = opts?.dataType ?? 'texto';
  } else if (role === 'categoria') {
    next.categoria = clean;
    nextTypes[clean] = opts?.dataType ?? 'texto';
  } else if (role === 'stock') {
    next.stock = clean;
    nextTypes[clean] = opts?.dataType ?? 'entero';
  } else if (role === 'precio') {
    const inferred = inferPriceKeyAndTier(clean);
    let key = inferred.key;
    if (next.precios[key]) {
      const alt = normalizeKey(clean).replace(/^precio_?/, '') || `precio_${Object.keys(next.precios).length + 1}`;
      key = next.precios[alt] ? `precio_${Object.keys(next.precios).length + 1}` : alt;
    }
    const tier = opts?.tier ?? inferred.tier;
    next.precios[key] = clean;
    next.precios_meta = {
      ...(next.precios_meta ?? {}),
      [key]: { label: clean, tier },
    };
    nextTypes[clean] = 'precio';
  } else if (role === 'atributo') {
    const key = normalizeKey(clean) || `campo_${Object.keys(next.atributos).length + 1}`;
    next.atributos[key] = clean;
    nextTypes[clean] = opts?.dataType ?? nextTypes[clean] ?? 'texto';
  }

  return { ...next, column_types: nextTypes };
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

  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('3306');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [database, setDatabase] = useState('');
  const [table, setTable] = useState('');

  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [headers, setHeaders] = useState<string[]>([]);
  const [preview, setPreview] = useState<Record<string, unknown>[]>([]);
  const [showSampleRows, setShowSampleRows] = useState(false);

  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<ColumnDataType>('precio');
  const [newColRole, setNewColRole] = useState<ColumnRole>('precio');
  const [newColTier, setNewColTier] = useState<PriceTierType>('minoreo');

  const [truncatedColumns, setTruncatedColumns] = useState<string[]>([]);
  const [syncedBanner, setSyncedBanner] = useState<{ count: number; categoria?: string } | null>(null);

  const [askClientType, setAskClientType] = useState<boolean>(
    tenant.business_profile?.politica_precios?.preguntar_tipo_cliente !== false,
  );
  const [minModelsWholesale, setMinModelsWholesale] = useState<number>(
    tenant.business_profile?.politica_precios?.mayoreo_min_modelos ?? 5,
  );
  const [minUnitsWholesale, setMinUnitsWholesale] = useState<number>(
    tenant.business_profile?.politica_precios?.mayoreo_min_unidades_por_modelo ?? 6,
  );

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api
      .getDatasource()
      .then((res) => {
        if (!active || !res) return;
        setAllowedTypes(res.allowedTypes);
        setAccessSupported(res.accessSupportedOnPlatform);
        if (res.type) setType(res.type);
        const cfg = res.config ?? {};
        if (typeof cfg.file === 'string') setFile(cfg.file);
        if (typeof cfg.sheet === 'string') setSheet(cfg.sheet);
        if (typeof cfg.headerRow === 'number') setHeaderRow(cfg.headerRow);
        if (typeof cfg.defaultCategoria === 'string') setDefaultCategoria(cfg.defaultCategoria);
        if (typeof cfg.host === 'string') setHost(cfg.host);
        if (typeof cfg.port === 'number') setPort(String(cfg.port));
        if (typeof cfg.user === 'string') setUser(cfg.user);
        if (typeof cfg.password === 'string') setPassword(cfg.password);
        if (typeof cfg.database === 'string') setDatabase(cfg.database);
        if (typeof cfg.table === 'string') setTable(cfg.table);

        if (cfg.mapping && typeof cfg.mapping === 'object') {
          const m = cfg.mapping as ColumnMapping;
          const loadedMapping: ColumnMapping = {
            sku: m.sku ?? '',
            nombre: m.nombre ?? '',
            categoria: m.categoria ?? '',
            stock: m.stock ?? '',
            precios: m.precios ?? {},
            precios_meta: m.precios_meta ?? {},
            column_types: m.column_types ?? {},
            atributos: m.atributos ?? {},
          };
          setMapping(loadedMapping);
          const mappedCols = getMappedColumnsList(loadedMapping);
          if (mappedCols.length > 0) setHeaders(mappedCols);
        }

        const pol = tenant.business_profile?.politica_precios;
        if (pol) {
          setAskClientType(pol.preguntar_tipo_cliente !== false);
          if (pol.mayoreo_min_modelos) setMinModelsWholesale(pol.mayoreo_min_modelos);
          if (pol.mayoreo_min_unidades_por_modelo) setMinUnitsWholesale(pol.mayoreo_min_unidades_por_modelo);
        }

        const hasSourceTarget =
          (res.type === 'excel' && typeof cfg.file === 'string' && cfg.file.trim()) ||
          ((res.type === 'mysql' || res.type === 'postgresql') && typeof cfg.table === 'string' && cfg.table.trim());
        if (res.type && hasSourceTarget) {
          api
            .inspectDatasource(res.type, cfg)
            .then((insp) => {
              if (!active || !insp.ok) return;
              if (insp.headers.length > 0) setHeaders(insp.headers);
              if (insp.preview.length > 0) setPreview(insp.preview);
              setTruncatedColumns(insp.truncatedColumns ?? []);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [tenant.business_profile?.politica_precios]);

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

  function applyMappingUpdate(next: ColumnMapping) {
    if (tenant.plan !== 'PREMIUM' && countMappedColumns(next) > BASE_MAX_COLUMNS) {
      setError(
        `Tu plan ${tenant.plan} permite un máximo de ${BASE_MAX_COLUMNS} columnas activas. Para agregar más columnas, adquiere el paquete PREMIUM.`,
      );
      return false;
    }
    setError('');
    setMapping(next);
    return true;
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
      setTruncatedColumns(res.truncatedColumns ?? []);
      if (res.detectedMapping) {
        setMapping({
          sku: res.detectedMapping.sku ?? '',
          nombre: res.detectedMapping.nombre ?? '',
          categoria: res.detectedMapping.categoria ?? '',
          stock: res.detectedMapping.stock ?? '',
          precios: res.detectedMapping.precios ?? {},
          precios_meta: res.detectedMapping.precios_meta ?? {},
          column_types: res.detectedMapping.column_types ?? {},
          atributos: res.detectedMapping.atributos ?? {},
        });
      }

      if (res.autoSynced) {
        setSyncedBanner({ count: res.syncedItems ?? 0, categoria: res.defaultCategoria });
        setNotice(
          `Listo: se detectaron ${res.headers.length} columnas y se sincronizaron ${res.syncedItems ?? 0} productos en Inventario y Catálogo${
            res.defaultCategoria ? ` (categoría base: "${res.defaultCategoria}")` : ''
          }.`,
        );
        await refreshTenant();
      } else if (res.syncError) {
        setError(`Archivo subido (${res.storedPath}), revisa la definición de columnas antes de sincronizar: ${res.syncError}`);
      } else {
        setNotice(`Archivo subido (${res.storedPath}). Revisa el tipo y uso de cada columna y guarda.`);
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
      setTruncatedColumns(res.truncatedColumns ?? []);
      if (res.detectedMapping) {
        setMapping({
          sku: res.detectedMapping.sku ?? '',
          nombre: res.detectedMapping.nombre ?? '',
          categoria: res.detectedMapping.categoria ?? '',
          stock: res.detectedMapping.stock ?? '',
          precios: res.detectedMapping.precios ?? {},
          precios_meta: res.detectedMapping.precios_meta ?? {},
          column_types: res.detectedMapping.column_types ?? {},
          atributos: res.detectedMapping.atributos ?? {},
        });
      }
      setNotice(`Se detectaron ${res.headers.length} columnas reales de la fuente.`);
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
      const isPremium = tenant.plan === 'PREMIUM';
      const totalCols = countMappedColumns(mapping);
      if (!isPremium && totalCols > BASE_MAX_COLUMNS) {
        throw new Error(
          `El plan ${tenant.plan} permite un máximo de ${BASE_MAX_COLUMNS} columnas activas (tienes ${totalCols}). Quita alguna columna o adquiere el paquete PREMIUM.`,
        );
      }
      await api.saveDatasource(type, buildConfig());
      await api.updatePanelMe({
        business_profile: {
          ...tenant.business_profile,
          politica_precios: {
            preguntar_tipo_cliente: askClientType,
            mayoreo_min_modelos: Math.max(1, Math.round(Number(minModelsWholesale) || 5)),
            mayoreo_min_unidades_por_modelo: Math.max(1, Math.round(Number(minUnitsWholesale) || 6)),
          },
        },
      });
      if (syncAfter) {
        const res = await api.syncCatalog();
        if (!res.ok) throw new Error(res.error || 'Error al sincronizar');
        setSyncedBanner({ count: res.items });
        setNotice(`Estructura guardada e inventario sincronizado (${res.items} productos).`);
      } else {
        setNotice('Estructura de columnas y tipos de datos guardada.');
      }
      await refreshTenant();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleDataTypeChange(col: string, nextType: ColumnDataType) {
    const current = getColumnAssignment(col, mapping);
    if (nextType === 'precio' && current.role !== 'precio') {
      const next = assignColumnRole(col, 'precio', mapping, { dataType: 'precio' });
      applyMappingUpdate(next);
      return;
    }
    if (current.role === 'precio' && nextType !== 'precio') {
      const fallbackRole: ColumnRole = nextType === 'entero' ? 'stock' : 'atributo';
      const next = assignColumnRole(col, fallbackRole, mapping, { dataType: nextType });
      applyMappingUpdate(next);
      return;
    }
    applyMappingUpdate({
      ...mapping,
      column_types: { ...(mapping.column_types ?? {}), [col]: nextType },
    });
  }

  function handleRoleChange(col: string, nextRole: ColumnRole) {
    const next = assignColumnRole(col, nextRole, mapping);
    applyMappingUpdate(next);
  }

  function handlePriceTierChange(priceKey: string, nextTier: PriceTierType, colLabel: string) {
    setMapping({
      ...mapping,
      precios_meta: {
        ...(mapping.precios_meta ?? {}),
        [priceKey]: {
          label: mapping.precios_meta?.[priceKey]?.label || colLabel,
          tier: nextTier,
        },
      },
    });
  }

  function handleAddColumn() {
    const col = newColName.trim();
    if (!col) return;
    const next = assignColumnRole(col, newColRole, mapping, {
      dataType: newColType,
      tier: newColRole === 'precio' ? newColTier : undefined,
    });
    if (!applyMappingUpdate(next)) return;
    if (!headers.includes(col)) {
      setHeaders((prev) => [...prev, col]);
    }
    setNewColName('');
  }

  const allSources: { id: DataSourceType; label: string; premium?: boolean }[] = [
    { id: 'excel', label: 'Excel (.xlsx / .csv)' },
    { id: 'mysql', label: 'MySQL' },
    { id: 'access', label: 'Access (.mdb/.accdb)' },
    { id: 'postgresql', label: 'PostgreSQL', premium: true },
    { id: 'firebase', label: 'Firebase', premium: true },
  ];

  const isPremium = tenant.plan === 'PREMIUM';
  const configuredCount = countMappedColumns(mapping);
  const atColumnLimit = !isPremium && configuredCount >= BASE_MAX_COLUMNS;
  const overColumnLimit = !isPremium && configuredCount > BASE_MAX_COLUMNS;

  // Solo las columnas reales: intersección limpia de encabezados detectados y columnas configuradas en el esquema
  const mappedOrder = getMappedColumnsList(mapping);
  const displayColumns: string[] = [...headers];
  for (const col of mappedOrder) {
    if (!displayColumns.includes(col)) displayColumns.push(col);
  }
  const activeColumns = displayColumns.filter((col) => getColumnAssignment(col, mapping).role !== 'ignorar');
  const omittedFileColumns = displayColumns.filter((col) => getColumnAssignment(col, mapping).role === 'ignorar');

  const hasSkuColumn = Boolean(mapping.sku && mapping.sku.trim());
  const hasWholesalePrice = Object.entries(mapping.precios ?? {}).some(([k, col]) => {
    const metaTier = mapping.precios_meta?.[k]?.tier;
    if (metaTier) return metaTier === 'mayoreo';
    return inferPriceKeyAndTier(col || k).tier === 'mayoreo';
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Fuente de datos y estructura de columnas</h1>
        <p className="text-sm text-slate-500">
          Plan actual: <strong>{tenant.plan}</strong>. Aquí conectas tu archivo o base de datos y defines qué columna y tipo de dato tiene cada campo; tus productos se administran luego en{' '}
          <Link to="/panel/catalogo" className="font-medium text-blue-600 hover:underline">
            Inventario y Catálogo
          </Link>
          .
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
              Ver {syncedBanner.count} productos en Inventario y Catálogo
              <Icon icon="lucide:arrow-right" className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

      {/* PASO 1: CONECTAR O IMPORTAR */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">1. Conector de fuente de datos</h2>
          <span className="text-xs text-slate-500">Sube tu Excel/CSV o conecta tu BD para detectar el esquema</span>
        </div>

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
          <p className="text-xs text-amber-700">
            Nota: este servidor corre en Linux; Access ADO solo funciona en Windows. Exporta tu tabla a Excel (.xlsx).
          </p>
        )}

        {(type === 'excel' || type === 'access') && (
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <label
                className={`inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 ${
                  busy ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                <Icon icon={busy ? 'lucide:loader-2' : 'lucide:upload'} className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
                {type === 'excel' ? 'Subir archivo Excel (.xlsx / .csv)' : 'Subir archivo .accdb / .mdb'}
                <input
                  type="file"
                  accept={type === 'excel' ? '.xlsx,.csv' : '.accdb,.mdb'}
                  disabled={busy}
                  onChange={handleUpload}
                  className="hidden"
                />
              </label>
              <span className="text-xs text-slate-500">Archivo actual: {file || 'ninguno'}</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {type === 'excel' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Categoría por defecto (opcional)</label>
                  <input
                    type="text"
                    value={defaultCategoria}
                    onChange={(e) => setDefaultCategoria(e.target.value)}
                    placeholder="Ej. Pantallas"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Ruta de archivo en servidor</label>
                <input
                  type="text"
                  value={file}
                  onChange={(e) => setFile(e.target.value)}
                  placeholder="uploads/..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              {type === 'excel' ? (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Fila de encabezados</label>
                  <input
                    type="number"
                    min={0}
                    value={headerRow}
                    onChange={(e) => setHeaderRow(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Nombre de tabla Access</label>
                  <input
                    type="text"
                    value={table}
                    onChange={(e) => setTable(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {(type === 'mysql' || type === 'postgresql') && (
          <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Host</label>
              <input type="text" value={host} onChange={(e) => setHost(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Puerto</label>
              <input type="text" value={port} onChange={(e) => setPort(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Base de datos</label>
              <input type="text" value={database} onChange={(e) => setDatabase(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Usuario</label>
              <input type="text" value={user} onChange={(e) => setUser(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Contraseña</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Tabla / Vista</label>
              <input type="text" value={table} onChange={(e) => setTable(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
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
            Re-detectar columnas
          </button>
        </div>
      </section>

      {/* PASO 2: ESTRUCTURA DE COLUMNAS DETECTADAS */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">2. Estructura de columnas y tipos de datos</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  overColumnLimit
                    ? 'bg-rose-100 text-rose-800'
                    : atColumnLimit
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {isPremium
                  ? `${configuredCount} columnas activas (Plan PREMIUM ilimitado)`
                  : `${configuredCount} / ${BASE_MAX_COLUMNS} columnas activas (Plan ${tenant.plan})`}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Define exactamente qué tipo de dato tiene cada columna (texto, entero, decimal, porcentaje o precio) y su rol en ventas.
            </p>
          </div>
        </div>

        {!hasSkuColumn && activeColumns.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900">
            <Icon icon="lucide:sparkles" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <strong>SKU automático activo:</strong> tu archivo no incluye columna de código/SKU; el sistema genera un SKU único automáticamente para cada producto (ej.{' '}
              <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[11px]">PANT-HON-X5B-NEG</code>).
            </div>
          </div>
        )}

        {!isPremium && (atColumnLimit || truncatedColumns.length > 0) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <div className="font-semibold">
              Límite del plan {tenant.plan}: máximo {BASE_MAX_COLUMNS} columnas
            </div>
            <p className="mt-0.5">
              {truncatedColumns.length > 0
                ? `Se omitieron columnas extra (${truncatedColumns.join(', ')}) porque superan el tope de ${BASE_MAX_COLUMNS} columnas.`
                : `Ya alcanzaste el máximo de ${BASE_MAX_COLUMNS} columnas activas.`}{' '}
              Si necesitas agregar más columnas o tarifas, actualiza tu cuenta al paquete <strong>PREMIUM</strong>.
            </p>
          </div>
        )}

        {activeColumns.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
            Aún no hay columnas detectadas. Sube un archivo Excel/CSV en el paso 1 o agrega manualmente las columnas abajo.
          </div>
        ) : (
          <>
            {/* Mobile cards (< md) */}
            <div className="md:hidden space-y-2.5">
              {activeColumns.map((col) => {
                const assignment = getColumnAssignment(col, mapping);
                const dataType = inferDataTypeForColumn(col, mapping, preview);
                const firstVal = preview
                  .map((r) => r[col])
                  .find((v) => v !== null && v !== undefined && String(v).trim() !== '');
                const sampleText = firstVal !== undefined ? String(firstVal) : '—';

                return (
                  <div key={col} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 break-words">{col}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500 truncate" title={sampleText}>
                          Ej: {sampleText}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRoleChange(col, 'ignorar')}
                        className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                      >
                        Quitar
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Tipo de dato
                        </label>
                        <select
                          aria-label={`Tipo de dato para ${col}`}
                          value={dataType}
                          onChange={(e) => handleDataTypeChange(col, e.target.value as ColumnDataType)}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        >
                          {DATA_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Uso en el sistema
                        </label>
                        <select
                          aria-label={`Uso en el sistema para ${col}`}
                          value={assignment.role}
                          onChange={(e) => handleRoleChange(col, e.target.value as ColumnRole)}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        >
                          {ROLE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {assignment.role === 'precio' && assignment.priceKey && (
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-violet-700">
                          Clasificación de tarifa
                        </label>
                        <select
                          aria-label={`Clasificación de tarifa para ${col}`}
                          value={assignment.priceMeta?.tier ?? 'minoreo'}
                          onChange={(e) =>
                            handlePriceTierChange(assignment.priceKey!, e.target.value as PriceTierType, col)
                          }
                          className="w-full rounded-md border border-violet-300 bg-violet-50 px-2.5 py-1.5 text-xs font-medium text-violet-900"
                        >
                          <option value="minoreo">{TIER_LABELS.minoreo}</option>
                          <option value="mayoreo">{TIER_LABELS.mayoreo}</option>
                          <option value="fijo">{TIER_LABELS.fijo}</option>
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop table (md+) */}
            <div className="hidden md:block overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="border-b border-slate-200 px-3 py-2.5">Columna detectada</th>
                    <th className="border-b border-slate-200 px-3 py-2.5">Ejemplo real</th>
                    <th className="border-b border-slate-200 px-3 py-2.5">Tipo de dato</th>
                    <th className="border-b border-slate-200 px-3 py-2.5">Uso en el sistema</th>
                    <th className="border-b border-slate-200 px-3 py-2.5 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeColumns.map((col) => {
                    const assignment = getColumnAssignment(col, mapping);
                    const dataType = inferDataTypeForColumn(col, mapping, preview);
                    const firstVal = preview
                      .map((r) => r[col])
                      .find((v) => v !== null && v !== undefined && String(v).trim() !== '');
                    const sampleText = firstVal !== undefined ? String(firstVal) : '—';

                    return (
                      <tr key={col} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{col}</td>
                        <td className="max-w-xs truncate px-3 py-2.5 text-slate-500" title={sampleText}>
                          {sampleText}
                        </td>
                        <td className="px-3 py-2.5">
                          <select
                            aria-label={`Tipo de dato para ${col}`}
                            value={dataType}
                            onChange={(e) => handleDataTypeChange(col, e.target.value as ColumnDataType)}
                            className="w-full min-w-36 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                          >
                            {DATA_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Uso en el sistema para ${col}`}
                              value={assignment.role}
                              onChange={(e) => handleRoleChange(col, e.target.value as ColumnRole)}
                              className="min-w-44 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                            >
                              {ROLE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            {assignment.role === 'precio' && assignment.priceKey && (
                              <select
                                aria-label={`Clasificación de tarifa para ${col}`}
                                value={assignment.priceMeta?.tier ?? 'minoreo'}
                                onChange={(e) =>
                                  handlePriceTierChange(assignment.priceKey!, e.target.value as PriceTierType, col)
                                }
                                className="rounded-md border border-violet-300 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-900"
                              >
                                <option value="minoreo">{TIER_LABELS.minoreo}</option>
                                <option value="mayoreo">{TIER_LABELS.mayoreo}</option>
                                <option value="fijo">{TIER_LABELS.fijo}</option>
                              </select>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleRoleChange(col, 'ignorar')}
                            className="text-rose-600 hover:underline"
                          >
                            Quitar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {omittedFileColumns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="font-medium">Columnas omitidas:</span>
            {omittedFileColumns.map((col) => (
              <button
                key={col}
                type="button"
                disabled={atColumnLimit}
                onClick={() => handleRoleChange(col, inferDataTypeForColumn(col, mapping, preview) === 'precio' ? 'precio' : 'atributo')}
                className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-50"
              >
                <Icon icon="lucide:plus" className="h-3 w-3" />
                {col}
              </button>
            ))}
          </div>
        )}

        {/* Agregar columna adicional */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
          <div className="text-xs font-semibold text-slate-700">+ Agregar columna adicional al esquema</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
            <input
              type="text"
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder="Nombre de columna (ej. Precio de venta, % Descuento, Garantía)"
              className="w-full sm:col-span-2 lg:flex-1 lg:min-w-52 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              aria-label="Tipo de dato de nueva columna"
              value={newColType}
              onChange={(e) => {
                const t = e.target.value as ColumnDataType;
                setNewColType(t);
                if (t === 'precio') setNewColRole('precio');
                else if (newColRole === 'precio') setNewColRole('atributo');
              }}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              {DATA_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Uso de nueva columna"
              value={newColRole}
              onChange={(e) => {
                const r = e.target.value as ColumnRole;
                setNewColRole(r);
                if (r === 'precio') setNewColType('precio');
                else if (r === 'stock') setNewColType('entero');
                else if (r === 'nombre' || r === 'sku' || r === 'categoria') setNewColType('texto');
              }}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              {ROLE_OPTIONS.filter((r) => r.value !== 'ignorar').map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {newColRole === 'precio' && (
              <select
                aria-label="Tarifa de nueva columna"
                value={newColTier}
                onChange={(e) => setNewColTier(e.target.value as PriceTierType)}
                className="rounded-md border border-violet-300 bg-violet-50 px-2 py-1.5 text-xs font-medium text-violet-900"
              >
                <option value="minoreo">{TIER_LABELS.minoreo}</option>
                <option value="mayoreo">{TIER_LABELS.mayoreo}</option>
                <option value="fijo">{TIER_LABELS.fijo}</option>
              </select>
            )}
            <button
              type="button"
              disabled={atColumnLimit || !newColName.trim()}
              onClick={handleAddColumn}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
              Agregar
            </button>
          </div>
        </div>

        {/* Vista previa solo lectura (acordeón cerrado por defecto, SOLO columnas reales) */}
        {preview.length > 0 && headers.length > 0 && (
          <div className="border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => setShowSampleRows((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              <Icon icon={showSampleRows ? 'lucide:chevron-down' : 'lucide:chevron-right'} className="h-4 w-4" />
              Vista previa de las primeras {preview.length} filas del archivo (solo lectura)
            </button>
            {showSampleRows && (
              <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      {headers.map((h) => (
                        <th key={h} className="border-b border-slate-200 px-2.5 py-2 whitespace-nowrap font-semibold">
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
                            {row[h] !== null && row[h] !== undefined && String(row[h]).trim() !== '' ? String(row[h]) : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* PASO 3: REGLAS DE VENTA IMPORTADOR VS TÉCNICO */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            3. Calificación automática en Ventas (Importador vs Técnico)
          </h2>
          {!hasWholesalePrice && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600">
              Se activa al marcar una columna como Mayoreo / Importador
            </span>
          )}
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={askClientType}
            onChange={(e) => setAskClientType(e.target.checked)}
          />
          Preguntar al cliente si es <strong>Importador / Mayorista</strong> o <strong>Técnico</strong> antes de mostrar precios cuando haya tarifa de importador
        </label>
        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              Mínimo de modelos distintos para Importador (5 = más de 4 modelos)
            </label>
            <input
              type="number"
              min={1}
              value={minModelsWholesale}
              onChange={(e) => setMinModelsWholesale(Math.max(1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              Mínimo de unidades por cada modelo (6 = más de 5 unidades c/u)
            </label>
            <input
              type="number"
              min={1}
              value={minUnitsWholesale}
              onChange={(e) => setMinUnitsWholesale(Math.max(1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap sm:justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveAndSync(false)}
            className="w-full sm:w-auto rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 text-center"
          >
            Guardar estructura
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveAndSync(true)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
          >
            <Icon icon="lucide:refresh-cw" className="h-4 w-4" />
            Guardar y sincronizar inventario
          </button>
        </div>
      </section>
    </div>
  );
}
