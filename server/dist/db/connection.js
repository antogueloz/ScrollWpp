import { config } from '../config.js';
import { openDatabase } from './index.js';
import { runSchema } from './schema.js';
let db = null;
export function getDb() {
    if (!db) {
        db = openDatabase(config.paths.sqlite);
        runSchema(db);
    }
    return db;
}
/** Cierra la conexión activa (usado antes de reemplazar el archivo .db en una restauración global). */
export function closeDatabase() {
    if (db) {
        try {
            db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        }
        catch {
            /* continuar con el cierre */
        }
        try {
            db.close();
        }
        finally {
            db = null;
        }
    }
}
