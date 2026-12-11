/**
 * Events are the only way game state changes. They carry already-computed values
 * (dice results, XP amounts...), so replaying them is deterministic even if the
 * formulas change in a later version.
 */
import type {
  Condition,
  EquipSlot,
  Fact,
  Faction,
  Id,
  InventoryEntry,
  ItemDef,
  Knower,
  Location,
  NarrativeSettings,
  NarrativeThread,
  Npc,
  PlayerCharacter,
  Quest,
  QuestStatus,
  RelDim,
  ScenarioInfo,
  ScheduledEvent,
  SkillDef,
  Title,
  WorldState,
} from "./types";

export type PlayerPatch = Partial<
  Pick<
    PlayerCharacter,
    | "hp"
    | "mp"
    | "stamina"
    | "locationId"
    | "alive"
    | "classId"
    | "className"
    | "name"
    | "age"
    | "appearance"
    | "background"
    | "personality"
    | "occupation"
    | "notes"
    | "goals"
    | "strengths"
    | "weaknesses"
  >
>;

export type GameEvent =
  | { type: "clock.set"; minute: number; reason: string }
  | { type: "turn.increment" }
  | { type: "player.patch"; patch: PlayerPatch }
  | { type: "player.xp"; amount: number; reason: string }
  | { type: "player.levelUp"; level: number; xpCost: number; attrPoints: number; skillPoints: number }
  | { type: "player.attr"; key: string; delta: number; fromPoints: boolean }
  | { type: "player.points"; attr: number; skill: number; reason: string }
  | { type: "item.define"; item: ItemDef }
  | { type: "inventory.add"; entry: InventoryEntry }
  | { type: "inventory.remove"; instanceId: Id; qty: number; reason: string }
  | { type: "inventory.equip"; instanceId: Id; slot: EquipSlot | null }
  | { type: "inventory.durability"; instanceId: Id; value: number }
  | { type: "inventory.move"; instanceId: Id; container: "bag" | "storage" }
  | { type: "currency.change"; currency: string; delta: number; reason: string }
  | { type: "skill.define"; skill: SkillDef }
  | { type: "skill.grant"; skillId: Id; revealed: boolean }
  | { type: "skill.progress"; skillId: Id; level: number; proficiency: number; uses: number }
  | { type: "skill.reveal"; skillId: Id }
  | { type: "skill.evolve"; fromId: Id; toId: Id }
  | { type: "skill.cooldown"; skillId: Id; readyAt: number }
  | { type: "condition.add"; condition: Condition }
  | { type: "condition.remove"; conditionId: Id }
  | { type: "title.grant"; title: Title }
  | { type: "title.equip"; titleId: Id; equipped: boolean }
  | { type: "npc.create"; npc: Npc }
  | { type: "npc.patch"; id: Id; patch: Partial<Omit<Npc, "id">> }
  | {
      type: "relationship.change";
      from: Id;
      to: Id;
      changes: Partial<Record<RelDim, number>>;
      reason: string;
      label?: string;
    }
  | { type: "location.create"; location: Location }
  | { type: "location.patch"; id: Id; patch: Partial<Omit<Location, "id">> }
  | { type: "location.connect"; a: Id; b: Id; minutes: number }
  | { type: "location.change"; id: Id; text: string }
  | { type: "faction.create"; faction: Faction }
  | { type: "faction.patch"; id: Id; patch: Partial<Omit<Faction, "id">> }
  | { type: "faction.standing"; id: Id; delta: number; reason: string }
  | { type: "quest.create"; quest: Quest }
  | { type: "quest.status"; id: Id; status: QuestStatus }
  | { type: "quest.objective"; questId: Id; objectiveId: Id; status: "pending" | "done" | "failed"; current?: number }
  | { type: "quest.rewarded"; id: Id }
  | { type: "quest.track"; id: Id; tracked: boolean }
  | { type: "fact.create"; fact: Fact }
  | { type: "fact.learn"; factId: Id; entityId: Id; knower: Knower }
  | { type: "fact.patch"; id: Id; patch: Partial<Omit<Fact, "id" | "knownBy">> }
  | { type: "thread.create"; thread: NarrativeThread }
  | { type: "thread.patch"; id: Id; patch: Partial<Omit<NarrativeThread, "id">> }
  | { type: "scheduled.create"; event: ScheduledEvent }
  | { type: "scheduled.fire"; id: Id; nextAt?: number }
  | { type: "world.patch"; patch: Partial<Omit<WorldState, "scheduled">> }
  | { type: "scene.set"; presentNpcIds: Id[]; newScene: boolean }
  | { type: "settings.patch"; patch: Partial<NarrativeSettings> }
  | { type: "scenario.patch"; patch: Partial<ScenarioInfo> }
  | { type: "counter.set"; key: string; value: number }
  | { type: "flag.set"; key: string; value: string | number | boolean };

export type EventType = GameEvent["type"];
