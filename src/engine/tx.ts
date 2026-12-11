/**
 * A turn transaction. Engine operations emit events into it; each event is applied
 * immediately to the working copy so later operations see earlier effects.
 * Nothing touches the database until the pipeline commits the whole Tx.
 */
import type { GameEvent } from "./events";
import { applyEventMut, cloneState } from "./reducer";
import type { GameState } from "./types";

export type NotificationKind =
  | "level"
  | "quest_new"
  | "quest_update"
  | "quest_complete"
  | "quest_failed"
  | "skill_new"
  | "skill_level"
  | "skill_evolve"
  | "item_gain"
  | "item_loss"
  | "currency"
  | "relationship"
  | "title"
  | "world"
  | "stat"
  | "condition"
  | "check"
  | "warning"
  | "daily";

export interface Notification {
  kind: NotificationKind;
  title: string;
  lines: string[];
  /** 1 = minor (hidden on "minimal"), 2 = normal, 3 = important */
  importance: 1 | 2 | 3;
  data?: Record<string, unknown>;
  /** Hidden quests/skills: the notification is GM-only until revealed. */
  hidden?: boolean;
}

/** A plain-language record of something the engine decided, given to the narrator. */
export interface EngineNote {
  kind: "check" | "move" | "time" | "item" | "skill" | "world" | "quest" | "rejected" | "info" | "combat";
  text: string;
  /** Rejected proposals are reported back so they are not narrated as having happened. */
  rejected?: boolean;
}

export class Tx {
  readonly base: GameState;
  state: GameState;
  events: GameEvent[] = [];
  notifications: Notification[] = [];
  notes: EngineNote[] = [];
  /** Things the world simulation produced that should become memories. */
  worldMemories: { text: string; importance: number; locationId?: string; participants: string[]; tags: string[]; visibility: string[] }[] = [];

  constructor(base: GameState) {
    this.base = base;
    this.state = cloneState(base);
  }

  emit(e: GameEvent) {
    applyEventMut(this.state, e);
    this.events.push(e);
  }

  notify(n: Notification) {
    this.notifications.push(n);
  }

  note(kind: EngineNote["kind"], text: string, rejected = false) {
    this.notes.push({ kind, text, rejected });
  }

  /** Stable, permanent ids: "npc_0007". Counters are part of state, so ids never repeat on a timeline. */
  nextId(kind: string): string {
    const n = (this.state.counters[kind] ?? 0) + 1;
    this.emit({ type: "counter.set", key: kind, value: n });
    return `${kind}_${String(n).padStart(4, "0")}`;
  }
}
