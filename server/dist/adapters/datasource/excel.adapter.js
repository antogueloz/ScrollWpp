import ExcelJS from 'exceljs';
import { autoDetectMapping, normalizeHeader } from './mapping.js';
import { normalizeRow } from './normalize.js';
import { DataSourceError } from './types.js';
const HEADER_KEYWORDS = new Set([
    'codigo',
    'cod',
    'sku',
    'id',
    'id_producto',
    'referencia',
    'ref',
    'item',
    'nombre',
    'descripcion',
    'producto',
    'productos',
    'modelo',
    'modelos',
    'pantalla',
    'pantallas',
    'marca',
    'calidad',
    'categoria',
    'familia',
    'rubro',
    'precio',
    'venta',
    'pvp',
    'mayor',
    'unidad',
    'unitario',
    'valor',
    'soles',
    'stock',
    'cant',
    'cantidad',
    'disponible',
]);
const GENERIC_CATEGORY_NAMES = new Set([
    'hoja1',
    'hoja_1',
    'hoja2',
    'hoja_2',
    'sheet1',
    'sheet_1',
    'sheet2',
    'sheet_2',
    'libro1',
    'libro_1',
    'catalogo',
    'productos',
    'lista',
    'inventario',
    'datos',
    'tabla',
]);
/** Extrae el valor escalar real de cualquier celda ExcelJS (RichText, fórmula, hipervínculo, Date). */
export function extractCellValue(cell) {
    const raw = cell.result !== undefined ? cell.result : cell.value;
    if (raw === null || raw === undefined)
        return raw;
    if (raw instanceof Date)
        return raw.toISOString();
    if (typeof raw === 'object') {
        const obj = raw;
        if ('error' in obj)
            return null;
        if (Array.isArray(obj.richText)) {
            return obj.richText.map((part) => String(part.text ?? '')).join('').trim();
        }
        if (typeof obj.text === 'string')
            return obj.text.trim();
        if (obj.result !== undefined)
            return obj.result;
    }
    return raw;
}
/** Limpia un nombre de hoja o archivo para usarlo como categoría por defecto si es descriptivo. */
export function deriveCategoryFromName(raw) {
    if (!raw)
        return undefined;
    const cleaned = raw.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2 || cleaned.length > 40)
        return undefined;
    const n = normalizeHeader(cleaned);
    if (!n || GENERIC_CATEGORY_NAMES.has(n))
        return undefined;
    return cleaned;
}
function readRowValues(ws, rowNumber) {
    const out = [];
    ws.getRow(rowNumber).eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const val = extractCellValue(cell);
        const s = val === null || val === undefined ? '' : String(val).replace(/\s+/g, ' ').trim();
        if (s)
            out[colNumber - 1] = s;
    });
    return out;
}
/**
 * Busca la fila más probable de encabezados entre las primeras 20 filas.
 * Ignora títulos decorativos de 1 sola celda (p.ej. "LISTA DE PANTALLAS") y los devuelve como `titleHint`.
 */
export function detectBestHeaderRow(ws) {
    const maxScan = Math.min(20, ws.rowCount || 0);
    if (maxScan === 0)
        return { headerRow: 1, headers: [] };
    let bestRow = 1;
    let bestScore = -1;
    let bestHeaders = [];
    let bestKeywordHits = 0;
    for (let r = 1; r <= maxScan; r++) {
        const rowArr = readRowValues(ws, r);
        const nonEmpty = rowArr.filter(Boolean);
        if (nonEmpty.length === 0)
            continue;
        let keywordHits = 0;
        let numericCells = 0;
        for (const cellText of nonEmpty) {
            const n = normalizeHeader(cellText);
            const tokens = n.split('_').filter(Boolean);
            if (HEADER_KEYWORDS.has(n) || tokens.some((t) => HEADER_KEYWORDS.has(t))) {
                keywordHits++;
            }
            if (/^[\d.,]+$/.test(cellText))
                numericCells++;
        }
        const score = keywordHits * 10 + nonEmpty.length - numericCells * 5;
        if (score > bestScore && nonEmpty.length >= 2) {
            bestScore = score;
            bestRow = r;
            bestHeaders = rowArr;
            bestKeywordHits = keywordHits;
        }
    }
    if (bestHeaders.filter(Boolean).length === 0) {
        bestHeaders = readRowValues(ws, 1);
        bestRow = 1;
    }
    // Si la fila 1 ya trae datos crudos sin encabezados (sin palabras clave y con números mezclados),
    // usar encabezados sintéticos COL_1, COL_2... empezando desde la fila 1.
    if (bestRow === 1 && bestKeywordHits === 0) {
        const row1 = readRowValues(ws, 1);
        const hasNumericValue = row1.some((v) => v && /^(?:s\/|us\$|\$)?\s*\d+(?:[.,]\d+)?$/i.test(v));
        if (hasNumericValue && row1.filter(Boolean).length >= 2) {
            const synthetic = row1.map((_, idx) => `COL_${idx + 1}`);
            return { headerRow: 0, headers: synthetic };
        }
    }
    let titleHint;
    for (let r = 1; r < bestRow; r++) {
        const nonEmpty = readRowValues(ws, r).filter(Boolean);
        if (nonEmpty.length === 1 && nonEmpty[0].length >= 3 && nonEmpty[0].length <= 45) {
            titleHint = nonEmpty[0];
        }
    }
    return { headerRow: bestRow, headers: bestHeaders, ...(titleHint ? { titleHint } : {}) };
}
/** Lee .xlsx o .csv y normaliza cada fila al DTO universal. */
export class ExcelAdapter {
    cfg;
    constructor(cfg) {
        this.cfg = cfg;
    }
    async loadWorkbook() {
        const wb = new ExcelJS.Workbook();
        try {
            if (this.cfg.file.toLowerCase().endsWith('.csv')) {
                await wb.csv.readFile(this.cfg.file);
            }
            else {
                await wb.xlsx.readFile(this.cfg.file);
            }
        }
        catch (err) {
            throw new DataSourceError(`No se pudo leer el archivo Excel/CSV: ${err.message}`, 'CONNECTION');
        }
        return wb;
    }
    targetWorksheets(wb) {
        if (this.cfg.sheet) {
            const ws = wb.getWorksheet(this.cfg.sheet);
            if (!ws)
                throw new DataSourceError(`Hoja "${this.cfg.sheet}" no encontrada en el Excel`, 'CONFIG');
            return [ws];
        }
        const sheets = wb.worksheets.filter((ws) => (ws.rowCount || 0) > 0);
        if (sheets.length === 0)
            throw new DataSourceError('El archivo Excel no tiene hojas con datos', 'CONFIG');
        if (this.cfg.allSheets === false)
            return [sheets[0]];
        return sheets;
    }
    resolveHeadersForSheet(ws, isPrimary) {
        if (isPrimary && this.cfg.headerRow !== undefined) {
            if (this.cfg.headerRow === 0) {
                return { headerRow: 0, headers: readRowValues(ws, 1).map((_, idx) => `COL_${idx + 1}`) };
            }
            const explicit = readRowValues(ws, this.cfg.headerRow);
            if (explicit.filter(Boolean).length >= 2) {
                return { headerRow: this.cfg.headerRow, headers: explicit };
            }
        }
        return detectBestHeaderRow(ws);
    }
    async testConnection() {
        try {
            const wb = await this.loadWorkbook();
            const ws = this.targetWorksheets(wb)[0];
            const { headers } = this.resolveHeadersForSheet(ws, true);
            return { ok: true, error: headers.filter(Boolean).length === 0 ? 'La fila de encabezados está vacía' : undefined };
        }
        catch (err) {
            return { ok: false, error: err.message };
        }
    }
    async previewRows(limit = 5) {
        const wb = await this.loadWorkbook();
        const ws = this.targetWorksheets(wb)[0];
        const { headerRow, headers, titleHint } = this.resolveHeadersForSheet(ws, true);
        const rows = [];
        const startRow = headerRow + 1;
        const maxRow = Math.min(headerRow + limit, ws.rowCount);
        for (let r = startRow; r <= maxRow; r++) {
            const row = ws.getRow(r);
            const record = {};
            let hasVal = false;
            for (let c = 1; c <= headers.length; c++) {
                const h = headers[c - 1];
                if (!h)
                    continue;
                const val = extractCellValue(row.getCell(c));
                if (val !== null && val !== undefined && String(val).trim() !== '')
                    hasVal = true;
                record[h] = val;
            }
            if (hasVal)
                rows.push(record);
        }
        return { headers: headers.filter(Boolean), rows, headerRow, titleHint, sheetName: ws.name };
    }
    async fetchCatalog() {
        const wb = await this.loadWorkbook();
        const sheets = this.targetWorksheets(wb);
        const items = [];
        for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
            const ws = sheets[sIdx];
            const isPrimary = sIdx === 0;
            const { headerRow, headers, titleHint } = this.resolveHeadersForSheet(ws, isPrimary);
            const cleanHeaders = headers.filter(Boolean);
            if (cleanHeaders.length === 0)
                continue;
            // Si es una hoja adicional con encabezados distintos, auto-detectar su propio mapeo
            let sheetMapping = this.cfg.mapping;
            if (!isPrimary) {
                const mappedName = this.cfg.mapping.nombre;
                if (!mappedName || !cleanHeaders.includes(mappedName)) {
                    const sampleRows = [];
                    for (let r = headerRow + 1; r <= Math.min(headerRow + 6, ws.rowCount); r++) {
                        const rec = {};
                        for (let c = 1; c <= headers.length; c++) {
                            const h = headers[c - 1];
                            if (h)
                                rec[h] = extractCellValue(ws.getRow(r).getCell(c));
                        }
                        sampleRows.push(rec);
                    }
                    sheetMapping = autoDetectMapping(cleanHeaders, sampleRows);
                }
            }
            const sheetDefaultCategoria = this.cfg.defaultCategoria ||
                deriveCategoryFromName(ws.name) ||
                deriveCategoryFromName(titleHint) ||
                'General';
            for (let r = headerRow + 1; r <= ws.rowCount; r++) {
                const row = ws.getRow(r);
                const record = {};
                let nonEmptyCols = 0;
                for (let c = 1; c <= headers.length; c++) {
                    const h = headers[c - 1];
                    if (!h)
                        continue;
                    const val = extractCellValue(row.getCell(c));
                    if (val !== null && val !== undefined && String(val).trim() !== '')
                        nonEmptyCols++;
                    record[h] = val;
                }
                if (nonEmptyCols === 0)
                    continue;
                // Ignorar filas separadoras decorativas (1 sola celda sin precio ni stock)
                if (nonEmptyCols === 1 && cleanHeaders.length >= 3)
                    continue;
                const item = normalizeRow(record, sheetMapping, { defaultCategoria: sheetDefaultCategoria });
                if (item)
                    items.push(item);
            }
        }
        return items;
    }
}
