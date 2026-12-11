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

export type Row = Record<string, unknown>;
type Param = string | number | bigint | null | Uint8Array;

export class Db {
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
    return this.stmt(sql).run(...params);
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

// ------------------------------------------------------------- migrations ---

const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE campaigns(
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  scenario_id TEXT NOT NULL,
  character_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  head_turn_id INTEGER,
  head_state TEXT,
  ai_settings TEXT NOT NULL DEFAULT '{}',
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE turns(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES turns(id),
  depth INTEGER NOT NULL,
  on_path INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL,
  mode TEXT,
  input TEXT,
  narration TEXT,
  suggestions TEXT,
  notifications TEXT,
  notes TEXT,
  context TEXT,
  warnings TEXT,
  seed TEXT,
  client_id TEXT,
  minute INTEGER NOT NULL,
  location_id TEXT,
  usage TEXT,
  label TEXT,
  edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX turns_path ON turns(campaign_id, on_path, depth);
CREATE INDEX turns_parent ON turns(parent_id);
CREATE UNIQUE INDEX turns_client ON turns(campaign_id, client_id) WHERE client_id IS NOT NULL;
CREATE TABLE events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX events_turn ON events(turn_id, seq);
CREATE TABLE snapshots(
  turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
  state BLOB NOT NULL
);
CREATE TABLE memories(
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  minute INTEGER NOT NULL,
  day INTEGER NOT NULL,
  location_id TEXT,
  participants TEXT NOT NULL,
  text TEXT NOT NULL,
  importance INTEGER NOT NULL,
  status TEXT NOT NULL,
  tags TEXT NOT NULL,
  visibility TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  source_turn INTEGER NOT NULL
);
CREATE INDEX memories_key ON memories(campaign_id, key);
CREATE INDEX memories_turn ON memories(turn_id);
CREATE INDEX memories_campaign ON memories(campaign_id, importance);
CREATE VIRTUAL TABLE memories_fts USING fts5(text, tags, content='memories', content_rowid='rowid', tokenize='porter unicode61');
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, text, tags) VALUES (new.rowid, new.text, new.tags);
END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, text, tags) VALUES('delete', old.rowid, old.text, old.tags);
END;
CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, text, tags) VALUES('delete', old.rowid, old.text, old.tags);
  INSERT INTO memories_fts(rowid, text, tags) VALUES (new.rowid, new.text, new.tags);
END;
CREATE TABLE summaries(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  from_depth INTEGER NOT NULL,
  to_depth INTEGER NOT NULL,
  from_minute INTEGER NOT NULL,
  to_minute INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  source_ids TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX summaries_campaign ON summaries(campaign_id, level, to_depth);
CREATE TABLE embeddings(
  memory_rowid INTEGER PRIMARY KEY REFERENCES memories(rowid) ON DELETE CASCADE,
  model TEXT NOT NULL,
  dims INTEGER NOT NULL,
  vector BLOB NOT NULL
);
CREATE TABLE usage(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT,
  turn_id INTEGER,
  task TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX usage_campaign ON usage(campaign_id);
CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
  },
  {
    // Retrieval at 100k+ memories: avoid full scans for location, status and recency lists.
    version: 2,
    sql: `
CREATE INDEX memories_location ON memories(campaign_id, location_id, importance, minute);
CREATE INDEX memories_status ON memories(campaign_id, status, importance, minute);
CREATE INDEX memories_recent ON memories(campaign_id, minute);
ANALYZE;
`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export function migrate(db: Db) {
  db.exec("CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)");
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
  const current = row ? Number(row.value) : 0;
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    db.tx(() => {
      db.exec(m.sql);
      db.run("INSERT INTO meta(key, value) VALUES('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(m.version));
    });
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
