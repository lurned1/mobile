/**
 * Everwake server entry point. Serves the API and (in production) the built UI.
 * Listens on 127.0.0.1 by default; set EVERWAKE_HOST=0.0.0.0 to play from a phone
 * on the same network (anyone on that network can then reach it).
 */
import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { openDb, backupDb } from "../db/db";
import { Repo } from "../db/repo";
import { Secrets } from "../ai/registry";
import { GameService } from "../game/service";
import { createApp } from "./app";

loadDotEnv(path.resolve(".env"));

const dataDir = path.resolve(process.env.EVERWAKE_DATA_DIR ?? "data");
fs.mkdirSync(dataDir, { recursive: true });
const dbFile = path.resolve(process.env.EVERWAKE_DB ?? path.join(dataDir, "everwake.db"));
const db = openDb(dbFile);
const svc = new GameService(new Repo(db), new Secrets(path.join(dataDir, "secrets.json")), { scenariosDir: path.resolve("scenarios") });
const app = createApp(svc, { mode: "local", backup: () => path.relative(process.cwd(), backupDb(db, path.join(dataDir, "backups"))) });

const webDir = path.resolve("dist/web");
if (fs.existsSync(webDir)) {
  app.use("/*", serveStatic({ root: path.relative(process.cwd(), webDir) }));
  app.get("*", (c) => c.html(fs.readFileSync(path.join(webDir, "index.html"), "utf8")));
} else {
  app.get("/", (c) => c.text("Everwake API is running. Start the UI with `npm run dev` (http://localhost:5173) or build it with `npm run build`."));
}

// Daily automatic backup (kept: last 10).
function rotateBackups() {
  try {
    const dir = path.join(dataDir, "backups");
    const f = backupDb(db, dir);
    const all = fs.readdirSync(dir).filter((x) => x.endsWith(".db")).sort();
    for (const old of all.slice(0, Math.max(0, all.length - 10))) fs.rmSync(path.join(dir, old));
    console.log(`[backup] ${path.relative(process.cwd(), f)}`);
  } catch (e) {
    console.error(`[backup] failed: ${(e as Error).message}`);
  }
}
if (process.env.EVERWAKE_BACKUPS !== "off") {
  rotateBackups();
  setInterval(rotateBackups, 24 * 3600 * 1000).unref();
}

const port = Number(process.env.EVERWAKE_PORT ?? 8787);
const hostname = process.env.EVERWAKE_HOST ?? "127.0.0.1";
serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`Everwake server on http://${hostname}:${port}  (database: ${path.relative(process.cwd(), dbFile)})`);
  if (hostname === "0.0.0.0") console.warn("Listening on all interfaces: anyone on your network can reach this server.");
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    db.close();
    process.exit(0);
  });
}

function loadDotEnv(file: string) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
