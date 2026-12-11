/**
 * Every number in the game is computed here, never by the AI.
 * The formulas are documented (with tables) in docs/GAME_DESIGN.md; `npm run tables`
 * regenerates the progression table from this file.
 */
import type { Difficulty, GameState, ItemEffect, PlayerCharacter, ProgressionConfig } from "./types";

// ------------------------------------------------------------ experience ---

/** XP needed to go from `level` to `level + 1`. */
export function xpToNext(level: number, p: ProgressionConfig): number {
  return Math.round(p.xpBase * Math.pow(level, p.xpExponent) + p.xpLinear * level);
}

export function totalXpForLevel(level: number, p: ProgressionConfig): number {
  let t = 0;
  for (let l = 1; l < level; l++) t += xpToNext(l, p);
  return t;
}

export function isMilestone(level: number, p: ProgressionConfig): boolean {
  return p.milestoneEvery > 0 && level % p.milestoneEvery === 0;
}

export function pointsForLevel(level: number, p: ProgressionConfig): { attr: number; skill: number } {
  const m = isMilestone(level, p);
  return {
    attr: p.attrPointsPerLevel + (m ? p.milestoneAttrBonus : 0),
    skill: p.skillPointsPerLevel + (m ? p.milestoneSkillBonus : 0),
  };
}

/** Fraction of a level that an accomplishment of this difficulty is worth. */
const ACTION_XP_FRACTION: Record<Difficulty, number> = {
  trivial: 0,
  easy: 0.02,
  moderate: 0.05,
  hard: 0.12,
  very_hard: 0.25,
  legendary: 0.5,
};

const QUEST_XP_FRACTION: Record<Difficulty, number> = {
  trivial: 0.05,
  easy: 0.15,
  moderate: 0.35,
  hard: 0.7,
  very_hard: 1.2,
  legendary: 2.5,
};

export const DIFFICULTY_SETTING_XP: Record<string, number> = { story: 1.25, balanced: 1, hard: 0.9, brutal: 0.8 };

/**
 * Level-difference factor: beating something far below your level is worth little
 * (diminishing returns), something above you is worth more, capped at 2x.
 */
export function levelDifferenceFactor(playerLevel: number, challengeLevel: number): number {
  const f = 1 + 0.15 * (challengeLevel - playerLevel);
  return Math.min(2, Math.max(0.1, f));
}

export function actionXp(
  difficulty: Difficulty,
  playerLevel: number,
  challengeLevel: number | undefined,
  p: ProgressionConfig,
  setting: string,
): number {
  const base = xpToNext(playerLevel, p) * ACTION_XP_FRACTION[difficulty];
  const lvl = challengeLevel ? levelDifferenceFactor(playerLevel, challengeLevel) : 1;
  return Math.round(base * lvl * (DIFFICULTY_SETTING_XP[setting] ?? 1));
}

export function questXp(difficulty: Difficulty, playerLevel: number, p: ProgressionConfig, setting: string): number {
  return Math.round(xpToNext(playerLevel, p) * QUEST_XP_FRACTION[difficulty] * (DIFFICULTY_SETTING_XP[setting] ?? 1));
}

const QUEST_CURRENCY_MULT: Record<Difficulty, number> = {
  trivial: 0.2,
  easy: 0.6,
  moderate: 1,
  hard: 2,
  very_hard: 4,
  legendary: 10,
};

export function questCurrency(difficulty: Difficulty, playerLevel: number): number {
  return Math.round((20 * Math.pow(playerLevel, 1.3) + 30) * QUEST_CURRENCY_MULT[difficulty]);
}

// ----------------------------------------------------------- attributes ---

/** Soft cap: points above the cap count half (diminishing returns). */
export function effectiveAttr(value: number, p: ProgressionConfig): number {
  if (value <= p.attrSoftCap) return value;
  return p.attrSoftCap + (value - p.attrSoftCap) * 0.5;
}

/** Attribute including equipment, titles and condition modifiers. */
export function totalAttr(state: GameState, key: string): number {
  const pc = state.player;
  let v = pc.attrs[key] ?? 0;
  for (const e of activeEffects(state)) if (e.kind === "attr" && e.key === key) v += e.amount ?? 0;
  return Math.max(0, v);
}

export function activeEffects(state: GameState): ItemEffect[] {
  const out: ItemEffect[] = [];
  const pc = state.player;
  for (const inv of pc.inventory) {
    if (!inv.equippedSlot) continue;
    if (inv.durability !== undefined && inv.durability <= 0) continue; // broken gear gives nothing
    const def = state.items[inv.itemId];
    if (def) out.push(...def.equipEffects);
  }
  for (const t of pc.titles) if (t.equipped) out.push(...t.effects);
  for (const c of pc.conditions) out.push(...c.effects);
  return out;
}

export interface DerivedStats {
  maxHp: number;
  maxMp: number;
  maxStamina: number;
  defense: number;
  speed: number;
  critChance: number; // 0..1
  regenPerHour: number; // fraction of max per in-game hour
  resistance: number; // 0..1 reduction of harmful effects
}

export function derivedStats(state: GameState): DerivedStats {
  const p = state.progression;
  const r = p.roles;
  const lvl = state.player.level;
  const e = (k: string) => effectiveAttr(totalAttr(state, k), p);
  let defBonus = 0;
  for (const ef of activeEffects(state)) if (ef.kind === "defense") defBonus += ef.amount ?? 0;
  return {
    maxHp: Math.round(50 + 10 * e(r.hp) + 5 * lvl),
    maxMp: Math.round(20 + 8 * e(r.mp) + 2 * lvl),
    maxStamina: Math.round(50 + 5 * e(r.stamina) + 2 * lvl),
    defense: Math.round(2 * e(r.defense) + defBonus),
    speed: Math.round((10 + 0.5 * e(r.speed)) * 10) / 10,
    critChance: round3(0.05 + 0.45 * (1 - Math.exp(-e(r.crit) / 120))),
    regenPerHour: round3(0.02 + 0.0005 * e(r.regen)),
    resistance: round3(0.6 * (1 - Math.exp(-e(r.resist) / 150))),
  };
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}

// --------------------------------------------------------------- checks ---

/** Base target numbers, on the scale of an untrained adult attribute (10). */
export const DIFFICULTY_TARGET: Record<Difficulty, number> = {
  trivial: 0,
  easy: 6,
  moderate: 10,
  hard: 15,
  very_hard: 22,
  legendary: 33,
};

/**
 * Challenge scaling: a "moderate" task set by a level-N challenge is a coin flip
 * for a character whose main attribute is typical for level N.
 */
export function challengeScale(challengeLevel: number, p: ProgressionConfig): number {
  // a focused build puts about half of each level's points into its main attribute, however many attributes exist
  const perLevel = p.attrPointsPerLevel * 0.5;
  return (10 + perLevel * Math.max(0, challengeLevel - 1)) / 10;
}

const SETTING_SHIFT: Record<string, number> = { story: 0.12, balanced: 0, hard: -0.06, brutal: -0.12 };

export function successChance(
  effective: number,
  difficulty: Difficulty,
  challengeLevel: number,
  p: ProgressionConfig,
  setting: string,
  modifier = 0,
): number {
  if (difficulty === "trivial") return 1;
  const target = DIFFICULTY_TARGET[difficulty] * challengeScale(challengeLevel, p);
  const eff = Math.max(0.5, effective);
  let chance = 1 / (1 + Math.pow(target / eff, 4));
  chance += (SETTING_SHIFT[setting] ?? 0) + modifier;
  return Math.min(0.97, Math.max(0.03, chance));
}

export type CheckOutcome = "critical_success" | "success" | "partial_success" | "failure" | "critical_failure";

export function outcomeFromRoll(roll: number, chance: number, critChance: number): CheckOutcome {
  if (chance >= 1) return "success";
  if (roll < chance) {
    if (roll < chance * Math.min(0.5, critChance)) return "critical_success";
    if (chance - roll < 0.08) return "partial_success";
    return "success";
  }
  if (roll > 1 - (1 - chance) * 0.12) return "critical_failure";
  return "failure";
}

export function isSuccess(o: CheckOutcome): boolean {
  return o === "success" || o === "critical_success" || o === "partial_success";
}

// ---------------------------------------------------------------- damage ---

const SEVERITY_FRACTION = { scratch: 0.04, light: 0.1, moderate: 0.22, severe: 0.4, critical: 0.65 } as const;
export type Severity = keyof typeof SEVERITY_FRACTION;

/** Damage as a share of max HP, reduced by defense and resistance. */
export function damageFor(state: GameState, severity: Severity, challengeLevel: number): number {
  const d = derivedStats(state);
  const raw = d.maxHp * SEVERITY_FRACTION[severity] * levelDifferenceFactor(state.player.level, challengeLevel);
  const mitigated = raw * (1 - Math.min(0.6, d.defense / (d.defense + 100))) * (1 - d.resistance * 0.5);
  return Math.max(1, Math.round(mitigated));
}

// ---------------------------------------------------------------- skills ---

export function proficiencyToNext(level: number): number {
  return 100 * level;
}

export const PROFICIENCY_GAIN: Record<Difficulty, number> = {
  trivial: 2,
  easy: 6,
  moderate: 12,
  hard: 20,
  very_hard: 30,
  legendary: 45,
};

export function itemValueCap(level: number): number {
  return Math.round(50 * Math.pow(level, 1.6) + 100);
}

/** Highest rarity the AI may hand out unprompted at this player level. */
export function maxRarityIndex(level: number): number {
  if (level < 5) return 1; // uncommon
  if (level < 15) return 2; // rare
  if (level < 35) return 3; // epic
  if (level < 70) return 4; // legendary
  return 5;
}

export function clampPlayerVitals(pc: PlayerCharacter, d: DerivedStats) {
  pc.hp = Math.min(d.maxHp, Math.max(0, Math.round(pc.hp)));
  pc.mp = Math.min(d.maxMp, Math.max(0, Math.round(pc.mp)));
  pc.stamina = Math.min(d.maxStamina, Math.max(0, Math.round(pc.stamina)));
}
