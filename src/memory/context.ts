/**
 * Context assembly with a token budget and explicit priorities.
 *
 * Priority (highest first): authoritative rules & canon (system prompt), current
 * state, characters present, engine resolution, open threads & quests, story
 * summaries, retrieved memories, recent transcript. Each variable section has a
 * share of the remaining budget; unused share flows to the next section.
 */
import { formatDate, formatStamp, formatTime, npcLocation, timeOfDayLabel, weatherFor } from "../engine/clock";
import { derivedStats, xpToNext } from "../engine/formulas";
import { getRelationship, knows } from "../engine/ops";
import type { Fact, GameState, Npc, RelDim } from "../engine/types";
import { REL_DIMS } from "../engine/types";
import type { Repo } from "../db/repo";
import type { ContextReport, MemoryRecord, SummaryRecord } from "../shared/api";
import { mentionedEntities, retrieveMemories, visibleTo, type Scored } from "./retrieval";

export const estimateTokens = (s: string) => Math.ceil(s.length / 3.8);

export interface BuiltContext {
  /** Dynamic, per-turn content (goes after the cached system prompt). */
  text: string;
  report: ContextReport;
  memories: Scored[];
  transcriptDepth: number;
}

export interface ContextOptions {
  budget: number;
  playerText: string;
  extraQueries?: string[];
  resolution?: string; // engine notes, for narration
  gmView?: boolean;
  queryVector?: number[] | null;
}

function section(title: string, body: string) {
  return body.trim() ? `## ${title}\n${body.trim()}\n` : "";
}

function dims(d: Record<RelDim, number>): string {
  return REL_DIMS.filter((k) => d[k]).map((k) => `${k} ${d[k] > 0 ? "+" : ""}${d[k]}`).join(", ") || "neutral";
}

export function playerSheet(s: GameState): string {
  const pc = s.player;
  const d = derivedStats(s);
  const p = s.progression;
  const equipped = pc.inventory.filter((i) => i.equippedSlot).map((i) => `${s.items[i.itemId]?.name} [${i.equippedSlot}${i.durability !== undefined ? `, dur ${i.durability}` : ""}]`);
  const bag = pc.inventory.filter((i) => !i.equippedSlot && i.container === "bag").map((i) => `${s.items[i.itemId]?.name}${i.qty > 1 ? ` ×${i.qty}` : ""}`);
  const stored = pc.inventory.filter((i) => i.container === "storage").length;
  const skills = Object.values(pc.skills).map((o) => {
    const def = s.skills[o.skillId];
    return `${def?.name} (${def?.type}, Lv ${o.level}${def?.cost.mp ? `, ${def.cost.mp} MP` : ""}${!o.revealed ? ", NOT YET REVEALED TO PLAYER" : ""})`;
  });
  const lines = [
    `Name: ${pc.name}${pc.age ? `, age ${pc.age}` : ""}${pc.occupation ? `, ${pc.occupation}` : ""}`,
    pc.appearance && `Appearance: ${pc.appearance}`,
    pc.background && `Background: ${pc.background}`,
    pc.personality && `Personality (as described by the player; never decide their feelings for them): ${pc.personality}`,
    pc.goals.length ? `Personal goals: ${pc.goals.join("; ")}` : "",
    p.mode !== "off" ? `Level ${pc.level}${pc.className ? ` ${pc.className}` : ""} · XP ${pc.xp}/${xpToNext(pc.level, p)}` : "",
    `HP ${pc.hp}/${d.maxHp} · MP ${pc.mp}/${d.maxMp} · Stamina ${pc.stamina}/${d.maxStamina}`,
    `Attributes: ${p.attributes.map((a) => `${a.abbr} ${pc.attrs[a.key]}`).join(", ")}`,
    pc.conditions.length ? `Conditions: ${pc.conditions.map((c) => `${c.name} (${c.description})`).join("; ")}` : "Conditions: none",
    `Equipped: ${equipped.join(", ") || "nothing"}`,
    `Carrying: ${bag.slice(0, 25).join(", ") || "nothing"}${bag.length > 25 ? ` …and ${bag.length - 25} more` : ""}${stored ? ` (${stored} stacks in storage)` : ""}`,
    `Money: ${Object.entries(pc.currency).map(([k, v]) => `${v} ${k}`).join(", ")}`,
    `Skills (the ONLY abilities the player has): ${skills.join("; ") || "none"}`,
    pc.titles.length ? `Titles: ${pc.titles.map((t) => t.name + (t.equipped ? " (active)" : "")).join(", ")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

export function npcDossier(s: GameState, npc: Npc, repo: Repo | null, campaignId: string, detail: "full" | "brief", relevantText: string): { text: string; factIds: string[]; memoryKeys: string[] } {
  const rel = getRelationship(s, npc.id, "player");
  const where = npcLocation(s, npc);
  const factIds: string[] = [];
  const memoryKeys: string[] = [];
  const lines = [
    `### ${npc.name} (${npc.id})${npc.status !== "alive" ? ` — STATUS: ${npc.status.toUpperCase()}` : ""}`,
    [npc.age && `age ${npc.age}`, npc.gender, npc.species !== "human" ? npc.species : "", npc.occupation].filter(Boolean).join(", "),
  ];
  if (detail === "full") {
    if (npc.appearance) lines.push(`Appearance: ${npc.appearance}`);
    lines.push(`Personality: ${npc.personality.traits.join(", ")}${npc.personality.flaws.length ? `; flaws: ${npc.personality.flaws.join(", ")}` : ""}`);
    if (npc.personality.speech) lines.push(`Speech: ${npc.personality.speech}`);
    if (npc.personality.values.length) lines.push(`Values: ${npc.personality.values.join(", ")}`);
    if (npc.background) lines.push(`Background: ${npc.background}`);
    const goals = npc.goals.filter((g) => g.status === "active");
    if (goals.length) lines.push(`Own goals (they pursue these regardless of the player): ${goals.map((g) => g.text).join("; ")}`);
    if (npc.notes.length) lines.push(`Notes: ${npc.notes.slice(-4).join(" | ")}`);
  }
  lines.push(`Toward the player: ${rel.label ? `${rel.label}; ` : ""}${dims(rel.dims)}`);
  if (detail === "full" && rel.history.length) lines.push(`Why: ${rel.history.slice(-4).map((h) => `${h.reason}`).join(" | ")}`);
  for (const other of s.scene.presentNpcIds) {
    if (other === npc.id) continue;
    const r = s.relationships[`${npc.id}>${other}`];
    if (r) lines.push(`Toward ${s.npcs[other]?.name}: ${r.label ? `${r.label}; ` : ""}${dims(r.dims)}`);
  }
  if (!s.scene.presentNpcIds.includes(npc.id)) lines.push(`Currently: ${s.locations[where.locationId]?.name ?? "unknown"}${where.activity ? ` (${where.activity})` : ""}`);
  if (detail === "full") {
    const known = Object.values(s.facts).filter((f) => !f.common && f.knownBy[npc.id]);
    if (known.length) {
      lines.push("Knows / believes (and ONLY this, beyond common knowledge):");
      for (const f of known.slice(0, 10)) {
        factIds.push(f.id);
        const k = f.knownBy[npc.id];
        lines.push(`- ${f.text}${k.believes ? "" : " (heard it, does not believe it)"}${f.category === "secret" ? " [keeps this secret]" : ""}${f.truth === "false" ? " [actually untrue]" : ""}`);
      }
    }
    if (repo) {
      const mems = repo
        .queryMemories(campaignId, "m.participants LIKE ?", [`%"${npc.id}"%`], "m.importance DESC, m.minute DESC", 12)
        .filter((m) => visibleTo(m, npc.id))
        .slice(0, 6);
      if (mems.length) {
        lines.push("Remembers:");
        for (const m of mems) {
          memoryKeys.push(m.key);
          lines.push(`- (Day ${m.day}) ${m.text}`);
        }
      }
    }
  }
  void relevantText;
  return { text: lines.filter(Boolean).join("\n"), factIds, memoryKeys };
}

function renderMemory(s: GameState, m: MemoryRecord): string {
  const loc = m.locationId ? s.locations[m.locationId]?.name : "";
  const status = m.status === "unresolved" ? " [UNRESOLVED]" : "";
  return `- [${m.key}] Day ${m.day}${loc ? `, ${loc}` : ""}: ${m.text}${status}${m.pinned ? " [PINNED]" : ""}`;
}

export function renderTurnForTranscript(r: { kind: string; mode: string | null; input: string | null; narration: string }, playerName: string): string {
  const parts: string[] = [];
  if (r.input) parts.push(`${playerName.toUpperCase()} (${r.mode ?? "action"}): ${r.input}`);
  if (r.narration) parts.push(`NARRATOR: ${r.narration}`);
  return parts.join("\n");
}

export function buildContext(repo: Repo, s: GameState, campaignId: string, opts: ContextOptions): BuiltContext {
  const report: ContextReport = { memoryKeys: [], summaryIds: [], factIds: [], threadIds: [], npcIds: [], sections: [], totalTokens: 0, budget: opts.budget };
  const out: string[] = [];
  const add = (name: string, text: string) => {
    if (!text) return;
    out.push(text);
    report.sections.push({ name, tokens: estimateTokens(text) });
  };
  const loc = s.locations[s.player.locationId];

  // 1. Current state (always).
  const exits = (loc?.connections ?? []).map((c) => `${s.locations[c.to]?.name} (${c.minutes} min)`).join(", ");
  const recentChanges = (loc?.changes ?? []).slice(-3).map((c) => `- ${c.text}`).join("\n");
  add(
    "state",
    section(
      "CURRENT SITUATION (authoritative)",
      [
        `When: ${formatStamp(s.minute, s.calendar)} — ${formatDate(s.minute, s.calendar)}, ${timeOfDayLabel(s.minute, s.calendar)}. Weather: ${weatherFor(s)}.`,
        `Where: ${loc?.name} — ${loc?.description}`,
        exits ? `Known routes from here: ${exits}` : "",
        recentChanges ? `Recent changes here:\n${recentChanges}` : "",
        `Present with the player: ${s.scene.presentNpcIds.map((id) => s.npcs[id]?.name).join(", ") || "nobody"}`,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  );
  add("player", section("THE PLAYER CHARACTER", playerSheet(s)));

  // 2. People present, then mentioned/related people.
  const mentioned = mentionedEntities(s, `${opts.playerText} ${(opts.extraQueries ?? []).join(" ")}`);
  const present = s.scene.presentNpcIds.filter((id) => s.npcs[id]);
  const people: string[] = [];
  for (const id of present) {
    const d = npcDossier(s, s.npcs[id], repo, campaignId, "full", opts.playerText);
    people.push(d.text);
    report.npcIds.push(id);
    report.factIds.push(...d.factIds);
    report.memoryKeys.push(...d.memoryKeys);
  }
  add("present", section("CHARACTERS PRESENT", people.join("\n\n")));
  const nearby = Object.values(s.npcs).filter((n) => !present.includes(n.id) && n.status !== "dead" && npcLocation(s, n).locationId === s.player.locationId);
  const others = [...new Set([...mentioned.filter((id) => s.npcs[id] && !present.includes(id)), ...nearby.map((n) => n.id)])].slice(0, 6);
  const otherText = others.map((id) => {
    const full = mentioned.includes(id);
    const d = npcDossier(s, s.npcs[id], full ? repo : null, campaignId, full ? "full" : "brief", opts.playerText);
    report.npcIds.push(id);
    report.factIds.push(...d.factIds);
    report.memoryKeys.push(...d.memoryKeys);
    return d.text;
  });
  add("others", section("OTHER RELEVANT CHARACTERS (not in the scene unless they arrive)", otherText.join("\n\n")));
  const dead = Object.values(s.npcs).filter((n) => n.status === "dead");
  if (dead.length) add("dead", section("DECEASED (cannot appear, speak or act)", dead.map((n) => `- ${n.name}`).join("\n")));

  // 3. Engine resolution (narration only).
  if (opts.resolution) add("resolution", section("ENGINE RESOLUTION OF THIS TURN (already decided — narrate these outcomes faithfully)", opts.resolution));

  // 4. Quests and open threads.
  const quests = Object.values(s.quests).filter((q) => q.status === "active" || q.status === "offered");
  const questText = quests
    .map((q) => {
      const objs = q.objectives.filter((o) => !o.hidden || opts.gmView).map((o) => `  ${o.status === "done" ? "☑" : o.status === "failed" ? "☒" : "☐"} [${o.id}] ${o.text}${o.progress ? ` (${o.progress.current}/${o.progress.target})` : ""}`);
      const due = q.deadlineMinute !== undefined ? ` — due ${formatStamp(q.deadlineMinute, s.calendar)}` : "";
      return `- [${q.id}] ${q.title} (${q.category}, ${q.status}${due})${q.giverId ? ` from ${s.npcs[q.giverId]?.name}` : ""}\n${objs.join("\n")}`;
    })
    .join("\n");
  add("quests", section("QUESTS (tracked by the engine)", questText));
  const relevantIds = new Set([...present, ...mentioned, s.player.locationId]);
  const threads = Object.values(s.threads)
    .filter((t) => t.status === "open")
    .map((t) => ({ t, rel: t.involvedIds.some((x) => relevantIds.has(x)) || (t.locationId && relevantIds.has(t.locationId)) ? 1 : 0 }))
    .sort((a, b) => b.rel - a.rel || b.t.importance - a.t.importance)
    .slice(0, 12);
  const threadText = threads
    .map(({ t }) => {
      report.threadIds.push(t.id);
      return `- [${t.id}] (${t.type}, importance ${t.importance}) ${t.text}${t.dueMinute !== undefined ? ` — due ${formatStamp(t.dueMinute, s.calendar)}` : ""}${t.locationId ? ` @ ${s.locations[t.locationId]?.name}` : ""}`;
    })
    .join("\n");
  add("threads", section("OPEN STORY THREADS (promises, mysteries, appointments — weave in when relevant, never force)", threadText));

  // 5. Facts: what the player knows that is relevant, and GM secrets near the scene.
  const playerFacts = Object.values(s.facts).filter((f) => !f.common && knows(s, "player", f) && (f.subjectIds.some((x) => relevantIds.has(x)) || mentioned.length === 0));
  if (playerFacts.length) {
    add("player-knowledge", section("WHAT THE PLAYER CHARACTER KNOWS", playerFacts.slice(0, 12).map((f) => `- ${f.text}${f.knownBy.player.believes ? "" : " (doubts it)"}`).join("\n")));
    report.factIds.push(...playerFacts.slice(0, 12).map((f) => f.id));
  }
  const secrets = Object.values(s.facts).filter((f: Fact) => !knows(s, "player", f) && (f.category === "secret" || f.truth === "false") && (f.subjectIds.some((x) => relevantIds.has(x)) || Object.keys(f.knownBy).some((x) => relevantIds.has(x))));
  if (secrets.length) {
    add(
      "gm-secrets",
      section(
        "GAME-MASTER SECRETS (the player does NOT know these; never state them in narration; NPCs only reveal what they know, and only if they would)",
        secrets.slice(0, 10).map((f) => `- [${f.id}] ${f.text} (known by: ${Object.keys(f.knownBy).map((x) => s.npcs[x]?.name ?? x).join(", ") || "no one"}; truth: ${f.truth})`).join("\n"),
      ),
    );
    report.factIds.push(...secrets.slice(0, 10).map((f) => f.id));
  }

  // Variable sections share what is left.
  const used = () => report.sections.reduce((a, b) => a + b.tokens, 0);
  let remaining = Math.max(1500, opts.budget - used() - estimateTokens(opts.playerText) - 200);

  // 6. Summaries.
  const summaryBudget = Math.round(remaining * 0.22);
  const sumText = renderSummaries(repo, campaignId, summaryBudget, report);
  add("summaries", section("THE STORY SO FAR", sumText));
  remaining -= estimateTokens(sumText);

  // 7. Recent transcript (determines which memories are redundant).
  const transcriptBudget = Math.round(remaining * 0.6);
  const rows = repo.pathTurns(campaignId, { limit: 40, kinds: ["init", "play"] });
  const chunks: string[] = [];
  let tTokens = 0;
  let oldestDepth = Number.MAX_SAFE_INTEGER;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    let text = renderTurnForTranscript({ kind: r.kind as string, mode: r.mode as string, input: r.input as string, narration: r.narration as string }, s.player.name);
    if (estimateTokens(text) > 1400) text = text.slice(0, 1400 * 3.8) + " …";
    const t = estimateTokens(text);
    if (tTokens + t > transcriptBudget && chunks.length >= 2) break;
    chunks.unshift(text);
    tTokens += t;
    oldestDepth = r.depth as number;
  }
  remaining -= tTokens;

  // 8. Retrieved memories, excluding what the transcript already shows.
  const memBudget = Math.max(600, remaining);
  const scored = retrieveMemories(repo, s, campaignId, {
    text: [opts.playerText, ...(opts.extraQueries ?? [])].join(" "),
    presentNpcIds: present,
    mentionedIds: mentioned,
    locationId: s.player.locationId,
    excludeAfterDepth: oldestDepth === Number.MAX_SAFE_INTEGER ? undefined : oldestDepth - 1,
    limit: 40,
    queryVector: opts.queryVector,
  });
  const memLines: string[] = [];
  let mTokens = 0;
  const chosen: Scored[] = [];
  for (const sc of scored) {
    if (report.memoryKeys.includes(sc.memory.key)) continue;
    const line = renderMemory(s, sc.memory);
    const t = estimateTokens(line);
    if (mTokens + t > memBudget) break;
    memLines.push(line);
    mTokens += t;
    chosen.push(sc);
    report.memoryKeys.push(sc.memory.key);
  }
  // Chronological order reads more naturally.
  const ordered = chosen.map((c, i) => ({ c, line: memLines[i] })).sort((a, b) => a.c.memory.minute - b.c.memory.minute);
  add("memories", section("RELEVANT MEMORIES (retrieved from the full history; may be from long ago)", ordered.map((x) => x.line).join("\n")));
  add("transcript", section("RECENT EVENTS (verbatim, oldest first)", chunks.join("\n\n")));

  report.totalTokens = used() + estimateTokens(opts.playerText);
  return { text: out.join("\n"), report, memories: chosen, transcriptDepth: oldestDepth };
}

function renderSummaries(repo: Repo, campaignId: string, budget: number, report: ContextReport): string {
  const all = repo.summaries(campaignId);
  if (!all.length) return "";
  const last = (lvl: SummaryRecord["level"]) => all.filter((x) => x.level === lvl);
  const campaign = last("campaign").slice(-1);
  const arcs = last("arc");
  const lastArcEnd = arcs.length ? arcs[arcs.length - 1].toDepth : -1;
  const chapters = last("chapter").filter((c) => c.toDepth > lastArcEnd);
  const lastChapterEnd = last("chapter").length ? last("chapter").slice(-1)[0].toDepth : -1;
  const scenes = last("scene").filter((c) => c.toDepth > lastChapterEnd);
  // Priority: most recent scenes, latest chapter(s), campaign synopsis, recent arcs.
  const ordered: { s: SummaryRecord; label: string }[] = [
    ...scenes.slice(-8).map((s) => ({ s, label: "Scene" })),
    ...chapters.slice(-4).map((s) => ({ s, label: "Chapter" })),
    ...campaign.map((s) => ({ s, label: "Campaign synopsis" })),
    ...arcs.slice(-3).map((s) => ({ s, label: "Arc" })),
  ];
  const picked: { s: SummaryRecord; label: string }[] = [];
  let t = 0;
  for (const x of ordered) {
    const cost = estimateTokens(x.s.text) + 10;
    if (t + cost > budget) continue;
    picked.push(x);
    t += cost;
    report.summaryIds.push(x.s.id);
  }
  const rank = { "Campaign synopsis": 0, Arc: 1, Chapter: 2, Scene: 3 } as Record<string, number>;
  picked.sort((a, b) => rank[a.label] - rank[b.label] || a.s.toDepth - b.s.toDepth);
  return picked.map((x) => `**${x.label}${x.s.title ? `: ${x.s.title}` : ""}** (turns ${x.s.fromDepth}–${x.s.toDepth})\n${x.s.text}`).join("\n\n");
}

export { formatTime };
