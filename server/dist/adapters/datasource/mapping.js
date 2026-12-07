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
    'menor',
    'lista',
    'compra',
];
// Claves de precio que se consideran internos (nunca visibles para el cliente) por defecto
export const INTERNAL_PRICE_HINTS = ['costo', 'cost', 'distrib', 'compra', 'mayorista', 'mayor', 'interno', 'proveedor', 'dist'];
/**
 * Auto-detección de mapeo a partir de encabezados de columna y muestra opcional de filas.
 * Devuelve ColumnMapping tentativo (editable desde el panel).
 */
export function autoDetectMapping(headers, sampleRows) {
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
    const mapping = { precios: {}, atributos: {} };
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
    // Precio de venta: toma la primera columna de precio público (ignora costo/distribuidor)
    const internalFallbackCandidates = [];
    for (const col of norm) {
        if (used.has(col.raw) || !col.n)
            continue;
        if (PRICE_HINTS.some((hint) => col.n.includes(hint))) {
            used.add(col.raw);
            if (INTERNAL_PRICE_HINTS.some((h) => col.n.includes(h))) {
                if (!/costo|cost|compra|distrib|dist/.test(col.n)) {
                    internalFallbackCandidates.push(col.raw);
                }
                continue;
            }
            if (!mapping.precios.venta)
                mapping.precios.venta = col.raw;
        }
    }
    if (!mapping.precios.venta && internalFallbackCandidates.length > 0) {
        mapping.precios.venta = internalFallbackCandidates[0];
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
        if (!mapping.precios.venta) {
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
                    used.add(col.raw);
                    break;
                }
            }
        }
    }
    // Atributos: todo el resto de columnas con nombre
    for (const col of norm) {
        if (used.has(col.raw) || !col.n)
            continue;
        mapping.atributos[col.n] = col.raw;
        used.add(col.raw);
    }
    return mapping;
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
