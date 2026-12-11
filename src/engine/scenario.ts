/**
 * Scenario files (JSON) and character creation → initial GameState.
 * Scenario entities use readable ids derived from their keys ("npc_elias");
 * entities created during play get numbered ids ("npc_0007").
 */
import { z } from "zod";
import { derivedStats } from "./formulas";
import { createFact, dailyTick, defineItem, equipItem, giveItem, grantSkill, normalize, openThread, proposeQuest } from "./ops";
import { emptyRelationship, relKey } from "./reducer";
import { hashString } from "./rng";
import { Tx } from "./tx";
import {
  REL_DIMS,
  STATE_VERSION,
  type AttributeDef,
  type CalendarConfig,
  type DerivedRoles,
  type Faction,
  type GameState,
  type Location,
  type NarrativeSettings,
  type Npc,
  type ProgressionConfig,
  type SkillDef,
} from "./types";

// ---------------------------------------------------------------- defaults ---

export const DEFAULT_ATTRIBUTES: AttributeDef[] = [
  { key: "str", name: "Strength", abbr: "STR", description: "Physical power, lifting, striking, forcing." },
  { key: "agi", name: "Agility", abbr: "AGI", description: "Speed, reflexes, balance, stealth, precision." },
  { key: "vit", name: "Vitality", abbr: "VIT", description: "Health, endurance, resistance to poison and fatigue." },
  { key: "int", name: "Intelligence", abbr: "INT", description: "Reasoning, knowledge, magic or technical power." },
  { key: "per", name: "Perception", abbr: "PER", description: "Awareness, intuition, reading people, and the willpower to resist fear or mental pressure." },
  { key: "cha", name: "Charisma", abbr: "CHA", description: "Persuasion, presence, deception, leadership." },
];

export const DEFAULT_ROLES: DerivedRoles = {
  hp: "vit",
  mp: "int",
  stamina: "vit",
  defense: "vit",
  speed: "agi",
  crit: "agi",
  regen: "vit",
  resist: "per",
};

export const DEFAULT_PROGRESSION: ProgressionConfig = {
  mode: "system",
  maxLevel: 100,
  xpBase: 50,
  xpExponent: 1.6,
  xpLinear: 50,
  attrPointsPerLevel: 3,
  skillPointsPerLevel: 1,
  milestoneEvery: 10,
  milestoneAttrBonus: 5,
  milestoneSkillBonus: 2,
  attrSoftCap: 60,
  attributes: DEFAULT_ATTRIBUTES,
  roles: DEFAULT_ROLES,
  currencies: ["gold"],
  systemName: "System",
  dailyQuest: null,
};

export const DEFAULT_CALENDAR: CalendarConfig = {
  hoursPerDay: 24,
  daysPerMonth: 30,
  monthNames: ["Firstmonth", "Secondmonth", "Thirdmonth", "Fourthmonth", "Fifthmonth", "Sixthmonth", "Seventhmonth", "Eighthmonth", "Ninthmonth", "Tenthmonth", "Eleventhmonth", "Twelfthmonth"],
  seasonByMonth: ["Winter", "Winter", "Spring", "Spring", "Spring", "Summer", "Summer", "Summer", "Autumn", "Autumn", "Autumn", "Winter"],
  startYear: 1,
  yearLabel: "",
  weekdayNames: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
};

export const DEFAULT_SETTINGS: NarrativeSettings = {
  responseLength: "medium",
  perspective: "second",
  tense: "present",
  tone: "grounded and immersive",
  writingStyle: "clear, concrete prose; restrained; specific sensory detail; no purple prose",
  difficulty: "balanced",
  detail: "balanced",
  suggestions: true,
  suggestionCount: 4,
  notifications: "all",
  rerollOnRegenerate: false,
  contentNotes: "",
};

// ----------------------------------------------------------------- schema ---

const effectSchema = z.object({
  kind: z.enum(["attr", "heal_hp", "heal_mp", "heal_stamina", "defense", "damage", "cure", "custom"]),
  key: z.string().optional(),
  amount: z.number().optional(),
  text: z.string().optional(),
});

const relDims = z.record(z.string(), z.number()).default({});

export const ScenarioFileSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  genre: z.string().default("fantasy"),
  universe: z.string().default(""),
  premise: z.string().default(""),
  narratorInstructions: z.string().default(""),
  customRules: z.array(z.string()).default([]),
  canon: z.array(z.object({ title: z.string(), text: z.string(), locked: z.boolean().default(true) })).default([]),
  calendar: DEFAULT_CALENDAR_SCHEMA(),
  start: z.object({ day: z.number().int().min(1).default(1), hour: z.number().min(0).max(23).default(8), minute: z.number().int().min(0).max(59).default(0) }).default({ day: 1, hour: 8, minute: 0 }),
  climate: z.enum(["temperate", "tropical", "arid", "cold", "indoor"]).default("temperate"),
  progression: z
    .object({
      mode: z.enum(["system", "subtle", "off"]).optional(),
      maxLevel: z.number().optional(),
      attributes: z.array(z.object({ key: z.string(), name: z.string(), abbr: z.string(), description: z.string().default("") })).optional(),
      roles: z.record(z.string(), z.string()).optional(),
      currencies: z.array(z.string()).optional(),
      systemName: z.string().optional(),
      attrPointsPerLevel: z.number().optional(),
      xpBase: z.number().optional(),
      xpExponent: z.number().optional(),
      dailyQuest: z
        .object({
          title: z.string(),
          description: z.string(),
          objectives: z.array(z.object({ text: z.string(), target: z.number().int().min(1) })),
          rewardXp: z.number(),
          rewardAttrPoints: z.number().default(0),
          penalty: z.string().default(""),
        })
        .nullable()
        .optional(),
    })
    .default({}),
  settings: z.record(z.string(), z.unknown()).default({}),
  character: z
    .object({
      pointPool: z.number().int().min(0).default(10),
      baseAttr: z.number().int().min(1).default(10),
      maxStartAttr: z.number().int().default(18),
      startLocations: z.array(z.string()).default([]),
      startingItems: z.array(z.object({ item: z.string(), qty: z.number().int().default(1), equip: z.boolean().default(false) })).default([]),
      startingSkills: z.array(z.string()).default([]),
      startingCurrency: z.record(z.string(), z.number()).default({}),
      suggestedOccupations: z.array(z.string()).default([]),
      backgroundHint: z.string().default(""),
      /** Replaces a character-creation dropdown's choices (keys from src/shared/characterOptions.ts). */
      options: z.record(z.string(), z.array(z.string().min(1).max(200)).min(1).max(60)).default({}),
    })
    .default({ pointPool: 10, baseAttr: 10, maxStartAttr: 18, startLocations: [], startingItems: [], startingSkills: [], startingCurrency: {}, suggestedOccupations: [], backgroundHint: "", options: {} }),
  locations: z
    .array(
      z.object({
        key: z.string(),
        name: z.string(),
        kind: z.string().default("other"),
        description: z.string().default(""),
        parent: z.string().optional(),
        tags: z.array(z.string()).default([]),
        connections: z.array(z.object({ to: z.string(), minutes: z.number().min(1) })).default([]),
        discovered: z.boolean().default(true),
        faction: z.string().optional(),
      }),
    )
    .min(1),
  factions: z
    .array(
      z.object({
        key: z.string(),
        name: z.string(),
        description: z.string().default(""),
        ideology: z.string().default(""),
        leader: z.string().optional(),
        relations: z.record(z.string(), z.number()).default({}),
        playerStanding: z.number().default(0),
        power: z.number().default(50),
      }),
    )
    .default([]),
  npcs: z
    .array(
      z.object({
        key: z.string(),
        name: z.string(),
        aliases: z.array(z.string()).default([]),
        status: z.enum(["alive", "dead", "missing", "unknown"]).default("alive"),
        importance: z.number().int().min(1).max(3).default(2),
        species: z.string().default("human"),
        age: z.string().default(""),
        gender: z.string().default(""),
        appearance: z.string().default(""),
        occupation: z.string().default(""),
        background: z.string().default(""),
        traits: z.array(z.string()).default([]),
        speech: z.string().default(""),
        values: z.array(z.string()).default([]),
        flaws: z.array(z.string()).default([]),
        goals: z.array(z.string()).default([]),
        location: z.string(),
        schedule: z
          .array(z.object({ fromHour: z.number(), toHour: z.number(), days: z.array(z.number()).default([]), location: z.string(), activity: z.string().default("") }))
          .default([]),
        factions: z.array(z.string()).default([]),
        level: z.number().int().default(1),
        metPlayer: z.boolean().default(false),
        relationships: z.array(z.object({ to: z.string(), dims: relDims, label: z.string().default(""), reason: z.string().default("Shared history before the story began") })).default([]),
      }),
    )
    .default([]),
  items: z
    .array(
      z.object({
        key: z.string(),
        name: z.string(),
        description: z.string().default(""),
        type: z.string().default("misc"),
        rarity: z.string().default("common"),
        slot: z.string().optional(),
        stackable: z.boolean().optional(),
        maxDurability: z.number().optional(),
        value: z.number().default(10),
        effects: z.array(effectSchema).default([]),
        equipEffects: z.array(effectSchema).default([]),
        tags: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  skills: z
    .array(
      z.object({
        key: z.string(),
        name: z.string(),
        description: z.string().default(""),
        type: z.enum(["active", "passive", "hidden", "unique"]).default("active"),
        cost: z.object({ mp: z.number().optional(), stamina: z.number().optional(), hp: z.number().optional() }).default({}),
        cooldownMinutes: z.number().default(0),
        maxLevel: z.number().int().default(10),
        scalingAttr: z.string().optional(),
        checkBonusPerLevel: z.number().default(1.5),
        prerequisites: z.object({ level: z.number().optional(), attrs: z.record(z.string(), z.number()).optional(), skills: z.array(z.string()).optional() }).default({}),
        evolvesTo: z.object({ skill: z.string(), atLevel: z.number() }).optional(),
        combo: z.object({ skills: z.array(z.string()), minLevel: z.number() }).optional(),
        tags: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  facts: z
    .array(
      z.object({
        text: z.string(),
        truth: z.enum(["true", "false", "unknown"]).default("true"),
        category: z.string().default("lore"),
        knownBy: z.array(z.object({ entity: z.string(), how: z.string().default("witnessed"), believes: z.boolean().default(true) })).default([]),
        leakKeywords: z.array(z.string()).default([]),
        tags: z.array(z.string()).default([]),
        subjects: z.array(z.string()).default([]),
        common: z.boolean().default(false),
        canon: z.boolean().default(false),
      }),
    )
    .default([]),
  threads: z
    .array(z.object({ type: z.string(), text: z.string(), importance: z.number().default(5), involved: z.array(z.string()).default([]), location: z.string().optional(), dueInHours: z.number().optional() }))
    .default([]),
  quests: z
    .array(
      z.object({
        title: z.string(),
        description: z.string().default(""),
        category: z.string().default("side"),
        difficulty: z.string().default("moderate"),
        objectives: z.array(z.union([z.string(), z.object({ text: z.string(), target: z.number().optional(), optional: z.boolean().optional(), hidden: z.boolean().optional() })])).default([]),
        giver: z.string().optional(),
        relatedNpcs: z.array(z.string()).default([]),
        relatedLocations: z.array(z.string()).default([]),
        timeLimitDays: z.number().optional(),
        accepted: z.boolean().default(false),
        otherRewards: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  scheduled: z
    .array(z.object({ text: z.string(), day: z.number().int().min(1), hour: z.number().default(9), location: z.string().optional(), involved: z.array(z.string()).default([]), public: z.boolean().default(true), recurrenceDays: z.number().optional() }))
    .default([]),
  opening: z.object({ text: z.string().default(""), presentNpcs: z.array(z.string()).default([]), suggestions: z.array(z.string()).default([]) }).default({ text: "", presentNpcs: [], suggestions: [] }),
});

function DEFAULT_CALENDAR_SCHEMA() {
  return z
    .object({
      hoursPerDay: z.number().int().min(1).optional(),
      daysPerMonth: z.number().int().min(1).optional(),
      monthNames: z.array(z.string()).min(1).optional(),
      seasonByMonth: z.array(z.string()).optional(),
      startYear: z.number().int().optional(),
      yearLabel: z.string().optional(),
      weekdayNames: z.array(z.string()).min(1).optional(),
    })
    .default({});
}

export type ScenarioFile = z.infer<typeof ScenarioFileSchema>;

export const CharacterInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  age: z.union([z.string(), z.number()]).transform(String).pipe(z.string().max(40)).default(""),
  appearance: z.string().max(1000).default(""),
  background: z.string().max(3000).default(""),
  personality: z.string().max(1500).default(""),
  occupation: z.string().max(120).default(""),
  strengths: z.array(z.string().max(120)).max(8).default([]),
  weaknesses: z.array(z.string().max(120)).max(8).default([]),
  goals: z.array(z.string().max(200)).max(8).default([]),
  notes: z.string().max(3000).default(""),
  attrs: z.record(z.string(), z.number().int()).default({}),
  startLocation: z.string().nullish().transform((v) => v ?? undefined),
});
export type CharacterInput = z.infer<typeof CharacterInputSchema>;

// -------------------------------------------------------------- building ---

export const npcIdFor = (key: string) => `npc_${slug(key)}`;
export const locIdFor = (key: string) => `loc_${slug(key)}`;
export const facIdFor = (key: string) => `fac_${slug(key)}`;
export const itemIdFor = (key: string) => `item_${slug(key)}`;
export const skillIdFor = (key: string) => `skill_${slug(key)}`;

function slug(s: string) {
  return normalize(s).replace(/\s+/g, "_").slice(0, 40) || "x";
}

export function validateCharacterAttrs(sc: ScenarioFile, input: CharacterInput, attributes: AttributeDef[]): Record<string, number> {
  const c = sc.character;
  const attrs: Record<string, number> = {};
  let spent = 0;
  for (const a of attributes) {
    const v = Math.round(input.attrs[a.key] ?? c.baseAttr);
    const clamped = Math.max(Math.max(1, c.baseAttr - 3), Math.min(c.maxStartAttr, v));
    attrs[a.key] = clamped;
    spent += clamped - c.baseAttr;
  }
  if (spent > c.pointPool) throw new Error(`Too many attribute points: spent ${spent}, pool is ${c.pointPool}.`);
  return attrs;
}

export function buildInitialState(scRaw: unknown, charRaw: unknown, campaignId: string): { state: GameState; opening: ScenarioFile["opening"]; events: Tx["events"]; notifications: Tx["notifications"] } {
  const sc = ScenarioFileSchema.parse(scRaw);
  const input = CharacterInputSchema.parse(charRaw);
  const calendar: CalendarConfig = { ...DEFAULT_CALENDAR, ...stripUndefined(sc.calendar) };
  const attributes = sc.progression.attributes?.length ? sc.progression.attributes : DEFAULT_ATTRIBUTES;
  const keys = attributes.map((a) => a.key);
  const roles = { ...DEFAULT_ROLES } as DerivedRoles;
  for (const [k, v] of Object.entries(sc.progression.roles ?? {})) if (k in roles && keys.includes(v)) (roles as unknown as Record<string, string>)[k] = v;
  for (const k of Object.keys(roles) as (keyof DerivedRoles)[]) if (!keys.includes(roles[k])) roles[k] = keys[0];
  const progression: ProgressionConfig = {
    ...DEFAULT_PROGRESSION,
    ...stripUndefined({
      mode: sc.progression.mode,
      maxLevel: sc.progression.maxLevel,
      currencies: sc.progression.currencies,
      systemName: sc.progression.systemName,
      attrPointsPerLevel: sc.progression.attrPointsPerLevel,
      xpBase: sc.progression.xpBase,
      xpExponent: sc.progression.xpExponent,
    }),
    attributes,
    roles,
    dailyQuest: sc.progression.dailyQuest ?? null,
  };
  const settings: NarrativeSettings = { ...DEFAULT_SETTINGS, ...(sc.settings as Partial<NarrativeSettings>) };
  const attrs = validateCharacterAttrs(sc, input, attributes);

  const locations: Record<string, Location> = {};
  for (const l of sc.locations) {
    locations[locIdFor(l.key)] = {
      id: locIdFor(l.key),
      name: l.name,
      parentId: l.parent ? locIdFor(l.parent) : undefined,
      kind: (["region", "settlement", "district", "building", "room", "wilderness", "dungeon", "other"].includes(l.kind) ? l.kind : "other") as Location["kind"],
      description: l.description,
      tags: l.tags,
      connections: [],
      discovered: l.discovered,
      lastVisitedMinute: null,
      changes: [],
      controllingFactionId: l.faction ? facIdFor(l.faction) : undefined,
    };
  }
  for (const l of sc.locations) {
    for (const c of l.connections) {
      const a = locations[locIdFor(l.key)];
      const b = locations[locIdFor(c.to)];
      if (!b) throw new Error(`Location "${l.key}" connects to unknown location "${c.to}"`);
      if (!a.connections.some((x) => x.to === b.id)) a.connections.push({ to: b.id, minutes: c.minutes });
      if (!b.connections.some((x) => x.to === a.id)) b.connections.push({ to: a.id, minutes: c.minutes });
    }
  }
  const startKey = input.startLocation && sc.locations.some((l) => l.key === input.startLocation) ? input.startLocation : sc.character.startLocations[0] ?? sc.locations[0].key;
  const startMinute = (sc.start.day - 1) * calendar.hoursPerDay * 60 + sc.start.hour * 60 + sc.start.minute;

  const factions: Record<string, Faction> = {};
  for (const f of sc.factions) {
    factions[facIdFor(f.key)] = {
      id: facIdFor(f.key),
      name: f.name,
      description: f.description,
      ideology: f.ideology,
      leaderId: f.leader ? npcIdFor(f.leader) : undefined,
      memberIds: [],
      relations: Object.fromEntries(Object.entries(f.relations).map(([k, v]) => [facIdFor(k), v])),
      playerStanding: f.playerStanding,
      power: f.power,
      status: "active",
    };
  }

  const npcs: Record<string, Npc> = {};
  for (const n of sc.npcs) {
    const loc = locIdFor(n.location);
    if (!locations[loc]) throw new Error(`NPC "${n.key}" is at unknown location "${n.location}"`);
    npcs[npcIdFor(n.key)] = {
      id: npcIdFor(n.key),
      name: n.name,
      aliases: n.aliases,
      status: n.status,
      importance: n.importance as 1 | 2 | 3,
      species: n.species,
      age: n.age,
      gender: n.gender,
      appearance: n.appearance,
      occupation: n.occupation,
      background: n.background,
      personality: { traits: n.traits, speech: n.speech, values: n.values, flaws: n.flaws },
      goals: n.goals.map((g, i) => ({ id: `g${i + 1}`, text: g, status: "active", progress: 0 })),
      locationId: loc,
      schedule: n.schedule.map((e) => ({ fromHour: e.fromHour, toHour: e.toHour, days: e.days, locationId: locIdFor(e.location), activity: e.activity })),
      factionIds: n.factions.map(facIdFor).filter((f) => factions[f]),
      level: n.level,
      notes: [],
      introducedTurn: 0,
      lastSeenMinute: null,
      lastSeenTurn: null,
      metPlayer: n.metPlayer,
    };
    for (const f of n.factions) factions[facIdFor(f)]?.memberIds.push(npcIdFor(n.key));
  }

  const relationships: GameState["relationships"] = {};
  for (const n of sc.npcs) {
    for (const r of n.relationships) {
      const from = npcIdFor(n.key);
      const to = r.to === "player" ? "player" : npcIdFor(r.to);
      if (to !== "player" && !npcs[to]) throw new Error(`NPC "${n.key}" has a relationship with unknown "${r.to}"`);
      const rel = emptyRelationship(from, to);
      for (const d of REL_DIMS) if (typeof r.dims[d] === "number") rel.dims[d] = Math.max(d === "familiarity" ? 0 : -100, Math.min(100, r.dims[d]));
      rel.label = r.label;
      rel.history.push({ turn: 0, minute: startMinute, changes: { ...rel.dims }, reason: r.reason });
      relationships[relKey(from, to)] = rel;
    }
  }

  const skills: Record<string, SkillDef> = {};
  for (const sk of sc.skills) {
    skills[skillIdFor(sk.key)] = {
      id: skillIdFor(sk.key),
      name: sk.name,
      description: sk.description,
      type: sk.type,
      cost: sk.cost,
      cooldownMinutes: sk.cooldownMinutes,
      maxLevel: sk.maxLevel,
      scalingAttr: sk.scalingAttr,
      checkBonusPerLevel: sk.checkBonusPerLevel,
      prerequisites: { level: sk.prerequisites.level, attrs: sk.prerequisites.attrs, skills: sk.prerequisites.skills?.map(skillIdFor) },
      evolvesTo: sk.evolvesTo ? { skillId: skillIdFor(sk.evolvesTo.skill), atLevel: sk.evolvesTo.atLevel } : undefined,
      combo: sk.combo ? { skills: sk.combo.skills.map(skillIdFor), minLevel: sk.combo.minLevel } : undefined,
      tags: sk.tags,
      createdTurn: 0,
    };
  }

  const seed = hashString(`${campaignId}:${sc.id}`);
  const state: GameState = {
    version: STATE_VERSION,
    campaignId,
    scenario: {
      id: sc.id,
      title: sc.title,
      genre: sc.genre,
      universe: sc.universe,
      premise: sc.premise,
      narratorInstructions: sc.narratorInstructions,
      customRules: sc.customRules,
      canon: sc.canon.map((c, i) => ({ id: `canon_${i + 1}`, title: c.title, text: c.text, locked: c.locked })),
    },
    calendar,
    progression,
    settings,
    minute: startMinute,
    turn: 0,
    player: {
      id: "player",
      name: input.name,
      age: input.age,
      appearance: input.appearance,
      background: input.background,
      personality: input.personality,
      occupation: input.occupation,
      strengths: input.strengths,
      weaknesses: input.weaknesses,
      goals: input.goals,
      notes: input.notes,
      level: 1,
      xp: 0,
      totalXp: 0,
      attrs,
      unspentAttr: 0,
      unspentSkill: 0,
      hp: 1,
      mp: 1,
      stamina: 1,
      conditions: [],
      skills: {},
      cooldowns: {},
      inventory: [],
      currency: Object.fromEntries(progression.currencies.map((c) => [c, sc.character.startingCurrency[c] ?? 0])),
      titles: [],
      locationId: locIdFor(startKey),
      alive: true,
    },
    npcs,
    relationships,
    locations,
    factions,
    items: {},
    skills,
    quests: {},
    facts: {},
    threads: {},
    world: { seed, climate: sc.climate, priceIndex: 100, scheduled: [], lastSimDay: sc.start.day - 1, lastDailyQuestDay: 0 },
    counters: {},
    scene: { presentNpcIds: [], sceneStartTurn: 0, sceneStartMinute: startMinute },
    flags: {},
  };
  const d = derivedStats(state);
  state.player.hp = d.maxHp;
  state.player.mp = d.maxMp;
  state.player.stamina = d.maxStamina;
  state.locations[state.player.locationId].lastVisitedMinute = startMinute;

  // Everything else goes through the normal engine operations, so the same validation applies.
  const tx = new Tx(state);
  for (const it of sc.items) {
    const def = defineItem(tx, { ...it }, "scenario");
    // keep readable ids for scenario items
    if (def && def.id !== itemIdFor(it.key)) {
      const s = tx.state;
      delete s.items[def.id];
      s.items[itemIdFor(it.key)] = { ...def, id: itemIdFor(it.key) };
    }
  }
  for (const f of sc.facts) {
    createFact(
      tx,
      {
        text: f.text,
        truth: f.truth,
        category: f.category,
        tags: f.tags,
        leakKeywords: f.leakKeywords,
        subjects: f.subjects.map((x) => (x === "player" ? "player" : npcs[npcIdFor(x)]?.name ?? state.locations[locIdFor(x)]?.name ?? x)),
        knownBy: f.knownBy.map((k) => ({ entity: k.entity === "player" ? "player" : npcIdFor(k.entity), how: k.how, believes: k.believes })),
        common: f.common,
      },
      { canon: f.canon },
    );
  }
  for (const t of sc.threads) {
    openThread(tx, { ...t, involved: t.involved.map((k) => (k === "player" ? "player" : npcIdFor(k))), location: t.location ? locIdFor(t.location) : undefined });
  }
  for (const q of sc.quests) {
    const quest = proposeQuest(
      tx,
      {
        ...q,
        giver: q.giver ? npcIdFor(q.giver) : undefined,
        relatedNpcs: q.relatedNpcs.map(npcIdFor),
        relatedLocations: q.relatedLocations.map(locIdFor),
      },
      "scenario",
    );
    if (quest && q.accepted && quest.status === "offered") tx.emit({ type: "quest.status", id: quest.id, status: "active" });
  }
  for (const ev of sc.scheduled) {
    tx.emit({
      type: "scheduled.create",
      event: {
        id: tx.nextId("sched"),
        atMinute: (ev.day - 1) * calendar.hoursPerDay * 60 + ev.hour * 60,
        text: ev.text,
        locationId: ev.location ? locIdFor(ev.location) : undefined,
        involvedIds: ev.involved.map(npcIdFor),
        fired: false,
        public: ev.public,
        recurrenceDays: ev.recurrenceDays,
      },
    });
  }
  for (const it of sc.character.startingItems) {
    const id = tx.state.items[itemIdFor(it.item)] ? itemIdFor(it.item) : undefined;
    if (!id) throw new Error(`Starting item "${it.item}" is not defined in items`);
    giveItem(tx, id, it.qty, "starting equipment");
    if (it.equip) equipItem(tx, id);
  }
  for (const sk of sc.character.startingSkills) grantSkill(tx, skillIdFor(sk), { reason: "starting skill", ignorePrereq: true });
  dailyTick(tx, sc.start.day);
  return { state: tx.state, opening: sc.opening, events: tx.events, notifications: tx.notifications };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
