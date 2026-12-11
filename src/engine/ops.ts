/**
 * Engine operations. Each one validates its input against the authoritative state
 * and emits events into a Tx. When something is invalid, the operation does not
 * throw: it records a "rejected" note (so the narrator is told it did not happen)
 * and returns a falsy value.
 */
import { dayOf, formatDuration, hourOf, npcLocation } from "./clock";
import {
  actionXp,
  clampPlayerVitals,
  damageFor,
  derivedStats,
  isSuccess,
  itemValueCap,
  maxRarityIndex,
  outcomeFromRoll,
  pointsForLevel,
  PROFICIENCY_GAIN,
  proficiencyToNext,
  questCurrency,
  questXp,
  successChance,
  totalAttr,
  xpToNext,
  type CheckOutcome,
  type Severity,
} from "./formulas";
import { emptyRelationship, relKey } from "./reducer";
import { Rng } from "./rng";
import type { Tx } from "./tx";
import {
  DIFFICULTIES,
  EQUIP_SLOTS,
  RARITIES,
  REL_DIMS,
  type Condition,
  type Difficulty,
  type EquipSlot,
  type Fact,
  type GameState,
  type Id,
  type ItemDef,
  type ItemEffect,
  type ItemType,
  type KnowHow,
  type Location,
  type Npc,
  type Quest,
  type QuestCategory,
  type Rarity,
  type RelDim,
  type SkillDef,
  type SkillType,
  type ThreadType,
} from "./types";

// ---------------------------------------------------------------- helpers ---

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\b(the|a|an|of)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenSet(s: string): Set<string> {
  return new Set(normalize(s).split(" ").filter((w) => w.length > 2));
}

export function jaccard(a: string, b: string): number {
  const A = tokenSet(a);
  const B = tokenSet(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function asDifficulty(d: string | undefined, fallback: Difficulty = "moderate"): Difficulty {
  const n = (d ?? "").toLowerCase().replace(/[\s-]/g, "_");
  return (DIFFICULTIES as string[]).includes(n) ? (n as Difficulty) : fallback;
}

export function findNpc(state: GameState, ref: string | undefined | null): Npc | undefined {
  if (!ref) return undefined;
  if (state.npcs[ref]) return state.npcs[ref];
  const n = normalize(ref);
  if (!n) return undefined;
  const all = Object.values(state.npcs);
  return (
    all.find((x) => normalize(x.name) === n) ??
    all.find((x) => x.aliases.some((a) => normalize(a) === n)) ??
    all.find((x) => normalize(x.name).split(" ")[0] === n && n.length > 2)
  );
}

export function findLocation(state: GameState, ref: string | undefined | null): Location | undefined {
  if (!ref) return undefined;
  if (state.locations[ref]) return state.locations[ref];
  const n = normalize(ref);
  if (!n) return undefined;
  const all = Object.values(state.locations);
  return all.find((l) => normalize(l.name) === n) ?? all.find((l) => normalize(l.name).includes(n) && n.length > 3);
}

export function findItemDef(state: GameState, ref: string): ItemDef | undefined {
  if (state.items[ref]) return state.items[ref];
  const n = normalize(ref);
  return Object.values(state.items).find((i) => normalize(i.name) === n);
}

export function findInventory(state: GameState, ref: string) {
  const inv = state.player.inventory;
  const byInstance = inv.find((i) => i.instanceId === ref);
  if (byInstance) return byInstance;
  const def = findItemDef(state, ref);
  if (def) return inv.find((i) => i.itemId === def.id && i.container === "bag") ?? inv.find((i) => i.itemId === def.id);
  const n = normalize(ref);
  return inv.find((i) => normalize(state.items[i.itemId]?.name ?? "").includes(n) && n.length > 2);
}

export function findSkill(state: GameState, ref: string): SkillDef | undefined {
  if (state.skills[ref]) return state.skills[ref];
  const n = normalize(ref);
  return Object.values(state.skills).find((s) => normalize(s.name) === n);
}

export function entityExists(state: GameState, id: Id): boolean {
  return id === "player" || !!state.npcs[id];
}

export function entityName(state: GameState, id: Id): string {
  if (id === "player") return state.player.name;
  return state.npcs[id]?.name ?? state.factions[id]?.name ?? state.locations[id]?.name ?? id;
}

function clampInt(n: unknown, min: number, max: number, fallback: number): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : fallback;
  return Math.max(min, Math.min(max, v));
}

function signed(n: number) {
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

// ----------------------------------------------------------- progression ---

export function grantXp(tx: Tx, amount: number, reason: string) {
  const s = tx.state;
  const p = s.progression;
  if (p.mode === "off" || amount <= 0) return;
  tx.emit({ type: "player.xp", amount, reason });
  tx.notify({ kind: "stat", title: `+${amount} EXP`, lines: [reason], importance: 1 });
  let leveled = false;
  while (s.player.level < p.maxLevel && s.player.xp >= xpToNext(s.player.level, p)) {
    const next = s.player.level + 1;
    const pts = pointsForLevel(next, p);
    tx.emit({ type: "player.levelUp", level: next, xpCost: xpToNext(s.player.level, p), attrPoints: pts.attr, skillPoints: pts.skill });
    tx.notify({
      kind: "level",
      title: "LEVEL UP",
      lines: [`Level ${next}`, `+${pts.attr} attribute points`, ...(pts.skill ? [`+${pts.skill} skill points`] : [])],
      importance: 3,
      data: { level: next },
    });
    leveled = true;
  }
  if (leveled) {
    // Reaching a new level restores the body, as in most "system" stories.
    const d = derivedStats(s);
    tx.emit({ type: "player.patch", patch: { hp: d.maxHp, mp: d.maxMp, stamina: d.maxStamina } });
    tx.note("info", `The player reached level ${s.player.level}. Their vitals were restored.`);
    checkSkillUnlocks(tx);
  }
}

export function allocateAttribute(tx: Tx, key: string, points: number): boolean {
  const s = tx.state;
  const attr = s.progression.attributes.find((a) => a.key === key || a.abbr.toLowerCase() === key.toLowerCase() || a.name.toLowerCase() === key.toLowerCase());
  if (!attr) return reject(tx, `There is no attribute called "${key}".`);
  const n = clampInt(points, 1, 999, 1);
  if (s.player.unspentAttr < n) return reject(tx, `Not enough unspent attribute points (have ${s.player.unspentAttr}).`);
  tx.emit({ type: "player.attr", key: attr.key, delta: n, fromPoints: true });
  tx.notify({ kind: "stat", title: `${attr.abbr} ${signed(n)}`, lines: [`${attr.name}: ${s.player.attrs[attr.key]}`], importance: 2 });
  checkSkillUnlocks(tx);
  return true;
}

function reject(tx: Tx, text: string): false {
  tx.note("rejected", text, true);
  return false;
}

// ----------------------------------------------------------------- checks ---

export interface CheckRequest {
  description: string;
  attribute: string;
  difficulty: Difficulty;
  challengeLevel?: number;
  skillId?: Id;
  modifier?: number; // e.g. +0.1 for a clever approach, -0.1 for disadvantage
}

export interface CheckResult {
  description: string;
  attribute: string;
  attributeValue: number;
  skill?: string;
  difficulty: Difficulty;
  chance: number;
  roll: number;
  outcome: CheckOutcome;
  xp: number;
}

export function resolveCheck(tx: Tx, rng: Rng, req: CheckRequest): CheckResult {
  const s = tx.state;
  const p = s.progression;
  const attr = p.attributes.find((a) => a.key === req.attribute || a.abbr.toLowerCase() === req.attribute.toLowerCase() || a.name.toLowerCase() === req.attribute.toLowerCase()) ?? p.attributes[0];
  let effective = totalAttr(s, attr.key);
  let skillName: string | undefined;
  if (req.skillId && s.player.skills[req.skillId]) {
    const def = s.skills[req.skillId];
    const owned = s.player.skills[req.skillId];
    effective += owned.level * def.checkBonusPerLevel;
    skillName = def.name;
  }
  // Conditions such as exhaustion lower everything a little.
  if (s.player.stamina <= 0) effective *= 0.75;
  if (s.player.hp <= derivedStats(s).maxHp * 0.25) effective *= 0.85;
  const challengeLevel = clampInt(req.challengeLevel, 1, 999, 1);
  const chance = successChance(effective, req.difficulty, challengeLevel, p, s.settings.difficulty, req.modifier ?? 0);
  const roll = rng.next();
  const outcome = outcomeFromRoll(roll, chance, derivedStats(s).critChance);
  let xp = 0;
  if (isSuccess(outcome)) {
    xp = actionXp(req.difficulty, s.player.level, req.challengeLevel, p, s.settings.difficulty);
    if (outcome === "critical_success") xp = Math.round(xp * 1.5);
  } else if (req.difficulty !== "trivial") {
    // Failure still teaches a little.
    xp = Math.round(actionXp(req.difficulty, s.player.level, req.challengeLevel, p, s.settings.difficulty) * 0.2);
  }
  const result: CheckResult = {
    description: req.description,
    attribute: attr.abbr,
    attributeValue: Math.round(effective * 10) / 10,
    skill: skillName,
    difficulty: req.difficulty,
    chance: Math.round(chance * 100) / 100,
    roll: Math.round(roll * 1000) / 1000,
    outcome,
    xp,
  };
  tx.note(
    "check",
    `${req.description}: ${attr.abbr}${skillName ? " + " + skillName : ""} vs ${req.difficulty.replace("_", " ")}` +
      `${req.challengeLevel ? ` (challenge level ${challengeLevel})` : ""} — ${Math.round(chance * 100)}% chance — ${outcome.replace("_", " ").toUpperCase()}`,
  );
  tx.notify({
    kind: "check",
    title: outcome.replace("_", " ").toUpperCase(),
    lines: [`${req.description}`, `${attr.abbr}${skillName ? " + " + skillName : ""} · ${Math.round(chance * 100)}%`],
    importance: 1,
    data: { ...result },
  });
  if (xp > 0) grantXp(tx, xp, req.description);
  if (req.skillId && s.player.skills[req.skillId]) trainSkill(tx, req.skillId, req.difficulty);
  return result;
}

// ----------------------------------------------------------------- damage ---

export function applyDamage(tx: Tx, severity: Severity, challengeLevel: number, source: string): number {
  const s = tx.state;
  const amount = damageFor(s, severity, clampInt(challengeLevel, 1, 999, s.player.level));
  const hp = Math.max(0, s.player.hp - amount);
  tx.emit({ type: "player.patch", patch: { hp } });
  tx.notify({ kind: "stat", title: `HP −${amount}`, lines: [source], importance: 2 });
  tx.note("combat", `The player takes ${amount} damage (${severity}) from ${source}. HP is now ${hp}/${derivedStats(s).maxHp}.`);
  if (hp === 0 && !s.player.conditions.some((c) => c.name === "Incapacitated")) {
    addCondition(tx, "Incapacitated", "Collapsed and unable to act until treated or rested.", 6 * 60, []);
    tx.note("combat", "The player is incapacitated (HP 0). They are not dead; they cannot act until helped or rested.");
  }
  return amount;
}

export function restoreVitals(tx: Tx, hp = 0, mp = 0, stamina = 0, reason = "") {
  const s = tx.state;
  const d = derivedStats(s);
  const pc = { ...s.player };
  pc.hp += hp;
  pc.mp += mp;
  pc.stamina += stamina;
  clampPlayerVitals(pc as never, d);
  tx.emit({ type: "player.patch", patch: { hp: pc.hp, mp: pc.mp, stamina: pc.stamina } });
  if (reason) tx.note("info", reason);
}

export function spendStamina(tx: Tx, amount: number) {
  const s = tx.state;
  if (amount <= 0) return;
  tx.emit({ type: "player.patch", patch: { stamina: Math.max(0, s.player.stamina - Math.round(amount)) } });
}

// ------------------------------------------------------------- conditions ---

export function addCondition(tx: Tx, name: string, description: string, durationMinutes: number | undefined, effects: ItemEffect[]) {
  const s = tx.state;
  const existing = s.player.conditions.find((c) => normalize(c.name) === normalize(name));
  const c: Condition = {
    id: existing?.id ?? tx.nextId("cond"),
    name: name.slice(0, 60),
    description: description.slice(0, 300),
    expiresAtMinute: durationMinutes ? s.minute + durationMinutes : undefined,
    effects: sanitizeEffects(effects, s.player.level, true),
  };
  tx.emit({ type: "condition.add", condition: c });
  tx.notify({ kind: "condition", title: `CONDITION: ${c.name}`, lines: [c.description], importance: 2 });
}

export function removeCondition(tx: Tx, ref: string) {
  const c = tx.state.player.conditions.find((x) => x.id === ref || normalize(x.name) === normalize(ref));
  if (!c) return false;
  tx.emit({ type: "condition.remove", conditionId: c.id });
  tx.notify({ kind: "condition", title: `CONDITION REMOVED: ${c.name}`, lines: [], importance: 1 });
  return true;
}

function sanitizeEffects(effects: ItemEffect[] | undefined, level: number, allowNegative = false): ItemEffect[] {
  const maxAttr = Math.max(2, Math.round(2 + level * 0.4));
  const out: ItemEffect[] = [];
  for (const e of effects ?? []) {
    if (!e || typeof e !== "object") continue;
    const amount = typeof e.amount === "number" && Number.isFinite(e.amount) ? Math.round(e.amount) : undefined;
    switch (e.kind) {
      case "attr":
        if (!e.key || amount === undefined) break;
        out.push({ kind: "attr", key: e.key, amount: Math.max(allowNegative ? -maxAttr : 0, Math.min(maxAttr, amount)) });
        break;
      case "defense":
        out.push({ kind: "defense", amount: Math.max(allowNegative ? -20 : 0, Math.min(5 + level * 2, amount ?? 0)) });
        break;
      case "heal_hp":
      case "heal_mp":
      case "heal_stamina":
        out.push({ kind: e.kind, amount: Math.max(1, Math.min(50 + level * 30, amount ?? 20)) });
        break;
      case "damage":
        out.push({ kind: "damage", amount: Math.max(1, Math.min(10 + level * 6, amount ?? 5)) });
        break;
      case "cure":
        if (e.key) out.push({ kind: "cure", key: e.key });
        break;
      default:
        if (e.text) out.push({ kind: "custom", text: String(e.text).slice(0, 200) });
    }
  }
  return out.slice(0, 6);
}

// ------------------------------------------------------------------ items ---

export interface ItemProposal {
  name: string;
  description?: string;
  type?: string;
  rarity?: string;
  slot?: string;
  stackable?: boolean;
  maxDurability?: number;
  value?: number;
  effects?: ItemEffect[];
  equipEffects?: ItemEffect[];
  tags?: string[];
}

const ITEM_TYPES: ItemType[] = ["weapon", "armor", "accessory", "consumable", "material", "quest", "tool", "misc"];

/**
 * Registers an item type. AI-sourced items are capped by the player's level so the
 * narrator cannot hand out a world-breaking artifact in a random chest.
 */
export function defineItem(tx: Tx, p: ItemProposal, source: "ai" | "scenario" | "user" | "reward"): ItemDef | undefined {
  const s = tx.state;
  if (!p?.name?.trim()) {
    reject(tx, "An item without a name was proposed.");
    return undefined;
  }
  const existing = findItemDef(s, p.name);
  if (existing) return existing;
  const type = (ITEM_TYPES as string[]).includes(p.type ?? "") ? (p.type as ItemType) : "misc";
  let rarityIdx = Math.max(0, RARITIES.indexOf((p.rarity ?? "common") as Rarity));
  const cap = source === "ai" ? maxRarityIndex(s.player.level) : source === "reward" ? Math.min(5, maxRarityIndex(s.player.level) + 1) : 5;
  if (rarityIdx > cap) {
    tx.note("rejected", `"${p.name}" was proposed as ${RARITIES[rarityIdx]}, above what the world allows at level ${s.player.level}; it was registered as ${RARITIES[cap]}.`, true);
    rarityIdx = cap;
  }
  let slot: ItemDef["slot"] | undefined;
  if (p.slot === "accessory" || (EQUIP_SLOTS as string[]).includes(p.slot ?? "")) slot = p.slot as ItemDef["slot"];
  else if (type === "weapon") slot = "main_hand";
  else if (type === "accessory") slot = "accessory";
  else if (type === "armor") slot = "body";
  const levelForCaps = source === "scenario" || source === "user" ? Math.max(s.player.level, 10) : s.player.level;
  const def: ItemDef = {
    id: tx.nextId("item"),
    name: p.name.trim().slice(0, 80),
    description: (p.description ?? "").slice(0, 600),
    type,
    rarity: RARITIES[rarityIdx],
    slot,
    stackable: p.stackable ?? ["consumable", "material"].includes(type),
    maxDurability: slot ? clampInt(p.maxDurability, 10, 1000, 100) : undefined,
    value: clampInt(p.value, 0, source === "ai" ? itemValueCap(s.player.level) : 10_000_000, 10),
    effects: sanitizeEffects(p.effects, levelForCaps),
    equipEffects: slot ? sanitizeEffects(p.equipEffects, levelForCaps) : [],
    tags: (p.tags ?? []).slice(0, 8).map(String),
    createdTurn: s.turn,
  };
  tx.emit({ type: "item.define", item: def });
  return def;
}

export function giveItem(tx: Tx, itemId: Id, qty: number, reason: string): boolean {
  const s = tx.state;
  const def = s.items[itemId];
  if (!def) return reject(tx, `Unknown item ${itemId}.`);
  const n = clampInt(qty, 1, 9999, 1);
  if (!def.stackable && n > 20) return reject(tx, `Too many ${def.name} at once.`);
  const count = def.stackable ? 1 : n;
  for (let i = 0; i < count; i++) {
    tx.emit({
      type: "inventory.add",
      entry: {
        instanceId: tx.nextId("inv"),
        itemId,
        qty: def.stackable ? n : 1,
        durability: def.maxDurability,
        container: "bag",
        acquiredTurn: s.turn,
      },
    });
  }
  tx.notify({ kind: "item_gain", title: "ITEM ACQUIRED", lines: [`${def.name}${n > 1 ? ` ×${n}` : ""}`, def.rarity.toUpperCase(), reason].filter(Boolean), importance: def.rarity === "common" ? 1 : 2, data: { itemId, rarity: def.rarity } });
  tx.note("item", `The player gained ${def.name}${n > 1 ? ` ×${n}` : ""}${reason ? ` (${reason})` : ""}.`);
  return true;
}

export function takeItem(tx: Tx, ref: string, qty: number, reason: string): boolean {
  const s = tx.state;
  const inv = findInventory(s, ref);
  if (!inv) return reject(tx, `The player does not have "${ref}".`);
  const n = clampInt(qty, 1, 9999, 1);
  if (inv.qty < n) return reject(tx, `The player only has ${inv.qty} of ${s.items[inv.itemId]?.name}.`);
  tx.emit({ type: "inventory.remove", instanceId: inv.instanceId, qty: n, reason });
  const name = s.items[inv.itemId]?.name ?? ref;
  tx.notify({ kind: "item_loss", title: "ITEM REMOVED", lines: [`${name}${n > 1 ? ` ×${n}` : ""}`, reason].filter(Boolean), importance: 1 });
  tx.note("item", `The player lost ${name}${n > 1 ? ` ×${n}` : ""}${reason ? ` (${reason})` : ""}.`);
  return true;
}

export function equipItem(tx: Tx, ref: string, slotHint?: string): boolean {
  const s = tx.state;
  const inv = findInventory(s, ref);
  if (!inv) return reject(tx, `The player does not have "${ref}".`);
  const def = s.items[inv.itemId];
  if (!def.slot) return reject(tx, `${def.name} cannot be equipped.`);
  if (inv.container !== "bag") return reject(tx, `${def.name} is in storage.`);
  let slot: EquipSlot;
  if (def.slot === "accessory") {
    const want = slotHint === "accessory_2" ? "accessory_2" : undefined;
    const taken1 = s.player.inventory.some((i) => i.equippedSlot === "accessory_1");
    slot = want ?? (taken1 ? "accessory_2" : "accessory_1");
  } else slot = def.slot;
  tx.emit({ type: "inventory.equip", instanceId: inv.instanceId, slot });
  tx.notify({ kind: "item_gain", title: "EQUIPPED", lines: [`${def.name} → ${slot.replace("_", " ")}`], importance: 1 });
  return true;
}

export function unequipItem(tx: Tx, ref: string): boolean {
  const inv = findInventory(tx.state, ref);
  if (!inv || !inv.equippedSlot) return reject(tx, `"${ref}" is not equipped.`);
  tx.emit({ type: "inventory.equip", instanceId: inv.instanceId, slot: null });
  return true;
}

export function useItem(tx: Tx, ref: string): boolean {
  const s = tx.state;
  const inv = findInventory(s, ref);
  if (!inv) return reject(tx, `The player does not have "${ref}".`);
  const def = s.items[inv.itemId];
  if (def.type !== "consumable") return reject(tx, `${def.name} is not something that can be used up.`);
  let hp = 0,
    mp = 0,
    st = 0;
  const lines: string[] = [];
  for (const e of def.effects) {
    if (e.kind === "heal_hp") hp += e.amount ?? 0;
    if (e.kind === "heal_mp") mp += e.amount ?? 0;
    if (e.kind === "heal_stamina") st += e.amount ?? 0;
    if (e.kind === "cure" && e.key && removeCondition(tx, e.key)) lines.push(`Cured ${e.key}`);
    if (e.kind === "attr" && e.key && e.amount) {
      tx.emit({ type: "player.attr", key: e.key, delta: e.amount, fromPoints: false });
      lines.push(`${e.key.toUpperCase()} ${signed(e.amount)}`);
    }
  }
  if (hp || mp || st) restoreVitals(tx, hp, mp, st);
  if (hp) lines.push(`HP +${hp}`);
  if (mp) lines.push(`MP +${mp}`);
  if (st) lines.push(`Stamina +${st}`);
  tx.emit({ type: "inventory.remove", instanceId: inv.instanceId, qty: 1, reason: "used" });
  tx.notify({ kind: "item_loss", title: `USED: ${def.name}`, lines, importance: 2 });
  tx.note("item", `The player used ${def.name}. ${lines.join(", ")}`);
  return true;
}

export function wearEquipment(tx: Tx, amount: number) {
  const s = tx.state;
  for (const inv of s.player.inventory) {
    if (!inv.equippedSlot || inv.durability === undefined) continue;
    const def = s.items[inv.itemId];
    if (def.type !== "weapon" && def.type !== "armor") continue;
    const v = Math.max(0, inv.durability - amount);
    tx.emit({ type: "inventory.durability", instanceId: inv.instanceId, value: v });
    if (v === 0 && inv.durability > 0) tx.notify({ kind: "warning", title: "EQUIPMENT BROKEN", lines: [def.name], importance: 2 });
  }
}

export function changeCurrency(tx: Tx, currency: string | undefined, delta: number, reason: string): boolean {
  const s = tx.state;
  const cur = currency && s.progression.currencies.includes(currency) ? currency : s.progression.currencies[0];
  const d = Math.round(delta);
  if (!d) return false;
  const have = s.player.currency[cur] ?? 0;
  if (have + d < 0) return reject(tx, `Not enough ${cur}: the player has ${have}, needs ${-d}.`);
  if (d > 0 && reason !== "quest reward" && d > questCurrency("very_hard", s.player.level) * 3)
    return reject(tx, `A windfall of ${d} ${cur} is implausibly large for this moment.`);
  tx.emit({ type: "currency.change", currency: cur, delta: d, reason });
  tx.notify({ kind: "currency", title: `${signed(d)} ${cur}`, lines: [reason], importance: 1 });
  tx.note("item", `The player's ${cur} changed by ${d} (${reason}). Now ${have + d}.`);
  return true;
}

// ----------------------------------------------------------------- skills ---

export interface SkillProposal {
  name: string;
  description?: string;
  type?: string;
  costMp?: number;
  costStamina?: number;
  cooldownMinutes?: number;
  scalingAttr?: string;
  tags?: string[];
}

export function defineSkill(tx: Tx, p: SkillProposal, source: "ai" | "scenario" | "user"): SkillDef | undefined {
  const s = tx.state;
  if (!p?.name?.trim()) return undefined;
  const existing = findSkill(s, p.name);
  if (existing) return existing;
  const types: SkillType[] = ["active", "passive", "hidden", "unique"];
  const type = types.includes(p.type as SkillType) ? (p.type as SkillType) : "active";
  const attrKeys = s.progression.attributes.map((a) => a.key);
  const def: SkillDef = {
    id: tx.nextId("skill"),
    name: p.name.trim().slice(0, 60),
    description: (p.description ?? "").slice(0, 500),
    type,
    cost: type === "passive" ? {} : { mp: clampInt(p.costMp, 0, 500, 5), stamina: clampInt(p.costStamina, 0, 500, 0) },
    cooldownMinutes: clampInt(p.cooldownMinutes, 0, 10080, type === "passive" ? 0 : 1),
    maxLevel: 10,
    scalingAttr: attrKeys.includes(p.scalingAttr ?? "") ? p.scalingAttr : undefined,
    checkBonusPerLevel: source === "ai" ? 1 : 1.5,
    prerequisites: {},
    tags: (p.tags ?? []).slice(0, 8).map(String),
    createdTurn: s.turn,
  };
  tx.emit({ type: "skill.define", skill: def });
  return def;
}

export function grantSkill(tx: Tx, skillId: Id, opts: { reason: string; ignorePrereq?: boolean; revealed?: boolean }): boolean {
  const s = tx.state;
  const def = s.skills[skillId];
  if (!def) return reject(tx, `Unknown skill ${skillId}.`);
  if (s.player.skills[skillId]) return false;
  if (!opts.ignorePrereq) {
    const pr = def.prerequisites;
    if (pr.level && s.player.level < pr.level) return reject(tx, `${def.name} requires level ${pr.level}.`);
    for (const [k, v] of Object.entries(pr.attrs ?? {})) if ((s.player.attrs[k] ?? 0) < v) return reject(tx, `${def.name} requires ${k.toUpperCase()} ${v}.`);
    for (const sk of pr.skills ?? []) if (!s.player.skills[sk]) return reject(tx, `${def.name} requires ${s.skills[sk]?.name ?? sk}.`);
  }
  const revealed = opts.revealed ?? def.type !== "hidden";
  tx.emit({ type: "skill.grant", skillId, revealed });
  tx.notify({
    kind: "skill_new",
    title: def.type === "hidden" ? "HIDDEN SKILL ACQUIRED" : "SKILL ACQUIRED",
    lines: [def.name, def.type.toUpperCase(), def.description].filter(Boolean),
    importance: 3,
    hidden: !revealed,
  });
  tx.note("skill", `The player acquired the skill ${def.name} (${opts.reason}).`);
  return true;
}

export function trainSkill(tx: Tx, skillId: Id, difficulty: Difficulty) {
  const s = tx.state;
  const owned = s.player.skills[skillId];
  const def = s.skills[skillId];
  if (!owned || !def) return;
  let level = owned.level;
  let prof = owned.proficiency + PROFICIENCY_GAIN[difficulty];
  let leveled = false;
  while (level < def.maxLevel && prof >= proficiencyToNext(level)) {
    prof -= proficiencyToNext(level);
    level++;
    leveled = true;
  }
  if (level >= def.maxLevel) prof = Math.min(prof, proficiencyToNext(level));
  tx.emit({ type: "skill.progress", skillId, level, proficiency: prof, uses: owned.uses + 1 });
  if (leveled) {
    tx.notify({ kind: "skill_level", title: "SKILL LEVEL UP", lines: [`${def.name} → Lv. ${level}`], importance: 2, hidden: !owned.revealed });
    if (def.evolvesTo && level >= def.evolvesTo.atLevel && s.skills[def.evolvesTo.skillId]) {
      const to = s.skills[def.evolvesTo.skillId];
      tx.emit({ type: "skill.evolve", fromId: skillId, toId: to.id });
      tx.notify({ kind: "skill_evolve", title: "SKILL EVOLVED", lines: [`${def.name} → ${to.name}`, to.description], importance: 3 });
      tx.note("skill", `${def.name} evolved into ${to.name}.`);
    }
  }
  checkSkillUnlocks(tx);
}

export interface SkillUse {
  ok: boolean;
  reason?: string;
}

export function useSkill(tx: Tx, skillId: Id, difficulty: Difficulty, train = true): SkillUse {
  const s = tx.state;
  const def = s.skills[skillId];
  const owned = s.player.skills[skillId];
  if (!def || !owned) {
    const r = `The player does not have the skill "${def?.name ?? skillId}". It cannot be used.`;
    reject(tx, r);
    return { ok: false, reason: r };
  }
  if (def.type === "passive") {
    if (train) trainSkill(tx, skillId, difficulty);
    return { ok: true };
  }
  const ready = s.player.cooldowns[skillId] ?? 0;
  if (ready > s.minute) {
    const r = `${def.name} is on cooldown for another ${formatDuration(ready - s.minute)}.`;
    reject(tx, r);
    return { ok: false, reason: r };
  }
  const mp = def.cost.mp ?? 0;
  const st = def.cost.stamina ?? 0;
  const hp = def.cost.hp ?? 0;
  if (s.player.mp < mp) return fail(`Not enough MP for ${def.name} (needs ${mp}, has ${s.player.mp}).`);
  if (s.player.stamina < st) return fail(`Not enough stamina for ${def.name}.`);
  if (s.player.hp <= hp) return fail(`Using ${def.name} would cost more health than the player has.`);
  tx.emit({ type: "player.patch", patch: { mp: s.player.mp - mp, stamina: s.player.stamina - st, hp: s.player.hp - hp } });
  if (def.cooldownMinutes) tx.emit({ type: "skill.cooldown", skillId, readyAt: s.minute + def.cooldownMinutes });
  tx.note("skill", `The player used ${def.name}${mp ? ` (−${mp} MP)` : ""}${st ? ` (−${st} stamina)` : ""}.`);
  if (train) trainSkill(tx, skillId, difficulty);
  return { ok: true };

  function fail(r: string): SkillUse {
    reject(tx, r);
    return { ok: false, reason: r };
  }
}

/** Combination and conditional skills unlock automatically when their conditions are met. */
export function checkSkillUnlocks(tx: Tx) {
  const s = tx.state;
  for (const def of Object.values(s.skills)) {
    if (s.player.skills[def.id]) continue;
    if (def.combo) {
      const ok = def.combo.skills.every((id) => (s.player.skills[id]?.level ?? 0) >= def.combo!.minLevel);
      if (ok) grantSkill(tx, def.id, { reason: "skill combination", ignorePrereq: true, revealed: true });
      continue;
    }
    const pr = def.prerequisites;
    const auto = def.tags.includes("auto_unlock");
    if (!auto) continue;
    const meets =
      (!pr.level || s.player.level >= pr.level) &&
      Object.entries(pr.attrs ?? {}).every(([k, v]) => (s.player.attrs[k] ?? 0) >= v) &&
      (pr.skills ?? []).every((id) => !!s.player.skills[id]);
    if (meets) grantSkill(tx, def.id, { reason: "conditions met", revealed: def.type !== "hidden" });
  }
}

// ---------------------------------------------------------- relationships ---

export function relationshipCap(importance: number): number {
  return importance >= 8 ? 15 : importance >= 5 ? 8 : 4;
}

export function adjustRelationship(
  tx: Tx,
  from: Id,
  to: Id,
  changes: Partial<Record<RelDim, number>>,
  reason: string,
  importance = 5,
  label?: string,
): boolean {
  const s = tx.state;
  if (from === "player") return reject(tx, "The player's own feelings are never decided by the narrator.");
  if (!entityExists(s, from) || !entityExists(s, to)) return reject(tx, `Relationship between unknown characters (${from} → ${to}).`);
  if (from === to) return false;
  if (s.npcs[from]?.status === "dead") return reject(tx, `${s.npcs[from].name} is dead and cannot change their opinion.`);
  const cap = relationshipCap(importance);
  const clean: Partial<Record<RelDim, number>> = {};
  for (const d of REL_DIMS) {
    const v = changes[d];
    if (typeof v !== "number" || !Number.isFinite(v) || Math.round(v) === 0) continue;
    clean[d] = Math.max(-cap, Math.min(cap, Math.round(v)));
  }
  if (!Object.keys(clean).length && !label) return false;
  if (!reason?.trim()) return reject(tx, "Relationship changes need a reason.");
  tx.emit({ type: "relationship.change", from, to, changes: clean, reason: reason.slice(0, 240), label });
  if (to === "player" && Object.keys(clean).length) {
    const name = entityName(s, from);
    tx.notify({
      kind: "relationship",
      title: "RELATIONSHIP UPDATED",
      lines: [`${name} · ${Object.entries(clean).map(([k, v]) => `${cap1(k)} ${signed(v!)}`).join(" · ")}`, reason],
      importance: Math.max(...Object.values(clean).map((v) => Math.abs(v!))) >= 5 ? 2 : 1,
      data: { npcId: from, changes: clean },
    });
  }
  return true;
}

function cap1(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function getRelationship(state: GameState, from: Id, to: Id) {
  return state.relationships[relKey(from, to)] ?? emptyRelationship(from, to);
}

// ------------------------------------------------------------------- npcs ---

export interface NpcProposal {
  name: string;
  aliases?: string[];
  species?: string;
  age?: string;
  gender?: string;
  appearance?: string;
  occupation?: string;
  background?: string;
  traits?: string[];
  speech?: string;
  values?: string[];
  flaws?: string[];
  goals?: string[];
  locationId?: string;
  importance?: number;
  level?: number;
  factionIds?: string[];
  relationshipToPlayer?: string;
}

export function createNpc(tx: Tx, p: NpcProposal, opts: { present?: boolean; met?: boolean } = {}): Npc | undefined {
  const s = tx.state;
  const name = p?.name?.trim();
  if (!name) {
    reject(tx, "A character without a name was proposed.");
    return undefined;
  }
  const existing = findNpc(s, name);
  if (existing) {
    if (existing.status === "dead") {
      reject(tx, `${existing.name} is dead. A dead character cannot be reintroduced as new.`);
      return undefined;
    }
    return existing; // already known: never duplicate a character
  }
  const loc = findLocation(s, p.locationId)?.id ?? s.player.locationId;
  const npc: Npc = {
    id: tx.nextId("npc"),
    name: name.slice(0, 60),
    aliases: (p.aliases ?? []).map(String).slice(0, 5),
    status: "alive",
    importance: ([1, 2, 3].includes(p.importance as number) ? p.importance : 1) as 1 | 2 | 3,
    species: p.species ?? "human",
    age: p.age ?? "",
    gender: p.gender ?? "",
    appearance: (p.appearance ?? "").slice(0, 400),
    occupation: (p.occupation ?? "").slice(0, 120),
    background: (p.background ?? "").slice(0, 800),
    personality: {
      traits: (p.traits ?? []).slice(0, 6).map(String),
      speech: (p.speech ?? "").slice(0, 200),
      values: (p.values ?? []).slice(0, 5).map(String),
      flaws: (p.flaws ?? []).slice(0, 4).map(String),
    },
    goals: (p.goals ?? []).slice(0, 4).map((g, i) => ({ id: `g${i + 1}`, text: String(g).slice(0, 200), status: "active", progress: 0 })),
    locationId: loc,
    schedule: [],
    factionIds: (p.factionIds ?? []).filter((f) => s.factions[f]),
    level: clampInt(p.level, 1, 999, Math.max(1, s.player.level)),
    notes: [],
    introducedTurn: s.turn,
    lastSeenMinute: opts.present ? s.minute : null,
    lastSeenTurn: opts.present ? s.turn : null,
    metPlayer: !!opts.met,
  };
  tx.emit({ type: "npc.create", npc });
  if (opts.met) adjustRelationship(tx, npc.id, "player", { familiarity: 2 }, "First meeting", 3, p.relationshipToPlayer);
  return npc;
}

export function setNpcStatus(tx: Tx, ref: string, status: Npc["status"], reason: string): boolean {
  const s = tx.state;
  const npc = findNpc(s, ref);
  if (!npc) return reject(tx, `Unknown character "${ref}".`);
  if (npc.status === status) return false;
  if (npc.status === "dead") return reject(tx, `${npc.name} is dead; that cannot be undone by narration.`);
  if (!reason?.trim()) return reject(tx, `Changing ${npc.name}'s status needs an in-story reason.`);
  tx.emit({ type: "npc.patch", id: npc.id, patch: { status, ...(status === "dead" ? { deathTurn: s.turn } : {}) } });
  if (status !== "alive") tx.emit({ type: "scene.set", presentNpcIds: s.scene.presentNpcIds.filter((x) => x !== npc.id), newScene: false });
  tx.note("info", `${npc.name} is now ${status}: ${reason}`);
  tx.notify({ kind: "world", title: status === "dead" ? "DEATH" : "STATUS CHANGED", lines: [`${npc.name}: ${status}`, reason], importance: 2 });
  return true;
}

// -------------------------------------------------------------- locations ---

export interface LocationProposal {
  name: string;
  kind?: string;
  description?: string;
  parentId?: string;
  connectToId?: string;
  travelMinutes?: number;
  tags?: string[];
}

const LOC_KINDS: Location["kind"][] = ["region", "settlement", "district", "building", "room", "wilderness", "dungeon", "other"];

export function createLocation(tx: Tx, p: LocationProposal): Location | undefined {
  const s = tx.state;
  if (!p?.name?.trim()) return undefined;
  const existing = findLocation(s, p.name);
  if (existing && normalize(existing.name) === normalize(p.name)) return existing;
  const parent = findLocation(s, p.parentId);
  const loc: Location = {
    id: tx.nextId("loc"),
    name: p.name.trim().slice(0, 80),
    parentId: parent?.id,
    kind: LOC_KINDS.includes(p.kind as Location["kind"]) ? (p.kind as Location["kind"]) : "other",
    description: (p.description ?? "").slice(0, 800),
    tags: (p.tags ?? []).slice(0, 8).map(String),
    connections: [],
    discovered: true,
    lastVisitedMinute: null,
    changes: [],
  };
  tx.emit({ type: "location.create", location: loc });
  const connect = findLocation(s, p.connectToId) ?? s.locations[s.player.locationId];
  if (connect) tx.emit({ type: "location.connect", a: loc.id, b: connect.id, minutes: clampInt(p.travelMinutes, 1, 60 * 24 * 30, 10) });
  return loc;
}

/** Dijkstra over the location graph. */
export function findPath(state: GameState, from: Id, to: Id): { path: Id[]; minutes: number } | null {
  if (from === to) return { path: [from], minutes: 0 };
  const dist = new Map<Id, number>([[from, 0]]);
  const prev = new Map<Id, Id>();
  const open = new Set<Id>([from]);
  while (open.size) {
    let cur: Id | undefined;
    for (const id of open) if (cur === undefined || dist.get(id)! < dist.get(cur)!) cur = id;
    open.delete(cur!);
    if (cur === to) break;
    for (const c of state.locations[cur!]?.connections ?? []) {
      const nd = dist.get(cur!)! + c.minutes;
      if (nd < (dist.get(c.to) ?? Infinity)) {
        dist.set(c.to, nd);
        prev.set(c.to, cur!);
        open.add(c.to);
      }
    }
  }
  if (!dist.has(to)) return null;
  const path: Id[] = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return { path, minutes: dist.get(to)! };
}

export interface TravelResult {
  ok: boolean;
  minutes: number;
  from: Id;
  to: Id;
  absenceDays: number;
}

export function travel(tx: Tx, rng: Rng, destRef: string): TravelResult | null {
  const s = tx.state;
  const dest = findLocation(s, destRef);
  const from = s.player.locationId;
  if (!dest) {
    reject(tx, `No known place called "${destRef}". The player cannot travel there directly (it may need to be discovered first).`);
    return null;
  }
  if (dest.id === from) return { ok: true, minutes: 0, from, to: from, absenceDays: 0 };
  const route = findPath(s, from, dest.id);
  if (!route) {
    reject(tx, `There is no known route from ${s.locations[from]?.name} to ${dest.name}.`);
    return null;
  }
  // Travel time varies a little and drains stamina in proportion to distance.
  const minutes = Math.max(1, Math.round(route.minutes * (0.9 + rng.next() * 0.25)));
  const absenceDays = dest.lastVisitedMinute === null ? 0 : Math.floor((s.minute + minutes - dest.lastVisitedMinute) / 1440);
  const departed = s.locations[from];
  if (departed) tx.emit({ type: "location.patch", id: from, patch: { lastVisitedMinute: s.minute } });
  advanceTime(tx, rng, minutes, `travel to ${dest.name}`);
  spendStamina(tx, Math.min(60, minutes / 6));
  tx.emit({ type: "player.patch", patch: { locationId: dest.id } });
  tx.emit({ type: "location.patch", id: dest.id, patch: { discovered: true, lastVisitedMinute: s.minute } });
  tx.emit({ type: "scene.set", presentNpcIds: [], newScene: true });
  const via = route.path.length > 2 ? ` via ${route.path.slice(1, -1).map((id) => s.locations[id]?.name).join(", ")}` : "";
  tx.note("move", `The player traveled from ${departed?.name ?? from} to ${dest.name}${via}, taking ${formatDuration(minutes)}.` + (absenceDays >= 7 ? ` They had not been here for ${absenceDays} days.` : ""));
  return { ok: true, minutes, from, to: dest.id, absenceDays };
}

// ------------------------------------------------------------------- time ---

export function advanceTime(tx: Tx, rng: Rng, minutes: number, reason: string) {
  const s = tx.state;
  const m = clampInt(minutes, 0, 60 * 24 * 400, 0);
  if (!m) return;
  const start = s.minute;
  const end = start + m;
  tx.emit({ type: "clock.set", minute: end, reason });

  // Natural regeneration, proportional to hours passed.
  const d = derivedStats(s);
  const hours = m / 60;
  const resting = /rest|sleep|wait|recover/i.test(reason);
  const rate = d.regenPerHour * (resting ? 3 : 1);
  restoreVitals(tx, d.maxHp * rate * hours, d.maxMp * rate * hours * 1.5, d.maxStamina * rate * hours * (resting ? 4 : 2));

  // Expire conditions.
  for (const c of [...s.player.conditions]) {
    if (c.expiresAtMinute !== undefined && c.expiresAtMinute <= end) {
      tx.emit({ type: "condition.remove", conditionId: c.id });
      tx.note("time", `The condition "${c.name}" wore off.`);
    }
  }

  // Scheduled world events.
  for (const ev of s.world.scheduled) {
    if (ev.fired || ev.atMinute > end) continue;
    const next = ev.recurrenceDays ? ev.atMinute + ev.recurrenceDays * 1440 : undefined;
    tx.emit({ type: "scheduled.fire", id: ev.id, nextAt: next !== undefined && next > end ? next : undefined });
    const here = !ev.locationId || ev.locationId === s.player.locationId;
    const where = ev.locationId ? s.locations[ev.locationId]?.name : undefined;
    tx.worldMemories.push({
      text: ev.text,
      importance: ev.public ? 6 : 4,
      locationId: ev.locationId,
      participants: ev.involvedIds,
      tags: ["world_event"],
      visibility: ev.public || here ? ["all"] : ev.involvedIds,
    });
    if (here || ev.public) {
      tx.note("world", `World event${where ? ` at ${where}` : ""}: ${ev.text}`);
      tx.notify({ kind: "world", title: "WORLD EVENT", lines: [ev.text], importance: ev.public ? 3 : 2 });
    }
  }

  // Missed meetings and overdue promises have consequences without the AI's help.
  for (const t of Object.values(s.threads)) {
    if (t.status !== "open" || t.dueMinute === undefined || t.dueMinute > end || t.dueMinute < start) continue;
    if (t.type === "meeting" && t.locationId && s.player.locationId !== t.locationId) {
      tx.emit({ type: "thread.patch", id: t.id, patch: { status: "failed", resolution: "The player did not show up.", lastTouchedTurn: s.turn } });
      for (const who of t.involvedIds) {
        if (s.npcs[who]?.status === "alive") adjustRelationship(tx, who, "player", { trust: -3, resentment: 2 }, `Missed the meeting: ${t.text}`, 5);
      }
      tx.worldMemories.push({
        text: `The player missed a meeting: ${t.text}`,
        importance: 7,
        locationId: t.locationId,
        participants: ["player", ...t.involvedIds],
        tags: ["missed_meeting", "promise"],
        visibility: ["player", ...t.involvedIds],
      });
      tx.note("time", `The player missed an arranged meeting (${t.text}). Those waiting will remember.`);
    } else if (t.type === "promise" || t.type === "debt" || t.type === "favor") {
      tx.note("time", `A deadline passed for: ${t.text}. It is now overdue.`);
    }
  }

  // Quest time limits.
  for (const q of Object.values(s.quests)) {
    if ((q.status === "active" || q.status === "offered") && q.deadlineMinute !== undefined && q.deadlineMinute <= end) {
      if (q.status === "offered") tx.emit({ type: "quest.status", id: q.id, status: "declined" });
      else failQuest(tx, q.id, "Time ran out.");
    }
  }

  // Day-level simulation for each in-game day that passed (capped for very long skips).
  const c = s.calendar;
  const fromDay = Math.max(dayOf(start, c), s.world.lastSimDay);
  const toDay = dayOf(end, c);
  for (let day = fromDay + 1; day <= toDay && day - fromDay <= 400; day++) dailyTick(tx, day);
}

export function dailyTick(tx: Tx, day: number) {
  const s = tx.state;
  const rng = new Rng(s.world.seed * 7919 + day);
  const priceIndex = Math.max(60, Math.min(170, Math.round((s.world.priceIndex * (0.985 + rng.next() * 0.03)) * 10) / 10));
  for (const f of Object.values(s.factions)) {
    if (f.status !== "active") continue;
    const drift = rng.int(-1, 1);
    if (drift) tx.emit({ type: "faction.patch", id: f.id, patch: { power: Math.max(0, Math.min(100, f.power + drift)) } });
  }
  tx.emit({ type: "world.patch", patch: { priceIndex, lastSimDay: day } });

  const dq = s.progression.dailyQuest;
  if (dq && s.progression.mode !== "off" && s.world.lastDailyQuestDay < day) {
    for (const q of Object.values(s.quests)) {
      if (q.category === "daily" && q.status === "active") {
        failQuest(tx, q.id, "The day ended before the daily quest was completed.");
        if (dq.penalty) addCondition(tx, "Penalty: Neglected Training", dq.penalty, 12 * 60, [{ kind: "attr", key: s.progression.roles.stamina, amount: -2 }]);
      }
    }
    const quest: Quest = {
      id: tx.nextId("quest"),
      title: `${dq.title} (Day ${day})`,
      description: dq.description,
      category: "daily",
      status: "active",
      difficulty: "easy",
      objectives: dq.objectives.map((o, i) => ({ id: `o${i + 1}`, text: o.text, status: "pending", optional: false, progress: { current: 0, target: o.target }, hidden: false })),
      relatedNpcIds: [],
      relatedLocationIds: [],
      prerequisites: [],
      deadlineMinute: day * 1440 - 1,
      rewards: { xp: dq.rewardXp, currency: {}, items: [], attrPoints: dq.rewardAttrPoints, other: [] },
      failureConsequences: dq.penalty ? [dq.penalty] : [],
      createdTurn: s.turn,
      createdMinute: s.minute,
      rewardsGranted: false,
      tracked: true,
      fingerprint: normalize(dq.title) + ` day ${day}`,
    };
    tx.emit({ type: "quest.create", quest });
    tx.emit({ type: "world.patch", patch: { lastDailyQuestDay: day } });
    // Only announce the daily if it is the current day (not during long skips).
    if (day === dayOf(s.minute, s.calendar)) {
      tx.notify({ kind: "daily", title: "DAILY QUEST", lines: [quest.title, ...quest.objectives.map((o) => `☐ ${o.text} (0/${o.progress!.target})`)], importance: 2, data: { questId: quest.id } });
    }
  }
}

// ----------------------------------------------------------------- quests ---

export interface QuestProposal {
  title: string;
  description?: string;
  category?: string;
  difficulty?: string;
  objectives?: (string | { text: string; target?: number; optional?: boolean; hidden?: boolean })[];
  giver?: string;
  relatedNpcs?: string[];
  relatedLocations?: string[];
  prerequisites?: string[];
  timeLimitDays?: number;
  rewardItems?: ItemProposal[];
  otherRewards?: string[];
  failureConsequences?: string[];
  parentQuestId?: string;
}

const QUEST_CATEGORIES: QuestCategory[] = ["main", "side", "daily", "hidden", "emergency", "character", "faction", "personal", "chain", "world", "repeatable"];
const MAX_OPEN_QUESTS = 25;

export function questFingerprint(title: string) {
  return normalize(title);
}

export function findDuplicateQuest(state: GameState, title: string): Quest | undefined {
  const fp = questFingerprint(title);
  for (const q of Object.values(state.quests)) {
    if (q.category === "daily" || q.category === "repeatable") continue;
    if (q.status === "declined") continue;
    if (q.fingerprint === fp) return q;
    if ((q.status === "active" || q.status === "offered") && jaccard(q.title, title) >= 0.6) return q;
  }
  return undefined;
}

export function proposeQuest(tx: Tx, p: QuestProposal, source: "ai" | "scenario" | "user"): Quest | undefined {
  const s = tx.state;
  if (!p?.title?.trim()) return undefined;
  const dup = findDuplicateQuest(s, p.title);
  if (dup) {
    reject(tx, `Quest "${p.title}" duplicates existing quest "${dup.title}" (${dup.status}); not created.`);
    return undefined;
  }
  const open = Object.values(s.quests).filter((q) => q.status === "active" || q.status === "offered").length;
  if (open >= MAX_OPEN_QUESTS) {
    reject(tx, "Too many open quests; a new quest was not created.");
    return undefined;
  }
  const objs = (p.objectives ?? []).slice(0, 8);
  if (!objs.length) objs.push(p.title);
  const category = QUEST_CATEGORIES.includes(p.category as QuestCategory) ? (p.category as QuestCategory) : "side";
  const difficulty = asDifficulty(p.difficulty);
  const giver = findNpc(s, p.giver);
  if (p.giver && !giver) tx.note("rejected", `Quest giver "${p.giver}" is not a known character; quest created without a giver.`, true);
  if (giver && giver.status === "dead") {
    reject(tx, `${giver.name} is dead and cannot give a quest.`);
    return undefined;
  }
  const rewards = {
    xp: questXp(difficulty, s.player.level, s.progression, s.settings.difficulty),
    currency: category === "personal" ? {} : { [s.progression.currencies[0]]: questCurrency(difficulty, s.player.level) },
    items: [] as { itemId: Id; qty: number }[],
    attrPoints: difficulty === "legendary" ? 3 : difficulty === "very_hard" ? 1 : 0,
    relationship: giver ? { npcId: giver.id, changes: { trust: 5, friendship: 3 } as Partial<Record<RelDim, number>> } : undefined,
    other: (p.otherRewards ?? []).slice(0, 4).map(String),
  };
  for (const ip of (p.rewardItems ?? []).slice(0, 3)) {
    const def = defineItem(tx, ip, source === "ai" ? "reward" : "scenario");
    if (def) rewards.items.push({ itemId: def.id, qty: 1 });
  }
  const days = typeof p.timeLimitDays === "number" && p.timeLimitDays > 0 ? Math.min(365, p.timeLimitDays) : undefined;
  const quest: Quest = {
    id: tx.nextId("quest"),
    title: p.title.trim().slice(0, 100),
    description: (p.description ?? "").slice(0, 1000),
    category,
    status: category === "emergency" || category === "hidden" || category === "personal" ? "active" : "offered",
    difficulty,
    objectives: objs.map((o, i) => {
      const obj = typeof o === "string" ? { text: o } : o;
      const target = typeof (obj as { target?: number }).target === "number" ? clampInt((obj as { target?: number }).target, 1, 10000, 1) : undefined;
      return {
        id: `o${i + 1}`,
        text: String(obj.text).slice(0, 200),
        status: "pending" as const,
        optional: !!(obj as { optional?: boolean }).optional,
        progress: target && target > 1 ? { current: 0, target } : undefined,
        hidden: !!(obj as { hidden?: boolean }).hidden,
      };
    }),
    giverId: giver?.id,
    relatedNpcIds: (p.relatedNpcs ?? []).map((r) => findNpc(s, r)?.id).filter((x): x is Id => !!x),
    relatedLocationIds: (p.relatedLocations ?? []).map((r) => findLocation(s, r)?.id).filter((x): x is Id => !!x),
    prerequisites: (p.prerequisites ?? []).slice(0, 5).map(String),
    deadlineMinute: days ? s.minute + Math.round(days * 1440) : undefined,
    rewards,
    failureConsequences: (p.failureConsequences ?? []).slice(0, 4).map(String),
    createdTurn: s.turn,
    createdMinute: s.minute,
    rewardsGranted: false,
    tracked: category === "main" || category === "emergency",
    fingerprint: questFingerprint(p.title),
    parentQuestId: p.parentQuestId && s.quests[p.parentQuestId] ? p.parentQuestId : undefined,
  };
  tx.emit({ type: "quest.create", quest });
  const label = category === "emergency" ? "EMERGENCY QUEST" : category === "hidden" ? "HIDDEN QUEST" : "NEW QUEST";
  tx.notify({
    kind: "quest_new",
    title: label,
    lines: [quest.title, quest.description],
    importance: 3,
    data: { questId: quest.id },
    hidden: category === "hidden",
  });
  tx.note("quest", `Quest ${quest.status === "offered" ? "offered" : "started"}: "${quest.title}" (${quest.id}). Rewards were set by the engine.`);
  return quest;
}

export function setQuestStatus(tx: Tx, id: Id, status: "active" | "declined" | "abandoned"): boolean {
  const q = tx.state.quests[id];
  if (!q) return reject(tx, `Unknown quest ${id}.`);
  if (status === "active" && q.status !== "offered") return reject(tx, `"${q.title}" is not awaiting acceptance.`);
  if (status === "declined" && q.status !== "offered") return reject(tx, `"${q.title}" cannot be declined now.`);
  if (status === "abandoned" && q.status !== "active") return reject(tx, `"${q.title}" is not active.`);
  tx.emit({ type: "quest.status", id, status });
  if (status === "active") tx.emit({ type: "quest.track", id, tracked: true });
  tx.notify({ kind: "quest_update", title: status === "active" ? "QUEST ACCEPTED" : status === "declined" ? "QUEST DECLINED" : "QUEST ABANDONED", lines: [q.title], importance: 2 });
  tx.note("quest", `The player ${status === "active" ? "accepted" : status} the quest "${q.title}".`);
  return true;
}

export function updateObjective(tx: Tx, questRef: string, objectiveRef: string, status: "done" | "failed" | "progress", current?: number): boolean {
  const s = tx.state;
  const q = s.quests[questRef] ?? Object.values(s.quests).find((x) => normalize(x.title) === normalize(questRef));
  if (!q) return reject(tx, `Unknown quest "${questRef}".`);
  if (q.status === "offered") {
    tx.emit({ type: "quest.status", id: q.id, status: "active" });
    tx.note("quest", `Quest "${q.title}" became active because the player pursued it.`);
  } else if (q.status !== "active") return reject(tx, `Quest "${q.title}" is ${q.status}; its objectives cannot change.`);
  const o = q.objectives.find((x) => x.id === objectiveRef) ?? q.objectives.find((x) => jaccard(x.text, objectiveRef) >= 0.5);
  if (!o) return reject(tx, `Quest "${q.title}" has no objective matching "${objectiveRef}".`);
  if (o.status !== "pending") return false;
  let newStatus: "pending" | "done" | "failed" = status === "progress" ? "pending" : status;
  let cur = current;
  if (o.progress) {
    if (status === "progress") cur = Math.min(o.progress.target, Math.max(o.progress.current, Math.round(current ?? o.progress.current + 1)));
    if (status === "done") cur = o.progress.target;
    if (cur !== undefined && cur >= o.progress.target) newStatus = "done";
  } else if (status === "progress") newStatus = "done";
  tx.emit({ type: "quest.objective", questId: q.id, objectiveId: o.id, status: newStatus, current: cur });
  const mark = newStatus === "done" ? "☑" : newStatus === "failed" ? "☒" : "◐";
  tx.notify({
    kind: "quest_update",
    title: "QUEST UPDATED",
    lines: [q.title, `${mark} ${o.text}${o.progress ? ` (${cur ?? o.progress.current}/${o.progress.target})` : ""}${newStatus === "failed" ? " — Failed" : ""}`],
    importance: 2,
    hidden: q.category === "hidden",
  });
  const after = tx.state.quests[q.id];
  const required = after.objectives.filter((x) => !x.optional);
  if (required.some((x) => x.status === "failed")) failQuest(tx, q.id, `Objective failed: ${o.text}`);
  else if (required.every((x) => x.status === "done")) completeQuest(tx, q.id);
  return true;
}

export function completeQuest(tx: Tx, id: Id): boolean {
  const s = tx.state;
  const q = s.quests[id];
  if (!q) return false;
  if (q.status === "completed" || q.rewardsGranted) return reject(tx, `Quest "${q.title}" was already completed; rewards are never granted twice.`);
  tx.emit({ type: "quest.status", id, status: "completed" });
  tx.emit({ type: "quest.rewarded", id });
  const lines: string[] = [q.title];
  if (q.rewards.xp) lines.push(`${q.rewards.xp} EXP`);
  for (const [c, v] of Object.entries(q.rewards.currency)) if (v) lines.push(`${v} ${c}`);
  for (const it of q.rewards.items) lines.push(s.items[it.itemId]?.name ?? it.itemId);
  if (q.rewards.attrPoints) lines.push(`${q.rewards.attrPoints} attribute points`);
  for (const o of q.rewards.other) lines.push(o);
  tx.notify({ kind: "quest_complete", title: "QUEST COMPLETE", lines, importance: 3, data: { questId: id } });
  tx.note("quest", `Quest completed: "${q.title}". Rewards granted: ${lines.slice(1).join(", ") || "none"}.`);
  grantXp(tx, q.rewards.xp, `Quest: ${q.title}`);
  for (const [c, v] of Object.entries(q.rewards.currency)) if (v) changeCurrency(tx, c, v, "quest reward");
  for (const it of q.rewards.items) giveItem(tx, it.itemId, it.qty, "quest reward");
  if (q.rewards.attrPoints) tx.emit({ type: "player.points", attr: q.rewards.attrPoints, skill: 0, reason: q.title });
  if (q.rewards.relationship && s.npcs[q.rewards.relationship.npcId]?.status === "alive")
    adjustRelationship(tx, q.rewards.relationship.npcId, "player", q.rewards.relationship.changes, `Completed "${q.title}"`, 8);
  if (q.threadId && s.threads[q.threadId]?.status === "open")
    tx.emit({ type: "thread.patch", id: q.threadId, patch: { status: "resolved", resolution: `Quest completed`, lastTouchedTurn: s.turn } });
  return true;
}

export function failQuest(tx: Tx, id: Id, reason: string): boolean {
  const s = tx.state;
  const q = s.quests[id];
  if (!q || (q.status !== "active" && q.status !== "offered")) return false;
  tx.emit({ type: "quest.status", id, status: "failed" });
  tx.notify({ kind: "quest_failed", title: "QUEST FAILED", lines: [q.title, reason, ...q.failureConsequences], importance: 3 });
  tx.note("quest", `Quest failed: "${q.title}" — ${reason}${q.failureConsequences.length ? `. Consequences: ${q.failureConsequences.join("; ")}` : ""}`);
  tx.worldMemories.push({ text: `Quest failed: ${q.title}. ${reason}`, importance: 6, participants: ["player", ...(q.giverId ? [q.giverId] : [])], tags: ["quest_failed"], visibility: ["player"] });
  return true;
}

// ---------------------------------------------------------------- facts ---

export interface FactProposal {
  text: string;
  truth?: string;
  category?: string;
  subjects?: string[];
  tags?: string[];
  leakKeywords?: string[];
  knownBy?: { entity: string; how?: string; believes?: boolean }[];
  common?: boolean;
}

const KNOW_HOW: KnowHow[] = ["witnessed", "told", "rumor", "inferred", "innate"];

export function createFact(tx: Tx, p: FactProposal, opts: { canon?: boolean } = {}): Fact | undefined {
  const s = tx.state;
  if (!p?.text?.trim()) return undefined;
  const n = normalize(p.text);
  const dup = Object.values(s.facts).find((f) => normalize(f.text) === n || jaccard(f.text, p.text) >= 0.8);
  if (dup) {
    for (const k of p.knownBy ?? []) learnFact(tx, dup.id, k.entity, (k.how as KnowHow) ?? "told", k.believes ?? true);
    return dup;
  }
  const cats: Fact["category"][] = ["lore", "secret", "event", "rumor", "rule", "character", "place"];
  const fact: Fact = {
    id: tx.nextId("fact"),
    text: p.text.trim().slice(0, 500),
    truth: p.truth === "false" ? "false" : p.truth === "unknown" ? "unknown" : "true",
    category: cats.includes(p.category as Fact["category"]) ? (p.category as Fact["category"]) : "event",
    canon: !!opts.canon,
    subjectIds: (p.subjects ?? []).map((x) => findNpc(s, x)?.id ?? findLocation(s, x)?.id ?? (x === "player" ? "player" : undefined)).filter((x): x is Id => !!x),
    tags: (p.tags ?? []).slice(0, 8).map(String),
    leakKeywords: (p.leakKeywords ?? []).slice(0, 6).map((k) => String(k).toLowerCase()).filter((k) => k.length > 2),
    knownBy: {},
    createdTurn: s.turn,
    common: !!p.common,
  };
  tx.emit({ type: "fact.create", fact });
  for (const k of p.knownBy ?? []) learnFact(tx, fact.id, k.entity, (k.how as KnowHow) ?? "witnessed", k.believes ?? true);
  return fact;
}

export function learnFact(tx: Tx, factRef: string, entityRef: string, how: KnowHow, believes = true): boolean {
  const s = tx.state;
  const fact = s.facts[factRef] ?? Object.values(s.facts).find((f) => jaccard(f.text, factRef) >= 0.7);
  if (!fact) return false;
  const id = entityRef === "player" ? "player" : findNpc(s, entityRef)?.id;
  if (!id) return false;
  if (fact.knownBy[id]?.believes === believes) return false;
  tx.emit({ type: "fact.learn", factId: fact.id, entityId: id, knower: { how: KNOW_HOW.includes(how) ? how : "told", turn: s.turn, believes } });
  return true;
}

export function knows(state: GameState, entityId: Id, fact: Fact): boolean {
  return fact.common || !!fact.knownBy[entityId];
}

// ---------------------------------------------------------------- threads ---

export interface ThreadProposal {
  type?: string;
  text: string;
  importance?: number;
  involved?: string[];
  location?: string;
  dueInHours?: number;
}

const THREAD_TYPES: ThreadType[] = ["promise", "mystery", "foreshadowing", "meeting", "favor", "consequence", "objective", "object", "plot", "debt"];

export function openThread(tx: Tx, p: ThreadProposal) {
  const s = tx.state;
  if (!p?.text?.trim()) return undefined;
  const dup = Object.values(s.threads).find((t) => t.status === "open" && jaccard(t.text, p.text) >= 0.6);
  if (dup) {
    tx.emit({ type: "thread.patch", id: dup.id, patch: { lastTouchedTurn: s.turn } });
    return dup;
  }
  const loc = findLocation(s, p.location);
  const thread = {
    id: tx.nextId("thread"),
    type: THREAD_TYPES.includes(p.type as ThreadType) ? (p.type as ThreadType) : "plot",
    text: p.text.trim().slice(0, 400),
    status: "open" as const,
    importance: clampInt(p.importance, 1, 10, 5),
    involvedIds: (p.involved ?? []).map((r) => (r === "player" ? "player" : findNpc(s, r)?.id)).filter((x): x is Id => !!x),
    locationId: loc?.id,
    dueMinute: typeof p.dueInHours === "number" && p.dueInHours > 0 ? s.minute + Math.round(Math.min(p.dueInHours, 24 * 365) * 60) : undefined,
    createdTurn: s.turn,
    createdMinute: s.minute,
    lastTouchedTurn: s.turn,
  };
  tx.emit({ type: "thread.create", thread });
  return thread;
}

export function resolveThread(tx: Tx, ref: string, status: "resolved" | "abandoned" | "failed", resolution: string): boolean {
  const s = tx.state;
  const t = s.threads[ref] ?? Object.values(s.threads).find((x) => x.status === "open" && jaccard(x.text, ref) >= 0.5);
  if (!t || t.status !== "open") return false;
  tx.emit({ type: "thread.patch", id: t.id, patch: { status, resolution: resolution.slice(0, 300), lastTouchedTurn: s.turn } });
  return true;
}

// -------------------------------------------------------------- scheduled ---

export function scheduleEvent(tx: Tx, p: { text: string; inHours: number; location?: string; involved?: string[]; public?: boolean }) {
  const s = tx.state;
  if (!p?.text?.trim() || !(p.inHours > 0)) return undefined;
  const ev = {
    id: tx.nextId("sched"),
    atMinute: s.minute + Math.round(Math.min(p.inHours, 24 * 365) * 60),
    text: p.text.slice(0, 400),
    locationId: findLocation(s, p.location)?.id,
    involvedIds: (p.involved ?? []).map((r) => findNpc(s, r)?.id).filter((x): x is Id => !!x),
    fired: false,
    public: !!p.public,
  };
  tx.emit({ type: "scheduled.create", event: ev });
  return ev;
}

// ------------------------------------------------------------------ scene ---

/** Sets who is present. Dead or missing characters, and characters known to be elsewhere, are refused. */
export function setScene(tx: Tx, refs: string[], allowArrivals: boolean, maxArrivalMinutes = 20): Id[] {
  const s = tx.state;
  const ids: Id[] = [];
  for (const r of refs) {
    const npc = findNpc(s, r);
    if (!npc) continue;
    if (npc.status === "dead") {
      reject(tx, `${npc.name} is dead and cannot be present.`);
      continue;
    }
    if (npc.status === "missing" && !s.scene.presentNpcIds.includes(npc.id)) {
      if (!allowArrivals) {
        reject(tx, `${npc.name} is missing; their appearance needs an explanation.`);
        continue;
      }
    }
    const where = npcLocation(s, npc);
    const already = s.scene.presentNpcIds.includes(npc.id);
    if (!already && where.locationId !== s.player.locationId && !allowArrivals) {
      // Arrivals are plausible only from nearby (by travel time) or for unscheduled background characters.
      const route = findPath(s, where.locationId, s.player.locationId);
      const near = route !== null && route.minutes <= maxArrivalMinutes;
      if (!near && !(npc.importance === 1 && npc.schedule.length === 0)) {
        reject(tx, `${npc.name} is at ${s.locations[where.locationId]?.name ?? "another place"}${where.activity ? ` (${where.activity})` : ""}, too far away to be here now.`);
        continue;
      }
    }
    ids.push(npc.id);
  }
  for (const id of ids) {
    tx.emit({ type: "npc.patch", id, patch: { lastSeenMinute: s.minute, lastSeenTurn: s.turn, locationId: s.player.locationId, metPlayer: true } });
  }
  tx.emit({ type: "scene.set", presentNpcIds: ids, newScene: false });
  return ids;
}

export function hourNow(state: GameState) {
  return hourOf(state.minute, state.calendar);
}
