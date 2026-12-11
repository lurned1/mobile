/**
 * Schema and migrations, shared by every SQLite driver (node:sqlite locally,
 * the official SQLite WASM build in the browser). Drivers implement SqlDb.
 */
export type Row = Record<string, unknown>;
export type Param = string | number | bigint | null | Uint8Array;

export interface SqlDb {
  exec(sql: string): void;
  run(sql: string, ...params: Param[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get<T = Row>(sql: string, ...params: Param[]): T | undefined;
  all<T = Row>(sql: string, ...params: Param[]): T[];
  /** Nested calls join the outer transaction (savepoints keep inner failures contained). */
  tx<T>(fn: () => T): T;
  close(): void;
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

export function migrate(db: SqlDb) {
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

