import type { CatalogItem } from '../../types.js';
import type { ConnectionTestResult, DataSourceAdapter } from './types.js';
import { DataSourceError } from './types.js';

/**
 * Firebase — Plan Premium. En Fase 1 queda como stub con error claro:
 * el Super Admin puede configurar el tipo, pero la sincronización requiere
 * implementación específica por proyecto (Firestore / RTDB tienen esquemas distintos).
 */
export class FirebaseAdapter implements DataSourceAdapter {
  async testConnection(): Promise<ConnectionTestResult> {
    throw new DataSourceError(
      'El conector Firebase estará disponible en una fase posterior. Usa Excel/MySQL (Base) o PostgreSQL (Premium).',
      'NOT_IMPLEMENTED',
    );
  }

  async fetchCatalog(): Promise<CatalogItem[]> {
    throw new DataSourceError(
      'El conector Firebase estará disponible en una fase posterior. Usa Excel/MySQL (Base) o PostgreSQL (Premium).',
      'NOT_IMPLEMENTED',
    );
  }
}
