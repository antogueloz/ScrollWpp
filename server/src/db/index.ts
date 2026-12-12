// Capa fina sobre SQLite con dos motores posibles:
//  1) better-sqlite3 (preferido; prebuilds nativos)
//  2) node:sqlite incluido en Node 22.5+ (fallback si better-sqlite3 no compila en este runtime)
// La interfaz expuesta es idéntica para ambos (prepare().run/get/all + exec).

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

export interface RunResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint | string;
}

export interface Statement {
  run(...args: unknown[]): RunResult;
  get(...args: unknown[]): any;
  all(...args: unknown[]): any[];
}

export interface SqliteDb {
  prepare(sql: string): Statement;
  exec(sql: string): unknown;
  close(): void;
  transaction<T extends (...args: any[]) => any>(fn: T): T;
}

let openedDb: SqliteDb | null = null;
let engineUsed = '';

export function getEngine(): string {
  return engineUsed;
}

function wrapNodeSqlite(raw: SqliteDb): SqliteDb {
  const norm = (args: unknown[]) => args.map((a) => (a === undefined ? null : a));
  const hasNativeTransaction = typeof (raw as any).transaction === 'function';
  return {
    prepare(sql: string): Statement {
      const stmt = raw.prepare(sql);
      return {
        run: (...args: unknown[]) => stmt.run(...norm(args)),
        get: (...args: unknown[]) => stmt.get(...norm(args)),
        all: (...args: unknown[]) => stmt.all(...norm(args)),
      };
    },
    exec: (sql: string) => raw.exec(sql),
    close: () => raw.close(),
    transaction: <T extends (...args: any[]) => any>(fn: T): T => {
      if (hasNativeTransaction) {
        return (raw as any).transaction(fn);
      }
      // Fallback: ejecutar en transacción manual (BEGIN/COMMIT/ROLLBACK)
      return ((...args: any[]) => {
        raw.exec('BEGIN');
        try {
          const result = fn(...args);
          raw.exec('COMMIT');
          return result;
        } catch (err) {
          raw.exec('ROLLBACK');
          throw err;
        }
      }) as T;
    },
  };
}

export function openDatabase(file: string, options: { independent?: boolean } = {}): SqliteDb {
  const independent = options.independent === true;
  if (!independent && openedDb) return openedDb;
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const preferNode = process.env.SQLITE_ENGINE === 'node';

  if (!preferNode) {
    try {
      const req = createRequire(import.meta.url);
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const BetterSqlite3 = req('better-sqlite3');
      const db = new BetterSqlite3(file) as SqliteDb & { pragma: (s: string) => unknown };
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA foreign_keys = ON;');
      engineUsed = 'better-sqlite3';
      if (!independent) openedDb = db;
      return db;
    } catch {
      /* fallback a node:sqlite */
    }
  }

  // Fallback o modo explícito: node:sqlite (incluido en Node 22.5+, sin binarios nativos)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { DatabaseSync } = (require_node('node:sqlite') as any) as { DatabaseSync: any };
  const raw = new DatabaseSync(file) as SqliteDb;
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA foreign_keys = ON;');
  engineUsed = 'node:sqlite';
  const db = wrapNodeSqlite(raw);
  if (!independent) openedDb = db;
  return db;
}

// require sincrónico que funciona tanto en ESM (tsx/dev) como en dist compilado
function require_node(mod: string): unknown {
  const req = createRequire(import.meta.url);
  return req(mod);
}

export function closeDatabase(): void {
  openedDb?.close();
  openedDb = null;
}
