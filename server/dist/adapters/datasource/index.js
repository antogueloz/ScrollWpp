import { decryptJson } from '../../lib/crypto.js';
import { DataSourceError } from './types.js';
import { ExcelAdapter } from './excel.adapter.js';
import { MysqlAdapter } from './mysql.adapter.js';
import { AccessAdapter } from './access.adapter.js';
import { PostgresAdapter } from './postgres.adapter.js';
import { FirebaseAdapter } from './firebase.stub.js';
import { resolveExcelPath } from './files.js';
/**
 * Factory de conectores con guard de plan:
 *  - Plan BASE:    mysql | excel | access
 *  - Plan PREMIUM: los anteriores + postgresql | firebase
 */
export function assertDataSourceAllowed(type, plan) {
    if (type === 'postgresql' || type === 'firebase') {
        if (plan !== 'PREMIUM') {
            throw new DataSourceError(`El tipo de fuente "${type}" requiere Plan Premium. El Plan Base admite MySQL, Excel y Access.`, 'PLAN_PREMIUM');
        }
    }
}
export function parseDataSourceConfig(enc) {
    if (!enc)
        return null;
    return decryptJson(enc);
}
/**
 * Si la configuración recibida trae `password: '***'` (enmascarada al enviarse al frontend),
 * preserva la contraseña real almacenada en `existingEnc`.
 */
export function mergePreservedSecrets(newCfg, existingEnc) {
    if (!newCfg || typeof newCfg !== 'object')
        return newCfg;
    const clone = { ...newCfg };
    if (clone.password === '***' && existingEnc) {
        try {
            const prev = parseDataSourceConfig(existingEnc);
            if (prev && typeof prev.password === 'string') {
                clone.password = prev.password;
            }
        }
        catch {
            /* si no se puede descifrar el previo, se deja como viene */
        }
    }
    return clone;
}
export function createAdapterFromConfig(type, cfg, plan) {
    assertDataSourceAllowed(type, plan);
    switch (type) {
        case 'excel': {
            const c = cfg;
            return new ExcelAdapter({
                file: resolveExcelPath(c.file),
                sheet: c.sheet,
                headerRow: c.headerRow,
                defaultCategoria: c.defaultCategoria,
                allSheets: c.allSheets,
                mapping: c.mapping,
            });
        }
        case 'mysql':
            return new MysqlAdapter(cfg);
        case 'access': {
            const c = cfg;
            return new AccessAdapter({
                ...c,
                file: resolveExcelPath(c.file),
            });
        }
        case 'postgresql':
            return new PostgresAdapter(cfg);
        case 'firebase':
            return new FirebaseAdapter();
        default:
            throw new DataSourceError('Tipo de fuente no soportado', 'CONFIG');
    }
}
export function createAdapter(tenant) {
    if (!tenant.data_source_type) {
        throw new DataSourceError('El tenant no tiene fuente de datos configurada', 'CONFIG');
    }
    assertDataSourceAllowed(tenant.data_source_type, tenant.plan);
    const cfg = parseDataSourceConfig(tenant.data_source_config_enc);
    if (!cfg)
        throw new DataSourceError('Falta la configuración de la fuente de datos', 'CONFIG');
    return createAdapterFromConfig(tenant.data_source_type, cfg, tenant.plan);
}
