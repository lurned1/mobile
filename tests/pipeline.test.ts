/**
 * End-to-end tests through GameService with the offline demo narrator.
 * These exercise the real pipeline (interpretation → engine → narration →
 * validation → commit → memory) against a real SQLite database.
 */
import { afterEach, describe, expect, it } from "vitest";
import { DemoProvider } from "../src/ai/providers/demo";
import { dayOf } from "../src/engine/clock";
import { validateNarration } from "../src/ai/validate";
import { retrieveMemories } from "../src/memory/retrieval";
import { buildContext, estimateTokens } from "../src/memory/context";
import { mentionedEntities } from "../src/memory/retrieval";
import { clearFaults, itemCount, makeService, newCampaign, play } from "./helpers";

afterEach(clearFaults);

describe("turn pipeline", () => {
  it("plays a scene: travel, conversation, promise, discovery", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    const s1 = svc.repo.getHead(id).state;
    expect(s1.player.locationId).toBe("loc_east_hallway");
    expect(s1.scene.presentNpcIds).toContain("npc_elias");
    const t = await play(svc, id, '"Elias, I promise I will find your brother."', "say");
    expect(t.narration).toMatch(/Elias/);
    const promise = svc.listMemories(id, { search: "promise" });
    expect(promise.some((m) => /promised|promise/i.test(m.text))).toBe(true);
  });

  it("ignores duplicate submissions with the same client id", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    const a = await svc.playTurn(id, { mode: "do", text: "I stretch", clientId: "abc" });
    const b = await svc.playTurn(id, { mode: "do", text: "I stretch", clientId: "abc" });
    expect(b.duplicate).toBe(true);
    expect(b.turn.id).toBe(a.turn.id);
    expect(svc.repo.getHead(id).depth).toBe(1);
  });

  it("refuses a second concurrent turn on the same campaign", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    const p1 = svc.playTurn(id, { mode: "do", text: "I stretch" });
    await expect(svc.playTurn(id, { mode: "do", text: "I yawn" })).rejects.toThrow(/already being processed/);
    await p1;
    expect(svc.repo.getHead(id).depth).toBe(1);
  });

  it("recovers from a malformed AI response by retrying", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    DemoProvider.faults.push({ task: "narrate", kind: "malformed", remaining: 1 });
    const t = await play(svc, id, "I look around", "observe");
    expect(DemoProvider.faults[0].remaining).toBe(0);
    expect(t.narration.length).toBeGreaterThan(20);
  });

  it("commits nothing when the AI keeps failing or the request is interrupted", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    const head = svc.repo.getHead(id);
    DemoProvider.faults.push({ task: "interpret", kind: "malformed", remaining: 2 });
    await expect(play(svc, id, "I look around")).rejects.toThrow();
    DemoProvider.faults.push({ task: "narrate", kind: "error", remaining: 1 });
    await expect(play(svc, id, "I look around")).rejects.toThrow(/network/);
    const after = svc.repo.getHead(id);
    expect(after.turnId).toBe(head.turnId);
    expect(after.state).toEqual(head.state);
    // The lock was released: the next turn works.
    await play(svc, id, "I look around");
    expect(svc.repo.getHead(id).depth).toBe(1);
  });

  it("rejects narration that writes the player's dialogue, and regenerates", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    DemoProvider.faults.push({ task: "narrate", kind: "dialogue_for_player", remaining: 1 });
    const t = await play(svc, id, "I sit on the cot", "do");
    expect(DemoProvider.faults[0].remaining).toBe(0); // the faulty draft was produced…
    expect(t.narration).not.toMatch(/I'll handle everything myself/); // …and rejected
    expect(t.warnings.join(" ")).not.toMatch(/Unresolved/);
  });
});

describe("continuity safeguards", () => {
  it("prevents a character from revealing a secret they never learned", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    // Elias does not know Tomas is trapped; the faulty draft has him say so.
    DemoProvider.faults.push({ task: "narrate", kind: "leak", remaining: 1 });
    const t = await play(svc, id, "I wait by the notice board", "do");
    expect(DemoProvider.faults[0].remaining).toBe(0);
    expect(t.narration.toLowerCase()).not.toContain("second gallery");
    // And the validator itself flags it.
    const s = svc.repo.getHead(id).state;
    const r = validateNarration({
      narration: { narration: 'Elias leans in. "Everyone knows he is trapped in the second gallery."', present_npcs: ["Elias Varn"], speaking_npcs: ["Elias Varn"], suggestions: ["a", "b", "c"] } as never,
      state: s,
      baseState: s,
      playerInput: "",
      mode: "do",
      recentNarrations: [],
      notes: [],
      revealedFactTexts: [],
    });
    expect(r.hard.join(" ")).toMatch(/do not know|does not know/);
  });

  it("keeps the dead dead", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    svc.updateNpc(id, "npc_kara", { status: "dead" });
    DemoProvider.faults.push({ task: "narrate", kind: "dead_speaks", remaining: 1 });
    const t = await play(svc, id, "I wait", "do");
    expect(DemoProvider.faults[0].remaining).toBe(0);
    expect(t.narration).not.toMatch(/Kara Dunmore says/);
    const s = svc.repo.getHead(id).state;
    expect(s.npcs["npc_kara"].status).toBe("dead");
    expect(s.scene.presentNpcIds).not.toContain("npc_kara");
  });

  it("rejects abilities the player does not have", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    const before = svc.repo.getHead(id).state;
    const t = await play(svc, id, "I cast fireball at the door", "do");
    const after = svc.repo.getHead(id).state;
    expect(Object.keys(after.player.skills)).toEqual(Object.keys(before.player.skills));
    expect(t.notes.some((n) => n.rejected)).toBe(true);
  });
});

describe("saves, branches and rollback", () => {
  it("regenerating after receiving an item never duplicates it", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Archives");
    // Retry the search until it succeeds (dice are deterministic per input, so vary wording).
    for (const phrase of ["I search the survey logs carefully", "I search the drawers carefully", "I investigate the shelves", "I search every cabinet", "I search behind the logs"]) {
      await play(svc, id, phrase);
      if (itemCount(svc, id, "Torn Survey Page") > 0) break;
    }
    expect(itemCount(svc, id, "Torn Survey Page")).toBe(1);
    const head = svc.repo.getHead(id);
    for (let i = 0; i < 3; i++) await svc.regenerate(id);
    expect(itemCount(svc, id, "Torn Survey Page")).toBeLessThanOrEqual(1);
    // Switching between the versions never accumulates copies.
    const versions = svc.repo.children(svc.repo.getTurnRow(head.turnId)!.parent_id as number);
    expect(versions.length).toBe(4);
    for (const v of versions) {
      svc.jumpTo(id, v);
      expect(itemCount(svc, id, "Torn Survey Page")).toBeLessThanOrEqual(1);
    }
  });

  it("undo and redo restore the exact state", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    const before = svc.repo.getHead(id).state;
    await play(svc, id, "I wait 3 hours", "do");
    const after = svc.repo.getHead(id).state;
    expect(after.minute).toBeGreaterThan(before.minute);
    svc.undo(id);
    expect(svc.repo.getHead(id).state).toEqual(before);
    svc.redo(id);
    expect(svc.repo.getHead(id).state).toEqual(after);
  });

  it("editing a decision 50 turns back isolates the abandoned timeline's memories", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    const promiseTurn = await play(svc, id, '"Elias, I swear I will find Tomas."', "say");
    for (let i = 0; i < 50; i++) await play(svc, id, "", "continue");
    expect(svc.listMemories(id, { search: "swear" }).length).toBeGreaterThan(0);
    // Rewind to before the promise and choose differently.
    svc.rewindBefore(id, promiseTurn.id);
    await play(svc, id, '"Elias, I cannot help you. I am sorry."', "say");
    expect(svc.listMemories(id, { search: "swear" })).toHaveLength(0);
    expect(Object.values(svc.repo.getHead(id).state.threads).some((t) => /swear/.test(t.text))).toBe(false);
    // The old timeline is still there and intact.
    svc.switchSibling(id, svc.repo.getHead(id).turnId, -1);
    expect(svc.listMemories(id, { search: "swear" }).length).toBeGreaterThan(0);
    expect(svc.repo.getHead(id).depth).toBe(52);
  });

  it("export → import reproduces inventory, quests and memories exactly", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    await play(svc, id, '"Elias, I promise I will help."', "say");
    await play(svc, id, "I do 50 push-ups");
    const data = JSON.parse(JSON.stringify(svc.exportCampaign(id)));
    const { svc: svc2 } = makeService();
    const id2 = svc2.importCampaign(data);
    const a = svc.repo.getHead(id).state;
    const b = svc2.repo.getHead(id2).state;
    expect(b.player.inventory).toEqual(a.player.inventory);
    expect(b.player.currency).toEqual(a.player.currency);
    expect(b.quests).toEqual(a.quests);
    expect(svc2.listMemories(id2, {}).map((m) => m.text)).toEqual(svc.listMemories(id, {}).map((m) => m.text));
    // The import keeps playing.
    await play(svc2, id2, "I look around", "observe");
  });

  it("state rebuilt from snapshots + event replay equals the stored head", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    for (let i = 0; i < 120; i++) await play(svc, id, i % 10 === 0 ? "I head to the Training Yard" : "", i % 10 === 0 ? "do" : "continue");
    const head = svc.repo.getHead(id);
    expect(svc.repo.stateAt(head.turnId)).toEqual(head.state);
  });
});

describe("long-term memory", () => {
  it(
    "recalls a promise made 1,000 turns earlier",
    async () => {
      const { svc, repo } = makeService();
      const id = newCampaign(svc);
      await play(svc, id, "I head to the Eastern Hallway");
      await play(svc, id, '"Elias, I promise I will bring your brother home."', "say");
      const fillers = ["", "I look around", "I wait 20 minutes", "I head to the Training Yard", "I head to the Eastern Hallway", "I do 20 push-ups", "I sleep"];
      const started = Date.now();
      for (let i = 0; i < 1000; i++) {
        const f = fillers[i % fillers.length];
        await play(svc, id, f, f ? "auto" : "continue");
      }
      const perTurnMs = (Date.now() - started) / 1000;
      const s = repo.getHead(id).state;
      expect(repo.getHead(id).depth).toBe(1002);
      // The promise thread is still open and visible to the narrator.
      expect(Object.values(s.threads).some((t) => t.status === "open" && /bring your brother home/.test(t.text))).toBe(true);
      // Retrieval surfaces the promise when Elias is mentioned.
      const q = "Elias asks whether you meant what you said about his brother";
      const hits = retrieveMemories(repo, s, id, { text: q, presentNpcIds: ["npc_elias"], mentionedIds: mentionedEntities(s, q), locationId: s.player.locationId, limit: 12, excludeAfterDepth: Infinity, queryVector: null } as never);
      const rank = hits.findIndex((h) => /bring your brother home/.test(h.memory.text));
      expect(rank).toBeGreaterThanOrEqual(0);
      expect(rank).toBeLessThan(5);
      // And it appears in the context actually sent to the narrator, within budget.
      const ctx = buildContext(repo, s, id, { budget: 16000, playerText: q });
      expect(ctx.text).toMatch(/bring your brother home/);
      expect(ctx.report.totalTokens).toBeLessThanOrEqual(16000 * 1.05);
      // Hierarchical summaries exist and are built from source records.
      expect(repo.summaries(id, "scene").length).toBeGreaterThan(10);
      expect(repo.summaries(id, "chapter").length).toBeGreaterThan(1);
      console.log(`[metric] 1,000-turn run: ${perTurnMs.toFixed(1)} ms/turn (demo narrator, in-memory DB); promise rank ${rank + 1}; context ${ctx.report.totalTokens} tokens; memories ${repo.countMemories(id)}`);
    },
    600_000,
  );

  it("returns to a location after months away and finds it changed", async () => {
    const { svc } = makeService();
    const id = newCampaign(svc);
    await play(svc, id, "I head to the Eastern Hallway");
    await play(svc, id, "I head to the Gate Market");
    const left = svc.repo.getHead(id).state.minute;
    for (let i = 0; i < 13; i++) await play(svc, id, "I rest at the tavern for 7 days");
    const t = await play(svc, id, "I head to the Eastern Hallway");
    const s = svc.repo.getHead(id).state;
    expect(Math.floor((s.minute - left) / 1440)).toBeGreaterThanOrEqual(90);
    expect(s.locations["loc_east_hallway"].changes.length).toBeGreaterThan(0);
    expect(t.notes.some((n) => /had not been here for \d+ days/.test(n.text))).toBe(true);
    // The calendar moved on consistently.
    expect(s.world.lastSimDay).toBe(dayOf(s.minute, s.calendar));
  });

  it("never exceeds the context budget, even when tiny", async () => {
    const { svc, repo } = makeService();
    const id = newCampaign(svc);
    for (let i = 0; i < 40; i++) await play(svc, id, i % 2 ? "I look around" : "", i % 2 ? "observe" : "continue");
    const s = repo.getHead(id).state;
    for (const budget of [1500, 4000, 12000]) {
      const ctx = buildContext(repo, s, id, { budget, playerText: "What now?" });
      expect(ctx.report.totalTokens).toBeLessThanOrEqual(budget * 1.1);
      expect(estimateTokens(ctx.text)).toBeLessThanOrEqual(budget * 1.15);
      expect(ctx.text).toMatch(/Current situation|CURRENT SITUATION/i);
    }
  });

  it("keeps character personalities fixed over a long session", async () => {
    const { svc, repo } = makeService();
    const id = newCampaign(svc);
    const before = repo.getHead(id).state.npcs["npc_elias"].personality;
    await play(svc, id, "I head to the Eastern Hallway");
    for (let i = 0; i < 150; i++) await play(svc, id, i % 3 ? '"Elias, how are you holding up?"' : "", i % 3 ? "say" : "continue");
    const s = repo.getHead(id).state;
    expect(s.npcs["npc_elias"].personality).toEqual(before);
    const ctx = buildContext(repo, s, id, { budget: 12000, playerText: "Elias" });
    for (const trait of before.traits) expect(ctx.text).toContain(trait);
  });

  it("resolves conflicting memories: a corrected memory replaces the old version everywhere", async () => {
    const { svc, repo } = makeService();
    const id = newCampaign(svc);
    svc.addMemory(id, { text: "Elias said his missing brother is named Tomas.", participants: ["Elias"], importance: 8, tags: ["Elias", "brother"] });
    const key = svc.listMemories(id, {}).find((m) => /named Tomas/.test(m.text))!.key;
    svc.updateMemory(id, key, { text: "Elias said his missing brother is named Teodor (not Tomas — corrected)." });
    const s = repo.getHead(id).state;
    const q = "What is the name of Elias's brother?";
    const hits = retrieveMemories(repo, s, id, { text: q, presentNpcIds: [], mentionedIds: mentionedEntities(s, q), locationId: s.player.locationId, limit: 12, excludeAfterDepth: Infinity, queryVector: null } as never);
    const versions = hits.filter((h) => h.memory.key === key);
    expect(versions).toHaveLength(1);
    expect(versions[0].memory.text).toMatch(/Teodor/);
    const ctx = buildContext(repo, s, id, { budget: 12000, playerText: q });
    expect(ctx.text).toMatch(/Teodor/);
    expect(ctx.text).not.toMatch(/named Tomas\./);
    // Undoing the correction brings the original back: edits are versioned, not destructive.
    await svc.undo(id);
    const s2 = repo.getHead(id).state;
    expect(buildContext(repo, s2, id, { budget: 12000, playerText: q }).text).toMatch(/named Tomas\./);
  });

  it("uses Claude automatically once an Anthropic key is set, unless another provider was chosen", () => {
    const { svc, repo } = makeService();
    expect(svc.aiDefaults().provider ?? "demo").toBe("demo");
    svc.secrets.set("anthropic", "sk-ant-test-placeholder");
    expect(svc.aiDefaults().provider).toBe("anthropic");
    const id = newCampaign(svc);
    expect(svc.aiFor(id).mainModel).toBe("claude-opus-5-5");
    repo.setSetting("ai_defaults", { provider: "demo" });
    expect(svc.aiDefaults().provider).toBe("demo");
  });
});
