/**
 * HTTP API. Thin: every rule lives in GameService/engine. API keys are write-only
 * here — the client can set or clear them and learn whether one is configured,
 * never read them back.
 */
import { Hono, type Context } from "hono";
import { ZodError } from "zod";
import { randomHex } from "../shared/bytes";
import { PROVIDER_DEFAULTS, resolveAi, type SecretName } from "../ai/registry";
import { AiRefusalError, AiUnavailableError, AiFormatError } from "../ai/providers/types";
import { DEFAULT_ATTRIBUTES } from "../engine/scenario";
import { GameError, type GameService, type SystemAction } from "../game/service";
import { ConflictError } from "../db/repo";
import type { AiSettings } from "../shared/api";

const SECRET_NAMES: SecretName[] = ["anthropic", "openai", "openrouter", "gemini", "local_base_url"];

export interface AppOptions {
  /** "local": Node server with API keys. "artifact": runs inside a claude.ai artifact. */
  mode?: "local" | "artifact";
  /** Writes a full backup and returns a description of where it went. */
  backup?: () => string | Promise<string>;
}

export function createApp(svc: GameService, opts: AppOptions = {}) {
  const mode = opts.mode ?? "local";
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof GameError) return c.json({ error: err.message }, err.status as 400);
    if (err instanceof ConflictError) return c.json({ error: "The story changed while this turn was being written. Reload and try again." }, 409);
    if (err instanceof ZodError) return c.json({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    if (err instanceof AiRefusalError) return c.json({ error: `The AI model declined this turn: ${err.message}. Nothing was saved.` }, 422);
    if (err instanceof AiUnavailableError) return c.json({ error: `The AI provider is unavailable: ${err.message}. Nothing was saved; try again.` }, 503);
    if (err instanceof AiFormatError) return c.json({ error: `The AI returned unusable output twice: ${err.message}. Nothing was saved; try again.` }, 502);
    console.error(err);
    return c.json({ error: `Unexpected error: ${err.message}. Nothing was saved.` }, 500);
  });

  const body = async <T>(c: Context): Promise<T> => {
    try {
      return (await c.req.json()) as T;
    } catch {
      throw new GameError("Request body must be JSON.");
    }
  };
  const id = (c: Context) => c.req.param("id")!;
  const num = (c: Context, name: string) => {
    const v = Number(c.req.param(name));
    if (!Number.isInteger(v)) throw new GameError(`Invalid ${name}`);
    return v;
  };
  const exists = (c: Context) => {
    if (!svc.repo.campaignExists(id(c))) throw new GameError("Campaign not found", 404);
    return id(c);
  };

  // ------------------------------------------------------------- meta / settings
  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/settings", (c) =>
    c.json({
      ai: resolveAi(svc.aiDefaults()),
      mode,
      providers: Object.fromEntries(Object.entries(PROVIDER_DEFAULTS).filter(([k]) => (mode === "artifact" ? k === "claude" || k === "demo" : k !== "claude"))),
      keys: mode === "artifact" ? {} : svc.secrets.status(),
      ui: svc.repo.getSetting("ui", {}),
    }),
  );
  app.put("/api/settings", async (c) => {
    const b = await body<{ ai?: Partial<AiSettings>; ui?: unknown }>(c);
    if (b.ai) svc.repo.setSetting("ai_defaults", { ...svc.repo.getSetting("ai_defaults", {}), ...b.ai });
    if (b.ui) svc.repo.setSetting("ui", b.ui);
    return c.json({ ok: true });
  });
  app.put("/api/keys/:name", async (c) => {
    const name = c.req.param("name") as SecretName;
    if (!SECRET_NAMES.includes(name)) throw new GameError("Unknown key name");
    const b = await body<{ value: string | null }>(c);
    svc.secrets.set(name, b.value?.trim() || null);
    return c.json({ keys: svc.secrets.status() });
  });

  // ------------------------------------------------------------------ scenarios
  app.get("/api/scenarios", (c) => c.json(svc.listScenarios()));
  app.get("/api/scenarios/:sid", (c) => {
    const sc = svc.getScenario(c.req.param("sid"));
    // The character creator needs the attribute list even when a scenario uses the defaults.
    return c.json({ ...sc, resolvedAttributes: sc.progression.attributes?.length ? sc.progression.attributes : DEFAULT_ATTRIBUTES });
  });
  app.post("/api/scenarios", async (c) => c.json(svc.saveCustomScenario(await body(c))));
  app.delete("/api/scenarios/:sid", (c) => {
    svc.deleteCustomScenario(c.req.param("sid"));
    return c.json({ ok: true });
  });
  app.post("/api/scenarios/generate", async (c) => c.json(await svc.generateScenario(await body(c))));

  // ------------------------------------------------------------------ campaigns
  app.get("/api/campaigns", (c) => c.json(svc.repo.listCampaigns()));
  app.post("/api/campaigns", async (c) => c.json({ id: svc.createCampaign(await body(c)) }));
  app.post("/api/campaigns/import", async (c) => c.json({ id: svc.importCampaign(await body(c)) }));
  app.get("/api/campaigns/:id", (c) => c.json(svc.view(exists(c), { turns: Number(c.req.query("turns") ?? 60), gm: c.req.query("gm") === "1" })));
  app.patch("/api/campaigns/:id", async (c) => {
    const b = await body<{ title?: string }>(c);
    if (b.title?.trim()) svc.repo.renameCampaign(exists(c), b.title.trim().slice(0, 120));
    return c.json({ ok: true });
  });
  app.delete("/api/campaigns/:id", (c) => {
    svc.repo.deleteCampaign(exists(c));
    return c.json({ ok: true });
  });
  app.post("/api/campaigns/:id/duplicate", async (c) => {
    const b = await body<{ title?: string }>(c).catch(() => ({}) as { title?: string });
    const src = exists(c);
    const newId = `c_${randomHex(6)}`;
    const title = b.title?.trim() || `${svc.repo.listCampaigns().find((x) => x.id === src)?.title ?? "Campaign"} (copy)`;
    svc.repo.duplicateCampaign(src, newId, title);
    return c.json({ id: newId });
  });
  app.get("/api/campaigns/:id/export", (c) => {
    const data = svc.exportCampaign(exists(c));
    c.header("Content-Disposition", `attachment; filename="everwake-${id(c)}.json"`);
    return c.json(data);
  });
  app.get("/api/campaigns/:id/turns", (c) => c.json(svc.olderTurns(exists(c), Number(c.req.query("before") ?? 0), Number(c.req.query("limit") ?? 40))));
  app.get("/api/campaigns/:id/usage", (c) => c.json(svc.repo.usageSummary(exists(c))));

  // ------------------------------------------------------------------- play
  app.post("/api/campaigns/:id/turn", async (c) => {
    const b = await body<{ mode: string; text: string; clientId?: string }>(c);
    return c.json(await svc.playTurn(exists(c), { mode: (b.mode ?? "auto") as never, text: String(b.text ?? "").slice(0, 4000), clientId: b.clientId }));
  });
  app.post("/api/campaigns/:id/system", async (c) => {
    const b = await body<{ action: SystemAction; clientId?: string }>(c);
    return c.json(svc.systemAction(exists(c), b.action, b.clientId ?? null));
  });
  app.post("/api/campaigns/:id/undo", (c) => {
    svc.undo(exists(c));
    return c.json({ ok: true });
  });
  app.post("/api/campaigns/:id/redo", (c) => {
    svc.redo(exists(c));
    return c.json({ ok: true });
  });
  app.post("/api/campaigns/:id/regenerate", async (c) => {
    const b = await body<{ turnId?: number }>(c).catch(() => ({}) as { turnId?: number });
    return c.json(await svc.regenerate(exists(c), b.turnId));
  });
  app.post("/api/campaigns/:id/turns/:turn/sibling", async (c) => {
    const b = await body<{ direction: number }>(c);
    svc.switchSibling(exists(c), num(c, "turn"), b.direction < 0 ? -1 : 1);
    return c.json({ ok: true });
  });
  app.post("/api/campaigns/:id/turns/:turn/jump", (c) => {
    svc.jumpTo(exists(c), num(c, "turn"));
    return c.json({ ok: true });
  });
  app.post("/api/campaigns/:id/turns/:turn/rewind", (c) => {
    svc.rewindBefore(exists(c), num(c, "turn"));
    return c.json({ ok: true });
  });
  app.put("/api/campaigns/:id/turns/:turn/narration", async (c) => {
    const b = await body<{ narration: string }>(c);
    svc.editNarration(exists(c), num(c, "turn"), String(b.narration ?? ""));
    return c.json({ ok: true });
  });
  app.get("/api/campaigns/:id/turns/:turn/context", (c) => c.json(svc.contextFor(exists(c), num(c, "turn"))));
  app.get("/api/campaigns/:id/timeline", (c) => c.json(svc.timeline(exists(c))));

  // -------------------------------------------------------- memory & world edits
  app.get("/api/campaigns/:id/memories", (c) => {
    const q = c.req.query();
    return c.json(svc.listMemories(exists(c), { search: q.search, status: q.status, npc: q.npc, pinned: q.pinned === "1" ? true : undefined, limit: Number(q.limit ?? 100), offset: Number(q.offset ?? 0) }));
  });
  app.get("/api/campaigns/:id/memories/:key/history", (c) => c.json(svc.repo.memoryHistory(exists(c), c.req.param("key"))));
  app.post("/api/campaigns/:id/memories", async (c) => {
    svc.addMemory(exists(c), await body(c));
    return c.json({ ok: true });
  });
  app.patch("/api/campaigns/:id/memories/:key", async (c) => {
    svc.updateMemory(exists(c), c.req.param("key"), await body(c));
    return c.json({ ok: true });
  });
  app.get("/api/campaigns/:id/summaries", (c) => c.json(svc.repo.summaries(exists(c))));
  app.post("/api/campaigns/:id/facts", async (c) => {
    svc.addFact(exists(c), await body(c));
    return c.json({ ok: true });
  });
  app.patch("/api/campaigns/:id/facts/:fid", async (c) => {
    svc.updateFact(exists(c), c.req.param("fid"), await body(c));
    return c.json({ ok: true });
  });
  app.put("/api/campaigns/:id/canon", async (c) => {
    svc.updateCanon(exists(c), (await body<{ canon: never }>(c)).canon);
    return c.json({ ok: true });
  });
  app.post("/api/campaigns/:id/threads", async (c) => {
    svc.addThread(exists(c), await body(c));
    return c.json({ ok: true });
  });
  app.patch("/api/campaigns/:id/threads/:tid", async (c) => {
    svc.updateThread(exists(c), c.req.param("tid"), await body(c));
    return c.json({ ok: true });
  });
  app.patch("/api/campaigns/:id/npcs/:nid", async (c) => {
    svc.updateNpc(exists(c), c.req.param("nid"), await body(c));
    return c.json({ ok: true });
  });
  app.put("/api/campaigns/:id/settings", async (c) => {
    const b = await body<{ settings?: Record<string, unknown>; ai?: Partial<AiSettings> }>(c);
    svc.updateSettings(exists(c), (b.settings ?? {}) as never, b.ai);
    return c.json({ ok: true });
  });

  // --------------------------------------------------------------- backups
  app.post("/api/backup", async (c) => {
    if (!opts.backup) throw new GameError("Backups are not available here.");
    return c.json({ file: await opts.backup() });
  });

  return app;
}
