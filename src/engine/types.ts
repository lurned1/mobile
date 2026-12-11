/**
 * Authoritative game-state model.
 *
 * The AI never writes these structures directly. It proposes changes; the engine
 * validates them and turns them into events (see events.ts), and the reducer
 * (reducer.ts) is the only code that changes a GameState.
 */

export type Id = string;

// ---------------------------------------------------------------- calendar ---

export interface CalendarConfig {
  hoursPerDay: number; // usually 24
  daysPerMonth: number;
  monthNames: string[];
  /** Season name per month index (same length as monthNames). */
  seasonByMonth: string[];
  startYear: number;
  yearLabel: string; // e.g. "AE" or "" for modern
  weekdayNames: string[];
}

// ------------------------------------------------------------- progression ---

export interface AttributeDef {
  key: string; // short stable key, e.g. "str"
  name: string; // "Strength"
  abbr: string; // "STR"
  description: string;
}

/** Which attribute feeds which derived statistic. Scenarios may remap. */
export interface DerivedRoles {
  hp: string;
  mp: string;
  stamina: string;
  defense: string;
  speed: string;
  crit: string;
  regen: string;
  resist: string;
}

export interface ProgressionConfig {
  /** "system" = visible game-like status windows, "subtle" = numbers hidden from prose, "off" = no levels. */
  mode: "system" | "subtle" | "off";
  maxLevel: number;
  xpBase: number;
  xpExponent: number;
  xpLinear: number;
  attrPointsPerLevel: number;
  skillPointsPerLevel: number;
  milestoneEvery: number;
  milestoneAttrBonus: number;
  milestoneSkillBonus: number;
  /** Soft cap after which an attribute's contribution to derived stats diminishes. */
  attrSoftCap: number;
  attributes: AttributeDef[];
  roles: DerivedRoles;
  /** Name of the main currency, e.g. "gold", "credits", "spirit stones". */
  currencies: string[];
  systemName: string; // what the "system" calls itself, e.g. "The Ledger"
  dailyQuest: DailyQuestTemplate | null;
}

export interface DailyQuestTemplate {
  title: string;
  description: string;
  objectives: { text: string; target: number }[];
  rewardXp: number;
  rewardAttrPoints: number;
  penalty: string; // narrative penalty text
}

// ------------------------------------------------------------------ items ---

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";
export const RARITIES: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

export type ItemType = "weapon" | "armor" | "accessory" | "consumable" | "material" | "quest" | "tool" | "misc";
export type EquipSlot = "main_hand" | "off_hand" | "head" | "body" | "hands" | "feet" | "accessory_1" | "accessory_2";
export const EQUIP_SLOTS: EquipSlot[] = ["main_hand", "off_hand", "head", "body", "hands", "feet", "accessory_1", "accessory_2"];

export interface ItemEffect {
  kind: "attr" | "heal_hp" | "heal_mp" | "heal_stamina" | "defense" | "damage" | "cure" | "custom";
  key?: string; // attribute key for kind=attr, condition name for cure
  amount?: number;
  text?: string;
}

export interface ItemDef {
  id: Id;
  name: string;
  description: string;
  type: ItemType;
  rarity: Rarity;
  slot?: EquipSlot | "accessory"; // "accessory" fits either accessory slot
  stackable: boolean;
  maxDurability?: number;
  value: number; // base value in primary currency
  effects: ItemEffect[];
  /** Effects while equipped (attr bonuses, defense). */
  equipEffects: ItemEffect[];
  tags: string[];
  createdTurn: number;
}

export interface InventoryEntry {
  instanceId: Id;
  itemId: Id;
  qty: number;
  durability?: number;
  equippedSlot?: EquipSlot;
  container: "bag" | "storage";
  acquiredTurn: number;
}

// ----------------------------------------------------------------- skills ---

export type SkillType = "active" | "passive" | "hidden" | "unique";

export interface SkillDef {
  id: Id;
  name: string;
  description: string;
  type: SkillType;
  cost: { mp?: number; stamina?: number; hp?: number };
  cooldownMinutes: number;
  maxLevel: number;
  /** Attribute that the skill scales with and that checks using it add to. */
  scalingAttr?: string;
  /** Bonus added to checks per skill level. */
  checkBonusPerLevel: number;
  prerequisites: { level?: number; attrs?: Record<string, number>; skills?: Id[] };
  evolvesTo?: { skillId: Id; atLevel: number };
  /** If set, owning all of these skills at the given levels unlocks this one. */
  combo?: { skills: Id[]; minLevel: number };
  tags: string[];
  createdTurn: number;
}

export interface OwnedSkill {
  skillId: Id;
  level: number;
  proficiency: number; // 0..(needed for next level)
  uses: number;
  acquiredTurn: number;
  /** Hidden skills are owned but not shown until revealed. */
  revealed: boolean;
}

// ------------------------------------------------------------- characters ---

export interface Condition {
  id: Id;
  name: string;
  description: string;
  expiresAtMinute?: number;
  effects: ItemEffect[];
}

export interface Title {
  id: Id;
  name: string;
  description: string;
  effects: ItemEffect[];
  equipped: boolean;
  earnedTurn: number;
}

export interface PlayerCharacter {
  id: "player";
  name: string;
  age: string;
  appearance: string;
  background: string;
  personality: string;
  occupation: string;
  strengths: string[];
  weaknesses: string[];
  goals: string[];
  notes: string;

  level: number;
  xp: number; // xp into current level
  totalXp: number;
  attrs: Record<string, number>;
  unspentAttr: number;
  unspentSkill: number;
  hp: number;
  mp: number;
  stamina: number;
  conditions: Condition[];
  skills: Record<Id, OwnedSkill>;
  cooldowns: Record<Id, number>; // skillId -> ready at minute
  inventory: InventoryEntry[];
  currency: Record<string, number>;
  titles: Title[];
  classId?: string;
  className?: string;
  locationId: Id;
  alive: boolean;
}

export type NpcStatus = "alive" | "dead" | "missing" | "unknown";

export interface ScheduleEntry {
  fromHour: number;
  toHour: number;
  /** weekday indexes; empty = every day */
  days: number[];
  locationId: Id;
  activity: string;
}

export interface NpcGoal {
  id: Id;
  text: string;
  status: "active" | "achieved" | "abandoned" | "failed";
  progress: number; // 0..100
}

export interface Npc {
  id: Id;
  name: string;
  aliases: string[];
  status: NpcStatus;
  /** 1 = background, 2 = recurring, 3 = core. Drives simulation detail level. */
  importance: 1 | 2 | 3;
  species: string;
  age: string;
  gender: string;
  appearance: string;
  occupation: string;
  background: string;
  personality: { traits: string[]; speech: string; values: string[]; flaws: string[] };
  goals: NpcGoal[];
  locationId: Id;
  schedule: ScheduleEntry[];
  factionIds: Id[];
  level: number;
  notes: string[];
  introducedTurn: number;
  lastSeenMinute: number | null;
  lastSeenTurn: number | null;
  deathTurn?: number;
  /** True once the player has met them (name known to the player). */
  metPlayer: boolean;
}

// -------------------------------------------------------------- relations ---

export const REL_DIMS = [
  "trust",
  "respect",
  "friendship",
  "familiarity",
  "loyalty",
  "fear",
  "resentment",
  "rivalry",
  "suspicion",
] as const;
export type RelDim = (typeof REL_DIMS)[number];

export interface RelationshipChange {
  turn: number;
  minute: number;
  changes: Partial<Record<RelDim, number>>;
  reason: string;
}

/** Directional: how `from` regards `to`. */
export interface Relationship {
  from: Id;
  to: Id;
  dims: Record<RelDim, number>; // each -100..100 (familiarity 0..100)
  label: string; // free text such as "older brother", "classmate"
  history: RelationshipChange[]; // most recent last; capped
}

// ---------------------------------------------------------------- places ---

export interface LocationConnection {
  to: Id;
  minutes: number;
  note?: string;
}

export interface Location {
  id: Id;
  name: string;
  parentId?: Id;
  kind: "region" | "settlement" | "district" | "building" | "room" | "wilderness" | "dungeon" | "other";
  description: string;
  tags: string[];
  connections: LocationConnection[];
  discovered: boolean;
  lastVisitedMinute: number | null;
  /** Chronological log of noticeable changes to the place. */
  changes: { minute: number; turn: number; text: string }[];
  controllingFactionId?: Id;
}

export interface Faction {
  id: Id;
  name: string;
  description: string;
  ideology: string;
  leaderId?: Id;
  memberIds: Id[];
  /** Standing toward other factions, -100..100. */
  relations: Record<Id, number>;
  playerStanding: number; // reputation -100..100
  playerRank?: string;
  power: number; // 0..100
  status: "active" | "disbanded" | "destroyed";
}

// ---------------------------------------------------------------- quests ---

export type QuestCategory =
  | "main"
  | "side"
  | "daily"
  | "hidden"
  | "emergency"
  | "character"
  | "faction"
  | "personal"
  | "chain"
  | "world"
  | "repeatable";

export type QuestStatus = "offered" | "active" | "completed" | "failed" | "declined" | "abandoned";
export type Difficulty = "trivial" | "easy" | "moderate" | "hard" | "very_hard" | "legendary";
export const DIFFICULTIES: Difficulty[] = ["trivial", "easy", "moderate", "hard", "very_hard", "legendary"];

export interface QuestObjective {
  id: Id;
  text: string;
  status: "pending" | "done" | "failed";
  optional: boolean;
  progress?: { current: number; target: number };
  hidden: boolean;
}

export interface QuestReward {
  xp: number;
  currency: Record<string, number>;
  items: { itemId: Id; qty: number }[];
  attrPoints: number;
  relationship?: { npcId: Id; changes: Partial<Record<RelDim, number>> };
  other: string[];
}

export interface Quest {
  id: Id;
  title: string;
  description: string;
  category: QuestCategory;
  status: QuestStatus;
  difficulty: Difficulty;
  objectives: QuestObjective[];
  giverId?: Id;
  relatedNpcIds: Id[];
  relatedLocationIds: Id[];
  prerequisites: string[];
  deadlineMinute?: number;
  rewards: QuestReward;
  failureConsequences: string[];
  createdTurn: number;
  createdMinute: number;
  resolvedTurn?: number;
  rewardsGranted: boolean;
  tracked: boolean;
  /** Normalised title used to detect duplicates. */
  fingerprint: string;
  parentQuestId?: Id;
  threadId?: Id;
}

// ------------------------------------------------------------- knowledge ---

export type KnowHow = "witnessed" | "told" | "rumor" | "inferred" | "innate";

export interface Knower {
  how: KnowHow;
  turn: number;
  /** false = they have heard it but do not believe it. */
  believes: boolean;
}

/**
 * A single statement about the world. `truth` is objective (game-master) truth.
 * `knownBy` records who knows or believes it — NPCs only receive facts they know.
 */
export interface Fact {
  id: Id;
  text: string;
  truth: "true" | "false" | "unknown";
  category: "lore" | "secret" | "event" | "rumor" | "rule" | "character" | "place";
  canon: boolean; // locked: AI proposals cannot change it
  subjectIds: Id[];
  tags: string[];
  /** Words that, if spoken by an NPC who does not know the fact, indicate a leak. */
  leakKeywords: string[];
  knownBy: Record<Id, Knower>;
  createdTurn: number;
  /** "everyone" facts are common knowledge in the setting. */
  common: boolean;
}

// -------------------------------------------------------------- threads ---

export type ThreadType =
  | "promise"
  | "mystery"
  | "foreshadowing"
  | "meeting"
  | "favor"
  | "consequence"
  | "objective"
  | "object"
  | "plot"
  | "debt";

export interface NarrativeThread {
  id: Id;
  type: ThreadType;
  text: string;
  status: "open" | "resolved" | "abandoned" | "failed";
  importance: number; // 1..10
  involvedIds: Id[];
  locationId?: Id;
  dueMinute?: number;
  createdTurn: number;
  createdMinute: number;
  lastTouchedTurn: number;
  resolution?: string;
  questId?: Id;
}

// ----------------------------------------------------------------- world ---

export interface ScheduledEvent {
  id: Id;
  atMinute: number;
  text: string;
  locationId?: Id;
  involvedIds: Id[];
  fired: boolean;
  /** Public events are known to everyone in the region once they fire. */
  public: boolean;
  recurrenceDays?: number;
}

export interface WorldState {
  seed: number;
  climate: "temperate" | "tropical" | "arid" | "cold" | "indoor";
  /** Economy index, 100 = baseline prices. */
  priceIndex: number;
  scheduled: ScheduledEvent[];
  /** Last in-game day processed by the daily simulation. */
  lastSimDay: number;
  /** Last day a daily quest was issued. */
  lastDailyQuestDay: number;
}

// --------------------------------------------------------------- settings ---

export interface NarrativeSettings {
  responseLength: "short" | "medium" | "long";
  perspective: "second" | "third" | "first";
  tense: "present" | "past";
  tone: string;
  writingStyle: string;
  difficulty: "story" | "balanced" | "hard" | "brutal";
  detail: "sparse" | "balanced" | "rich";
  suggestions: boolean;
  suggestionCount: number;
  notifications: "all" | "important" | "minimal";
  /** If false, regenerating a turn keeps the same dice results. */
  rerollOnRegenerate: boolean;
  contentNotes: string;
}

export interface ScenarioInfo {
  id: string;
  title: string;
  genre: string;
  universe: string;
  premise: string;
  narratorInstructions: string;
  customRules: string[];
  /** Permanent world information (Layer 1). Never summarised away. */
  canon: { id: Id; title: string; text: string; locked: boolean }[];
}

// ------------------------------------------------------------------ state ---

export interface GameState {
  version: number;
  campaignId: string;
  scenario: ScenarioInfo;
  calendar: CalendarConfig;
  progression: ProgressionConfig;
  settings: NarrativeSettings;
  minute: number; // world clock: minutes since day 1, 00:00
  turn: number; // number of committed story turns along this timeline
  player: PlayerCharacter;
  npcs: Record<Id, Npc>;
  relationships: Record<string, Relationship>; // key `${from}>${to}`
  locations: Record<Id, Location>;
  factions: Record<Id, Faction>;
  items: Record<Id, ItemDef>;
  skills: Record<Id, SkillDef>;
  quests: Record<Id, Quest>;
  facts: Record<Id, Fact>;
  threads: Record<Id, NarrativeThread>;
  world: WorldState;
  counters: Record<string, number>;
  /** Characters currently in the scene with the player. */
  scene: { presentNpcIds: Id[]; sceneStartTurn: number; sceneStartMinute: number };
  flags: Record<string, string | number | boolean>;
}

export const STATE_VERSION = 1;
