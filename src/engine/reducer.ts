/**
 * The reducer: the only code that mutates a GameState.
 * `applyEvents` clones once and then applies events in order.
 * Invalid events throw — the engine must never emit them, and a throw aborts the
 * whole turn transaction so a bad event can never be half-applied.
 */
import type { GameEvent } from "./events";
import { REL_DIMS, type GameState, type RelDim, type Relationship } from "./types";

export class EngineError extends Error {}

export function relKey(from: string, to: string) {
  return `${from}>${to}`;
}

export function emptyRelationship(from: string, to: string): Relationship {
  const dims = {} as Record<RelDim, number>;
  for (const d of REL_DIMS) dims[d] = 0;
  return { from, to, dims, label: "", history: [] };
}

const REL_HISTORY_CAP = 60;

export function cloneState(s: GameState): GameState {
  return structuredClone(s);
}

export function applyEvents(state: GameState, events: GameEvent[]): GameState {
  const s = cloneState(state);
  for (const e of events) applyEventMut(s, e);
  return s;
}

function need<T>(v: T | undefined, what: string): T {
  if (v === undefined || v === null) throw new EngineError(`Unknown ${what}`);
  return v;
}

export function applyEventMut(s: GameState, e: GameEvent): void {
  const pc = s.player;
  switch (e.type) {
    case "clock.set":
      if (e.minute < s.minute) throw new EngineError("Time cannot run backwards");
      s.minute = e.minute;
      return;
    case "turn.increment":
      s.turn += 1;
      return;
    case "player.patch":
      Object.assign(pc, e.patch);
      return;
    case "player.xp":
      pc.xp += e.amount;
      pc.totalXp += e.amount;
      return;
    case "player.levelUp":
      if (pc.xp < e.xpCost) throw new EngineError("Not enough XP to level up");
      pc.xp -= e.xpCost;
      pc.level = e.level;
      pc.unspentAttr += e.attrPoints;
      pc.unspentSkill += e.skillPoints;
      return;
    case "player.attr": {
      if (e.fromPoints) {
        if (pc.unspentAttr < e.delta) throw new EngineError("Not enough attribute points");
        pc.unspentAttr -= e.delta;
      }
      pc.attrs[e.key] = (pc.attrs[e.key] ?? 0) + e.delta;
      return;
    }
    case "player.points":
      pc.unspentAttr += e.attr;
      pc.unspentSkill += e.skill;
      return;
    case "item.define":
      s.items[e.item.id] = e.item;
      return;
    case "inventory.add": {
      need(s.items[e.entry.itemId], `item ${e.entry.itemId}`);
      const def = s.items[e.entry.itemId];
      if (def.stackable) {
        const existing = pc.inventory.find((i) => i.itemId === e.entry.itemId && i.container === e.entry.container);
        if (existing) {
          existing.qty += e.entry.qty;
          return;
        }
      }
      if (pc.inventory.some((i) => i.instanceId === e.entry.instanceId))
        throw new EngineError(`Duplicate item instance ${e.entry.instanceId}`);
      pc.inventory.push({ ...e.entry });
      return;
    }
    case "inventory.remove": {
      const inv = need(
        pc.inventory.find((i) => i.instanceId === e.instanceId),
        `inventory entry ${e.instanceId}`,
      );
      if (inv.qty < e.qty) throw new EngineError("Not enough items");
      inv.qty -= e.qty;
      if (inv.qty <= 0) pc.inventory = pc.inventory.filter((i) => i.instanceId !== e.instanceId);
      return;
    }
    case "inventory.equip": {
      const inv = need(pc.inventory.find((i) => i.instanceId === e.instanceId), `inventory entry ${e.instanceId}`);
      if (e.slot) for (const other of pc.inventory) if (other.equippedSlot === e.slot) other.equippedSlot = undefined;
      inv.equippedSlot = e.slot ?? undefined;
      return;
    }
    case "inventory.durability": {
      const inv = need(pc.inventory.find((i) => i.instanceId === e.instanceId), `inventory entry ${e.instanceId}`);
      inv.durability = Math.max(0, e.value);
      return;
    }
    case "inventory.move": {
      const inv = need(pc.inventory.find((i) => i.instanceId === e.instanceId), `inventory entry ${e.instanceId}`);
      inv.container = e.container;
      if (e.container === "storage") inv.equippedSlot = undefined;
      return;
    }
    case "currency.change": {
      const cur = pc.currency[e.currency] ?? 0;
      if (cur + e.delta < 0) throw new EngineError(`Not enough ${e.currency}`);
      pc.currency[e.currency] = cur + e.delta;
      return;
    }
    case "skill.define":
      s.skills[e.skill.id] = e.skill;
      return;
    case "skill.grant":
      need(s.skills[e.skillId], `skill ${e.skillId}`);
      if (pc.skills[e.skillId]) return; // idempotent
      pc.skills[e.skillId] = { skillId: e.skillId, level: 1, proficiency: 0, uses: 0, acquiredTurn: s.turn, revealed: e.revealed };
      return;
    case "skill.progress": {
      const sk = need(pc.skills[e.skillId], `owned skill ${e.skillId}`);
      sk.level = e.level;
      sk.proficiency = e.proficiency;
      sk.uses = e.uses;
      return;
    }
    case "skill.reveal": {
      const sk = need(pc.skills[e.skillId], `owned skill ${e.skillId}`);
      sk.revealed = true;
      return;
    }
    case "skill.evolve": {
      const old = need(pc.skills[e.fromId], `owned skill ${e.fromId}`);
      need(s.skills[e.toId], `skill ${e.toId}`);
      delete pc.skills[e.fromId];
      pc.skills[e.toId] = { skillId: e.toId, level: 1, proficiency: 0, uses: old.uses, acquiredTurn: s.turn, revealed: true };
      return;
    }
    case "skill.cooldown":
      pc.cooldowns[e.skillId] = e.readyAt;
      return;
    case "condition.add":
      pc.conditions = pc.conditions.filter((c) => c.id !== e.condition.id);
      pc.conditions.push(e.condition);
      return;
    case "condition.remove":
      pc.conditions = pc.conditions.filter((c) => c.id !== e.conditionId);
      return;
    case "title.grant":
      if (!pc.titles.some((t) => t.id === e.title.id)) pc.titles.push(e.title);
      return;
    case "title.equip": {
      const t = need(pc.titles.find((x) => x.id === e.titleId), `title ${e.titleId}`);
      t.equipped = e.equipped;
      return;
    }
    case "npc.create":
      if (s.npcs[e.npc.id]) throw new EngineError(`NPC ${e.npc.id} already exists`);
      s.npcs[e.npc.id] = e.npc;
      return;
    case "npc.patch": {
      const n = need(s.npcs[e.id], `npc ${e.id}`);
      Object.assign(n, e.patch);
      return;
    }
    case "relationship.change": {
      const k = relKey(e.from, e.to);
      const rel = (s.relationships[k] ??= emptyRelationship(e.from, e.to));
      for (const [d, v] of Object.entries(e.changes) as [RelDim, number][]) {
        const min = d === "familiarity" ? 0 : -100;
        rel.dims[d] = Math.max(min, Math.min(100, (rel.dims[d] ?? 0) + v));
      }
      if (e.label) rel.label = e.label;
      if (Object.keys(e.changes).length) {
        rel.history.push({ turn: s.turn, minute: s.minute, changes: e.changes, reason: e.reason });
        if (rel.history.length > REL_HISTORY_CAP) rel.history.splice(0, rel.history.length - REL_HISTORY_CAP);
      }
      return;
    }
    case "location.create":
      if (s.locations[e.location.id]) throw new EngineError(`Location ${e.location.id} exists`);
      s.locations[e.location.id] = e.location;
      return;
    case "location.patch":
      Object.assign(need(s.locations[e.id], `location ${e.id}`), e.patch);
      return;
    case "location.connect": {
      const a = need(s.locations[e.a], `location ${e.a}`);
      const b = need(s.locations[e.b], `location ${e.b}`);
      if (!a.connections.some((c) => c.to === e.b)) a.connections.push({ to: e.b, minutes: e.minutes });
      if (!b.connections.some((c) => c.to === e.a)) b.connections.push({ to: e.a, minutes: e.minutes });
      return;
    }
    case "location.change": {
      const l = need(s.locations[e.id], `location ${e.id}`);
      l.changes.push({ minute: s.minute, turn: s.turn, text: e.text });
      if (l.changes.length > 40) l.changes.splice(0, l.changes.length - 40);
      return;
    }
    case "faction.create":
      s.factions[e.faction.id] = e.faction;
      return;
    case "faction.patch":
      Object.assign(need(s.factions[e.id], `faction ${e.id}`), e.patch);
      return;
    case "faction.standing": {
      const f = need(s.factions[e.id], `faction ${e.id}`);
      f.playerStanding = Math.max(-100, Math.min(100, f.playerStanding + e.delta));
      return;
    }
    case "quest.create":
      if (s.quests[e.quest.id]) throw new EngineError(`Quest ${e.quest.id} exists`);
      s.quests[e.quest.id] = e.quest;
      return;
    case "quest.status": {
      const q = need(s.quests[e.id], `quest ${e.id}`);
      q.status = e.status;
      if (["completed", "failed", "declined", "abandoned"].includes(e.status)) q.resolvedTurn = s.turn;
      return;
    }
    case "quest.objective": {
      const q = need(s.quests[e.questId], `quest ${e.questId}`);
      const o = need(q.objectives.find((x) => x.id === e.objectiveId), `objective ${e.objectiveId}`);
      o.status = e.status;
      if (e.current !== undefined && o.progress) o.progress.current = Math.min(o.progress.target, e.current);
      o.hidden = false;
      return;
    }
    case "quest.rewarded": {
      const q = need(s.quests[e.id], `quest ${e.id}`);
      if (q.rewardsGranted) throw new EngineError(`Quest ${e.id} rewards already granted`);
      q.rewardsGranted = true;
      return;
    }
    case "quest.track":
      need(s.quests[e.id], `quest ${e.id}`).tracked = e.tracked;
      return;
    case "fact.create":
      if (s.facts[e.fact.id]) throw new EngineError(`Fact ${e.fact.id} exists`);
      s.facts[e.fact.id] = e.fact;
      return;
    case "fact.learn": {
      const f = need(s.facts[e.factId], `fact ${e.factId}`);
      f.knownBy[e.entityId] = e.knower;
      return;
    }
    case "fact.patch":
      Object.assign(need(s.facts[e.id], `fact ${e.id}`), e.patch);
      return;
    case "thread.create":
      s.threads[e.thread.id] = e.thread;
      return;
    case "thread.patch":
      Object.assign(need(s.threads[e.id], `thread ${e.id}`), e.patch);
      return;
    case "scheduled.create":
      s.world.scheduled.push(e.event);
      return;
    case "scheduled.fire": {
      const ev = need(s.world.scheduled.find((x) => x.id === e.id), `scheduled event ${e.id}`);
      if (e.nextAt !== undefined) ev.atMinute = e.nextAt;
      else ev.fired = true;
      return;
    }
    case "world.patch":
      Object.assign(s.world, e.patch);
      return;
    case "scene.set":
      s.scene.presentNpcIds = [...new Set(e.presentNpcIds)];
      if (e.newScene) {
        s.scene.sceneStartTurn = s.turn;
        s.scene.sceneStartMinute = s.minute;
      }
      return;
    case "settings.patch":
      Object.assign(s.settings, e.patch);
      return;
    case "scenario.patch":
      Object.assign(s.scenario, e.patch);
      return;
    case "counter.set":
      s.counters[e.key] = e.value;
      return;
    case "flag.set":
      s.flags[e.key] = e.value;
      return;
    default: {
      const never: never = e;
      throw new EngineError(`Unknown event ${(never as { type: string }).type}`);
    }
  }
}
