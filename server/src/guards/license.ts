import cron from 'node-cron';
import { logger } from '../lib/logger.js';
import { getDb } from '../db/connection.js';
import { getTenantBySession, setTenantStatus, todayStr, daysLeftOf } from '../services/tenants.service.js';
import type { Tenant } from '../types.js';

export type LicenseReason = 'OK' | 'NOT_FOUND' | 'VENCIDO' | 'SUSPENDIDO' | 'SIN_VIGENCIA';

export interface LicenseCheck {
  ok: boolean;
  tenant?: Tenant;
  reason: LicenseReason;
  message?: string;
}

interface CacheEntry {
  check: LicenseCheck;
  tenantId: string | null;
  at: number;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

function evaluate(tenant: Tenant | null): LicenseCheck {
  if (!tenant) return { ok: false, reason: 'NOT_FOUND', message: 'Sesión no registrada' };
  if (tenant.status === 'SUSPENDIDO') {
    return { ok: false, tenant, reason: 'SUSPENDIDO', message: 'La licencia está suspendida' };
  }
  if (tenant.status === 'VENCIDO') {
    return { ok: false, tenant, reason: 'VENCIDO', message: 'La licencia está vencida' };
  }
  if (!tenant.valid_until) {
    return { ok: false, tenant, reason: 'SIN_VIGENCIA', message: 'La licencia no tiene fecha de vigencia' };
  }
  if (tenant.valid_until < todayStr()) {
    // Guard en tiempo real: vence ahora → marcar VENCIDO (SPEC §3.3)
    setTenantStatus(tenant.id, 'VENCIDO');
    logger.warn({ tenantId: tenant.id }, 'Licencia vencida detectada en guard → status=VENCIDO');
    const updated = { ...tenant, status: 'VENCIDO' as const };
    return { ok: false, tenant: updated, reason: 'VENCIDO', message: 'La licencia está vencida' };
  }
  return { ok: true, tenant, reason: 'OK' };
}

/** Guard de licencia por sessionId, con cache de 60s. */
export function checkLicenseBySession(sessionId: string | null): LicenseCheck {
  if (!sessionId) return { ok: false, reason: 'NOT_FOUND', message: 'Falta sessionId' };
  const hit = cache.get(sessionId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.check;

  const check = evaluate(getTenantBySession(sessionId));
  cache.set(sessionId, { check, tenantId: check.tenant?.id ?? null, at: Date.now() });
  return check;
}

/** Invalida la cache al cambiar un tenant desde el Super Admin. */
export function invalidateLicenseCache(tenantId?: string): void {
  if (!tenantId) {
    cache.clear();
    return;
  }
  for (const [sessionId, entry] of cache) {
    if (entry.tenantId === tenantId) cache.delete(sessionId);
  }
}

/** Barrido diario: marca VENCIDO a todos los tenants expirados. */
export function runDailyLicenseSweep(): number {
  const db = getDb();
  const today = todayStr();
  const res = db
    .prepare(`UPDATE tenants SET status = 'VENCIDO', updated_at = ? WHERE status IN ('ACTIVO','PRUEBA') AND valid_until IS NOT NULL AND valid_until < ?`)
    .run(new Date().toISOString(), today);
  const changed = Number(res.changes);
  if (changed > 0) {
    logger.warn({ changed }, 'Sweep diario: tenants marcados VENCIDO');
    cache.clear();
  }
  return changed;
}

export function startLicenseCron(): void {
  runDailyLicenseSweep();
  cron.schedule('15 0 * * *', () => {
    try {
      runDailyLicenseSweep();
    } catch (err) {
      logger.error({ err }, 'Error en sweep de licencias');
    }
  });
  logger.info('Cron de licencias iniciado (diario 00:15)');
}

export { daysLeftOf };
