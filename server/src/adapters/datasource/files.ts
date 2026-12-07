import path from 'node:path';
import { config } from '../../config.js';
import { DataSourceError } from './types.js';

/**
 * Los archivos Excel/Access subidos se guardan en data/uploads/{tenantId}/.
 * El nombre puede llegar como "uploads/{tenantId}/archivo.xlsx" (valor guardado
 * en config) y se resuelve siempre dentro del directorio de uploads (sin escapes).
 */
export function resolveUploadPath(stored: string): string {
  const uploadsRoot = config.paths.uploads;
  const relative = stored.replace(/^uploads[\\/]/, '').replace(/^([a-zA-Z]:)?[\\/]/, '');
  const resolved = path.resolve(uploadsRoot, relative);
  if (!resolved.startsWith(path.resolve(uploadsRoot))) {
    throw new DataSourceError('Ruta de archivo fuera del directorio permitido', 'CONFIG');
  }
  return resolved;
}

export function resolveExcelPath(stored: string): string {
  if (path.isAbsolute(stored)) return stored; // rutas absolutas explícitas (Access local) se respetan
  return resolveUploadPath(stored);
}

export function excelAllowedExtensions(): string[] {
  return ['.xlsx', '.csv'];
}

export function accessAllowedExtensions(): string[] {
  return ['.accdb', '.mdb'];
}
