/**
 * Everwake as a claude.ai artifact. Everything the local server does runs in
 * this page: the engine, memory retrieval, SQLite (WASM) and the API routes.
 * Claude is reached with the `sample` capability (the viewer's own plan) and
 * the database is saved to the `db` capability in the viewer's private area.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { zipSync } from "fflate";
import { App } from "../web/App";
import "../web/styles.css";
import { setTransport } from "../web/api";
import { setSaveFile, setSyncStatus } from "../web/platform";
import { Repo } from "../db/repo";
import { Secrets } from "../ai/registry";
import { DemoProvider } from "../ai/providers/demo";
import { GameError, GameService } from "../game/service";
import { createApp } from "../server/app";
import academy from "../../scenarios/northern-academy.json";
import { openWasmDb, type WasmDb } from "./wasmDb";
import { CloudStore, SaveConflictError } from "./cloudStore";
import { SampleProvider } from "./sampleProvider";

/* eslint-disable @typescript-eslint/no-explicit-any */
const claude = (window as any).claude as { use(name: string): Promise<any> } | undefined;
const use = async (name: string): Promise<any> => {
  try {
    return claude?.use ? await claude.use(name) : null;
  } catch {
    return null;
  }
};

const statusEl = document.getElementById("boot-status")!;
const say = (t: string) => (statusEl.textContent = t);

async function boot() {
  say("Loading the game engine…");
  const capsP = Promise.all([use("db"), use("user"), use("sample"), use("downloads")]);
  const sqlite3 = await sqlite3InitModule();

  say("Connecting to your saved adventures…");
  const [dbCap, userCap, sample, downloads] = await capsP;
  const uid: string | null = userCap ? await userCap.id().catch(() => null) : null;
  const store = dbCap && uid ? new CloudStore(dbCap, uid) : null;

  let image: Uint8Array | null = null;
  if (store) image = await store.load((done, total) => say(`Loading your adventures… ${Math.round((done / total) * 100)}%`));
  const db = openWasmDb(sqlite3, image);

  const svc = new GameService(new Repo(db), new Secrets("unused"), {
    builtinScenarios: [academy],
    defaultProvider: sample ? "claude" : "demo",
    providerOverride: (ai) => (ai.provider === "claude" && sample ? new SampleProvider(sample, { main: ai.mainModel, utility: ai.utilityModel }) : new DemoProvider()),
  });

  const app = createApp(svc, {
    mode: "artifact",
    backup: async () => {
      if (!downloads) throw new GameError("Downloads are not available in this view.");
      const stamp = new Date().toISOString().slice(0, 10);
      try {
        await downloads.save({ filename: `everwake-backup-${stamp}.zip`, data: zipSync({ "everwake.db": db.export() }) });
      } catch (e) {
        if ((e as { code?: string }).code === "declined") return "Backup cancelled";
        throw new GameError(`The backup could not be saved (${(e as { code?: string }).code ?? "error"}).`);
      }
      return "Backup downloaded (a .zip holding the SQLite database)";
    },
  });
  setTransport((url, init) => Promise.resolve(app.fetch(new Request(new URL(url, "https://everwake.local"), init))));
  setSaveFile(async (filename, data) => {
    if (!downloads) throw new Error("downloads are not available in this view");
    await downloads.save({ filename, data });
  });

  startSaving(db, store);

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  document.getElementById("boot")?.remove();
}

function startSaving(db: WasmDb, store: CloudStore | null) {
  if (!store) {
    setSyncStatus({ state: "error", detail: "Saving isn't available in this view. Open Everwake on claude.ai while signed in to keep your progress." });
    return;
  }
  setSyncStatus({ state: "saved" });
  let savedVersion = db.version;
  let saving = false;
  let stopped = false;
  let failures = 0;
  let waitUntil = 0;

  const tick = async () => {
    if (saving || stopped || db.version === savedVersion || db.inTransaction || Date.now() < waitUntil) return;
    saving = true;
    const v = db.version;
    setSyncStatus({ state: "saving" });
    try {
      await store.save(db.export());
      savedVersion = v;
      failures = 0;
      setSyncStatus({ state: db.version === savedVersion ? "saved" : "saving" });
    } catch (e) {
      if (e instanceof SaveConflictError) {
        stopped = true;
        setSyncStatus({ state: "conflict", detail: "Everwake was saved from another tab or device. To avoid overwriting it, this copy stopped saving. Reload the page to continue from the latest save." });
      } else {
        failures++;
        waitUntil = Date.now() + Math.min(60_000, 2000 * 2 ** failures);
        const quota = (e as { code?: string }).code === "quota_exceeded";
        setSyncStatus({ state: "error", detail: quota ? "Your save storage is full. Export and delete old adventures to free space." : failures >= 3 ? "Saving keeps failing. Your progress is safe in this tab; keep it open and it will retry." : undefined });
      }
    } finally {
      saving = false;
    }
  };
  setInterval(tick, 1500);
  window.addEventListener("beforeunload", (e) => {
    if (db.version !== savedVersion && !stopped) e.preventDefault();
  });
}

boot().catch((e) => {
  console.error(e);
  say(`Everwake could not start: ${(e as Error)?.message ?? String(e)}`);
});
