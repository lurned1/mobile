/**
 * DEMO NARRATOR — an offline, rule-based stand-in for an AI model.
 *
 * It exists so the app can be installed and played without an API key, and so
 * the whole pipeline (interpretation → engine → narration proposals →
 * validation → commit → memory) can be tested deterministically. Its prose is
 * deliberately simple and template-based. It is always labelled "Demo" in the UI.
 */
import { npcLocation, timeOfDayLabel, weatherFor } from "../../engine/clock";
import { findLocation, findNpc, getRelationship, normalize } from "../../engine/ops";
import { hashString, Rng } from "../../engine/rng";
import type { EngineNote } from "../../engine/tx";
import type { GameState, Npc } from "../../engine/types";
import { mentionedEntities } from "../../memory/retrieval";
import type { CatchupOut, Interpretation, Narration, OocOut, SummaryOut } from "../schemas";
import { parseWith, type LLMProvider, type LLMRequest, type LLMResult } from "./types";

const has = (t: string, re: RegExp) => re.test(t);

export class DemoProvider implements LLMProvider {
  readonly name = "demo";
  /** Test hooks: force malformed output or failures on specific calls. */
  static faults: { task: string; kind: "malformed" | "error" | "dialogue_for_player" | "dead_speaks" | "leak"; remaining: number }[] = [];

  async generateJSON<T>(req: LLMRequest<T>): Promise<LLMResult<T>> {
    const started = Date.now();
    const fault = DemoProvider.faults.find((f) => f.task === req.task && f.remaining > 0);
    if (fault) fault.remaining--;
    if (fault?.kind === "error") throw new Error("Simulated network failure");
    let out: unknown;
    switch (req.task) {
      case "interpret":
        out = interpret(req.demo as InterpretInput);
        break;
      case "narrate":
        out = narrate(req.demo as NarrateInput, fault?.kind);
        break;
      case "summarize":
        out = summarize(req.demo as SummaryInput);
        break;
      case "catchup":
        out = catchup(req.demo as { state: GameState; days: number });
        break;
      case "ooc":
        out = ooc(req.demo as { state: GameState; text: string });
        break;
      case "scenario":
        out = scenarioDraft(req.demo as { description: string; fields: Record<string, string> });
        break;
      case "critic":
        out = { consistent: true, problems: [] };
        break;
      default:
        throw new Error(`The demo narrator cannot perform "${req.task}". Configure an AI provider in Settings.`);
    }
    const text = fault?.kind === "malformed" ? "Sorry, I can't format that {" : JSON.stringify(out);
    const data = parseWith(req.schema, text);
    const words = (req.prompt.length + req.system.join("").length) / 4;
    return { data, usage: { input: Math.round(words), output: Math.round(text.length / 4), cacheRead: 0, cacheWrite: 0 }, model: "demo-narrator", latencyMs: Date.now() - started, cost: 0 };
  }
}

// ---------------------------------------------------------------- interpret

interface InterpretInput {
  state: GameState;
  mode: string;
  text: string;
}

function interpret({ state: s, mode, text }: InterpretInput): Interpretation {
  const t = text.toLowerCase();
  let resolved: Interpretation["resolved_mode"] = "do";
  if (mode !== "auto" && mode !== "system" && mode !== "ooc") resolved = mode as Interpretation["resolved_mode"];
  else if (/^["“]/.test(text) || has(t, /^(say|ask|tell|reply|answer|greet|apologi[sz]e|shout|whisper)\b/)) resolved = "say";
  else if (has(t, /^(think|wonder|remember)\b/)) resolved = "think";
  else if (has(t, /^(look|examine|observe|inspect|check the room|study the)\b/)) resolved = "observe";
  else if (!text.trim()) resolved = "continue";

  const mentioned = mentionedEntities(s, text);
  const npcs = mentioned.filter((id) => s.npcs[id]);
  const locs = mentioned.filter((id) => s.locations[id]);
  const checks: Interpretation["checks"] = [];
  const add = (description: string, attribute: string, difficulty: Interpretation["checks"][number]["difficulty"], on_failure: "harm" | "setback" | "none" = "setback", challenge: number | null = null) =>
    checks.push({ description, attribute, difficulty, challenge_level: challenge, skill: null, modifier: "none", on_failure, harm_severity: on_failure === "harm" ? "light" : null });

  if (resolved === "do" || resolved === "observe") {
    if (has(t, /\b(climb|jump|leap|sneak|dodge|balance)\b/)) add(`Attempt to ${t.match(/\b(climb|jump|leap|sneak|dodge|balance)\b/)![1]}`, "agi", "moderate", "harm");
    if (has(t, /\b(attack|fight|strike|punch|stab|spar)\b/)) {
      const target = npcs[0] ? s.npcs[npcs[0]] : undefined;
      add(`Fight ${target?.name ?? "the opponent"}`, "str", "moderate", "harm", target?.level ?? s.player.level);
    }
    if (has(t, /\b(search|investigate|look for|dig through|rummage)\b/)) add("Search carefully", "per", "moderate");
    if (has(t, /\b(pick the lock|force the|break open|pry)\b/)) add("Get through the obstacle", "agi", "hard");
    if (has(t, /\b(research|study the records|read the logs|decipher)\b/)) add("Research the records", "int", "moderate");
  }
  if (resolved === "say" && has(t, /\b(convince|persuade|lie|bluff|intimidate|threaten)\b/)) add("Persuade them", "cha", "moderate", "none", npcs[0] ? s.npcs[npcs[0]].level : null);

  const skills_used = Object.values(s.player.skills)
    .map((o) => s.skills[o.skillId])
    .filter((d) => d && d.type !== "passive" && t.includes(d.name.toLowerCase()))
    .map((d) => d.name);
  if (has(t, /\b(made up skill|fireball|teleport)\b/)) skills_used.push(t.match(/\b(fireball|teleport|made up skill)\b/)![1]);
  for (const name of skills_used) if (checks[0]) checks[0].skill = name;
  const items_used = s.player.inventory
    .map((i) => s.items[i.itemId])
    .filter((d) => d?.type === "consumable" && has(t, /\b(use|drink|apply|eat)\b/) && t.includes(d.name.toLowerCase().split(" ").slice(-1)[0]))
    .map((d) => d.name);
  const travelMatch = has(t, /\b(go|head|walk|run|travel|return|hurry|make my way)\b.*\b(to|toward|towards|into|back to)\b/) || has(t, /^(enter|leave for)\b/);
  const travel_to = travelMatch && locs.length ? s.locations[locs[0]].name : null;
  let time = resolved === "say" ? 8 : resolved === "observe" ? 5 : 10;
  if (checks.some((c) => c.description.startsWith("Search") || c.description.startsWith("Research"))) time = 40;
  const rest = has(t, /\b(sleep|rest|nap|go to bed)\b/);
  if (rest) time = has(t, /\b(sleep|go to bed)\b/) ? 480 : 60;
  if (has(t, /\b(push-?ups|laps|meditat|train)\b/)) time = 30;
  const wait = t.match(/\bwait (?:for )?(\d+)\s*(minutes?|hours?)\b/);
  if (wait) time = Number(wait[1]) * (wait[2].startsWith("hour") ? 60 : 1);
  const restDays = t.match(/\b(?:rest|recover|lie low|stay)\b.*?\b(\d+)\s*days?\b/);
  if (restDays) time = Number(restDays[1]) * 1440;
  const isRest = rest || !!restDays;
  return {
    intent_summary: text.slice(0, 120) || "Let the scene continue",
    resolved_mode: resolved,
    checks: checks.slice(0, 2),
    skills_used,
    items_used,
    equip: [],
    unequip: [],
    travel_to,
    time_minutes: time,
    addressed_npcs: npcs.map((id) => s.npcs[id].name),
    memory_queries: [text.slice(0, 60)],
    is_rest: isRest,
  };
}

// ---------------------------------------------------------------- narrate

interface NarrateInput {
  state: GameState;
  base: GameState;
  mode: string;
  text: string;
  interp: Interpretation;
  notes: EngineNote[];
  checks: { description: string; outcome: string }[];
  recent: string[];
  attempt: number;
  feedback: string[];
}

const empty = (): Narration => ({
  narration: "",
  present_npcs: [],
  speaking_npcs: [],
  suggestions: [],
  scene_changed: false,
  extra_minutes: 0,
  new_npcs: [],
  relationship_changes: [],
  memories: [],
  facts_revealed: [],
  threads_opened: [],
  threads_resolved: [],
  quest_proposals: [],
  quest_progress: [],
  items_gained: [],
  items_lost: [],
  currency_changes: [],
  damage: [],
  conditions_added: [],
  conditions_removed: [],
  npc_status_changes: [],
  npc_moves: [],
  new_locations: [],
  location_changes: [],
  scheduled_events: [],
  skill_discoveries: [],
});

function sentenceFor(npc: Npc, s: GameState, rng: Rng, topic: string): string {
  const rel = getRelationship(s, npc.id, "player");
  const warm = rel.dims.trust + rel.dims.friendship > 25;
  const cold = rel.dims.resentment + rel.dims.suspicion + rel.dims.rivalry > 20;
  const traits = npc.personality.traits.join(" ");
  const pools = cold
    ? [`I don't have time for this.`, `Why should I tell you anything?`, `Say what you came to say.`, `Hm. Is that all?`]
    : warm
      ? [`I was hoping you'd turn up.`, `You look tired. Sit down a moment.`, `Go on. I'm listening.`, `That's not what I expected you to say.`]
      : [`What is it?`, `Can it wait? I'm in the middle of something.`, `If you're asking, I suppose I can spare a minute.`, `I'm not sure I follow.`];
  let line = rng.pick(pools);
  if (/quiet|methodical|guarded/.test(traits)) line = line.split(".")[0] + ".";
  if (topic && /tomas|brother/.test(topic) && npc.id === "npc_elias") line = rng.pick([`Did you find anything? Anything at all about Tomas?`, `Every day they don't say his name feels like another door closing.`, `I keep reading the same survey lists. His name is just... gone.`]);
  return line;
}

function narrate(d: NarrateInput, fault?: string): Narration {
  const s = d.state;
  const rng = new Rng(hashString(`${s.turn}:${d.text}:${d.attempt}`));
  const out = empty();
  const loc = s.locations[s.player.locationId];
  const parts: string[] = [];
  const moved = d.notes.some((n) => n.kind === "move" && !n.rejected);
  const t = d.text.toLowerCase();

  // Who is here now: those already present plus anyone whose schedule puts them here.
  const here = Object.values(s.npcs).filter((n) => n.status === "alive" && (s.scene.presentNpcIds.includes(n.id) || npcLocation(s, n).locationId === loc.id));
  const addressed = d.interp.addressed_npcs.map((x) => findNpc(s, x)).filter((n): n is Npc => !!n);

  const lookedRecently = d.recent.slice(-2).some((r) => loc.description && r.includes(loc.description));
  if (moved || (d.mode === "observe" && !lookedRecently)) {
    parts.push(`${loc.description} ${rng.pick([`It is ${timeOfDayLabel(s.minute, s.calendar)}, ${weatherFor(s)} outside.`, `Outside it is ${weatherFor(s)}.`, `The ${timeOfDayLabel(s.minute, s.calendar)} light is thin; ${weatherFor(s)} beyond the windows.`])}`);
    if (here.length) parts.push(`${here.map((n) => n.name).join(" and ")} ${here.length > 1 ? "are" : "is"} here, ${here.map((n) => npcLocation(s, n).activity).filter(Boolean)[0] ?? "busy with their own business"}.`);
    else parts.push(rng.pick([`No one else is around.`, `The place is quiet.`, `You have the room to yourself for now.`]));
    out.scene_changed = moved;
  } else if (d.mode === "observe") {
    const details = [`Frost has crept along the lower edge of the windows.`, `Someone has left a half-finished note behind, the ink already dry.`, `A draft stirs dust along the floor.`, `Footprints in the grime show others have passed through recently.`, `Distant voices carry from somewhere down the corridor.`];
    parts.push(`You take a slower look. ${rng.pick(details)} ${here.length ? `${here.map((n) => n.name).join(" and ")} ${here.length > 1 ? "don't" : "doesn't"} seem to mind you looking.` : "No one else is here."}`);
  }
  for (const n of d.notes.filter((x) => x.rejected && /not a skill they have|does not have/.test(x.text))) {
    parts.push(rng.pick([`You reach for something that isn't there. Nothing happens.`, `You try, but you have no such ability. The moment passes.`]));
    void n;
  }
  for (const c of d.checks) {
    const ok = /success/.test(c.outcome);
    parts.push(ok ? rng.pick([`You manage it: ${c.description.toLowerCase()} goes the way you hoped.`, `It takes effort, but it works.`, `Your attempt pays off.`]) : rng.pick([`It doesn't work. ${c.description} ends in failure.`, `You try, and fail; the moment slips away from you.`, `Not this time. The attempt falls short.`]));
  }
  if (d.mode === "think") parts.push(rng.pick([`Around you, the world carries on, unaware.`, `Somewhere nearby a door closes; no one notices you lost in thought.`]));
  if (d.mode === "continue" && !parts.length) parts.push(rng.pick([`Time passes. ${loc.name} goes about its routine.`, `A few quiet minutes go by.`, `Nothing much happens for a while; the light shifts a little.`]));

  // Daily conditioning reports.
  for (const q of Object.values(s.quests).filter((x) => x.category === "daily" && x.status === "active")) {
    const nums = (re: RegExp) => Number(t.match(re)?.[1] ?? 0);
    const report: [string, number][] = [
      ["o1", nums(/(\d+)\s*push-?ups/)],
      ["o2", nums(/(\d+)\s*laps/)],
      ["o3", nums(/(\d+)\s*minutes? (?:of )?(?:aether )?meditat/)],
    ];
    for (const [oid, n] of report) {
      const o = q.objectives.find((x) => x.id === oid);
      if (n > 0 && o?.progress) out.quest_progress.push({ quest_id: q.id, objective_id: oid, status: "progress", count: o.progress.current + n });
    }
    if (out.quest_progress.length) parts.push(`Your muscles burn by the end of it, but you finish what you set out to do.`);
  }

  // Conversation.
  const talkTo = addressed.filter((n) => here.some((h) => h.id === n.id));
  if ((d.mode === "say" || d.interp.resolved_mode === "say") && talkTo.length) {
    const npc = talkTo[0];
    out.speaking_npcs.push(npc.name);
    const line = sentenceFor(npc, s, rng, t);
    const verb = npc.personality.speech.toLowerCase().includes("loud") ? "says, too loudly" : "says";
    parts.push(`${npc.name} ${rng.pick(["looks up", "pauses", "glances at you", "folds their arms"])}. "${line}" ${npc.name.split(" ")[0]} ${verb}.`);
    if (has(t, /\b(sorry|apolog|thank)/)) out.relationship_changes.push({ npc: npc.name, toward: "player", changes: [{ dimension: "trust", amount: 1 }, { dimension: "friendship", amount: 1 }], reason: has(t, /sorry|apolog/) ? "The player apologized." : "The player thanked them.", importance: 4 });
    if (has(t, /\b(idiot|shut up|useless|liar)\b/)) out.relationship_changes.push({ npc: npc.name, toward: "player", changes: [{ dimension: "resentment", amount: 3 }, { dimension: "trust", amount: -2 }], reason: "The player insulted them.", importance: 5 });
    out.relationship_changes.push({ npc: npc.name, toward: "player", changes: [{ dimension: "familiarity", amount: 1 }], reason: "Spent time talking.", importance: 2 });
    const promise = has(t, /\b(promise|i will help|i'll help|swear)\b/);
    out.memories.push({ text: `${s.player.name} spoke with ${npc.name}: "${d.text.slice(0, 140)}"`, importance: promise ? 8 : 3, participants: ["player", npc.name], witnesses: here.map((h) => h.name), tags: promise ? ["promise", npc.name.split(" ")[0].toLowerCase()] : ["conversation"], unresolved: promise });
    if (promise) out.threads_opened.push({ type: "promise", text: `${s.player.name} promised ${npc.name}: ${d.text.slice(0, 120)}`, importance: 8, involved: ["player", npc.name], location: null, due_in_hours: null });
    for (const q of Object.values(s.quests).filter((x) => x.status === "active" || x.status === "offered")) {
      const o = q.objectives.find((x) => x.status === "pending" && normalize(x.text).includes("speak with") && normalize(x.text).includes(normalize(npc.name).split(" ")[0]));
      if (o) out.quest_progress.push({ quest_id: q.id, objective_id: o.id, status: "done", count: null });
    }
  } else if (addressed.length && !talkTo.length) {
    parts.push(`${addressed[0].name} isn't here.`);
  }

  // Searching the archives reveals a clue (once).
  const search = d.checks.find((c) => /search|research/i.test(c.description));
  if (search && /success/.test(search.outcome)) {
    if (loc.id === "loc_archives" && !s.player.inventory.some((i) => i.itemId === "item_tomas_survey_page")) {
      parts.push(`Wedged behind a drawer of survey logs, you find a torn page. The handwriting is cramped and hurried, signed "T. Varn".`);
      out.items_gained.push({ name: "Torn Survey Page", description: "A page torn from a survey log, signed 'T. Varn'.", type: "quest", rarity: "uncommon", quantity: 1, source: "found in the archives" });
      out.facts_revealed.push({ text: "Tomas Varn's last survey log says 'gallery two — someone else is down here'.", truth: "true", category: "event", learned_by: ["player"], how: "witnessed", existing_fact_id: null });
      out.memories.push({ text: `${s.player.name} found a torn page from Tomas Varn's survey log in the archives: 'gallery two — someone else is down here'.`, importance: 8, participants: ["player", "Tomas Varn"], witnesses: [], tags: ["tomas", "clue", "archives"], unresolved: true });
      for (const q of Object.values(s.quests).filter((x) => x.status === "active")) {
        const o = q.objectives.find((x) => x.status === "pending" && /investigate.*archives/i.test(x.text));
        if (o) out.quest_progress.push({ quest_id: q.id, objective_id: o.id, status: "done", count: null });
      }
    } else if (rng.chance(0.3)) {
      parts.push(`Among the clutter you find a few forgotten coins.`);
      out.currency_changes.push({ amount: 3, reason: "found while searching" });
    } else parts.push(`You turn up nothing of real use, though you get a better sense of the place.`);
  }

  if (!parts.length) parts.push(rng.pick([`You do it. ${loc.name} is quiet around you.`, `You go about it without incident.`, `It's done. Outside, the day goes on (${weatherFor(s)}).`]));

  // Fault injection for validator tests.
  if (fault === "dialogue_for_player") parts.push(`You say, "I'll handle everything myself, don't worry."`);
  if (fault === "dead_speaks") {
    const dead = Object.values(s.npcs).find((n) => n.status === "dead");
    if (dead) {
      parts.push(`${dead.name} says, "You came back."`);
      out.speaking_npcs.push(dead.name);
    }
  }
  if (fault === "leak") {
    const secret = Object.values(s.facts).find((f) => f.category === "secret" && f.leakKeywords.some((k) => k.includes(" ")));
    const npc = here.find((n) => secret && !secret.knownBy[n.id]);
    if (secret && npc) {
      parts.push(`${npc.name} leans in. "Everyone knows ${secret.leakKeywords.find((k) => k.includes(" "))}."`);
      out.speaking_npcs.push(npc.name);
    }
  }

  out.narration = parts.join("\n\n");
  out.present_npcs = [...new Set([...here.map((n) => n.name)])];
  const exits = (loc.connections ?? []).map((c) => s.locations[c.to]?.name).filter(Boolean);
  const sugg = [
    here[0] ? `Talk to ${here[0].name}.` : `Look around ${loc.name}.`,
    `Search ${loc.name} carefully.`,
    exits[0] ? `Go to ${exits[rng.int(0, exits.length - 1)]}.` : `Wait a while.`,
    `Think about what to do next.`,
    `Rest for an hour.`,
  ];
  out.suggestions = [...new Set(sugg)].slice(0, s.settings.suggestionCount);
  return out;
}

// ---------------------------------------------------------------- others

interface SummaryInput {
  level: string;
  material: string;
  records: { day: number; text: string }[];
}

function summarize(d: SummaryInput): SummaryOut {
  const lines = d.records.length
    ? d.records.map((r) => r.text)
    : d.material
        .split(/\n+/)
        .filter((l) => l.startsWith("NARRATOR:") || l.startsWith("###"))
        .map((l) => l.replace(/^NARRATOR:\s*/, "").split(/(?<=[.!?])\s/)[0]);
  const text = lines.join(" ").split(/\s+/).slice(0, d.level === "scene" ? 140 : 260).join(" ");
  const days = d.records.map((r) => r.day);
  return { title: days.length ? `Day ${Math.min(...days)}${Math.max(...days) !== Math.min(...days) ? `–${Math.max(...days)}` : ""}` : `${d.level[0].toUpperCase()}${d.level.slice(1)}`, summary: text || "Quiet time passed without notable events." };
}

function catchup({ state: s, days }: { state: GameState; days: number }): CatchupOut {
  const loc = s.locations[s.player.locationId];
  const rng = new Rng(s.minute);
  const locals = Object.values(s.npcs).filter((n) => n.status === "alive" && n.importance >= 2 && npcLocation(s, n).locationId === loc.id);
  return {
    location_changes: [{ location: loc.name, change: rng.pick([`Fresh repairs patch a wall that was cracked ${days} days ago.`, `The notice board has been cleared and covered with new postings.`, `A new lamp hangs by the entrance; someone has swept the floor.`]) }],
    npc_updates: locals.slice(0, 2).map((n) => ({ npc: n.name, development: `${n.name} kept working toward: ${n.goals[0]?.text ?? "their own affairs"}.`, moved_to: null, goal_progress: 5 })),
    rumors: [rng.pick([`People say the caravans will be late this season.`, `Someone claims to have seen lights in the old ruins at night.`])],
  };
}

function ooc({ state: s, text }: { state: GameState; text: string }): OocOut {
  const active = Object.values(s.quests).filter((q) => q.status === "active");
  const loc = s.locations[s.player.locationId];
  return {
    answer: `[Demo narrator] You asked: "${text.slice(0, 200)}". You are at ${loc?.name}. Active quests: ${active.map((q) => q.title).join(", ") || "none"}. The demo narrator can recap state but cannot discuss the story in depth; connect an AI provider in Settings for real out-of-character answers.`,
  };
}

/** A small but complete scenario skeleton built from the user's own words (no invention beyond placeholders). */
function scenarioDraft({ description, fields }: { description: string; fields: Record<string, string> }) {
  const title = fields.title?.trim() || description.split(/[.!?\n]/)[0].slice(0, 60) || "Untitled Scenario";
  const id = `custom_${normalize(title).replace(/\s+/g, "_").slice(0, 30)}_${hashString(description).toString(36).slice(0, 5)}`;
  const start = fields.startLocation?.trim() || "Starting Point";
  const companion = fields.characters?.split(/[,;\n]/)[0]?.trim() || "A Stranger";
  return {
    id,
    title,
    genre: fields.genre?.trim() || "custom",
    universe: fields.universe?.trim() || title,
    premise: fields.premise?.trim() || description.slice(0, 600),
    narratorInstructions: fields.style?.trim() || "",
    customRules: fields.rules ? fields.rules.split(/\n+/).filter(Boolean) : [],
    canon: fields.powerSystem ? [{ title: "Power system", text: fields.powerSystem, locked: true }] : [],
    progression: { mode: fields.progressionMode === "off" || fields.progressionMode === "subtle" ? fields.progressionMode : "system" },
    settings: { difficulty: ["story", "balanced", "hard", "brutal"].includes(fields.difficulty) ? fields.difficulty : "balanced" },
    character: { startLocations: ["start"] },
    locations: [
      { key: "start", name: start, kind: "wilderness", description: `${start}. (Demo draft: describe this place.)`, connections: [{ to: "nearby", minutes: 10 }] },
      { key: "nearby", name: "Nearby Settlement", kind: "district", description: "A settlement a short walk away. (Demo draft: describe it.)", connections: [{ to: "start", minutes: 10 }] },
    ],
    npcs: [{ key: "companion", name: companion, importance: 2, location: "start", occupation: "", personality: { traits: ["reserved"], speech: "plain", values: [], flaws: [] }, goals: ["Pursue their own business"] }],
    facts: [],
    threads: [],
    quests: [],
    opening: { text: `${description.slice(0, 800)}\n\n(Demo draft opening: edit this text before starting.)`, presentNpcs: ["companion"], suggestions: ["Look around.", `Talk to ${companion}.`, "Head to the nearby settlement."] },
  };
}

export { findLocation };
