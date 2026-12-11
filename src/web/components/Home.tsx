import { useEffect, useRef, useState } from "react";
import { api, type CampaignListItem } from "../api";
import { useStore } from "../store";
import { Icon, Modal } from "./ui";
import { Row, Seg, TierRows, type GlobalSettings } from "../panels/SettingsPanel";
import { askConfirm, exportCampaign } from "../platform";
import { SyncBadge } from "./SyncBadge";

export function Home() {
  const [list, setList] = useState<CampaignListItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { go, flash } = useStore.getState();

  const refresh = () => api.get<CampaignListItem[]>("/campaigns").then(setList, (e) => setErr((e as Error).message));
  useEffect(() => {
    void refresh();
  }, []);

  const importFile = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      const r = await api.post<{ id: string }>("/campaigns/import", data);
      flash("Save file imported");
      go({ name: "game", campaignId: r.id });
    } catch (e) {
      setErr(`Import failed: ${(e as Error).message}`);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto px-5 py-10" style={{ maxWidth: 820 }}>
        <div className="flex items-end justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Everwake</h1>
            <p className="dim text-sm mt-1">Stories that remember.</p>
          </div>
          <div className="flex gap-2 items-center flex-wrap justify-end">
            <SyncBadge />
            <button className="btn btn-ghost" onClick={() => setSettingsOpen(true)}>
              <Icon name="settings" size={16} /> AI setup
            </button>
            <button className="btn btn-primary" onClick={() => go({ name: "new" })}>
              <Icon name="plus" size={16} /> New adventure
            </button>
          </div>
        </div>

        {err && (
          <div className="card px-3 py-2 mb-4 text-sm" style={{ color: "var(--bad)" }}>
            {err}
          </div>
        )}

        <div className="section-title">Your adventures</div>
        {list === null && !err && <div className="muted text-sm">Loading…</div>}
        {list && list.length === 0 && (
          <div className="card p-6 text-center">
            <p className="dim">No adventures yet.</p>
            <button className="btn btn-primary mt-3" onClick={() => go({ name: "new" })}>
              Start one
            </button>
          </div>
        )}
        <div className="grid gap-2">
          {list?.map((c) => (
            <div key={c.id} className="card flex items-center gap-3 p-3.5 hover:border-[var(--line-2)] transition-colors">
              <button className="flex-1 min-w-0 text-left" onClick={() => go({ name: "game", campaignId: c.id })}>
                <div className="font-medium truncate">{c.title}</div>
                <div className="text-xs muted mt-0.5 truncate">
                  {c.characterName} · Lv. {c.level} · {c.locationName} · {c.stamp} · {c.turns} turns · last played {new Date(c.updatedAt).toLocaleDateString()}
                </div>
              </button>
              <button className="icon-btn" onClick={() => exportCampaign(c.id, c.title)} title="Export save file" aria-label={`Export ${c.title}`}>
                <Icon name="download" size={16} />
              </button>
              <button
                className="icon-btn"
                title="Delete"
                aria-label={`Delete ${c.title}`}
                onClick={async () => {
                  if (!(await askConfirm(`Delete "${c.title}" permanently? Export it first if you might want it back.`))) return;
                  await api.del(`/campaigns/${c.id}`);
                  void refresh();
                }}
              >
                <Icon name="trash" size={16} />
              </button>
            </div>
          ))}
        </div>

        <div className="mt-6 flex gap-2">
          <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
            Import save file…
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        </div>
      </div>
      {settingsOpen && <GlobalAiModal onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

/** Default AI provider for new campaigns, plus API keys. */
function GlobalAiModal({ onClose }: { onClose: () => void }) {
  const [g, setG] = useState<GlobalSettings | null>(null);
  const [key, setKey] = useState("");
  const prefs = useStore((s) => s.prefs);
  useEffect(() => {
    api.get<GlobalSettings>("/settings").then(setG, () => undefined);
  }, []);
  if (!g) return null;
  const provider = g.ai.provider;
  const keyName = provider === "local" ? "local_base_url" : provider;
  const setAi = async (patch: Partial<GlobalSettings["ai"]>) => {
    await api.put("/settings", { ai: patch });
    setG({ ...g, ai: { ...g.ai, ...patch } });
  };
  return (
    <Modal title="AI setup" onClose={onClose}>
      <div className="text-sm">
        <p className="dim mb-4">
          {g.mode === "artifact"
            ? "Claude writes your story using your claude.ai plan; no API key is needed. Each adventure can change this in its Settings panel. The demo narrator is a simple scripted stand-in that uses none of your plan."
            : "Choose which AI writes your story. New adventures use this default; each adventure can override it in its Settings panel. The demo narrator works offline with simple scripted prose so you can try the game; connect a real model for proper storytelling."}
        </p>
        <Row label="Default provider">
          <select className="field" value={provider} onChange={(e) => setAi({ provider: e.target.value as typeof provider, mainModel: "", utilityModel: "" })}>
            {Object.entries(g.providers).map(([k, p]) => (
              <option key={k} value={k}>
                {p.label}
              </option>
            ))}
          </select>
        </Row>
        {provider === "claude" && <TierRows ai={g.ai} onChange={(p) => setAi(p)} />}
        {provider !== "demo" && provider !== "claude" && (
          <Row label={provider === "local" ? "Local server URL (OpenAI-compatible, e.g. http://localhost:11434/v1)" : `${g.providers[provider].label} API key — ${g.keys[keyName] ? "configured" : "not set"}`}>
            <div className="flex gap-1.5">
              <input className="field mono" type={provider === "local" ? "text" : "password"} autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={g.keys[keyName] ? "•••••• (replace)" : ""} />
              <button
                className="btn"
                disabled={!key.trim()}
                onClick={async () => {
                  const r = await api.put<{ keys: Record<string, boolean> }>(`/keys/${keyName}`, { value: key.trim() });
                  setG({ ...g, keys: r.keys });
                  setKey("");
                }}
              >
                Save
              </button>
            </div>
            <div className="text-xs muted mt-1">Stored only in data/secrets.json on this machine; never sent back to the browser.</div>
          </Row>
        )}
        {provider !== "demo" && provider !== "claude" && (
          <>
            <Row label="Narrator model">
              <input className="field mono" defaultValue={g.ai.mainModel} placeholder={g.providers[provider].main} onBlur={(e) => setAi({ mainModel: e.target.value.trim() })} />
            </Row>
            <Row label="Utility model (cheaper; interpretation and summaries)">
              <input className="field mono" defaultValue={g.ai.utilityModel} placeholder={g.providers[provider].utility} onBlur={(e) => setAi({ utilityModel: e.target.value.trim() })} />
            </Row>
          </>
        )}
        <Row label="Theme">
          <Seg value={prefs.theme} options={["dark", "light"]} onChange={(v) => useStore.getState().setPrefs({ theme: v as "dark" | "light" })} />
        </Row>
      </div>
    </Modal>
  );
}
