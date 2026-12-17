import { DataSourceError, } from './types.js';
export const BASE_PLAN_MAX_COLUMNS = 8;
/** Normaliza un encabezado: minúsculas, sin tildes, sin caracteres raros. */
export function normalizeHeader(h) {
    return String(h ?? '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}
const SKU_SYNONYMS = ['codigo', 'cod', 'sku', 'id_producto', 'id', 'referencia', 'ref', 'item', 'clave', 'nro_parte'];
const NOMBRE_SYNONYMS = [
    'descripcion',
    'nombre',
    'producto',
    'productos',
    'articulo',
    'detalle',
    'denominacion',
    'nombre_producto',
    'item_descripcion',
    'modelo',
    'modelos',
    'pantalla',
    'pantallas',
    'repuesto',
    'repuestos',
    'equipo',
    'equipos',
];
const CATEGORIA_SYNONYMS = ['familia', 'categoria', 'categorias', 'rubro', 'grupo', 'linea', 'seccion', 'subcategoria', 'tipo'];
const STOCK_SYNONYMS = ['stock', 'existencia', 'existencias', 'cantidad', 'inventario', 'saldo', 'cant', 'disponible', 'disponibles', 'unidades', 'qty', 'qtd', 'existencia_actual', 'stock_actual', 'existencias_actuales'];
const PRICE_HINTS = [
    'precio',
    'p_',
    'p.',
    '_p',
    'price',
    'venta',
    'pvp',
    'publico',
    'unitario',
    'p_u',
    'pu',
    'unidad',
    'unid',
    'valor',
    'importe',
    'monto',
    'soles',
    'contado',
    'oferta',
    'costo',
    'cost',
    'distribuidor',
    'mayor',
    'mayoreo',
    'mayorista',
    'minoreo',
    'minorista',
    'importador',
    'importacion',
    'tecnico',
    'pdv',
    'punto_de_venta',
    'fijo',
    'establecido',
    'menor',
    'lista',
    'compra',
];
// Claves de precio que se consideran internos (nunca visibles para el cliente) por defecto
export const INTERNAL_PRICE_HINTS = ['costo', 'cost', 'distrib', 'compra', 'interno', 'proveedor', 'dist'];
export function classifyPriceHeader(header) {
    const n = normalizeHeader(header);
    if (!n)
        return null;
    if (INTERNAL_PRICE_HINTS.some((h) => n.includes(h)))
        return null;
    if (/importador|importacion/.test(n)) {
        return { key: 'importador', label: 'Precio de importador', tier: 'mayoreo' };
    }
    if (/mayoreo|mayorista|x_mayor|por_mayor|por_cantidad/.test(n)) {
        return { key: 'mayoreo', label: 'Precio al mayoreo', tier: 'mayoreo' };
    }
    if (/fijo|establecido|tarifa_fija/.test(n)) {
        return { key: 'fijo', label: 'Precio fijo establecido', tier: 'fijo' };
    }
    if (/minoreo|minorista|tecnico|pdv|punto_de_venta/.test(n)) {
        return { key: 'venta', label: 'Precio de venta (Minoreo / Técnico)', tier: 'minoreo' };
    }
    return { key: 'venta', label: 'Precio de venta', tier: 'minoreo' };
}
/**
 * Auto-detección de mapeo a partir de encabezados de columna y muestra opcional de filas.
 * Devuelve ColumnMapping tentativo (editable desde el panel).
 */
export function autoDetectMapping(headers, sampleRows, opts = {}) {
    const norm = headers.map((h) => ({ raw: String(h ?? '').trim(), n: normalizeHeader(String(h)) }));
    const used = new Set();
    const pick = (synonyms) => {
        for (const syn of synonyms) {
            const exact = norm.find((c) => c.n === syn && !used.has(c.raw));
            if (exact) {
                used.add(exact.raw);
                return exact.raw;
            }
        }
        return undefined;
    };
    const mapping = { precios: {}, precios_meta: {}, atributos: {} };
    mapping.sku = pick(SKU_SYNONYMS);
    mapping.nombre = pick(NOMBRE_SYNONYMS) ?? pick(SKU_SYNONYMS) ?? undefined;
    mapping.categoria = pick(CATEGORIA_SYNONYMS);
    // Si el nombre vino de una columna "MODELO", conservar también como atributo modelo para el catálogo PDF
    if (mapping.nombre && /^modelo/.test(normalizeHeader(mapping.nombre))) {
        mapping.atributos.modelo = mapping.nombre;
    }
    // Stock: primero intenta coincidencia exacta con sinónimos; si no hay,
    // busca cualquier columna cuyo encabezado normalizado contenga una palabra clave de stock.
    mapping.stock = pick(STOCK_SYNONYMS);
    if (!mapping.stock) {
        for (const col of norm) {
            if (used.has(col.raw) || !col.n)
                continue;
            const n = col.n;
            if (n.includes('stock') ||
                n.includes('existen') ||
                n.includes('cant') ||
                n.includes('dispon') ||
                n.includes('saldo') ||
                n.includes('invent')) {
                used.add(col.raw);
                mapping.stock = col.raw;
                break;
            }
        }
    }
    // Detección inteligente de columnas de precios (minoreo / mayoreo / importador / fijo), ignorando costos internos
    for (const col of norm) {
        if (used.has(col.raw) || !col.n)
            continue;
        if (PRICE_HINTS.some((hint) => col.n.includes(hint))) {
            used.add(col.raw);
            if (INTERNAL_PRICE_HINTS.some((h) => col.n.includes(h))) {
                continue;
            }
            const cls = classifyPriceHeader(col.raw);
            if (!cls)
                continue;
            let key = cls.key;
            if (mapping.precios[key]) {
                const suffixKey = col.n.replace(/^precio_?/, '') || `${key}_2`;
                key = mapping.precios[suffixKey] ? `${key}_${Object.keys(mapping.precios).length + 1}` : suffixKey;
            }
            mapping.precios[key] = col.raw;
            mapping.precios_meta[key] = { label: col.raw, tier: cls.tier };
        }
    }
    // Respaldo inteligente basado en los datos reales si faltó nombre o precio
    if (sampleRows && sampleRows.length > 0) {
        if (!mapping.nombre) {
            for (const col of norm) {
                if (used.has(col.raw) || !col.raw)
                    continue;
                const vals = sampleRows.map((r) => toTextOrNull(r[col.raw])).filter((v) => Boolean(v));
                if (vals.length === 0)
                    continue;
                const textCount = vals.filter((v) => toNumberOrNull(v) === null).length;
                if (textCount >= Math.ceil(vals.length * 0.5)) {
                    mapping.nombre = col.raw;
                    used.add(col.raw);
                    break;
                }
            }
        }
        if (Object.keys(mapping.precios).length === 0) {
            for (const col of norm) {
                if (used.has(col.raw) || !col.raw)
                    continue;
                if (/costo|cost|compra|distrib|dist|stock|cant|sku|cod|id/.test(col.n))
                    continue;
                const vals = sampleRows.map((r) => toTextOrNull(r[col.raw])).filter((v) => Boolean(v));
                if (vals.length === 0)
                    continue;
                const numCount = vals.filter((v) => {
                    const n = toNumberOrNull(v);
                    return n !== null && n > 0;
                }).length;
                if (numCount >= Math.ceil(vals.length * 0.5)) {
                    mapping.precios.venta = col.raw;
                    mapping.precios_meta.venta = { label: col.raw, tier: 'minoreo' };
                    used.add(col.raw);
                    break;
                }
            }
        }
    }
    // Atributos: el resto de columnas con nombre, respetando el máximo de columnas del plan si aplica
    for (const col of norm) {
        if (used.has(col.raw) || !col.n)
            continue;
        if (opts.maxColumns && mappedColumns(mapping).length >= opts.maxColumns) {
            break;
        }
        mapping.atributos[col.n] = col.raw;
        used.add(col.raw);
    }
    mapping.column_types = detectColumnTypes(norm.map((c) => c.raw).filter(Boolean), sampleRows, mapping);
    return mapping;
}
/**
 * Detecta el tipo de dato de cada columna real (`texto`, `entero`, `decimal`, `porcentaje`, `precio`)
 * combinando el rol mapeado, palabras clave del encabezado y los valores de muestra.
 */
export function detectColumnTypes(headers, sampleRows, mapping) {
    const out = {};
    const priceCols = new Set(Object.values(mapping?.precios ?? {}).map((c) => c.trim()));
    const stockCol = mapping?.stock?.trim();
    const textRoleCols = new Set([mapping?.sku, mapping?.nombre, mapping?.categoria].filter((c) => Boolean(c && c.trim())).map((c) => c.trim()));
    for (const rawHeader of headers) {
        const col = String(rawHeader ?? '').trim();
        if (!col)
            continue;
        const norm = normalizeHeader(col);
        if (priceCols.has(col)) {
            out[col] = 'precio';
            continue;
        }
        if (stockCol && col === stockCol) {
            out[col] = 'entero';
            continue;
        }
        if (textRoleCols.has(col)) {
            out[col] = 'texto';
            continue;
        }
        const rawVals = (sampleRows ?? [])
            .map((r) => toTextOrNull(r[col]))
            .filter((v) => Boolean(v));
        if (/porcent|descuento|desc|igv|iva|margen|comision|tasa|pct/.test(norm)) {
            out[col] = 'porcentaje';
            continue;
        }
        if (PRICE_HINTS.some((h) => norm.includes(h))) {
            out[col] = 'precio';
            continue;
        }
        if (rawVals.length > 0) {
            const pctCount = rawVals.filter((v) => /%$/.test(v.trim())).length;
            if (pctCount >= Math.ceil(rawVals.length * 0.6)) {
                out[col] = 'porcentaje';
                continue;
            }
            const nums = rawVals.map((v) => toNumberOrNull(v)).filter((n) => n !== null);
            if (nums.length >= Math.ceil(rawVals.length * 0.6)) {
                const hasDecimals = nums.some((n) => !Number.isInteger(n));
                out[col] = hasDecimals ? 'decimal' : 'entero';
                continue;
            }
        }
        out[col] = 'texto';
    }
    return out;
}
/**
 * Visibilidad sugerida por clave de precio: las claves con pinta de interno
 * (costo/distribuidor/compra/mayorista...) se marcan 'internal'.
 */
export function suggestPriceVisibility(priceKeys) {
    const out = {};
    for (const key of priceKeys) {
        const n = normalizeHeader(key);
        out[key] = INTERNAL_PRICE_HINTS.some((h) => n.includes(h)) ? 'internal' : 'public';
    }
    return out;
}
// ── Conversión de valores crudos → tipos del DTO ──────────────────────────
export function toNumberOrNull(v) {
    if (v === null || v === undefined || v === '')
        return null;
    if (typeof v === 'number')
        return Number.isFinite(v) ? v : null;
    const cleaned = String(v)
        .replace(/[^\d,.-]/g, '') // quita S/, US$, etc.
        .trim();
    if (!cleaned)
        return null;
    // Formato con coma decimal ("40,50") vs miles ("1,234.50")
    let normalized;
    if (cleaned.includes(',') && cleaned.includes('.')) {
        normalized = cleaned.replace(/,/g, '');
    }
    else if (cleaned.includes(',')) {
        const parts = cleaned.split(',');
        normalized = parts[parts.length - 1].length === 2 ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned.replace(/,/g, '');
    }
    else {
        normalized = cleaned;
    }
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
}
export function toTextOrNull(v) {
    if (v === null || v === undefined)
        return null;
    const s = String(v).trim();
    return s === '' ? null : s;
}
/** Devuelve los nombres de columnas únicos referenciados en un ColumnMapping (mínimo privilegio). */
export function mappedColumns(mapping) {
    if (!mapping)
        return [];
    const cols = new Set();
    for (const c of [mapping.sku, mapping.nombre, mapping.categoria, mapping.stock]) {
        if (c && c.trim())
            cols.add(c.trim());
    }
    for (const c of Object.values(mapping.precios ?? {})) {
        if (c && c.trim())
            cols.add(c.trim());
    }
    for (const c of Object.values(mapping.atributos ?? {})) {
        if (c && c.trim())
            cols.add(c.trim());
    }
    return [...cols];
}
export function countConfiguredColumns(mapping) {
    return mappedColumns(mapping).length;
}
export function assertColumnLimitAllowed(plan, mapping) {
    if (plan === 'PREMIUM')
        return;
    const count = countConfiguredColumns(mapping);
    if (count > BASE_PLAN_MAX_COLUMNS) {
        throw new DataSourceError(`Tu plan gratuito/BASE permite un máximo de ${BASE_PLAN_MAX_COLUMNS} columnas en la fuente de datos (actualmente: ${count}). Para agregar más columnas, adquiere el paquete PREMIUM.`, 'PLAN_PREMIUM');
    }
}
