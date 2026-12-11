/**
 * Hybrid memory retrieval.
 *
 * Several independent candidate lists are produced (full-text BM25, entity
 * participation, current location, unresolved items, recent high-importance,
 * optional vector similarity) and merged with weighted Reciprocal Rank Fusion,
 * then adjusted by importance, recency and status. Pinned memories are always
 * included. Semantic similarity is only ever one signal among several.
 */
import { normalize } from "../engine/ops";
import type { GameState } from "../engine/types";
import type { Repo } from "../db/repo";
import type { MemoryRecord } from "../shared/api";

export interface RetrievalQuery {
  text: string; // player input + extra questions
  presentNpcIds: string[];
  mentionedIds: string[];
  locationId: string;
  excludeAfterDepth?: number; // memories from turns already in the verbatim window
  limit: number;
  queryVector?: number[] | null;
}

export interface Scored {
  memory: MemoryRecord;
  score: number;
  reasons: string[];
}

const RRF_K = 60;

const STOP = new Set(
  "the a an and or but if then of to in on at by for with from into onto about as is are was were be been being i you he she it we they me my your his her its our their this that these those there here what who whom which when where why how do does did done have has had not no yes so very just also than too can could would should will shall may might must up down out over under again further once all any both each few more most other some such only own same s t don now".split(
    " ",
  ),
);

export function keywords(text: string, max = 16): string[] {
  const words = normalize(text)
    .split(" ")
    .filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, max);
}

export function ftsQuery(words: string[]): string {
  // Quote every token so user text can never form FTS syntax.
  return words.map((w) => `"${w.replace(/"/g, "")}"`).join(" OR ");
}

/** Finds entity ids whose names or aliases appear in free text. */
const GENERIC = new Set(["room", "hall", "gate", "yard", "house", "street", "road", "building", "district", "three", "two", "one", "first", "second"]);

/**
 * Names a player might use for a location: the full name, the name without a
 * leading article or possessive, and trailing word-runs that are unique among
 * locations ("Academy Archives" → "archives"). Ambiguous or generic short forms are skipped.
 */
export function locationAliases(state: GameState): [string, string[]][] {
  const cands = new Map<string, string[]>();
  for (const loc of Object.values(state.locations)) {
    const words = normalize(loc.name).split(" ").filter(Boolean);
    const set = new Set<string>([words.join(" ")]);
    const stripped = words[0] === "the" || words[0] === "your" || words[0] === "my" ? words.slice(1) : words;
    set.add(stripped.join(" "));
    for (let i = 1; i < stripped.length; i++) set.add(stripped.slice(i).join(" "));
    for (let i = stripped.length - 1; i > 0; i--) set.add(stripped.slice(0, i).join(" "));
    cands.set(loc.id, [...set].filter((x) => x.length > 3));
  }
  const counts = new Map<string, number>();
  for (const names of cands.values()) for (const x of names) counts.set(x, (counts.get(x) ?? 0) + 1);
  const out: [string, string[]][] = [];
  for (const [id, names] of cands) {
    const full = normalize(state.locations[id].name);
    out.push([id, names.filter((x) => x === full || (counts.get(x) === 1 && !GENERIC.has(x)))]);
  }
  return out;
}

export function mentionedEntities(state: GameState, text: string): string[] {
  const n = ` ${normalize(text)} `;
  const out = new Set<string>();
  for (const npc of Object.values(state.npcs)) {
    const names = [npc.name, ...npc.aliases, npc.name.split(" ")[0]].map(normalize).filter((x) => x.length > 2);
    if (names.some((x) => n.includes(` ${x} `))) out.add(npc.id);
  }
  for (const [id, names] of locationAliases(state)) if (names.some((x) => n.includes(` ${x} `))) out.add(id);
  for (const q of Object.values(state.quests)) {
    const x = normalize(q.title);
    if (x.length > 3 && n.includes(` ${x} `)) out.add(q.id);
  }
  return [...out];
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0,
    na = 0,
    nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Hybrid retrieval. Two kinds of signal are combined:
 *  - relevance to what is being asked (BM25 full-text, optional embeddings),
 *    scored by strength relative to the best match, so a memory that matches
 *    several query terms beats one that merely shares a name;
 *  - context lists (people involved, this place, unresolved threads, recent
 *    important events), fused by reciprocal rank as smaller boosts.
 * Measured on scripts/benchmark-memory.ts; see TESTING.md.
 */
export function retrieveMemories(repo: Repo, state: GameState, campaignId: string, q: RetrievalQuery): Scored[] {
  const acc = new Map<string, Scored>();
  const bump = (m: MemoryRecord, score: number, reason: string) => {
    const s = acc.get(m.key) ?? { memory: m, score: 0, reasons: [] };
    s.score += score;
    if (!s.reasons.includes(reason)) s.reasons.push(reason);
    acc.set(m.key, s);
  };
  const entityIds = [...new Set([...q.presentNpcIds, ...q.mentionedIds.filter((x) => x.startsWith("npc_"))])];

  // 1. Relevance: full text over the question (names of mentioned people included).
  const names = q.mentionedIds.map((id) => state.npcs[id]?.name ?? "").join(" ");
  const kw = keywords(`${q.text} ${names}`);
  const textHits = new Set<string>();
  if (kw.length) {
    const hits = repo.searchMemoriesFts(campaignId, ftsQuery(kw), 60);
    const best = hits[0]?.bm25 ?? 0; // bm25(): more negative = better
    for (const h of hits) {
      const rel = best < 0 ? h.bm25 / best : 0; // 1 for the best match
      bump(h, RELEVANCE_WEIGHT * rel * rel, "keyword");
      textHits.add(h.key);
    }
  }

  // 2. Optional semantic similarity (embeddings).
  if (q.queryVector?.length) {
    const rows = repo.db.all<{ memory_rowid: number; vector: Uint8Array }>(
      `SELECT e.memory_rowid, e.vector FROM embeddings e JOIN memories m ON m.rowid = e.memory_rowid
       JOIN turns t ON t.id = m.turn_id WHERE m.campaign_id = ? AND t.on_path = 1 AND m.deleted = 0
       ORDER BY m.rowid DESC LIMIT 20000`,
      campaignId,
    );
    const scored = rows
      .map((r) => ({ rowid: r.memory_rowid, sim: cosine(q.queryVector!, Array.from(new Float32Array(r.vector.buffer, r.vector.byteOffset, r.vector.byteLength / 4))) }))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 30)
      .filter((x) => x.sim > 0.25);
    if (scored.length) {
      const byRow = new Map(scored.map((s) => [s.rowid, s.sim]));
      const best = scored[0].sim;
      const placeholders = scored.map(() => "?").join(",");
      for (const m of repo.queryMemories(campaignId, `m.rowid IN (${placeholders})`, scored.map((s) => s.rowid), "m.rowid", 30)) {
        const rel = (byRow.get(m.rowid)! - 0.25) / Math.max(0.01, best - 0.25);
        bump(m, RELEVANCE_WEIGHT * rel, "semantic");
        textHits.add(m.key);
      }
    }
  }

  // 3. Context lists (rank-fused boosts).
  const lists: { name: string; weight: number; items: MemoryRecord[] }[] = [];
  for (const id of entityIds.slice(0, 8)) {
    lists.push({
      name: `entity:${state.npcs[id]?.name ?? id}`,
      weight: q.mentionedIds.includes(id) ? 0.9 : 0.6,
      items: repo.queryMemories(campaignId, "m.participants LIKE ?", [`%"${id}"%`], "m.importance DESC, m.minute DESC", 20),
    });
  }
  lists.push({ name: "location", weight: 0.3, items: repo.queryMemories(campaignId, "m.location_id = ?", [q.locationId], "m.importance DESC, m.minute DESC", 15) });
  for (const id of q.mentionedIds.filter((x) => x.startsWith("loc_"))) {
    lists.push({ name: "mentioned-location", weight: 0.6, items: repo.queryMemories(campaignId, "m.location_id = ?", [id], "m.importance DESC, m.minute DESC", 10) });
  }
  // Unresolved consequences, promises and mysteries never age out.
  lists.push({ name: "unresolved", weight: 0.8, items: repo.queryMemories(campaignId, "m.status = 'unresolved'", [], "m.importance DESC, m.minute DESC", 20) });
  lists.push({ name: "recent-important", weight: 0.3, items: repo.queryMemories(campaignId, "m.importance >= 6", [], "m.minute DESC", 20) });
  for (const list of lists) list.items.forEach((m, rank) => bump(m, list.weight / (RRF_K + rank + 1), list.name));

  // Text matches that also involve the people or place in question get a further boost.
  for (const key of textHits) {
    const s = acc.get(key)!;
    const m = s.memory;
    if (entityIds.some((id) => m.participants.includes(id))) s.score += 0.01;
    if (q.mentionedIds.some((id) => id === m.locationId)) s.score += 0.006;
  }

  // Pinned memories always come along.
  for (const m of repo.queryMemories(campaignId, "m.pinned = 1", [], "m.importance DESC", 30)) bump(m, 1, "pinned");

  const nowMin = state.minute;
  const out: Scored[] = [];
  for (const s of acc.values()) {
    const m = s.memory;
    if (q.excludeAfterDepth !== undefined && !m.pinned && m.sourceTurn > q.excludeAfterDepth && m.importance < 8) continue;
    const ageDays = Math.max(0, (nowMin - m.minute) / 1440);
    s.score += 0.003 * m.importance; // importance
    s.score += 0.004 * Math.exp(-ageDays / 14); // recency
    if (m.status === "unresolved") s.score += 0.006;
    out.push(s);
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, q.limit);
}

/** Score given to the strongest text match; weaker matches scale by (bm25 / best)^2. */
const RELEVANCE_WEIGHT = 0.08;

/** Memories an NPC personally has access to (witnessed or was told). */
export function visibleTo(m: MemoryRecord, entityId: string): boolean {
  return m.visibility.includes("all") || m.visibility.includes(entityId) || m.participants.includes(entityId);
}
