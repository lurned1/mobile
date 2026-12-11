/**
 * The artifact build's moving parts, run in Node: the Claude `sample` provider
 * (fed by a stand-in that answers like Claude would, as JSON text) driving the
 * real turn pipeline on the WASM SQLite driver, and a save → reopen round trip
 * of the database image.
 */
import { describe, expect, it } from "vitest";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { openWasmDb } from "../src/artifact/wasmDb";
import { SampleProvider } from "../src/artifact/sampleProvider";
import { Repo } from "../src/db/repo";
import { Secrets } from "../src/ai/registry";
import { DemoProvider } from "../src/ai/providers/demo";
import { GameService } from "../src/game/service";
import { AiRefusalError, AiUnavailableError, type LLMRequest } from "../src/ai/providers/types";
import { academy, CHARACTER } from "./helpers";

const sqlite3 = await sqlite3InitModule();

/** Answers the way the sample capability does: text that contains the JSON. */
function fakeSample(log: { prompts: string[]; tiers: string[] }, opts: { fail?: { code: string; reason?: string } } = {}) {
  const demo = new DemoProvider();
  let pending: LLMRequest<unknown> | null = null;
  const fn = async (input: string, o?: Record<string, unknown>) => {
    if (opts.fail) throw { ...opts.fail, message: opts.fail.code };
    log.prompts.push(input);
    log.tiers.push(String(o?.modelTier));
    const r = await demo.generateJSON(pending!);
    return { text: "Here you go:\n```json\n" + JSON.stringify(r.data) + "\n```", truncated: false, modelTierApplied: String(o?.modelTier) };
  };
  // The demo narrator needs the structured request; capture it on the way through.
  const wrap = (p: SampleProvider) => ({
    name: p.name,
    generateJSON: <T,>(req: LLMRequest<T>) => {
      pending = req as LLMRequest<unknown>;
      return p.generateJSON(req);
    },
  });
  return { fn, wrap };
}

function service(provider: (ai: { mainModel: string; utilityModel: string }) => unknown, image?: Uint8Array) {
  const db = openWasmDb(sqlite3, image);
  const svc = new GameService(new Repo(db), new Secrets("/nonexistent/secrets.json"), {
    builtinScenarios: [academy()],
    defaultProvider: "claude",
    inlineMaintenance: true,
    providerOverride: provider as never,
  });
  return { db, svc };
}

describe("artifact build", () => {
  it("plays turns through Claude's sample capability with the right tiers, and the saved image reopens intact", async () => {
    const log = { prompts: [] as string[], tiers: [] as string[] };
    const fake = fakeSample(log);
    const { db, svc } = service((ai) => fake.wrap(new SampleProvider(fake.fn, { main: ai.mainModel, utility: ai.utilityModel })));
    const id = svc.createCampaign({ scenarioId: "northern-academy", character: CHARACTER });
    expect(svc.aiFor(id).provider).toBe("claude");
    await svc.playTurn(id, { mode: "auto", text: "I walk to the archives." });
    await svc.playTurn(id, { mode: "say", text: "Elias, what did you find?" });
    // Interpretation runs on the quick tier, narration on the default tier, and every prompt states the JSON shape.
    expect(log.tiers).toContain("quick");
    expect(log.tiers).toContain("default");
    expect(log.prompts.every((p) => p.includes("JSON schema"))).toBe(true);
    const before = svc.view(id);

    const reopened = service(() => new DemoProvider(), db.export()).svc;
    const after = reopened.view(id);
    expect(after.turns.map((t) => t.narration)).toEqual(before.turns.map((t) => t.narration));
    expect(after.state.player).toEqual(before.state.player);
    expect(reopened.repo.countMemories(id)).toBe(svc.repo.countMemories(id));
  });

  it("maps capability failures to errors the game already handles, saving nothing", async () => {
    for (const [fail, kind] of [
      [{ code: "rate_limited", reason: "usage_limit" }, AiUnavailableError],
      [{ code: "refused" }, AiRefusalError],
      [{ code: "not_granted" }, AiUnavailableError],
    ] as const) {
      const fake = fakeSample({ prompts: [], tiers: [] }, { fail });
      const { svc } = service((ai) => fake.wrap(new SampleProvider(fake.fn, { main: ai.mainModel, utility: ai.utilityModel })));
      const id = svc.createCampaign({ scenarioId: "northern-academy", character: CHARACTER });
      const turnsBefore = svc.view(id).turns.length;
      await expect(svc.playTurn(id, { mode: "auto", text: "I look around." })).rejects.toBeInstanceOf(kind);
      expect(svc.view(id).turns.length).toBe(turnsBefore);
    }
  });
});
