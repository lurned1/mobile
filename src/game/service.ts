/**
 * GameService: the orchestrator. HTTP routes and tests call this; it calls the
 * engine, the memory system and the AI providers.
 *
 * Turn pipeline (see docs/ARCHITECTURE.md):
 *   input → interpret (utility model) → engine resolution (dice, costs, travel,
 *   time, world simulation) → [off-screen catch-up] → context assembly →
 *   narrate (main model) → apply proposals through engine ops → validate →
 *   (regenerate with feedback, bounded) → commit atomically → background
 *   maintenance (summaries, embeddings).
 * Nothing is written unless the whole turn succeeds.
 */
import fs from "node:fs";
import { fromBase64, randomHex, toBase64 } from "../shared/bytes";
import path from "node:path";
import { dayOf, formatStamp } from "../engine/clock";
import type { GameEvent } from "../engine/events";
import { derivedStats, xpToNext } from "../engine/formulas";
import {
  addCondition,
  adjustRelationship,
  advanceTime,
  allocateAttribute,
  applyDamage,
  asDifficulty,
  changeCurrency,
  createFact,
  createLocation,
  createNpc,
  defineItem,
  defineSkill,
  equipItem,
  findInventory,
  findLocation,
  findNpc,
  findSkill,
  giveItem,
  grantSkill,
  jaccard,
  learnFact,
  normalize,
  openThread,
  proposeQuest,
  removeCondition,
  resolveCheck,
  resolveThread,
  scheduleEvent,
  setNpcStatus,
  setQuestStatus,
  setScene,
  spendStamina,
  takeItem,
  travel,
  unequipItem,
  updateObjective,
  useItem,
  useSkill,
  wearEquipment,
  type CheckResult,
} from "../engine/ops";
import { Rng } from "../engine/rng";
import { buildInitialState, ScenarioFileSchema, type ScenarioFile } from "../engine/scenario";
import { Tx, type EngineNote, type Notification } from "../engine/tx";
import type { GameState, RelDim } from "../engine/types";
import { REL_DIMS } from "../engine/types";
import { ConflictError, type NewMemory, type Repo } from "../db/repo";
import { buildContext, estimateTokens, renderTurnForTranscript } from "../memory/context";
import { z } from "zod";
import { catchupPrompt, criticPrompt, SCENARIO_GEN_PROMPT, interpretPrompt, narratePrompt, NARRATOR_RULES, oocPrompt, summaryPrompt, worldBible } from "../ai/prompts";
import { makeProvider, resolveAi, Secrets } from "../ai/registry";
import { CatchupSchema, CriticSchema, InterpretationSchema, NarrationSchema, OocSchema, SummarySchema, toJsonSchema, type Interpretation, type Narration } from "../ai/schemas";
import { AiFormatError, type AiTask, type LLMProvider, type LLMRequest, type LLMResult } from "../ai/providers/types";
import { sanitizeNarration, validateNarration } from "../ai/validate";
import type { AiSettings, InputMode, MemoryRecord, TurnView } from "../shared/api";
import { projectState } from "./view";

export class GameError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface TurnInput {
  mode: InputMode;
  text: string;
  clientId?: string;
}

export type SystemAction =
  | { type: "quest"; questId: string; action: "accept" | "decline" | "abandon" | "track" | "untrack" }
  | { type: "allocate"; attr: string; points: number }
  | { type: "equip" | "unequip" | "use" | "store" | "retrieve"; item: string }
  | { type: "title"; titleId: string; equipped: boolean }
  | { type: "report"; questId: string; objectiveId: string; amount: number };

const MAX_NARRATION_ATTEMPTS = 3;
const SCENE_SUMMARY_TURNS = 12;
const CHAPTER_SCENES = 6;
const ARC_CHAPTERS = 5;

export interface ServiceOptions {
  scenariosDir?: string;
  /** Inject a provider (tests). */
  providerOverride?: (ai: AiSettings) => LLMProvider;
  /** Run maintenance inline instead of in the background (tests). */
  inlineMaintenance?: boolean;
  /** Built-in scenarios given directly instead of read from scenariosDir (browser build). */
  builtinScenarios?: unknown[];
  /** Provider used until one is chosen in Settings. */
  defaultProvider?: AiSettings["provider"];
}

export class GameService {
  private busy = new Set<string>();
  private maintaining = new Map<string, Promise<void>>();

  constructor(
    readonly repo: Repo,
    readonly secrets: Secrets,
    readonly opts: ServiceOptions,
  ) {}

  // ------------------------------------------------------------ providers

  /**
   * Global AI defaults. Until a provider has been chosen in Settings, Claude is
   * used automatically whenever an Anthropic key is configured; otherwise the
   * offline demo narrator.
   */
  aiDefaults(): Partial<AiSettings> {
    const stored = this.repo.getSetting<Partial<AiSettings>>("ai_defaults", {});
    if (!stored.provider && this.opts.defaultProvider) return { ...stored, provider: this.opts.defaultProvider };
    if (!stored.provider && this.secrets.get("anthropic")) return { ...stored, provider: "anthropic" };
    return stored;
  }

  aiFor(campaignId: string): AiSettings {
    return resolveAi({ ...this.aiDefaults(), ...this.repo.getAiSettings(campaignId) });
  }

  provider(ai: AiSettings): LLMProvider {
    return this.opts.providerOverride ? this.opts.providerOverride(ai) : makeProvider(ai, this.secrets);
  }

  private async call<T>(campaignId: string | null, ai: AiSettings, req: Omit<LLMRequest<T>, "jsonSchema"> & { jsonSchema?: Record<string, unknown> }, turnRef: { usage: unknown[] }): Promise<LLMResult<T>> {
    const p = this.provider(ai);
    const started = Date.now();
    try {
      const r = await p.generateJSON({ ...req, jsonSchema: req.jsonSchema ?? toJsonSchema(req.schema) } as LLMRequest<T>);
      this.repo.recordUsage({ campaignId, turnId: null, task: req.task, provider: p.name, model: r.model, input: r.usage.input, output: r.usage.output, cacheRead: r.usage.cacheRead, cacheWrite: r.usage.cacheWrite, cost: r.cost, latencyMs: r.latencyMs, ok: true });
      turnRef.usage.push({ task: req.task, model: r.model, ...r.usage, cost: r.cost, ms: r.latencyMs });
      return r;
    } catch (e) {
      this.repo.recordUsage({ campaignId, turnId: null, task: req.task, provider: p.name, model: req.tier, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, latencyMs: Date.now() - started, ok: false });
      throw e;
    }
  }

  /** Retries malformed output once; other errors propagate (nothing has been committed). */
  private async callWithRetry<T>(campaignId: string, ai: AiSettings, req: Omit<LLMRequest<T>, "jsonSchema">, ref: { usage: unknown[] }, tries = 2): Promise<LLMResult<T>> {
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      try {
        return await this.call(campaignId, ai, req, ref);
      } catch (e) {
        last = e;
        if (!(e instanceof AiFormatError)) throw e;
      }
    }
    throw last;
  }

  // ------------------------------------------------------------ scenarios

  listScenarios(): { id: string; title: string; genre: string; premise: string; file: string }[] {
    const out: { id: string; title: string; genre: string; premise: string; file: string }[] = [];
    for (const raw of (this.opts.builtinScenarios ?? []) as ScenarioFile[]) out.push({ id: raw.id, title: raw.title, genre: raw.genre ?? "", premise: raw.premise ?? "", file: `builtin:${raw.id}` });
    const dirs = this.opts.scenariosDir ? [this.opts.scenariosDir, path.join(path.dirname(this.opts.scenariosDir), "data", "scenarios")] : [];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
          out.push({ id: raw.id, title: raw.title, genre: raw.genre ?? "", premise: raw.premise ?? "", file: path.join(dir, f) });
        } catch {
          /* skip malformed files */
        }
      }
    }
    for (const custom of this.repo.getSetting<ScenarioFile[]>("custom_scenarios", [])) out.push({ id: custom.id, title: custom.title, genre: custom.genre, premise: custom.premise, file: "" });
    return out;
  }

  getScenario(id: string): ScenarioFile {
    const custom = this.repo.getSetting<ScenarioFile[]>("custom_scenarios", []).find((x) => x.id === id);
    if (custom) return ScenarioFileSchema.parse(custom);
    const entry = this.listScenarios().find((s) => s.id === id);
    if (!entry?.file) throw new GameError(`Scenario ${id} not found`, 404);
    if (entry.file.startsWith("builtin:")) return ScenarioFileSchema.parse((this.opts.builtinScenarios as ScenarioFile[]).find((x) => x.id === id));
    return ScenarioFileSchema.parse(JSON.parse(fs.readFileSync(entry.file, "utf8")));
  }

  /**
   * Drafts a scenario from a freeform description and/or guided fields. The
   * result is returned for the player to review and edit; nothing is saved here.
   */
  async generateScenario(input: { description: string; fields?: Record<string, string> }): Promise<{ draft: unknown; issues: string[] }> {
    const ai = resolveAi(this.aiDefaults());
    const example = JSON.stringify(this.getScenario("northern-academy"), null, 1);
    const fields = Object.entries(input.fields ?? {}).filter(([, v]) => v?.trim()).map(([k, v]) => `${k}: ${v}`).join("\n");
    const prompt = `${SCENARIO_GEN_PROMPT}\n\n## Format example (a different scenario; copy the structure, not the content)\n${example}\n\n## The user's description\n${input.description}\n${fields ? `\n## Guided answers\n${fields}` : ""}\n\nReturn only the JSON object.`;
    const r = await this.call(null, ai, { task: "scenario", tier: "main", system: ["You design original settings for a text role-playing game."], prompt, schema: z.record(z.string(), z.unknown()), jsonSchema: { type: "object" }, maxTokens: 16000, demo: { description: input.description, fields: input.fields ?? {} } }, { usage: [] });
    const parsed = ScenarioFileSchema.safeParse(r.data);
    if (!parsed.success) return { draft: r.data, issues: parsed.error.issues.slice(0, 12).map((i) => `${i.path.join(".")}: ${i.message}`) };
    try {
      buildInitialState(parsed.data, { name: "Test" }, "validation");
    } catch (e) {
      return { draft: parsed.data, issues: [(e as Error).message] };
    }
    return { draft: parsed.data, issues: [] };
  }

  deleteCustomScenario(id: string) {
    this.repo.setSetting("custom_scenarios", this.repo.getSetting<ScenarioFile[]>("custom_scenarios", []).filter((x) => x.id !== id));
  }

  saveCustomScenario(raw: unknown): ScenarioFile {
    const parsed = ScenarioFileSchema.safeParse(raw);
    if (!parsed.success) throw new GameError(`Invalid scenario: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    // Dry run so broken references are reported now rather than at campaign creation.
    try {
      buildInitialState(parsed.data, { name: "Test" }, "validation");
    } catch (e) {
      throw new GameError(`Scenario does not build: ${(e as Error).message}`);
    }
    const list = this.repo.getSetting<ScenarioFile[]>("custom_scenarios", []).filter((x) => x.id !== parsed.data.id);
    list.push(parsed.data);
    this.repo.setSetting("custom_scenarios", list);
    return parsed.data;
  }

  // ------------------------------------------------------------ campaigns

  createCampaign(input: { scenarioId?: string; scenario?: unknown; character: unknown; title?: string; ai?: Partial<AiSettings> }): string {
    const sc = input.scenario ? ScenarioFileSchema.parse(input.scenario) : this.getScenario(input.scenarioId ?? "");
    const id = `c_${randomHex(6)}`;
    let built;
    try {
      built = buildInitialState(sc, input.character, id);
    } catch (e) {
      throw new GameError((e as Error).message);
    }
    const { state, opening, notifications } = built;
    const present = opening.presentNpcs.map((k) => `npc_${normalize(k).replace(/\s+/g, "_")}`).filter((x) => state.npcs[x]);
    state.scene.presentNpcIds = present;
    const ai = { ...this.repo.getSetting<Partial<AiSettings>>("ai_defaults", {}), ...(input.ai ?? {}) } as AiSettings;
    this.repo.createCampaign(id, input.title?.trim() || `${sc.title} — ${state.player.name}`, state, { narration: opening.text, suggestions: opening.suggestions, notifications: notifications.filter((n) => n.kind === "quest_new" || n.kind === "daily") }, ai);
    return id;
  }

  view(campaignId: string, opts: { turns?: number; gm?: boolean } = {}) {
    const head = this.repo.getHead(campaignId);
    const rows = this.repo.pathTurns(campaignId, { limit: opts.turns ?? 60 });
    const turns = rows.map((r) => this.repo.toTurnView(r, head.state));
    return {
      campaignId,
      headTurnId: head.turnId,
      depth: head.depth,
      canRedo: this.repo.children(head.turnId).length > 0,
      state: projectState(head.state, !!opts.gm),
      turns,
      ai: this.aiFor(campaignId),
      memoryCount: this.repo.countMemories(campaignId),
      busy: this.busy.has(campaignId),
    };
  }

  olderTurns(campaignId: string, beforeDepth: number, limit = 40): TurnView[] {
    const head = this.repo.getHead(campaignId);
    return this.repo.pathTurns(campaignId, { limit, beforeDepth }).map((r) => this.repo.toTurnView(r, head.state));
  }

  private lock(campaignId: string) {
    if (!this.repo.campaignExists(campaignId)) throw new GameError("Campaign not found", 404);
    if (this.busy.has(campaignId)) throw new GameError("A turn is already being processed for this campaign. Wait for it to finish.", 409);
    this.busy.add(campaignId);
    return () => this.busy.delete(campaignId);
  }

  // ------------------------------------------------------------------ turns

  async playTurn(campaignId: string, input: TurnInput): Promise<{ turn: TurnView; duplicate: boolean }> {
    if (input.clientId) {
      const existing = this.repo.findTurnByClientId(campaignId, input.clientId);
      if (existing) {
        const head = this.repo.getHead(campaignId);
        return { turn: this.repo.toTurnView(this.repo.getTurnRow(existing)!, head.state), duplicate: true };
      }
    }
    const release = this.lock(campaignId);
    try {
      const text = (input.text ?? "").trim().slice(0, 4000);
      const mode = input.mode ?? "auto";
      if (mode === "system") return { turn: this.systemCommand(campaignId, text, input.clientId ?? null), duplicate: false };
      if (mode === "ooc") return { turn: await this.oocTurn(campaignId, text, input.clientId ?? null), duplicate: false };
      if (!text && mode !== "continue") throw new GameError("Write something, or use Continue.");
      return { turn: await this.storyTurn(campaignId, mode, text, input.clientId ?? null), duplicate: false };
    } finally {
      release();
    }
  }

  private async storyTurn(campaignId: string, modeIn: InputMode, text: string, clientId: string | null): Promise<TurnView> {
    const head = this.repo.getHead(campaignId);
    const base = head.state;
    const ai = this.aiFor(campaignId);
    const ref = { usage: [] as unknown[] };
    const system = [NARRATOR_RULES, worldBible(base)];
    const seed = base.settings.rerollOnRegenerate ? `${campaignId}:${head.turnId}:${randomHex(4)}` : `${campaignId}:${head.turnId}:${modeIn}:${normalize(text)}`;
    const rng = new Rng(seed);

    // 1. Interpret.
    const ctxA = buildContext(this.repo, base, campaignId, { budget: Math.round(ai.contextBudget * 0.5), playerText: text });
    const interp = (
      await this.callWithRetry<Interpretation>(
        campaignId,
        ai,
        { task: "interpret", tier: "utility", system, prompt: interpretPrompt(ctxA.text, modeIn, text, base.player.name), schema: InterpretationSchema, maxTokens: 1500, demo: { state: base, mode: modeIn, text } },
        ref,
      )
    ).data;
    const mode: InputMode = modeIn === "auto" ? interp.resolved_mode : modeIn;
    if (mode === "think") Object.assign(interp, { checks: [], skills_used: [], items_used: [], travel_to: null, equip: [], unequip: [] });

    // 2. Engine resolution.
    const res = new Tx(base);
    res.emit({ type: "turn.increment" });
    for (const it of interp.equip.slice(0, 3)) equipItem(res, it);
    for (const it of interp.unequip.slice(0, 3)) unequipItem(res, it);
    for (const it of interp.items_used.slice(0, 3)) useItem(res, it);
    const skillOk = new Map<string, boolean>();
    for (const name of interp.skills_used.slice(0, 3)) {
      const def = findSkill(res.state, name);
      if (!def) {
        res.note("rejected", `The player tried to use "${name}", which is not a skill they have. It does not work.`, true);
        continue;
      }
      const check = interp.checks.find((c) => c.skill && findSkill(res.state, c.skill)?.id === def.id);
      skillOk.set(def.id, useSkill(res, def.id, asDifficulty(check?.difficulty), !check).ok);
    }
    const checkResults: CheckResult[] = [];
    for (const c of interp.checks.slice(0, 3)) {
      const def = c.skill ? findSkill(res.state, c.skill) : undefined;
      const skillId = def && res.state.player.skills[def.id] && skillOk.get(def.id) !== false ? def.id : undefined;
      const result = resolveCheck(res, rng, {
        description: c.description,
        attribute: c.attribute,
        difficulty: asDifficulty(c.difficulty),
        challengeLevel: c.challenge_level ?? undefined,
        skillId,
        modifier: c.modifier === "advantage" ? 0.1 : c.modifier === "disadvantage" ? -0.1 : 0,
      });
      checkResults.push(result);
      spendStamina(res, 2);
      if (!/success/.test(result.outcome) && c.on_failure === "harm") {
        applyDamage(res, c.harm_severity ?? "light", c.challenge_level ?? res.state.player.level, c.description);
        wearEquipment(res, 1);
      }
    }
    let absenceDays = 0;
    if (interp.travel_to) {
      const t = travel(res, rng, interp.travel_to);
      if (t) absenceDays = t.absenceDays;
    }
    const minutes = Math.max(mode === "continue" ? 5 : 1, Math.min(interp.is_rest ? 60 * 24 * 7 : 60 * 12, Math.round(interp.time_minutes || 5)));
    advanceTime(res, rng, minutes, interp.is_rest ? "rest" : interp.intent_summary || mode);

    // 3. Off-screen catch-up after a long absence.
    if (absenceDays >= 7) await this.catchup(campaignId, ai, res, absenceDays, ref);

    // 4. Narrate, apply, validate — bounded retries.
    const recent = this.repo.pathTurns(campaignId, { limit: 4, kinds: ["play", "init"] }).map((r) => (r.narration as string) ?? "");
    const resolutionText = renderResolution(res, checkResults);
    let feedback: string[] = [];
    let final: { tx: Tx; narr: Narration; warnings: string[]; ctx: ReturnType<typeof buildContext> } | null = null;
    for (let attempt = 1; attempt <= MAX_NARRATION_ATTEMPTS; attempt++) {
      const ctxB = buildContext(this.repo, res.state, campaignId, { budget: ai.contextBudget, playerText: text, extraQueries: interp.memory_queries.slice(0, 3), resolution: resolutionText });
      const narr = (
        await this.callWithRetry<Narration>(
          campaignId,
          ai,
          {
            task: "narrate",
            tier: "main",
            system,
            prompt: narratePrompt(ctxB.text, mode, text, res.state, feedback),
            schema: NarrationSchema,
            maxTokens: ai.maxOutputTokens,
            demo: { state: res.state, base, mode, text, interp, notes: res.notes, checks: checkResults, recent, attempt, feedback },
          },
          ref,
        )
      ).data;
      narr.narration = sanitizeNarration(narr.narration);
      const tx = replayTx(base, res);
      const revealed = applyNarration(tx, rng, narr, checkResults);
      const v = validateNarration({ narration: narr, state: tx.state, baseState: base, playerInput: text, mode, recentNarrations: recent, notes: tx.notes, revealedFactTexts: revealed });
      if (ai.critic && v.hard.length === 0 && (v.soft.length || narr.npc_status_changes.length || narr.facts_revealed.length)) {
        try {
          const c = await this.call(campaignId, ai, { task: "critic", tier: "utility", system, prompt: criticPrompt(ctxB.text, narr.narration), schema: CriticSchema, maxTokens: 800, demo: {} }, ref);
          if (!c.data.consistent) v.hard.push(...c.data.problems.slice(0, 3));
        } catch {
          /* the critic is optional */
        }
      }
      if (v.hard.length === 0 || attempt === MAX_NARRATION_ATTEMPTS) {
        const warnings = [...v.soft, ...(v.hard.length ? v.hard.map((h) => `Unresolved after ${attempt} attempts: ${h}`) : [])];
        final = { tx, narr, warnings, ctx: ctxB };
        break;
      }
      feedback = v.hard;
    }
    const { tx, narr, warnings, ctx } = final!;

    // 5. Memories.
    const memories = this.extractMemories(campaignId, tx, narr, base);

    // 6. Commit.
    const rejected = tx.notes.filter((n) => n.rejected).map((n) => `Not applied: ${n.text}`);
    const turnId = this.commit(campaignId, head.turnId, {
      kind: "play",
      mode,
      input: text || null,
      narration: narr.narration,
      suggestions: base.settings.suggestions ? narr.suggestions.slice(0, Math.max(3, base.settings.suggestionCount)) : [],
      notifications: tx.notifications,
      notes: tx.notes,
      warnings: [...warnings, ...rejected],
      context: { ...ctx.report, interpretation: interp, usage: ref.usage },
      seed,
      clientId,
      usage: ref.usage,
    }, tx, memories);
    this.scheduleMaintenance(campaignId);
    const after = this.repo.getHead(campaignId);
    return this.repo.toTurnView(this.repo.getTurnRow(turnId)!, after.state);
  }

  private commit(campaignId: string, expectedHead: number, turn: Parameters<Repo["commitTurn"]>[2], tx: Tx, memories: NewMemory[]): number {
    try {
      return this.repo.commitTurn(campaignId, expectedHead, turn, tx.events, tx.state, memories);
    } catch (e) {
      if (e instanceof ConflictError) throw new GameError(e.message, 409);
      throw e;
    }
  }

  private extractMemories(campaignId: string, tx: Tx, narr: Narration, base: GameState): NewMemory[] {
    const s = tx.state;
    const out: NewMemory[] = [];
    const recent = this.repo.queryMemories(campaignId, "m.minute >= ?", [s.minute - 60 * 24 * 3], "m.minute DESC", 40);
    const present = s.scene.presentNpcIds;
    for (const m of narr.memories.slice(0, 4)) {
      if (!m.text?.trim() || m.text.length < 12) continue;
      if (recent.some((r) => jaccard(r.text, m.text) >= 0.7) || out.some((o) => jaccard(o.text, m.text) >= 0.7)) continue;
      const ids = (xs: string[]) => [...new Set(xs.map((x) => (normalize(x) === "player" || normalize(x) === normalize(s.player.name) ? "player" : findNpc(s, x)?.id)).filter((x): x is string => !!x))];
      const participants = ids(m.participants);
      if (!participants.includes("player")) participants.unshift("player");
      out.push({
        kind: "episodic",
        text: m.text.trim().slice(0, 600),
        importance: Math.max(1, Math.min(10, Math.round(m.importance || 5))),
        status: m.unresolved ? "unresolved" : "none",
        participants,
        tags: m.tags.slice(0, 8).map((t) => normalize(t).replace(/\s+/g, "_")).filter(Boolean),
        visibility: [...new Set(["player", ...participants, ...ids(m.witnesses), ...present])],
        source: "narrator",
      });
    }
    for (const w of tx.worldMemories) out.push({ kind: "world", text: w.text, importance: w.importance, status: "none", participants: w.participants, tags: w.tags, visibility: w.visibility, locationId: w.locationId ?? null, source: "engine" });
    // Engine-observed milestones the narrator might not record.
    for (const n of tx.notifications) {
      if (n.kind === "quest_complete") out.push({ kind: "system", text: `${s.player.name} completed the quest "${n.lines[0]}".`, importance: 7, status: "resolved", participants: ["player"], tags: ["quest_complete"], visibility: ["player"], source: "engine" });
    }
    for (const id of Object.keys(s.npcs)) {
      if (!base.npcs[id] && s.scene.presentNpcIds.includes(id)) {
        out.push({ kind: "system", text: `${s.player.name} met ${s.npcs[id].name}${s.npcs[id].occupation ? `, ${s.npcs[id].occupation},` : ""} at ${s.locations[s.player.locationId]?.name}.`, importance: 4, status: "none", participants: ["player", id], tags: ["first_meeting"], visibility: ["player", id], source: "engine" });
      }
      if (base.npcs[id] && base.npcs[id].status !== "dead" && s.npcs[id].status === "dead") {
        out.push({ kind: "system", text: `${s.npcs[id].name} died.`, importance: 9, status: "none", participants: [id], tags: ["death"], visibility: ["all"], source: "engine" });
      }
    }
    return out;
  }

  private async catchup(campaignId: string, ai: AiSettings, tx: Tx, days: number, ref: { usage: unknown[] }) {
    const s = tx.state;
    const loc = s.locations[s.player.locationId];
    const ctx = buildContext(this.repo, s, campaignId, { budget: Math.round(ai.contextBudget * 0.4), playerText: `returning to ${loc.name}` });
    let out;
    try {
      out = (await this.callWithRetry(campaignId, ai, { task: "catchup", tier: "utility", system: [NARRATOR_RULES, worldBible(s)], prompt: catchupPrompt(ctx.text, days, loc.name), schema: CatchupSchema, maxTokens: 1500, demo: { state: s, days } }, ref)).data;
    } catch {
      tx.note("world", `${days} days have passed since the player was last here.`);
      return;
    }
    for (const c of out.location_changes.slice(0, 3)) {
      const l = findLocation(s, c.location) ?? loc;
      tx.emit({ type: "location.change", id: l.id, text: c.change.slice(0, 300) });
      tx.note("world", `While the player was away, ${l.name} changed: ${c.change}`);
      tx.worldMemories.push({ text: `${l.name}: ${c.change}`, importance: 4, locationId: l.id, participants: [], tags: ["offscreen"], visibility: ["all"] });
    }
    for (const u of out.npc_updates.slice(0, 4)) {
      const npc = findNpc(s, u.npc);
      if (!npc || npc.status !== "alive") continue;
      tx.emit({ type: "npc.patch", id: npc.id, patch: { notes: [...npc.notes, u.development.slice(0, 240)].slice(-8) } });
      const dest = u.moved_to ? findLocation(s, u.moved_to) : undefined;
      if (dest && npc.schedule.length === 0) tx.emit({ type: "npc.patch", id: npc.id, patch: { locationId: dest.id } });
      if (u.goal_progress && npc.goals[0]) {
        const goals = npc.goals.map((g, i) => (i === 0 ? { ...g, progress: Math.min(100, g.progress + Math.max(0, Math.min(30, u.goal_progress!))) } : g));
        tx.emit({ type: "npc.patch", id: npc.id, patch: { goals } });
      }
      tx.worldMemories.push({ text: `${npc.name} (while the player was away): ${u.development}`, importance: 5, participants: [npc.id], tags: ["offscreen"], visibility: [npc.id] });
      tx.note("world", `Off-screen: ${npc.name} — ${u.development}`);
    }
    for (const r of out.rumors.slice(0, 3)) {
      const locals = Object.values(s.npcs).filter((n) => n.locationId === loc.id && n.status === "alive").map((n) => ({ entity: n.id, how: "rumor" }));
      createFact(tx, { text: r, truth: "unknown", category: "rumor", knownBy: locals });
      tx.note("world", `Rumor going around: ${r}`);
    }
  }

  // --------------------------------------------------------- system & ooc

  systemAction(campaignId: string, action: SystemAction, clientId: string | null = null): TurnView {
    const release = this.lock(campaignId);
    try {
      return this.runSystem(campaignId, (tx) => applySystemAction(tx, action), describeAction(action), clientId);
    } finally {
      release();
    }
  }

  private systemCommand(campaignId: string, text: string, clientId: string | null): TurnView {
    const action = parseSystemCommand(text);
    const query = text.trim().replace(/^\//, "").toLowerCase();
    if (!action && /^(status|stats|quests?|inventory|inv|skills?)$/.test(query)) {
      return this.runSystem(campaignId, (tx) => { for (const line of statusReport(tx.state, query)) tx.note("info", line); }, text, clientId);
    }
    if (!action) {
      return this.runSystem(campaignId, (tx) => tx.note("info", "Commands: accept/decline/abandon/track <quest>, allocate <n> <attribute>, equip/unequip/use/store/retrieve <item>, report <quest> <objective> <amount>."), text, clientId);
    }
    return this.runSystem(campaignId, (tx) => applySystemAction(tx, action), text, clientId);
  }

  private runSystem(campaignId: string, fn: (tx: Tx) => void, input: string, clientId: string | null): TurnView {
    const head = this.repo.getHead(campaignId);
    const tx = new Tx(head.state);
    fn(tx);
    const lines = tx.notes.map((n) => (n.rejected ? `✕ ${n.text}` : n.text));
    const turnId = this.commit(campaignId, head.turnId, { kind: "system", mode: "system", input, narration: lines.join("\n"), suggestions: [], notifications: tx.notifications, notes: tx.notes, warnings: [], context: null, seed: "system", clientId, usage: [] }, tx, []);
    const after = this.repo.getHead(campaignId);
    return this.repo.toTurnView(this.repo.getTurnRow(turnId)!, after.state);
  }

  private async oocTurn(campaignId: string, text: string, clientId: string | null): Promise<TurnView> {
    const head = this.repo.getHead(campaignId);
    const ai = this.aiFor(campaignId);
    const ref = { usage: [] as unknown[] };
    const spoilers = /\b(spoil|spoiler|gm view|secret|truth)\b/i.test(text);
    const ctx = buildContext(this.repo, head.state, campaignId, { budget: Math.round(ai.contextBudget * 0.6), playerText: text, gmView: spoilers });
    const r = await this.callWithRetry(campaignId, ai, { task: "ooc", tier: "main", system: [NARRATOR_RULES, worldBible(head.state)], prompt: oocPrompt(ctx.text, text, spoilers), schema: OocSchema, maxTokens: 1500, demo: { state: head.state, text } }, ref);
    const tx = new Tx(head.state);
    const turnId = this.commit(campaignId, head.turnId, { kind: "ooc", mode: "ooc", input: text, narration: r.data.answer, suggestions: [], notifications: [], notes: [], warnings: [], context: ctx.report, seed: "ooc", clientId, usage: ref.usage }, tx, []);
    return this.repo.toTurnView(this.repo.getTurnRow(turnId)!, head.state);
  }

  // ------------------------------------------------------------- timeline

  undo(campaignId: string) {
    const release = this.lock(campaignId);
    try {
      const head = this.repo.getHead(campaignId);
      const row = this.repo.getTurnRow(head.turnId)!;
      if (row.parent_id === null) throw new GameError("Nothing to undo.");
      this.repo.setHead(campaignId, row.parent_id as number);
    } finally {
      release();
    }
  }

  redo(campaignId: string) {
    const release = this.lock(campaignId);
    try {
      const head = this.repo.getHead(campaignId);
      const kids = this.repo.children(head.turnId);
      if (!kids.length) throw new GameError("Nothing to redo.");
      this.repo.setHead(campaignId, kids[kids.length - 1]);
    } finally {
      release();
    }
  }

  /** Re-runs the latest turn (or a given one) as a new alternative; the old one stays browsable. */
  async regenerate(campaignId: string, turnId?: number): Promise<TurnView> {
    const head = this.repo.getHead(campaignId);
    const target = this.repo.getTurnRow(turnId ?? head.turnId);
    if (!target || target.campaign_id !== campaignId) throw new GameError("Turn not found", 404);
    if (target.kind === "init") throw new GameError("The opening cannot be regenerated.");
    const release = this.lock(campaignId);
    try {
      this.repo.setHead(campaignId, target.parent_id as number);
    } finally {
      release();
    }
    return (await this.playTurn(campaignId, { mode: target.mode as InputMode, text: (target.input as string) ?? "" })).turn;
  }

  /** Switches between alternative versions of a turn (siblings) and follows that branch to its tip. */
  switchSibling(campaignId: string, turnId: number, direction: -1 | 1) {
    const release = this.lock(campaignId);
    try {
      const row = this.repo.getTurnRow(turnId);
      if (!row || row.campaign_id !== campaignId || row.parent_id === null) throw new GameError("Turn not found", 404);
      const sibs = this.repo.children(row.parent_id as number);
      const i = sibs.indexOf(turnId);
      const next = sibs[(i + direction + sibs.length) % sibs.length];
      this.repo.setHead(campaignId, this.repo.latestDescendant(next));
    } finally {
      release();
    }
  }

  jumpTo(campaignId: string, turnId: number) {
    const release = this.lock(campaignId);
    try {
      this.repo.setHead(campaignId, turnId);
    } finally {
      release();
    }
  }

  /** Rewinds to just before a past turn so the player can make a different decision (a new branch). */
  rewindBefore(campaignId: string, turnId: number) {
    const row = this.repo.getTurnRow(turnId);
    if (!row || row.campaign_id !== campaignId || row.parent_id === null) throw new GameError("Turn not found", 404);
    this.jumpTo(campaignId, row.parent_id as number);
  }

  editNarration(campaignId: string, turnId: number, narration: string) {
    const row = this.repo.getTurnRow(turnId);
    if (!row || row.campaign_id !== campaignId) throw new GameError("Turn not found", 404);
    this.repo.editNarration(turnId, narration.slice(0, 20000));
  }

  timeline(campaignId: string) {
    const head = this.repo.getHead(campaignId);
    return { head: head.turnId, tips: this.repo.branchTips(campaignId).map((t) => ({ ...t, isHead: t.id === head.turnId })) };
  }

  // ---------------------------------------------------------------- memory

  listMemories(campaignId: string, q: { search?: string; status?: string; npc?: string; pinned?: boolean; limit?: number; offset?: number }): MemoryRecord[] {
    if (q.search?.trim()) {
      const words = q.search.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => `"${w.replace(/"/g, "")}"`).join(" ");
      return this.repo.searchMemoriesFts(campaignId, words, q.limit ?? 100);
    }
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (q.status) {
      where.push("m.status = ?");
      params.push(q.status);
    }
    if (q.npc) {
      where.push("m.participants LIKE ?");
      params.push(`%"${q.npc}"%`);
    }
    if (q.pinned) where.push("m.pinned = 1");
    return this.repo.queryMemories(campaignId, where.join(" AND ") || "1=1", params, "m.minute DESC, m.rowid DESC", Math.min(500, q.limit ?? 200));
  }

  /** Memory edits are recorded as "edit" turns so they follow the timeline (undo-able, branch-aware). */
  private editTurn(campaignId: string, label: string, fn: (tx: Tx, turnMemories: NewMemory[]) => void) {
    const release = this.lock(campaignId);
    try {
      const head = this.repo.getHead(campaignId);
      const tx = new Tx(head.state);
      const mems: NewMemory[] = [];
      fn(tx, mems);
      this.commit(campaignId, head.turnId, { kind: "edit", mode: null, input: label, narration: "", suggestions: [], notifications: [], notes: tx.notes, warnings: [], context: null, seed: "edit", clientId: null, usage: [] }, tx, mems);
    } finally {
      release();
    }
  }

  addMemory(campaignId: string, m: { text: string; importance?: number; pinned?: boolean; participants?: string[]; tags?: string[]; unresolved?: boolean }) {
    if (!m.text?.trim()) throw new GameError("Memory text is required.");
    this.editTurn(campaignId, `Added memory: ${m.text.slice(0, 60)}`, (tx, mems) => {
      const participants = (m.participants ?? []).map((p) => (p === "player" ? "player" : findNpc(tx.state, p)?.id)).filter((x): x is string => !!x);
      mems.push({ kind: "user", text: m.text.trim(), importance: m.importance ?? 7, status: m.unresolved ? "unresolved" : "none", participants: ["player", ...participants], tags: m.tags ?? ["user"], visibility: ["player", ...participants], pinned: m.pinned, source: "user" });
    });
  }

  updateMemory(campaignId: string, key: string, patch: Partial<Pick<MemoryRecord, "text" | "importance" | "status" | "pinned" | "tags">> & { deleted?: boolean }) {
    const cur = this.repo.getMemoryByKey(campaignId, key);
    if (!cur) throw new GameError("Memory not found", 404);
    this.editTurn(campaignId, `${patch.deleted ? "Removed" : "Edited"} memory ${key}`, (_tx, mems) => {
      mems.push({
        key,
        kind: cur.kind,
        text: (patch.text ?? cur.text).slice(0, 2000),
        importance: patch.importance ?? cur.importance,
        status: patch.status ?? cur.status,
        participants: cur.participants,
        tags: patch.tags ?? cur.tags,
        visibility: cur.visibility,
        locationId: cur.locationId,
        pinned: patch.pinned ?? cur.pinned,
        deleted: patch.deleted ?? false,
        source: "user",
        minute: cur.minute,
      });
    });
  }

  addFact(campaignId: string, f: { text: string; category?: string; truth?: string; knownBy?: string[]; canon?: boolean; common?: boolean; leakKeywords?: string[] }) {
    this.editTurn(campaignId, `Added fact: ${f.text.slice(0, 60)}`, (tx) => {
      const fact = createFact(tx, { text: f.text, category: f.category ?? "lore", truth: f.truth ?? "true", common: f.common, leakKeywords: f.leakKeywords, knownBy: (f.knownBy ?? ["player"]).map((e) => ({ entity: e, how: "told" })) }, { canon: f.canon });
      if (!fact) throw new GameError("Could not add fact.");
    });
  }

  updateFact(campaignId: string, id: string, patch: { text?: string; truth?: "true" | "false" | "unknown"; canon?: boolean; common?: boolean; category?: string }) {
    this.editTurn(campaignId, `Edited fact ${id}`, (tx) => {
      if (!tx.state.facts[id]) throw new GameError("Fact not found", 404);
      tx.emit({ type: "fact.patch", id, patch: patch as never });
    });
  }

  updateCanon(campaignId: string, canon: { id?: string; title: string; text: string; locked: boolean }[]) {
    this.editTurn(campaignId, "Edited world canon", (tx) => {
      tx.emit({ type: "scenario.patch", patch: { canon: canon.map((c, i) => ({ id: c.id ?? `canon_${Date.now()}_${i}`, title: c.title.slice(0, 120), text: c.text.slice(0, 8000), locked: !!c.locked })) } });
    });
  }

  updateThread(campaignId: string, id: string, patch: { status?: "open" | "resolved" | "abandoned"; text?: string; importance?: number }) {
    this.editTurn(campaignId, `Edited thread ${id}`, (tx) => {
      if (!tx.state.threads[id]) throw new GameError("Thread not found", 404);
      tx.emit({ type: "thread.patch", id, patch });
    });
  }

  addThread(campaignId: string, t: { type: string; text: string; importance?: number; involved?: string[] }) {
    this.editTurn(campaignId, `Added thread: ${t.text.slice(0, 60)}`, (tx) => {
      openThread(tx, { type: t.type, text: t.text, importance: t.importance ?? 6, involved: t.involved });
    });
  }

  /** Corrects a character profile (the player's fix overrides AI drift). */
  updateNpc(campaignId: string, id: string, patch: { status?: "alive" | "dead" | "missing" | "unknown"; personality?: { traits?: string[]; speech?: string; values?: string[]; flaws?: string[] }; appearance?: string; occupation?: string; background?: string; notes?: string[] }) {
    this.editTurn(campaignId, `Edited character ${id}`, (tx) => {
      const npc = tx.state.npcs[id];
      if (!npc) throw new GameError("Character not found", 404);
      const p: Record<string, unknown> = {};
      if (patch.personality) p.personality = { ...npc.personality, ...patch.personality };
      for (const k of ["status", "appearance", "occupation", "background", "notes"] as const) if (patch[k] !== undefined) p[k] = patch[k];
      tx.emit({ type: "npc.patch", id, patch: p });
    });
  }

  updateSettings(campaignId: string, patch: Partial<GameState["settings"]>, ai?: Partial<AiSettings>) {
    if (Object.keys(patch ?? {}).length) {
      this.editTurn(campaignId, "Changed settings", (tx) => tx.emit({ type: "settings.patch", patch }));
    }
    if (ai) this.repo.setAiSettings(campaignId, { ...this.repo.getAiSettings(campaignId), ...ai } as AiSettings);
  }

  contextFor(campaignId: string, turnId: number) {
    const row = this.repo.getTurnRow(turnId);
    if (!row || row.campaign_id !== campaignId) throw new GameError("Turn not found", 404);
    const report = row.context ? JSON.parse(row.context as string) : null;
    if (!report) return null;
    const memories = (report.memoryKeys ?? []).map((k: string) => this.repo.memoryHistory(campaignId, k).slice(-1)[0]).filter(Boolean);
    const summaries = this.repo.summaries(campaignId).filter((s) => (report.summaryIds ?? []).includes(s.id));
    return { ...report, memories, summaries };
  }

  // ----------------------------------------------------------- maintenance

  scheduleMaintenance(campaignId: string) {
    if (this.maintaining.has(campaignId)) return this.maintaining.get(campaignId)!;
    const p = this.maintain(campaignId)
      .catch((e) => console.error(`[maintenance] ${campaignId}: ${(e as Error).message}`))
      .finally(() => this.maintaining.delete(campaignId));
    this.maintaining.set(campaignId, p);
    return p;
  }

  async waitForMaintenance(campaignId: string) {
    await this.maintaining.get(campaignId);
  }

  /** Builds summaries from source turns + structured records (never summaries of summaries alone) and embeds new memories. */
  async maintain(campaignId: string) {
    const ai = this.aiFor(campaignId);
    const ref = { usage: [] as unknown[] };
    for (let guard = 0; guard < 6; guard++) {
      const head = this.repo.getHead(campaignId);
      const s = head.state;
      const scenes = this.repo.summaries(campaignId, "scene");
      const lastSceneEnd = scenes.length ? scenes[scenes.length - 1].toDepth : 0;
      const pending = this.repo.turnRange(campaignId, lastSceneEnd + 1, head.depth).filter((r) => r.kind === "play");
      const locationShift = pending.length >= 4 && new Set(pending.map((r) => r.location_id)).size > 1;
      if (pending.length >= SCENE_SUMMARY_TURNS || locationShift) {
        const upto = pending.length >= SCENE_SUMMARY_TURNS ? pending.slice(0, SCENE_SUMMARY_TURNS) : pending.slice(0, pending.findIndex((r, i) => i > 0 && r.location_id !== pending[0].location_id) || pending.length);
        const chunk = upto.length ? upto : pending;
        const from = lastSceneEnd + 1;
        const to = chunk[chunk.length - 1].depth as number;
        const material = chunk.map((r) => renderTurnForTranscript({ kind: r.kind as string, mode: r.mode as string, input: r.input as string, narration: r.narration as string }, s.player.name)).join("\n\n");
        const records = this.repo.queryMemories(campaignId, "m.source_turn BETWEEN ? AND ?", [from, to], "m.minute", 60);
        const out = await this.summarize(campaignId, ai, "scene", material, records, ref);
        this.repo.insertSummary(campaignId, head.turnId, { level: "scene", fromDepth: from, toDepth: to, fromMinute: chunk[0].minute as number, toMinute: chunk[chunk.length - 1].minute as number, title: out.title, text: out.summary, sourceIds: records.map((r) => r.key) });
        continue;
      }
      const chapters = this.repo.summaries(campaignId, "chapter");
      const lastChapterEnd = chapters.length ? chapters[chapters.length - 1].toDepth : 0;
      const newScenes = scenes.filter((x) => x.fromDepth > lastChapterEnd);
      if (newScenes.length >= CHAPTER_SCENES) {
        const group = newScenes.slice(0, CHAPTER_SCENES);
        await this.rollup(campaignId, ai, "chapter", group, 7, ref);
        continue;
      }
      const arcs = this.repo.summaries(campaignId, "arc");
      const lastArcEnd = arcs.length ? arcs[arcs.length - 1].toDepth : 0;
      const newChapters = chapters.filter((x) => x.fromDepth > lastArcEnd);
      if (newChapters.length >= ARC_CHAPTERS) {
        await this.rollup(campaignId, ai, "arc", newChapters.slice(0, ARC_CHAPTERS), 8, ref);
        const allArcs = this.repo.summaries(campaignId, "arc");
        await this.rollup(campaignId, ai, "campaign", allArcs, 9, ref);
        continue;
      }
      break;
    }
    if (ai.embeddings === "provider") await this.embedPending(campaignId, ai);
  }

  private async rollup(campaignId: string, ai: AiSettings, level: "chapter" | "arc" | "campaign", parts: { fromDepth: number; toDepth: number; fromMinute: number; toMinute: number; title: string; text: string }[], minImportance: number, ref: { usage: unknown[] }) {
    const head = this.repo.getHead(campaignId);
    const from = parts[0].fromDepth;
    const to = parts[parts.length - 1].toDepth;
    // Source material is the level below PLUS the original high-importance records, so detail is re-injected at every level.
    const records = this.repo.queryMemories(campaignId, "m.source_turn BETWEEN ? AND ? AND m.importance >= ?", [from, to, minImportance], "m.minute", 60);
    const material = parts.map((p) => `### ${p.title}\n${p.text}`).join("\n\n");
    const out = await this.summarize(campaignId, ai, level, material, records, ref);
    this.repo.insertSummary(campaignId, head.turnId, { level, fromDepth: from, toDepth: to, fromMinute: parts[0].fromMinute, toMinute: parts[parts.length - 1].toMinute, title: out.title, text: out.summary, sourceIds: records.map((r) => r.key) });
  }

  private async summarize(campaignId: string, ai: AiSettings, level: string, material: string, records: MemoryRecord[], ref: { usage: unknown[] }) {
    const head = this.repo.getHead(campaignId);
    const facts = records.map((r) => `- (Day ${r.day}) ${r.text}${r.status === "unresolved" ? " [UNRESOLVED]" : ""}`).join("\n");
    const r = await this.callWithRetry(campaignId, ai, { task: "summarize", tier: "utility", system: [worldBible(head.state)], prompt: summaryPrompt(level, material, facts), schema: SummarySchema, maxTokens: 1200, demo: { level, material, records } }, ref);
    return r.data;
  }

  private async embedPending(campaignId: string, ai: AiSettings) {
    const p = this.provider(ai);
    if (!p.embed) return;
    const rows = this.repo.db.all<{ rowid: number; text: string }>(
      "SELECT m.rowid, m.text FROM memories m WHERE m.campaign_id = ? AND m.deleted = 0 AND NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.memory_rowid = m.rowid) ORDER BY m.rowid LIMIT 256",
      campaignId,
    );
    for (let i = 0; i < rows.length; i += 32) {
      const batch = rows.slice(i, i + 32);
      try {
        const { vectors, model } = await p.embed(batch.map((b) => b.text));
        this.repo.db.tx(() => {
          batch.forEach((b, j) => {
            const v = new Float32Array(vectors[j]);
            this.repo.db.run("INSERT OR REPLACE INTO embeddings(memory_rowid, model, dims, vector) VALUES(?,?,?,?)", b.rowid, model, v.length, new Uint8Array(v.buffer));
          });
        });
      } catch (e) {
        console.error(`[embeddings] ${(e as Error).message}`);
        return;
      }
    }
  }

  async queryVector(campaignId: string, text: string): Promise<number[] | null> {
    const ai = this.aiFor(campaignId);
    if (ai.embeddings !== "provider") return null;
    const p = this.provider(ai);
    if (!p.embed) return null;
    try {
      return (await p.embed([text])).vectors[0];
    } catch {
      return null;
    }
  }

  // ----------------------------------------------------------- export/import

  exportCampaign(campaignId: string) {
    const db = this.repo.db;
    const campaign = db.get("SELECT * FROM campaigns WHERE id = ?", campaignId);
    if (!campaign) throw new GameError("Campaign not found", 404);
    const turns = db.all("SELECT * FROM turns WHERE campaign_id = ? ORDER BY id", campaignId);
    const ids = turns.map((t) => t.id as number);
    const inList = (col: string) => (ids.length ? `${col} IN (${ids.join(",")})` : "0");
    return {
      format: "everwake-campaign",
      version: 1,
      exportedAt: new Date().toISOString(),
      campaign,
      turns,
      events: db.all(`SELECT turn_id, seq, type, payload FROM events WHERE ${inList("turn_id")} ORDER BY id`),
      snapshots: db.all<{ turn_id: number; state: Uint8Array }>(`SELECT turn_id, state FROM snapshots WHERE ${inList("turn_id")}`).map((s) => ({ turn_id: s.turn_id, state: toBase64(s.state) })),
      memories: db.all("SELECT * FROM memories WHERE campaign_id = ? ORDER BY rowid", campaignId),
      summaries: db.all("SELECT * FROM summaries WHERE campaign_id = ? ORDER BY id", campaignId),
    };
  }

  importCampaign(data: ReturnType<GameService["exportCampaign"]>): string {
    if (data?.format !== "everwake-campaign") throw new GameError("Not an Everwake campaign export.");
    if (typeof data.version !== "number" || data.version > 1) throw new GameError(`This export uses format version ${data.version}, which this version of Everwake cannot read. Update Everwake and try again.`);
    const db = this.repo.db;
    const newId = `c_${randomHex(6)}`;
    db.tx(() => {
      const c = data.campaign as Record<string, unknown>;
      db.run("INSERT INTO campaigns(id, title, scenario_id, character_name, created_at, updated_at, ai_settings) VALUES(?,?,?,?,?,?,?)", newId, `${c.title} (imported)`, c.scenario_id as string, c.character_name as string, c.created_at as string, new Date().toISOString(), (c.ai_settings as string) ?? "{}");
      const map = new Map<number, number>();
      for (const t of data.turns as Record<string, unknown>[]) {
        const r = db.run(
          `INSERT INTO turns(campaign_id, parent_id, depth, on_path, kind, mode, input, narration, suggestions, notifications, notes, context, warnings, seed, client_id, minute, location_id, usage, label, edited, created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)`,
          newId,
          t.parent_id === null ? null : map.get(t.parent_id as number)!,
          t.depth as number,
          t.on_path as number,
          t.kind as string,
          (t.mode as string) ?? null,
          (t.input as string) ?? null,
          (t.narration as string) ?? null,
          (t.suggestions as string) ?? null,
          (t.notifications as string) ?? null,
          (t.notes as string) ?? null,
          (t.context as string) ?? null,
          (t.warnings as string) ?? null,
          (t.seed as string) ?? null,
          t.minute as number,
          (t.location_id as string) ?? null,
          (t.usage as string) ?? null,
          (t.label as string) ?? null,
          (t.edited as number) ?? 0,
          t.created_at as string,
        );
        map.set(t.id as number, Number(r.lastInsertRowid));
      }
      for (const e of data.events as Record<string, unknown>[]) db.run("INSERT INTO events(turn_id, seq, type, payload) VALUES(?,?,?,?)", map.get(e.turn_id as number)!, e.seq as number, e.type as string, e.payload as string);
      for (const s of data.snapshots) db.run("INSERT INTO snapshots(turn_id, state) VALUES(?,?)", map.get(s.turn_id)!, fromBase64(s.state));
      for (const m of data.memories as Record<string, unknown>[]) {
        db.run(
          `INSERT INTO memories(key, campaign_id, turn_id, kind, minute, day, location_id, participants, text, importance, status, tags, visibility, pinned, deleted, source, source_turn) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          m.key as string,
          newId,
          map.get(m.turn_id as number)!,
          m.kind as string,
          m.minute as number,
          m.day as number,
          (m.location_id as string) ?? null,
          m.participants as string,
          m.text as string,
          m.importance as number,
          m.status as string,
          m.tags as string,
          m.visibility as string,
          m.pinned as number,
          m.deleted as number,
          m.source as string,
          m.source_turn as number,
        );
      }
      for (const s of data.summaries as Record<string, unknown>[]) {
        db.run("INSERT INTO summaries(campaign_id, turn_id, level, from_depth, to_depth, from_minute, to_minute, title, text, source_ids, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)", newId, map.get(s.turn_id as number)!, s.level as string, s.from_depth as number, s.to_depth as number, s.from_minute as number, s.to_minute as number, s.title as string, s.text as string, s.source_ids as string, s.created_at as string);
      }
      const headOld = (data.campaign as Record<string, unknown>).head_turn_id as number;
      const headNew = map.get(headOld);
      if (!headNew) throw new GameError("Export has no valid head turn.");
      const state = this.repo.stateAt(headNew);
      state.campaignId = newId;
      db.run("UPDATE campaigns SET head_turn_id = ?, head_state = ? WHERE id = ?", headNew, JSON.stringify(state), newId);
    });
    return newId;
  }
}

// ------------------------------------------------------------------ helpers

/** A fresh transaction that re-applies the resolution's events (so a rejected draft leaves no trace). */
function replayTx(base: GameState, res: Tx): Tx {
  const tx = new Tx(base);
  for (const e of res.events) tx.emit(e);
  tx.notifications.push(...res.notifications);
  tx.notes.push(...res.notes);
  tx.worldMemories.push(...res.worldMemories);
  return tx;
}

function renderResolution(tx: Tx, checks: CheckResult[]): string {
  const lines = tx.notes.map((n) => `- ${n.rejected ? "[DID NOT HAPPEN] " : ""}${n.text}`);
  if (!checks.length) lines.push("- No uncertain actions this turn: narrate the natural result of what the player does.");
  const s = tx.state;
  const d = derivedStats(s);
  lines.push(`- Player after resolution: HP ${s.player.hp}/${d.maxHp}, MP ${s.player.mp}/${d.maxMp}, stamina ${s.player.stamina}/${d.maxStamina}. Time is now ${formatStamp(s.minute, s.calendar)}.`);
  return lines.join("\n");
}

/** Applies a narration draft's proposals through engine operations. Returns texts of facts revealed to the player. */
function applyNarration(tx: Tx, rng: Rng, n: Narration, checks: CheckResult[]): string[] {
  const s = tx.state;
  const revealed: string[] = [];
  void rng;
  for (const p of n.new_npcs.slice(0, 4)) {
    createNpc(tx, { name: p.name, age: p.age, gender: p.gender, appearance: p.appearance, occupation: p.occupation, traits: p.traits, speech: p.speech, goals: p.goals, importance: p.importance, relationshipToPlayer: p.relationship_to_player }, { present: true, met: n.present_npcs.some((x) => normalize(x) === normalize(p.name)) });
  }
  for (const m of n.npc_moves.slice(0, 4)) {
    const npc = findNpc(s, m.npc);
    const loc = findLocation(s, m.to_location);
    if (npc && loc && npc.status === "alive") {
      tx.emit({ type: "npc.patch", id: npc.id, patch: { locationId: loc.id } });
      tx.emit({ type: "scene.set", presentNpcIds: s.scene.presentNpcIds.filter((x) => x !== npc.id), newScene: false });
    }
  }
  for (const c of n.npc_status_changes.slice(0, 3)) setNpcStatus(tx, c.npc, c.status, c.reason);
  const departed = new Set(n.npc_moves.map((m) => findNpc(s, m.npc)?.id).filter(Boolean));
  setScene(tx, n.present_npcs.filter((x) => !departed.has(findNpc(s, x)?.id ?? "")), false);
  if (n.scene_changed) tx.emit({ type: "scene.set", presentNpcIds: s.scene.presentNpcIds, newScene: true });

  for (const r of n.relationship_changes.slice(0, 6)) {
    const from = findNpc(s, r.npc);
    const to = normalize(r.toward) === "player" || normalize(r.toward) === normalize(s.player.name) ? "player" : findNpc(s, r.toward)?.id;
    if (!from || !to) continue;
    const changes: Partial<Record<RelDim, number>> = {};
    for (const c of r.changes) if ((REL_DIMS as readonly string[]).includes(c.dimension)) changes[c.dimension] = (changes[c.dimension] ?? 0) + c.amount;
    adjustRelationship(tx, from.id, to, changes, r.reason, r.importance);
  }
  for (const f of n.facts_revealed.slice(0, 4)) {
    const learners = f.learned_by.map((x) => (normalize(x) === "player" || normalize(x) === normalize(s.player.name) ? "player" : findNpc(s, x)?.id)).filter((x): x is string => !!x);
    if (f.existing_fact_id && s.facts[f.existing_fact_id]) {
      for (const l of learners) learnFact(tx, f.existing_fact_id, l, f.how);
      if (learners.includes("player")) revealed.push(s.facts[f.existing_fact_id].text);
    } else {
      // Canon facts cannot be overridden by new contradicting text; new facts are just added.
      const fact = createFact(tx, { text: f.text, truth: f.truth, category: f.category, knownBy: learners.map((l) => ({ entity: l, how: f.how })) });
      if (fact && learners.includes("player")) revealed.push(fact.text);
    }
  }
  for (const t of n.threads_opened.slice(0, 3)) openThread(tx, { type: t.type, text: t.text, importance: t.importance, involved: t.involved, location: t.location ?? undefined, dueInHours: t.due_in_hours ?? undefined });
  for (const t of n.threads_resolved.slice(0, 3)) resolveThread(tx, t.thread_id, t.outcome, t.resolution);

  for (const q of n.quest_progress.slice(0, 6)) updateObjective(tx, q.quest_id, q.objective_id, q.status, q.count ?? undefined);
  const lastQuestTurn = Number(s.flags.lastAiQuestTurn ?? -99);
  for (const q of n.quest_proposals.slice(0, 1)) {
    if (s.turn - lastQuestTurn < 3) {
      tx.note("rejected", `Quest "${q.title}" not created: quests are not offered this frequently.`, true);
      continue;
    }
    const quest = proposeQuest(tx, { title: q.title, description: q.description, category: q.category, difficulty: q.difficulty, objectives: q.objectives, giver: q.giver ?? undefined, timeLimitDays: q.time_limit_days ?? undefined, otherRewards: q.reward_hint ? [q.reward_hint] : [] }, "ai");
    if (quest) tx.emit({ type: "flag.set", key: "lastAiQuestTurn", value: s.turn });
  }

  for (const it of n.items_gained.slice(0, 3)) {
    const def = defineItem(tx, { name: it.name, description: it.description, type: it.type, rarity: it.rarity }, "ai");
    if (def) giveItem(tx, def.id, Math.min(def.stackable ? 20 : 3, Math.max(1, Math.round(it.quantity || 1))), it.source);
  }
  for (const it of n.items_lost.slice(0, 3)) if (findInventory(s, it.name)) takeItem(tx, it.name, it.quantity || 1, it.reason);
  let currencyThisTurn = 0;
  for (const c of n.currency_changes.slice(0, 3)) {
    if (currencyThisTurn > 0 && c.amount > 0) continue; // one gain per turn
    if (changeCurrency(tx, undefined, c.amount, c.reason) && c.amount > 0) currencyThisTurn += c.amount;
  }
  for (const d of n.damage.slice(0, 2)) applyDamage(tx, d.severity, d.challenge_level ?? s.player.level, d.source);
  for (const c of n.conditions_added.slice(0, 2)) addCondition(tx, c.name, c.description, c.duration_hours ? Math.round(c.duration_hours * 60) : undefined, []);
  for (const c of n.conditions_removed.slice(0, 3)) removeCondition(tx, c);

  for (const l of n.new_locations.slice(0, 2)) createLocation(tx, { name: l.name, kind: l.kind, description: l.description, travelMinutes: l.travel_minutes });
  for (const c of n.location_changes.slice(0, 2)) {
    const loc = findLocation(s, c.location);
    if (loc) tx.emit({ type: "location.change", id: loc.id, text: c.change.slice(0, 300) });
  }
  for (const e of n.scheduled_events.slice(0, 2)) scheduleEvent(tx, { text: e.text, inHours: e.in_hours, location: e.location ?? undefined, public: e.public });

  // New skills need a deserving moment and are rate-limited.
  const lastSkillTurn = Number(s.flags.lastAiSkillTurn ?? -99);
  const earned = checks.some((c) => /success/.test(c.outcome) && ["hard", "very_hard", "legendary"].includes(c.difficulty)) || tx.notifications.some((x) => x.kind === "quest_complete");
  for (const sk of n.skill_discoveries.slice(0, 1)) {
    if (!earned || s.turn - lastSkillTurn < 10) {
      tx.note("rejected", `Skill "${sk.name}" was not granted: new skills require a hard-won success and are rare.`, true);
      continue;
    }
    const def = defineSkill(tx, { name: sk.name, description: sk.description, type: sk.type }, "ai");
    if (def && grantSkill(tx, def.id, { reason: sk.reason, ignorePrereq: true })) tx.emit({ type: "flag.set", key: "lastAiSkillTurn", value: s.turn });
  }
  if (n.extra_minutes > 0) advanceTime(tx, new Rng(`${s.turn}:extra`), Math.min(240, n.extra_minutes), "scene continues");
  return revealed;
}

function applySystemAction(tx: Tx, a: SystemAction) {
  const s = tx.state;
  switch (a.type) {
    case "quest":
      if (a.action === "track" || a.action === "untrack") {
        if (!s.quests[a.questId]) throw new GameError("Quest not found", 404);
        tx.emit({ type: "quest.track", id: a.questId, tracked: a.action === "track" });
        tx.note("quest", `${a.action === "track" ? "Tracking" : "Stopped tracking"} "${s.quests[a.questId].title}".`);
      } else setQuestStatus(tx, a.questId, a.action === "accept" ? "active" : a.action === "decline" ? "declined" : "abandoned");
      return;
    case "allocate":
      if (allocateAttribute(tx, a.attr, a.points)) tx.note("info", `Allocated ${a.points} point(s) to ${a.attr.toUpperCase()}.`);
      return;
    case "equip":
      if (equipItem(tx, a.item)) tx.note("item", `Equipped ${a.item}.`);
      return;
    case "unequip":
      if (unequipItem(tx, a.item)) tx.note("item", `Unequipped ${a.item}.`);
      return;
    case "use":
      useItem(tx, a.item);
      return;
    case "store":
    case "retrieve": {
      const inv = findInventory(s, a.item);
      if (!inv) {
        tx.note("rejected", `You do not have "${a.item}".`, true);
        return;
      }
      tx.emit({ type: "inventory.move", instanceId: inv.instanceId, container: a.type === "store" ? "storage" : "bag" });
      tx.note("item", `${a.type === "store" ? "Stored" : "Retrieved"} ${s.items[inv.itemId]?.name}.`);
      return;
    }
    case "title": {
      const t = s.player.titles.find((x) => x.id === a.titleId);
      if (!t) throw new GameError("Title not found", 404);
      if (a.equipped) for (const other of s.player.titles) if (other.equipped && other.id !== t.id) tx.emit({ type: "title.equip", titleId: other.id, equipped: false });
      tx.emit({ type: "title.equip", titleId: t.id, equipped: a.equipped });
      tx.note("info", `${a.equipped ? "Equipped" : "Removed"} title ${t.name}.`);
      return;
    }
    case "report": {
      const q = s.quests[a.questId];
      if (!q || q.category !== "daily") {
        tx.note("rejected", "Only daily quest progress can be reported directly. Other quests progress through the story.", true);
        return;
      }
      const o = q.objectives.find((x) => x.id === a.objectiveId);
      if (!o?.progress) return;
      const amount = Math.max(0, Math.min(o.progress.target, Math.round(a.amount)));
      // Exercise takes time and stamina; the clock moves accordingly.
      const minutes = Math.max(5, Math.round(amount / Math.max(1, o.progress.target) * 30));
      advanceTime(tx, new Rng(`${s.turn}:${a.questId}:${a.objectiveId}`), minutes, "training");
      spendStamina(tx, amount / Math.max(1, o.progress.target) * 15);
      updateObjective(tx, a.questId, a.objectiveId, "progress", o.progress.current + amount);
      tx.note("quest", `Reported ${amount} × ${o.text} (${formatMinutes(minutes)}).`);
      return;
    }
  }
}

function formatMinutes(m: number) {
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

function describeAction(a: SystemAction): string {
  switch (a.type) {
    case "quest":
      return `${a.action} quest`;
    case "allocate":
      return `allocate ${a.points} ${a.attr}`;
    case "title":
      return `${a.equipped ? "equip" : "remove"} title`;
    case "report":
      return `report ${a.amount}`;
    default:
      return `${a.type} ${a.item}`;
  }
}

/** Plain-text read-outs for typed System commands (the panels show the same data). */
export function statusReport(s: GameState, what: string): string[] {
  const p = s.player;
  if (what.startsWith("quest")) {
    const qs = Object.values(s.quests).filter((q) => q.status === "active" || q.status === "offered");
    return qs.length ? qs.map((q) => `${q.title} [${q.status}] — ${q.objectives.filter((o) => !o.hidden).map((o) => `${o.status === "done" ? "☑" : o.status === "failed" ? "☒" : "☐"} ${o.text}${o.progress ? ` (${o.progress.current}/${o.progress.target})` : ""}`).join("; ")}`) : ["No active quests."];
  }
  if (what.startsWith("inv")) {
    const lines = p.inventory.map((i) => `${s.items[i.itemId]?.name ?? i.itemId} ×${i.qty}${i.equippedSlot ? ` (equipped: ${i.equippedSlot})` : ""}${i.container === "storage" ? " (storage)" : ""}`);
    lines.push(`Currency: ${Object.entries(p.currency).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}`);
    return lines;
  }
  if (what.startsWith("skill")) {
    const sk = Object.values(p.skills).filter((o) => o.revealed);
    return sk.length ? sk.map((o) => `${s.skills[o.skillId]?.name ?? o.skillId} Lv.${o.level} (${o.proficiency} prof.)${(p.cooldowns[o.skillId] ?? 0) > s.minute ? " — cooling down" : ""}`) : ["No skills."];
  }
  const d = derivedStats(s);
  return [
    `${p.name} · Level ${p.level} · ${p.xp}/${xpToNext(p.level, s.progression)} EXP`,
    `HP ${p.hp}/${d.maxHp} · MP ${p.mp}/${d.maxMp} · Stamina ${p.stamina}/${d.maxStamina}`,
    s.progression.attributes.map((a) => `${a.abbr} ${p.attrs[a.key] ?? 0}`).join(" · "),
    `Unspent: ${p.unspentAttr} attribute, ${p.unspentSkill} skill`,
    p.conditions.length ? `Conditions: ${p.conditions.map((c) => c.name).join(", ")}` : "No conditions.",
  ];
}

export function parseSystemCommand(text: string): SystemAction | null {
  const t = text.trim().replace(/^\//, "");
  let m = t.match(/^(accept|decline|abandon|track|untrack)\s+(?:quest\s+)?(.+)$/i);
  if (m) return { type: "quest", action: m[1].toLowerCase() as "accept", questId: m[2].trim() };
  m = t.match(/^(?:allocate|add)\s+(\d+)\s+(?:points?\s+)?(?:to\s+|in\s+)?(\w+)$/i) ?? t.match(/^(?:allocate|add)\s+(\w+)\s+(\d+)$/i);
  if (m) {
    const [a, b] = /^\d+$/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    return { type: "allocate", attr: a, points: Number(b) };
  }
  m = t.match(/^(equip|unequip|use|store|retrieve)\s+(.+)$/i);
  if (m) return { type: m[1].toLowerCase() as "equip", item: m[2].trim() };
  return null;
}

// Quest ids in typed commands may be titles: resolved inside setQuestStatus via id only, so map titles here.
export function resolveQuestRef(state: GameState, ref: string): string {
  if (state.quests[ref]) return ref;
  const n = normalize(ref);
  return Object.values(state.quests).find((q) => normalize(q.title) === n || normalize(q.title).includes(n))?.id ?? ref;
}

export type { Notification, EngineNote, GameEvent, AiTask };
void dayOf;
void estimateTokens;
