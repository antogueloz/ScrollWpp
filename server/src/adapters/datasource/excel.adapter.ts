import ExcelJS from 'exceljs';
import type { CatalogItem } from '../../types.js';
import type { ColumnMapping, ConnectionTestResult, DataSourceAdapter, PreviewResult } from './types.js';
import { normalizeRow } from './normalize.js';
import { DataSourceError } from './types.js';

export interface ExcelConfig {
  file: string;
  sheet?: string;
  headerRow?: number;
  mapping: ColumnMapping;
}

/** Lee .xlsx y normaliza cada fila al DTO universal. */
export class ExcelAdapter implements DataSourceAdapter {
  constructor(private cfg: ExcelConfig) {}

  private async loadWorkbook(): Promise<ExcelJS.Workbook> {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.readFile(this.cfg.file);
    } catch (err) {
      throw new DataSourceError(`No se pudo leer el archivo Excel: ${(err as Error).message}`, 'CONNECTION');
    }
    return wb;
  }

  private worksheet(wb: ExcelJS.Workbook): ExcelJS.Worksheet {
    const ws = this.cfg.sheet ? wb.getWorksheet(this.cfg.sheet) : wb.worksheets[0];
    if (!ws) throw new DataSourceError(`Hoja "${this.cfg.sheet ?? '(primera)'}" no encontrada en el Excel`, 'CONFIG');
    return ws;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const wb = await this.loadWorkbook();
      const ws = this.worksheet(wb);
      const headerRow = this.cfg.headerRow ?? 1;
      const headers: string[] = [];
      const row = ws.getRow(headerRow);
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        headers[colNumber - 1] = String(cell.value ?? '').trim();
      });
      return { ok: true, error: headers.filter(Boolean).length === 0 ? 'La fila de encabezados está vacía' : undefined };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async previewRows(limit = 5): Promise<PreviewResult> {
    const wb = await this.loadWorkbook();
    const ws = this.worksheet(wb);
    const headerRowNum = this.cfg.headerRow ?? 1;
    const headers: string[] = [];
    ws.getRow(headerRowNum).eachCell({ includeEmpty: false }, (cell, colNumber) => {
      headers[colNumber - 1] = String(cell.value ?? '').trim();
    });
    const rows: Record<string, unknown>[] = [];
    const maxRow = Math.min(headerRowNum + limit, ws.rowCount);
    for (let r = headerRowNum + 1; r <= maxRow; r++) {
      const row = ws.getRow(r);
      const record: Record<string, unknown> = {};
      for (let c = 1; c <= headers.length; c++) {
        const h = headers[c - 1];
        if (!h) continue;
        const cell = row.getCell(c);
        const value = cell.result ?? cell.value;
        record[h] = value instanceof Date ? value.toISOString() : value;
      }
      rows.push(record);
    }
    return { headers: headers.filter(Boolean), rows };
  }

  async fetchCatalog(): Promise<CatalogItem[]> {
    const wb = await this.loadWorkbook();
    const ws = this.worksheet(wb);
    const headerRowNum = this.cfg.headerRow ?? 1;

    const headers: string[] = [];
    ws.getRow(headerRowNum).eachCell({ includeEmpty: false }, (cell, colNumber) => {
      headers[colNumber - 1] = String(cell.value ?? '').trim();
    });

    const items: CatalogItem[] = [];
    for (let r = headerRowNum + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const record: Record<string, unknown> = {};
      for (let c = 1; c <= headers.length; c++) {
        const h = headers[c - 1];
        if (!h) continue;
        const cell = row.getCell(c);
        // Los números de Excel a veces llegan como objeto con resultado/formula
        const value = cell.result ?? cell.value;
        record[h] = value instanceof Date ? value.toISOString() : value;
      }
      const item = normalizeRow(record, this.cfg.mapping);
      if (item) items.push(item);
    }
    return items;
  }
}
