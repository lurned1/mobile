import { describe, expect, it } from "vitest";
import { applyEvents, cloneState } from "../src/engine/reducer";
import { Tx } from "../src/engine/tx";
import { Rng } from "../src/engine/rng";
import { DEFAULT_PROGRESSION } from "../src/engine/scenario";
import { successChance, totalXpForLevel, xpToNext } from "../src/engine/formulas";
import { completeQuest, giveItem, grantXp, proposeQuest, resolveCheck, setNpcStatus, takeItem, travel, advanceTime, createNpc, adjustRelationship, findPath, changeCurrency } from "../src/engine/ops";
import { initialState } from "./helpers";

describe("progression formulas", () => {
  it("experience requirements increase monotonically from level 1 to 100", () => {
    let prev = 0;
    for (let l = 1; l <= 100; l++) {
      const x = xpToNext(l, DEFAULT_PROGRESSION);
      expect(x).toBeGreaterThan(prev);
      prev = x;
    }
    expect(totalXpForLevel(100, DEFAULT_PROGRESSION)).toBeGreaterThan(totalXpForLevel(50, DEFAULT_PROGRESSION) * 2);
  });

  it("check chances stay within 3%–97% and rise with the attribute", () => {
    for (const d of ["easy", "moderate", "hard", "very_hard", "legendary"] as const) {
      let prev = 0;
      for (let a = 1; a <= 200; a += 7) {
        const c = successChance(a, d, 1, DEFAULT_PROGRESSION, "balanced");
        expect(c).toBeGreaterThanOrEqual(0.03);
        expect(c).toBeLessThanOrEqual(0.97);
        expect(c).toBeGreaterThanOrEqual(prev);
        prev = c;
      }
    }
  });

  it("levels up with carry-over and grants points", () => {
    const tx = new Tx(initialState());
    const before = tx.state.player.unspentAttr;
    grantXp(tx, xpToNext(1, tx.state.progression) + 5, "test");
    expect(tx.state.player.level).toBe(2);
    expect(tx.state.player.xp).toBe(5);
    expect(tx.state.player.unspentAttr).toBeGreaterThan(before);
  });
});

describe("event sourcing", () => {
  it("replaying a transaction's events reproduces its state exactly", () => {
    const base = initialState();
    const tx = new Tx(base);
    const rng = new Rng(42);
    for (let i = 0; i < 25; i++) resolveCheck(tx, rng, { description: "Train", attribute: "str", difficulty: "moderate" });
    travel(tx, rng, "Academy Archives");
    advanceTime(tx, rng, 60 * 30, "test");
    giveItem(tx, Object.keys(tx.state.items)[0], 2, "test");
    const replayed = applyEvents(cloneState(base), tx.events);
    expect(replayed).toEqual(tx.state);
  });

  it("the same seed gives the same dice", () => {
    const a = new Tx(initialState());
    const b = new Tx(initialState());
    const ra = resolveCheck(a, new Rng(7), { description: "x", attribute: "agi", difficulty: "hard" });
    const rb = resolveCheck(b, new Rng(7), { description: "x", attribute: "agi", difficulty: "hard" });
    expect(ra).toEqual(rb);
  });
});

describe("integrity rules", () => {
  it("never grants quest rewards twice", () => {
    const tx = new Tx(initialState());
    const q = proposeQuest(tx, { title: "Clean the Lecture Hall", objectives: ["Sweep"], difficulty: "easy" }, "user")!;
    const xp0 = tx.state.player.totalXp;
    expect(completeQuest(tx, q.id)).toBe(true);
    const xp1 = tx.state.player.totalXp;
    expect(completeQuest(tx, q.id)).toBe(false);
    expect(tx.state.player.totalXp).toBe(xp1);
    expect(xp1).toBeGreaterThan(xp0);
  });

  it("deduplicates quests by title", () => {
    const tx = new Tx(initialState());
    const a = proposeQuest(tx, { title: "Find the Missing Ledger", objectives: ["Search"] }, "ai");
    const b = proposeQuest(tx, { title: "Find the missing ledger!", objectives: ["Search"] }, "ai");
    expect(a).toBeDefined();
    expect(b?.id ?? a!.id).toBe(a!.id);
    expect(Object.values(tx.state.quests).filter((q) => /missing ledger/i.test(q.title))).toHaveLength(1);
  });

  it("rejects taking items the player does not have", () => {
    const tx = new Tx(initialState());
    expect(takeItem(tx, "Dragon Egg", 1, "test")).toBe(false);
    const first = tx.state.player.inventory[0];
    const name = tx.state.items[first.itemId].name;
    expect(takeItem(tx, name, first.qty + 5, "test")).toBe(false);
    expect(tx.state.player.inventory.find((i) => i.instanceId === first.instanceId)?.qty).toBe(first.qty);
  });

  it("rejects spending money the player does not have", () => {
    const tx = new Tx(initialState());
    const cur = tx.state.progression.currencies[0];
    const have = tx.state.player.currency[cur] ?? 0;
    expect(changeCurrency(tx, cur, -(have + 1), "test")).toBe(false);
    expect(tx.state.player.currency[cur] ?? 0).toBe(have);
  });

  it("dead characters stay dead and cannot be re-created by narration", () => {
    const tx = new Tx(initialState());
    expect(setNpcStatus(tx, "Osric Bell", "dead", "test")).toBe(true);
    expect(setNpcStatus(tx, "Osric Bell", "alive", "narration")).toBe(false);
    expect(createNpc(tx, { name: "Osric Bell" })).toBeUndefined();
    expect(tx.state.npcs["npc_osric"].status).toBe("dead");
  });

  it("time never runs backwards", () => {
    const tx = new Tx(initialState());
    expect(() => tx.emit({ type: "clock.set", minute: tx.state.minute - 10, reason: "test" })).toThrow();
  });

  it("travel takes the route's time and cannot reach unconnected places instantly", () => {
    const tx = new Tx(initialState());
    const start = tx.state.minute;
    const r = travel(tx, new Rng(1), "Gate Market");
    expect(r?.ok).toBe(true);
    const path = findPath(initialState(), "loc_dorm_room", "loc_city_gate_market");
    expect(path).not.toBeNull();
    expect(tx.state.minute - start).toBeGreaterThanOrEqual(Math.floor(path!.minutes * 0.8));
    expect(tx.state.player.locationId).toBe("loc_city_gate_market");
  });

  it("relationship changes are capped per turn and always carry a reason", () => {
    const tx = new Tx(initialState());
    adjustRelationship(tx, "npc_elias", "player", { trust: 90 }, "A huge favor", 5);
    const rel = tx.state.relationships["npc_elias>player"];
    expect(rel.dims.trust).toBeLessThanOrEqual(18 + 15);
    expect(rel.history.at(-1)?.reason).toBe("A huge favor");
  });

  it("missing a scheduled meeting is noticed automatically", () => {
    const tx = new Tx(initialState());
    const trust0 = tx.state.relationships["npc_elias>player"].dims.trust;
    advanceTime(tx, new Rng(3), 60 * 24 * 3, "waiting");
    const thread = Object.values(tx.state.threads).find((t) => t.type === "meeting");
    expect(thread?.status).not.toBe("open");
    expect(tx.state.relationships["npc_elias>player"].dims.trust).toBeLessThan(trust0);
  });
});
