/**
 * Persistence for campaigns, the timeline tree, events, snapshots, memories and
 * summaries.
 *
 * Timeline model: every turn has a parent. The campaign's head is the current
 * position. Turns on the path from the root to the head carry on_path = 1, so
 * every query for memories, summaries or transcripts filters on that flag:
 * abandoned branches (undone turns, regenerated alternatives, edited pasts) can
 * never leak into the active timeline.
 */
import zlib from "node:zlib";
import { formatStamp } from "../engine/clock";
import type { GameEvent } from "../engine/events";
import { applyEventMut } from "../engine/reducer";
import type { EngineNote, Notification } from "../engine/tx";
import type { GameState } from "../engine/types";
import type { AiSettings, CampaignListItem, MemoryRecord, SummaryRecord, TurnView } from "../shared/api";
import type { Db, Row } from "./db";

export const SNAPSHOT_EVERY = 50;

export interface NewMemory {
  key?: string;
  kind: MemoryRecord["kind"];
  text: string;
  importance: number;
  status: MemoryRecord["status"];
  participants: string[];
  tags: string[];
  visibility: string[];
  locationId?: string | null;
  pinned?: boolean;
  deleted?: boolean;
  source: string;
  minute?: number;
}

export interface NewTurn {
  kind: TurnView["kind"];
  mode: string | null;
  input: string | null;
  narration: string;
  suggestions: string[];
  notifications: Notification[];
  notes: EngineNote[];
  warnings: string[];
  context: unknown;
  seed: string;
  clientId: string | null;
  usage: unknown;
}

const now = () => new Date().toISOString();

function gz(state: GameState): Uint8Array {
  return zlib.gzipSync(Buffer.from(JSON.stringify(state)));
}
function ungz(b: Uint8Array): GameState {
  return JSON.parse(zlib.gunzipSync(b).toString("utf8"));
}
const j = (v: unknown) => JSON.stringify(v ?? null);
function pj<T>(v: unknown, fallback: T): T {
  if (typeof v !== "string") return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

export class Repo {
  constructor(readonly db: Db) {}

  // -------------------------------------------------------------- campaigns

  createCampaign(id: string, title: string, state: GameState, opening: { narration: string; suggestions: string[]; notifications: Notification[] }, ai: AiSettings) {
    return this.db.tx(() => {
      this.db.run(
        "INSERT INTO campaigns(id, title, scenario_id, character_name, created_at, updated_at, ai_settings) VALUES(?,?,?,?,?,?,?)",
        id,
        title,
        state.scenario.id,
        state.player.name,
        now(),
        now(),
        j(ai),
      );
      const r = this.db.run(
        `INSERT INTO turns(campaign_id, parent_id, depth, on_path, kind, mode, input, narration, suggestions, notifications, notes, warnings, seed, minute, location_id, created_at)
         VALUES(?, NULL, 0, 1, 'init', NULL, NULL, ?, ?, ?, '[]', '[]', 'init', ?, ?, ?)`,
        id,
        opening.narration,
        j(opening.suggestions),
        j(opening.notifications),
        state.minute,
        state.player.locationId,
        now(),
      );
      const turnId = Number(r.lastInsertRowid);
      this.db.run("INSERT INTO snapshots(turn_id, state) VALUES(?, ?)", turnId, gz(state));
      this.db.run("UPDATE campaigns SET head_turn_id = ?, head_state = ? WHERE id = ?", turnId, j(state), id);
      return turnId;
    });
  }

  listCampaigns(): CampaignListItem[] {
    const rows = this.db.all("SELECT id, title, scenario_id, character_name, created_at, updated_at, head_state, head_turn_id FROM campaigns WHERE archived = 0 ORDER BY updated_at DESC");
    return rows.map((r) => {
      const s = pj<GameState | null>(r.head_state, null);
      const depth = this.db.get<{ depth: number }>("SELECT depth FROM turns WHERE id = ?", r.head_turn_id as number)?.depth ?? 0;
      return {
        id: r.id as string,
        title: r.title as string,
        scenarioId: r.scenario_id as string,
        characterName: r.character_name as string,
        createdAt: r.created_at as string,
        updatedAt: r.updated_at as string,
        turns: depth,
        stamp: s ? formatStamp(s.minute, s.calendar) : "",
        locationName: s ? s.locations[s.player.locationId]?.name ?? "" : "",
        level: s?.player.level ?? 1,
      };
    });
  }

  campaignExists(id: string) {
    return !!this.db.get("SELECT 1 FROM campaigns WHERE id = ?", id);
  }

  getHead(id: string): { turnId: number; state: GameState; depth: number } {
    const r = this.db.get<{ head_turn_id: number; head_state: string }>("SELECT head_turn_id, head_state FROM campaigns WHERE id = ?", id);
    if (!r) throw new Error(`Campaign ${id} not found`);
    const depth = this.db.get<{ depth: number }>("SELECT depth FROM turns WHERE id = ?", r.head_turn_id)!.depth;
    return { turnId: r.head_turn_id, state: JSON.parse(r.head_state), depth };
  }

  getAiSettings(id: string): AiSettings {
    const r = this.db.get<{ ai_settings: string }>("SELECT ai_settings FROM campaigns WHERE id = ?", id);
    return pj<AiSettings>(r?.ai_settings, {} as AiSettings);
  }

  setAiSettings(id: string, ai: AiSettings) {
    this.db.run("UPDATE campaigns SET ai_settings = ? WHERE id = ?", j(ai), id);
  }

  renameCampaign(id: string, title: string) {
    this.db.run("UPDATE campaigns SET title = ?, updated_at = ? WHERE id = ?", title, now(), id);
  }

  deleteCampaign(id: string) {
    this.db.tx(() => {
      // memories reference turns; delete children first to satisfy foreign keys
      this.db.run("DELETE FROM embeddings WHERE memory_rowid IN (SELECT rowid FROM memories WHERE campaign_id = ?)", id);
      this.db.run("DELETE FROM memories WHERE campaign_id = ?", id);
      this.db.run("DELETE FROM summaries WHERE campaign_id = ?", id);
      this.db.run("DELETE FROM events WHERE turn_id IN (SELECT id FROM turns WHERE campaign_id = ?)", id);
      this.db.run("DELETE FROM snapshots WHERE turn_id IN (SELECT id FROM turns WHERE campaign_id = ?)", id);
      this.db.run("UPDATE campaigns SET head_turn_id = NULL WHERE id = ?", id);
      this.db.run("UPDATE turns SET parent_id = NULL WHERE campaign_id = ?", id);
      this.db.run("DELETE FROM turns WHERE campaign_id = ?", id);
      this.db.run("DELETE FROM usage WHERE campaign_id = ?", id);
      this.db.run("DELETE FROM campaigns WHERE id = ?", id);
    });
  }

  // ------------------------------------------------------------------ turns

  findTurnByClientId(campaignId: string, clientId: string): number | undefined {
    return this.db.get<{ id: number }>("SELECT id FROM turns WHERE campaign_id = ? AND client_id = ?", campaignId, clientId)?.id;
  }

  /**
   * Commits a turn as a child of the current head, atomically: turn row, events,
   * memories, new head state and (periodically) a snapshot. If anything throws,
   * nothing is written.
   */
  commitTurn(campaignId: string, expectedHead: number, turn: NewTurn, events: GameEvent[], newState: GameState, memories: NewMemory[]): number {
    return this.db.tx(() => {
      const head = this.getHead(campaignId);
      if (head.turnId !== expectedHead) throw new ConflictError("The timeline changed while this turn was being generated.");
      const depth = head.depth + 1;
      const r = this.db.run(
        `INSERT INTO turns(campaign_id, parent_id, depth, on_path, kind, mode, input, narration, suggestions, notifications, notes, context, warnings, seed, client_id, minute, location_id, usage, created_at)
         VALUES(?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        campaignId,
        head.turnId,
        depth,
        turn.kind,
        turn.mode,
        turn.input,
        turn.narration,
        j(turn.suggestions),
        j(turn.notifications),
        j(turn.notes),
        j(turn.context),
        j(turn.warnings),
        turn.seed,
        turn.clientId,
        newState.minute,
        newState.player.locationId,
        j(turn.usage),
        now(),
      );
      const turnId = Number(r.lastInsertRowid);
      events.forEach((e, i) => this.db.run("INSERT INTO events(turn_id, seq, type, payload) VALUES(?,?,?,?)", turnId, i, e.type, j(e)));
      for (const m of memories) this.insertMemory(campaignId, turnId, newState, m, depth);
      if (depth % SNAPSHOT_EVERY === 0) this.db.run("INSERT INTO snapshots(turn_id, state) VALUES(?, ?)", turnId, gz(newState));
      this.db.run("UPDATE campaigns SET head_turn_id = ?, head_state = ?, updated_at = ? WHERE id = ?", turnId, j(newState), now(), campaignId);
      return turnId;
    });
  }

  insertMemory(campaignId: string, turnId: number, state: GameState, m: NewMemory, depth: number): number {
    const minute = m.minute ?? state.minute;
    const day = Math.floor(minute / (state.calendar.hoursPerDay * 60)) + 1;
    const r = this.db.run(
      `INSERT INTO memories(key, campaign_id, turn_id, kind, minute, day, location_id, participants, text, importance, status, tags, visibility, pinned, deleted, source, source_turn)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      m.key ?? "",
      campaignId,
      turnId,
      m.kind,
      minute,
      day,
      m.locationId === undefined ? state.player.locationId : m.locationId,
      j(m.participants),
      m.text,
      Math.max(1, Math.min(10, Math.round(m.importance))),
      m.status,
      j(m.tags),
      j(m.visibility),
      m.pinned ? 1 : 0,
      m.deleted ? 1 : 0,
      m.source,
      depth,
    );
    const rowid = Number(r.lastInsertRowid);
    if (!m.key) this.db.run("UPDATE memories SET key = ? WHERE rowid = ?", `mem_${String(rowid).padStart(6, "0")}`, rowid);
    return rowid;
  }

  getTurnRow(turnId: number): Row | undefined {
    return this.db.get("SELECT * FROM turns WHERE id = ?", turnId);
  }

  /** Path turns, oldest first; `limit` keeps only the most recent ones. */
  pathTurns(campaignId: string, opts: { limit?: number; beforeDepth?: number; kinds?: string[] } = {}): Row[] {
    const kinds = opts.kinds ?? ["init", "play", "system", "ooc", "edit"];
    const placeholders = kinds.map(() => "?").join(",");
    const rows = this.db.all(
      `SELECT * FROM turns WHERE campaign_id = ? AND on_path = 1 AND kind IN (${placeholders}) ${opts.beforeDepth !== undefined ? "AND depth < ?" : ""} ORDER BY depth DESC LIMIT ?`,
      campaignId,
      ...kinds,
      ...(opts.beforeDepth !== undefined ? [opts.beforeDepth] : []),
      opts.limit ?? 1_000_000,
    );
    return rows.reverse();
  }

  turnRange(campaignId: string, fromDepth: number, toDepth: number): Row[] {
    return this.db.all("SELECT * FROM turns WHERE campaign_id = ? AND on_path = 1 AND depth BETWEEN ? AND ? ORDER BY depth", campaignId, fromDepth, toDepth);
  }

  toTurnView(r: Row, state?: GameState): TurnView {
    const siblings = r.parent_id === null ? [r.id as number] : this.db.all<{ id: number }>("SELECT id FROM turns WHERE parent_id = ? ORDER BY id", r.parent_id as number).map((x) => x.id);
    return {
      id: r.id as number,
      parentId: (r.parent_id as number) ?? null,
      depth: r.depth as number,
      kind: r.kind as TurnView["kind"],
      mode: (r.mode as TurnView["mode"]) ?? null,
      input: (r.input as string) ?? null,
      narration: (r.narration as string) ?? "",
      suggestions: pj(r.suggestions, []),
      notifications: pj(r.notifications, []),
      notes: pj(r.notes, []),
      warnings: pj(r.warnings, []),
      minute: r.minute as number,
      stamp: state ? formatStamp(r.minute as number, state.calendar) : "",
      locationName: state?.locations[r.location_id as string]?.name ?? "",
      edited: !!r.edited,
      siblingCount: siblings.length,
      siblingIndex: Math.max(0, siblings.indexOf(r.id as number)),
      createdAt: r.created_at as string,
    };
  }

  editNarration(turnId: number, narration: string) {
    this.db.run("UPDATE turns SET narration = ?, edited = 1 WHERE id = ?", narration, turnId);
  }

  // ------------------------------------------------------- state & timeline

  /** Rebuilds the state at any turn: nearest snapshot on its ancestry + event replay. */
  stateAt(turnId: number): GameState {
    const chain: number[] = [];
    let cur: number | null = turnId;
    let snapshot: GameState | null = null;
    while (cur !== null) {
      const snap = this.db.get<{ state: Uint8Array }>("SELECT state FROM snapshots WHERE turn_id = ?", cur);
      if (snap) {
        snapshot = ungz(snap.state);
        break;
      }
      chain.push(cur);
      cur = this.db.get<{ parent_id: number | null }>("SELECT parent_id FROM turns WHERE id = ?", cur)?.parent_id ?? null;
    }
    if (!snapshot) throw new Error(`No snapshot found for turn ${turnId}`);
    chain.reverse();
    for (const t of chain) {
      for (const e of this.db.all<{ payload: string }>("SELECT payload FROM events WHERE turn_id = ? ORDER BY seq", t)) {
        applyEventMut(snapshot, JSON.parse(e.payload) as GameEvent);
      }
    }
    return snapshot;
  }

  /** Moves the head to any turn of the campaign and re-marks the active path. */
  setHead(campaignId: string, target: number): GameState {
    return this.db.tx(() => {
      const t = this.db.get<{ campaign_id: string }>("SELECT campaign_id FROM turns WHERE id = ?", target);
      if (!t || t.campaign_id !== campaignId) throw new Error("Turn not found in this campaign");
      const head = this.getHead(campaignId);
      // Turns on the new path:
      const newPath = new Set<number>();
      let cur: number | null = target;
      while (cur !== null) {
        newPath.add(cur);
        const row: { parent_id: number | null; on_path: number } | undefined = this.db.get("SELECT parent_id, on_path FROM turns WHERE id = ?", cur);
        // Stop at the fork point: everything above an on-path turn is already on the path.
        if (!row || row.on_path === 1) break;
        cur = row.parent_id;
      }
      // Clear the old path below the fork, then mark the new one. Cost is proportional to divergence.
      let old: number | null = head.turnId;
      while (old !== null && !newPath.has(old)) {
        this.db.run("UPDATE turns SET on_path = 0 WHERE id = ?", old);
        old = this.db.get<{ parent_id: number | null }>("SELECT parent_id FROM turns WHERE id = ?", old)?.parent_id ?? null;
      }
      for (const id of newPath) this.db.run("UPDATE turns SET on_path = 1 WHERE id = ? AND on_path = 0", id);
      // Any descendants of the target that were on the old path were already cleared above.
      const state = this.stateAt(target);
      this.db.run("UPDATE campaigns SET head_turn_id = ?, head_state = ?, updated_at = ? WHERE id = ?", target, j(state), now(), campaignId);
      return state;
    });
  }

  children(turnId: number): number[] {
    return this.db.all<{ id: number }>("SELECT id FROM turns WHERE parent_id = ? ORDER BY id", turnId).map((r) => r.id);
  }

  /** Follows the most recently created child repeatedly: the branch tip below a turn. */
  latestDescendant(turnId: number): number {
    let cur = turnId;
    for (;;) {
      const c = this.db.get<{ id: number }>("SELECT id FROM turns WHERE parent_id = ? ORDER BY id DESC LIMIT 1", cur);
      if (!c) return cur;
      cur = c.id;
    }
  }

  /** Branch tips (turns without children), for the timeline browser. */
  branchTips(campaignId: string): { id: number; depth: number; input: string | null; createdAt: string; onPath: boolean }[] {
    return this.db
      .all(
        `SELECT t.id, t.depth, t.input, t.created_at, t.on_path FROM turns t
         WHERE t.campaign_id = ? AND NOT EXISTS (SELECT 1 FROM turns c WHERE c.parent_id = t.id)
         ORDER BY t.created_at DESC LIMIT 50`,
        campaignId,
      )
      .map((r) => ({ id: r.id as number, depth: r.depth as number, input: (r.input as string) ?? null, createdAt: r.created_at as string, onPath: !!r.on_path }));
  }

  /** Duplicates the active timeline into a new campaign (history included, branches excluded). */
  duplicateCampaign(sourceId: string, newId: string, title: string) {
    this.db.tx(() => {
      const src = this.db.get<Row>("SELECT * FROM campaigns WHERE id = ?", sourceId);
      if (!src) throw new Error("Campaign not found");
      this.db.run(
        "INSERT INTO campaigns(id, title, scenario_id, character_name, created_at, updated_at, ai_settings) VALUES(?,?,?,?,?,?,?)",
        newId,
        title,
        src.scenario_id as string,
        src.character_name as string,
        now(),
        now(),
        src.ai_settings as string,
      );
      const map = new Map<number, number>();
      for (const t of this.pathTurns(sourceId)) {
        const parent = t.parent_id === null ? null : map.get(t.parent_id as number)!;
        const r = this.db.run(
          `INSERT INTO turns(campaign_id, parent_id, depth, on_path, kind, mode, input, narration, suggestions, notifications, notes, context, warnings, seed, client_id, minute, location_id, usage, label, edited, created_at)
           SELECT ?, ?, depth, 1, kind, mode, input, narration, suggestions, notifications, notes, context, warnings, seed, NULL, minute, location_id, usage, label, edited, created_at FROM turns WHERE id = ?`,
          newId,
          parent,
          t.id as number,
        );
        const nid = Number(r.lastInsertRowid);
        map.set(t.id as number, nid);
        this.db.run("INSERT INTO events(turn_id, seq, type, payload) SELECT ?, seq, type, payload FROM events WHERE turn_id = ?", nid, t.id as number);
        this.db.run("INSERT INTO snapshots(turn_id, state) SELECT ?, state FROM snapshots WHERE turn_id = ?", nid, t.id as number);
        this.db.run(
          `INSERT INTO memories(key, campaign_id, turn_id, kind, minute, day, location_id, participants, text, importance, status, tags, visibility, pinned, deleted, source, source_turn)
           SELECT key, ?, ?, kind, minute, day, location_id, participants, text, importance, status, tags, visibility, pinned, deleted, source, source_turn FROM memories WHERE turn_id = ?`,
          newId,
          nid,
          t.id as number,
        );
        this.db.run(
          `INSERT INTO summaries(campaign_id, turn_id, level, from_depth, to_depth, from_minute, to_minute, title, text, source_ids, created_at)
           SELECT ?, ?, level, from_depth, to_depth, from_minute, to_minute, title, text, source_ids, created_at FROM summaries WHERE turn_id = ?`,
          newId,
          nid,
          t.id as number,
        );
      }
      const head = this.getHead(sourceId);
      const state = { ...head.state, campaignId: newId };
      this.db.run("UPDATE campaigns SET head_turn_id = ?, head_state = ? WHERE id = ?", map.get(head.turnId)!, j(state), newId);
    });
  }

  // --------------------------------------------------------------- memories

  private static LATEST_ON_PATH = `
    m.deleted = 0 AND t.on_path = 1 AND m.rowid = (
      SELECT m2.rowid FROM memories m2 JOIN turns t2 ON t2.id = m2.turn_id
      WHERE m2.campaign_id = m.campaign_id AND m2.key = m.key AND t2.on_path = 1
      ORDER BY t2.depth DESC, m2.rowid DESC LIMIT 1)`;

  /** Current version of every memory on the active path (deleted ones excluded). */
  queryMemories(campaignId: string, where = "1=1", params: (string | number)[] = [], order = "m.importance DESC, m.minute DESC", limit = 50): MemoryRecord[] {
    return this.db
      .all(
        `SELECT m.* FROM memories m JOIN turns t ON t.id = m.turn_id
         WHERE m.campaign_id = ? AND ${Repo.LATEST_ON_PATH} AND (${where}) ORDER BY ${order} LIMIT ?`,
        campaignId,
        ...params,
        limit,
      )
      .map(toMemory);
  }

  searchMemoriesFts(campaignId: string, ftsQuery: string, limit = 40): (MemoryRecord & { bm25: number })[] {
    if (!ftsQuery.trim()) return [];
    try {
      return this.db
        .all(
          `SELECT m.*, bm25(memories_fts) AS score FROM memories_fts f
           JOIN memories m ON m.rowid = f.rowid JOIN turns t ON t.id = m.turn_id
           WHERE memories_fts MATCH ? AND m.campaign_id = ? AND ${Repo.LATEST_ON_PATH}
           ORDER BY score LIMIT ?`,
          ftsQuery,
          campaignId,
          limit,
        )
        .map((r) => ({ ...toMemory(r), bm25: r.score as number }));
    } catch {
      return []; // malformed FTS query: retrieval falls back to the other signals
    }
  }

  getMemoryByKey(campaignId: string, key: string): MemoryRecord | undefined {
    return this.queryMemories(campaignId, "m.key = ?", [key], "m.rowid DESC", 1)[0];
  }

  memoryHistory(campaignId: string, key: string): MemoryRecord[] {
    return this.db.all("SELECT * FROM memories WHERE campaign_id = ? AND key = ? ORDER BY rowid", campaignId, key).map(toMemory);
  }

  countMemories(campaignId: string): number {
    return this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM memories m JOIN turns t ON t.id = m.turn_id WHERE m.campaign_id = ? AND ${Repo.LATEST_ON_PATH}`, campaignId)?.n ?? 0;
  }

  // -------------------------------------------------------------- summaries

  insertSummary(campaignId: string, turnId: number, s: Omit<SummaryRecord, "id" | "turnId">) {
    return Number(
      this.db.run(
        "INSERT INTO summaries(campaign_id, turn_id, level, from_depth, to_depth, from_minute, to_minute, title, text, source_ids, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        campaignId,
        turnId,
        s.level,
        s.fromDepth,
        s.toDepth,
        s.fromMinute,
        s.toMinute,
        s.title,
        s.text,
        j(s.sourceIds),
        now(),
      ).lastInsertRowid,
    );
  }

  summaries(campaignId: string, level?: SummaryRecord["level"], afterDepth = -1): SummaryRecord[] {
    return this.db
      .all(
        `SELECT s.* FROM summaries s JOIN turns t ON t.id = s.turn_id
         WHERE s.campaign_id = ? AND t.on_path = 1 ${level ? "AND s.level = ?" : ""} AND s.to_depth > ? ORDER BY s.to_depth, s.id`,
        campaignId,
        ...(level ? [level] : []),
        afterDepth,
      )
      .map(toSummary);
  }

  updateSummaryText(id: number, text: string) {
    this.db.run("UPDATE summaries SET text = ? WHERE id = ?", text, id);
  }

  // ----------------------------------------------------------------- usage

  recordUsage(u: { campaignId: string | null; turnId: number | null; task: string; provider: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; latencyMs: number; ok: boolean }) {
    this.db.run(
      "INSERT INTO usage(campaign_id, turn_id, task, provider, model, input_tokens, output_tokens, cache_read, cache_write, cost, latency_ms, ok, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      u.campaignId,
      u.turnId,
      u.task,
      u.provider,
      u.model,
      u.input,
      u.output,
      u.cacheRead,
      u.cacheWrite,
      u.cost,
      u.latencyMs,
      u.ok ? 1 : 0,
      now(),
    );
  }

  usageSummary(campaignId: string) {
    return this.db.all(
      `SELECT task, provider, model, COUNT(*) AS calls, SUM(input_tokens) AS input, SUM(output_tokens) AS output,
              SUM(cache_read) AS cache_read, SUM(cost) AS cost, AVG(latency_ms) AS avg_latency, SUM(1 - ok) AS failures
       FROM usage WHERE campaign_id = ? GROUP BY task, provider, model ORDER BY cost DESC`,
      campaignId,
    );
  }

  // --------------------------------------------------------- app settings

  getSetting<T>(key: string, fallback: T): T {
    const r = this.db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", key);
    return r ? pj<T>(r.value, fallback) : fallback;
  }

  setSetting(key: string, value: unknown) {
    this.db.run("INSERT INTO app_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, j(value));
  }
}

export class ConflictError extends Error {}

function toMemory(r: Row): MemoryRecord {
  return {
    rowid: r.rowid as number,
    key: r.key as string,
    turnId: r.turn_id as number,
    kind: r.kind as MemoryRecord["kind"],
    minute: r.minute as number,
    day: r.day as number,
    locationId: (r.location_id as string) ?? null,
    participants: pj(r.participants, []),
    text: r.text as string,
    importance: r.importance as number,
    status: r.status as MemoryRecord["status"],
    tags: pj(r.tags, []),
    visibility: pj(r.visibility, []),
    pinned: !!r.pinned,
    deleted: !!r.deleted,
    source: r.source as string,
    sourceTurn: r.source_turn as number,
  };
}

function toSummary(r: Row): SummaryRecord {
  return {
    id: r.id as number,
    turnId: r.turn_id as number,
    level: r.level as SummaryRecord["level"],
    fromDepth: r.from_depth as number,
    toDepth: r.to_depth as number,
    fromMinute: r.from_minute as number,
    toMinute: r.to_minute as number,
    title: r.title as string,
    text: r.text as string,
    sourceIds: pj(r.source_ids, []),
  };
}
