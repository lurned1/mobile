/**
 * SqlDb driver for the browser: the official SQLite WASM build (FTS5 included),
 * holding the whole database in memory. Persistence is done by exporting the
 * database file and saving it elsewhere (see store.ts).
 */
import { migrate, type Param, type Row, type SqlDb } from "../db/schema";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Sqlite3 = any;

export class WasmDb implements SqlDb {
  private depth = 0;
  private cache = new Map<string, any>();
  /** Bumped on every write; the saver compares it to decide whether to save. */
  version = 0;

  constructor(
    readonly sqlite3: Sqlite3,
    readonly raw: any,
  ) {
    raw.exec("PRAGMA foreign_keys = ON;");
  }

  private stmt(sql: string) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  private bound(sql: string, params: Param[]) {
    const s = this.stmt(sql);
    s.reset(true);
    if (params.length) s.bind(params.map((p) => (typeof p === "bigint" ? Number(p) : p)));
    return s;
  }

  exec(sql: string) {
    this.raw.exec(sql);
    if (!/^\s*(select|pragma)\b/i.test(sql)) this.version++;
  }

  run(sql: string, ...params: Param[]) {
    const s = this.bound(sql, params);
    try {
      s.step();
    } finally {
      s.reset(true);
    }
    this.version++;
    return { changes: this.raw.changes(), lastInsertRowid: Number(this.sqlite3.capi.sqlite3_last_insert_rowid(this.raw.pointer)) };
  }

  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    const s = this.bound(sql, params);
    try {
      return s.step() ? (s.get({}) as T) : undefined;
    } finally {
      s.reset(true);
    }
  }

  all<T = Row>(sql: string, ...params: Param[]): T[] {
    const s = this.bound(sql, params);
    const out: T[] = [];
    try {
      while (s.step()) out.push(s.get({}) as T);
    } finally {
      s.reset(true);
    }
    return out;
  }

  tx<T>(fn: () => T): T {
    const sp = `sp${this.depth}`;
    this.raw.exec(this.depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${sp}`);
    this.depth++;
    try {
      const r = fn();
      this.depth--;
      this.raw.exec(this.depth === 0 ? "COMMIT" : `RELEASE ${sp}`);
      this.version++;
      return r;
    } catch (e) {
      this.depth--;
      this.raw.exec(this.depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    }
  }

  get inTransaction() {
    return this.depth > 0;
  }

  /** The database as a SQLite file image. */
  export(): Uint8Array {
    return this.sqlite3.capi.sqlite3_js_db_export(this.raw.pointer);
  }

  close() {
    for (const s of this.cache.values()) s.finalize();
    this.cache.clear();
    this.raw.close();
  }
}

/** Opens a database from a saved file image (or empty), then runs migrations. */
export function openWasmDb(sqlite3: Sqlite3, image?: Uint8Array | null): WasmDb {
  const raw = new sqlite3.oo1.DB(":memory:");
  if (image && image.length) {
    const p = sqlite3.wasm.allocFromTypedArray(image);
    const rc = sqlite3.capi.sqlite3_deserialize(raw.pointer, "main", p, image.length, image.length, sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE);
    if (rc !== 0) {
      raw.close();
      throw new Error(`Saved game data could not be opened (SQLite error ${rc}).`);
    }
  }
  const db = new WasmDb(sqlite3, raw);
  migrate(db);
  return db;
}
