import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { openDb } from "../src/db/db";
import type { SqlDb as Db } from "../src/db/schema";
import { openWasmDb } from "../src/artifact/wasmDb";
import { Repo } from "../src/db/repo";
import { Secrets } from "../src/ai/registry";
import { DemoProvider } from "../src/ai/providers/demo";
import { GameService } from "../src/game/service";
import { buildInitialState } from "../src/engine/scenario";

export const SCENARIOS = path.resolve("scenarios");
export const academy = () => JSON.parse(fs.readFileSync(path.join(SCENARIOS, "northern-academy.json"), "utf8"));

export const CHARACTER = { name: "Rhen Ashby", age: "17", background: "Scholarship student from the frontier.", attrs: { int: 13, per: 12, cha: 9 } };

export function initialState() {
  return buildInitialState(academy(), CHARACTER, "test").state;
}

// EVERWAKE_TEST_DRIVER=wasm runs every test against the browser's SQLite WASM driver.
const wasm = process.env.EVERWAKE_TEST_DRIVER === "wasm" ? await (await import("@sqlite.org/sqlite-wasm")).default() : null;

export function makeService(file = ":memory:"): { svc: GameService; db: Db; repo: Repo } {
  const db = wasm ? openWasmDb(wasm) : openDb(file);
  const repo = new Repo(db);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "everwake-test-"));
  const svc = new GameService(repo, new Secrets(path.join(tmp, "secrets.json")), { scenariosDir: SCENARIOS, inlineMaintenance: true, providerOverride: () => new DemoProvider() });
  return { svc, db, repo };
}

export function newCampaign(svc: GameService) {
  return svc.createCampaign({ scenarioId: "northern-academy", character: CHARACTER });
}

export async function play(svc: GameService, id: string, text: string, mode = "auto") {
  return (await svc.playTurn(id, { mode: mode as never, text })).turn;
}

export function itemCount(svc: GameService, id: string, name: string) {
  const s = svc.repo.getHead(id).state;
  return s.player.inventory.filter((i) => s.items[i.itemId]?.name === name).reduce((a, i) => a + i.qty, 0);
}

export function clearFaults() {
  DemoProvider.faults.length = 0;
}
