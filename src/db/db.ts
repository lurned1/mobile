/**
 * SQLite access through Node's built-in `node:sqlite` (no native build step).
 * The rest of the app only uses the small `Db` interface below, so swapping in
 * better-sqlite3 or a WASM build later is a contained change.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// node:sqlite prints an ExperimentalWarning on Node 22; silence only that one.
const origEmit = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const msg = typeof warning === "string" ? warning : warning?.message;
  if (msg && msg.includes("SQLite is an experimental feature")) return;
  return (origEmit as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");

import { migrate, type Param, type Row, type SqlDb } from "./schema";

export { migrate, SCHEMA_VERSION, type Row, type SqlDb } from "./schema";

export class Db implements SqlDb {
  readonly raw: InstanceType<typeof DatabaseSync>;
  private depth = 0;
  private cache = new Map<string, ReturnType<InstanceType<typeof DatabaseSync>["prepare"]>>();

  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
  }

  private stmt(sql: string) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  exec(sql: string) {
    this.raw.exec(sql);
  }

  run(sql: string, ...params: Param[]) {
    return this.stmt(sql).run(...params) as { changes: number | bigint; lastInsertRowid: number | bigint };
  }

  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  all<T = Row>(sql: string, ...params: Param[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  /** Nested calls join the outer transaction (savepoints keep inner failures contained). */
  tx<T>(fn: () => T): T {
    const sp = `sp${this.depth}`;
    if (this.depth === 0) this.raw.exec("BEGIN IMMEDIATE");
    else this.raw.exec(`SAVEPOINT ${sp}`);
    this.depth++;
    try {
      const r = fn();
      this.depth--;
      if (this.depth === 0) this.raw.exec("COMMIT");
      else this.raw.exec(`RELEASE ${sp}`);
      return r;
    } catch (e) {
      this.depth--;
      if (this.depth === 0) this.raw.exec("ROLLBACK");
      else this.raw.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    }
  }

  close() {
    this.raw.close();
  }
}

export function openDb(file: string): Db {
  const db = new Db(file);
  migrate(db);
  return db;
}

export function backupDb(db: Db, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(dir, `everwake-${stamp}.db`);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  return target;
}
