import { normalizeHeader, toNumberOrNull, toTextOrNull } from './mapping.js';
/** Prefijos de categoría para SKU estructurado */
const CATEGORY_PREFIX = {
    celular: 'CEL',
    celulares: 'CEL',
    movil: 'CEL',
    moviles: 'CEL',
    phone: 'CEL',
    smartphone: 'CEL',
    pantalla: 'PANT',
    pantallas: 'PANT',
    display: 'PANT',
    repuesto: 'REP',
    repuestos: 'REP',
    bateria: 'BAT',
    baterias: 'BAT',
    cargador: 'CAR',
    cargadores: 'CAR',
    case: 'FUN',
    funda: 'FUN',
    fundas: 'FUN',
    vidrio: 'VID',
    vidrios: 'VID',
    protector: 'VID',
    auricular: 'AUR',
    auriculares: 'AUR',
    audifono: 'AUR',
    audifonos: 'AUR',
    tablet: 'TAB',
    tablets: 'TAB',
    laptop: 'LAP',
    laptops: 'LAP',
    computador: 'LAP',
    computadora: 'LAP',
    accesorio: 'ACC',
    accesorios: 'ACC',
};
/** Abreviaturas de marcas conocidas */
const BRAND_ABBREV = {
    samsung: 'SAM',
    apple: 'APL',
    iphone: 'APL',
    ipad: 'APL',
    xiaomi: 'XIA',
    redmi: 'XIA',
    poco: 'XIA',
    honor: 'HON',
    huawei: 'HUA',
    motorola: 'MOT',
    moto: 'MOT',
    realme: 'REA',
    oppo: 'OPP',
    vivo: 'VIV',
    infinix: 'INF',
    tecno: 'TEC',
    zte: 'ZTE',
    lg: 'LG',
    nokia: 'NOK',
    sony: 'SON',
    lenovo: 'LEN',
    hp: 'HP',
    dell: 'DEL',
    asus: 'ASU',
    acer: 'ACE',
    msi: 'MSI',
    razer: 'RAZ',
    oneplus: 'ONE',
    google: 'GOO',
    pixel: 'GOO',
    nothing: 'NOT',
    alcatel: 'ALC',
    tcl: 'TCL',
    hisense: 'HIS',
};
/** Abreviaturas de colores */
const COLOR_ABBREV = {
    negro: 'NEG',
    black: 'NEG',
    blanco: 'BLN',
    white: 'BLN',
    azul: 'AZL',
    blue: 'AZL',
    rojo: 'ROJ',
    red: 'ROJ',
    verde: 'VER',
    green: 'VER',
    gris: 'GRS',
    gray: 'GRS',
    grey: 'GRS',
    plata: 'PLT',
    silver: 'PLT',
    dorado: 'DOR',
    gold: 'DOR',
    rose: 'ROS',
    rosa: 'ROS',
    pink: 'ROS',
    violeta: 'VIO',
    purple: 'VIO',
    morado: 'VIO',
    naranja: 'NAR',
    orange: 'NAR',
    amarillo: 'AMA',
    yellow: 'AMA',
    celeste: 'CEL',
    cyan: 'CEL',
    grafito: 'GRA',
    graphite: 'GRA',
    titanio: 'TIT',
    titanium: 'TIT',
};
const SKU_MODEL_NOISE = new Set([
    'LCD', 'TOUCH', 'TACTIL', 'PANTALLA', 'PANTALLAS', 'DISPLAY', 'COMPLETO', 'COMPLETA',
    'GLASS', 'VIDRIO', 'MODULO', 'BATERIA', 'CARGADOR', 'CABLE', 'ORIGINAL', 'INCELL',
    'OLED', 'AMOLED', 'TFT', 'AAA', 'OEM', 'PLUS', 'PRO', 'CON', 'SIN', 'MARCO', 'C', 'M', 'S',
]);
/** Extrae abreviatura limpia de modelo (números y letras clave) sin palabras genéricas */
function extractModelCode(rawModel, brand) {
    const firstVariant = String(rawModel ?? '')
        .split(/[/(]/)[0]
        .trim();
    const normalized = firstVariant
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/^(SM|GT|RMX|CPH)-/i, '');
    const brandTokens = new Set(String(brand ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .split(/[^A-Z0-9]+/)
        .filter(Boolean));
    const tokens = normalized
        .split(/[^A-Z0-9]+/)
        .filter((t) => {
        if (!t)
            return false;
        if (SKU_MODEL_NOISE.has(t))
            return false;
        if (brandTokens.has(t))
            return false;
        if (t.toLowerCase() in COLOR_ABBREV)
            return false;
        if (t.toLowerCase() in BRAND_ABBREV)
            return false;
        return true;
    });
    const combined = tokens.slice(0, 2).join('').slice(0, 10);
    if (combined)
        return combined;
    const fallback = normalized.replace(/[^A-Z0-9]+/g, '').slice(0, 10);
    return fallback || 'MDL';
}
/** Extrae almacenamiento (GB/TB) */
function extractStorage(text) {
    const match = text.match(/(\d+)\s*(GB|TB|MB)/i);
    if (match) {
        const num = parseInt(match[1], 10);
        const unit = match[2].toUpperCase();
        return unit === 'TB' ? `${num * 1024}` : unit === 'MB' ? `${Math.round(num / 1024)}` : String(num);
    }
    return null;
}
/** Genera SKU estructurado: CAT-BRAND-MODEL-STORAGE-COLOR */
export function generateStructuredSku(nombre, categoria, atributos) {
    // 1. Prefijo de categoría
    const catNorm = normalizeHeader(categoria);
    let prefix = 'ITM';
    for (const [key, val] of Object.entries(CATEGORY_PREFIX)) {
        if (catNorm.includes(key)) {
            prefix = val;
            break;
        }
    }
    // 2. Marca (desde atributos o nombre)
    let brand = 'GEN';
    const marcaAttr = atributos.marca || atributos.Marca || atributos.MARCA || atributos.brand || '';
    if (marcaAttr) {
        const normMarca = normalizeHeader(marcaAttr);
        brand = BRAND_ABBREV[normMarca] || marcaAttr.toUpperCase().slice(0, 3);
    }
    else {
        // Buscar marca en el nombre
        for (const [key, val] of Object.entries(BRAND_ABBREV)) {
            if (nombre.toLowerCase().includes(key)) {
                brand = val;
                break;
            }
        }
    }
    // 3. Modelo
    let modelCode = 'MDL';
    const modeloAttr = atributos.modelo || atributos.Modelo || atributos.MODELO || atributos.compatible || '';
    if (modeloAttr) {
        modelCode = extractModelCode(modeloAttr, marcaAttr || brand);
    }
    else {
        modelCode = extractModelCode(nombre, marcaAttr || brand);
    }
    // 4. Almacenamiento
    const storage = extractStorage(nombre) || extractStorage(modeloAttr) ||
        (atributos.almacenamiento ? extractStorage(atributos.almacenamiento) : null) ||
        (atributos.Storage ? extractStorage(atributos.Storage) : null) ||
        (atributos.capacidad ? extractStorage(atributos.capacidad) : null);
    // 5. Color
    let color = '';
    const colorAttr = atributos.color || atributos.Color || atributos.COLOR || atributos.colour || '';
    if (colorAttr) {
        const normColor = normalizeHeader(colorAttr);
        color = COLOR_ABBREV[normColor] || colorAttr.toUpperCase().slice(0, 3);
    }
    else {
        for (const [key, val] of Object.entries(COLOR_ABBREV)) {
            if (nombre.toLowerCase().includes(key)) {
                color = val;
                break;
            }
        }
    }
    // Construir SKU
    const parts = [prefix, brand, modelCode];
    if (storage)
        parts.push(storage);
    if (color)
        parts.push(color);
    return parts.join('-');
}
// Normaliza un registro crudo (objeto columna→valor) a CatalogItem usando el mapeo.
export function normalizeRow(row, mapping, opts = {}) {
    const rawSku = toTextOrNull(mapping.sku ? row[mapping.sku] : undefined);
    const rawNombre = toTextOrNull(mapping.nombre ? row[mapping.nombre] : undefined);
    if (!rawNombre && !rawSku)
        return null; // fila vacía o sin identidad
    const precios = {};
    for (const [key, col] of Object.entries(mapping.precios || {})) {
        if (!col)
            continue;
        const v = toNumberOrNull(row[col]);
        if (v !== null)
            precios[key] = v;
    }
    const atributos = {};
    for (const [key, col] of Object.entries(mapping.atributos || {})) {
        if (!col)
            continue;
        const rawVal = row[col];
        const v = toTextOrNull(rawVal);
        if (v === null)
            continue;
        const colType = mapping.column_types?.[col];
        if (colType === 'porcentaje') {
            if (v.trim().endsWith('%')) {
                atributos[key] = v.trim();
            }
            else {
                const num = toNumberOrNull(rawVal);
                if (num !== null) {
                    const pct = num > 0 && num < 1 ? Math.round(num * 10000) / 100 : Math.round(num * 100) / 100;
                    atributos[key] = `${pct}%`;
                }
                else {
                    atributos[key] = v;
                }
            }
        }
        else if (colType === 'entero') {
            const num = toNumberOrNull(rawVal);
            atributos[key] = num !== null ? String(Math.round(num)) : v;
        }
        else if (colType === 'decimal') {
            const num = toNumberOrNull(rawVal);
            atributos[key] = num !== null ? String(Math.round(num * 10000) / 10000) : v;
        }
        else if (colType === 'precio') {
            const num = toNumberOrNull(rawVal);
            atributos[key] = num !== null ? num.toFixed(2) : v;
        }
        else {
            atributos[key] = v;
        }
    }
    let nombre = rawNombre ?? rawSku ?? 'Sin nombre';
    const normNombreCol = normalizeHeader(mapping.nombre ?? '');
    if (rawNombre && /^modelo/.test(normNombreCol)) {
        const marca = atributos.marca;
        const calidad = atributos.calidad;
        if (marca && !nombre.toLowerCase().includes(marca.toLowerCase())) {
            nombre = `${marca} ${nombre}`;
        }
        if (calidad && !nombre.toLowerCase().includes(calidad.toLowerCase())) {
            nombre = `${nombre} (${calidad})`;
        }
    }
    // Generar SKU estructurado si no viene del origen
    const finalSku = rawSku ?? generateStructuredSku(nombre, toTextOrNull(mapping.categoria ? row[mapping.categoria] : undefined) ?? opts.defaultCategoria ?? 'General', atributos);
    return {
        sku: finalSku,
        nombre,
        categoria: toTextOrNull(mapping.categoria ? row[mapping.categoria] : undefined) ?? opts.defaultCategoria ?? 'General',
        stock: mapping.stock ? toNumberOrNull(row[mapping.stock]) : null,
        precios,
        atributos,
    };
}
export function buildSearchText(item) {
    const attrs = Object.entries(item.atributos)
        .map(([k, v]) => `${k} ${v}`)
        .join(' ');
    const prices = Object.keys(item.precios).join(' ');
    return [item.sku, item.nombre, item.categoria, attrs, prices].join(' ').toLowerCase();
}
