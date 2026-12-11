import { useEffect, useState } from "react";
import { api, type AiSettings } from "../api";
import { useStore } from "../store";
import { exportCampaign } from "../platform";
import type { ProjectedState } from "../api";

type S = ProjectedState;
type Narrative = S["settings"];

export interface GlobalSettings {
  ai: AiSettings;
  providers: Record<AiSettings["provider"], { main: string; utility: string; embedding: string; label: string }>;
  keys: Record<string, boolean>;
  mode?: "local" | "artifact";
}

export const TIER_LABELS: Record<string, string> = { quick: "Fast", default: "Balanced", complex: "Best" };

/** Model choice inside the claude.ai artifact: tiers instead of model ids. */
export function TierRows({ ai, onChange }: { ai: Pick<AiSettings, "mainModel" | "utilityModel">; onChange: (patch: Partial<AiSettings>) => void }) {
  const main = ai.mainModel || "default";
  const util = ai.utilityModel || "quick";
  return (
    <>
      <Row label="Narrator">
        <Seg value={TIER_LABELS[main] ?? "Balanced"} options={["Fast", "Balanced", "Best"]} onChange={(v) => onChange({ mainModel: Object.keys(TIER_LABELS).find((k) => TIER_LABELS[k] === v) })} />
        <div className="text-xs muted mt-1">Best writes the richest scenes but is slower and uses more of your plan's limits.</div>
      </Row>
      <Row label="Background work (reading your intent, summaries)">
        <Seg value={TIER_LABELS[util] ?? "Fast"} options={["Fast", "Balanced"]} onChange={(v) => onChange({ utilityModel: Object.keys(TIER_LABELS).find((k) => TIER_LABELS[k] === v) })} />
      </Row>
    </>
  );
}

export function SettingsPanel({ s }: { s: S }) {
  const view = useStore((x) => x.view)!;
  const prefs = useStore((x) => x.prefs);
  const { setPrefs, flash, load, setError, go } = useStore.getState();
  const [n, setN] = useState<Narrative>(s.settings);
  const [ai, setAi] = useState<AiSettings>(view.ai);
  const [title, setTitle] = useState("");
  const [global, setGlobal] = useState<GlobalSettings | null>(null);
  useEffect(() => {
    api.get<GlobalSettings>("/settings").then(setGlobal, () => undefined);
  }, []);
  const artifact = global?.mode === "artifact";
  const dirty = JSON.stringify(n) !== JSON.stringify(s.settings) || JSON.stringify(ai) !== JSON.stringify(view.ai);

  const save = async () => {
    try {
      await api.put(`/campaigns/${view.campaignId}/settings`, { settings: diff(s.settings, n), ai });
      await load();
      flash("Settings saved");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const set = <K extends keyof Narrative>(k: K, v: Narrative[K]) => setN({ ...n, [k]: v });

  return (
    <div className="text-sm">
      <div className="section-title" style={{ marginTop: 0 }}>
        Display
      </div>
      <Row label="Theme">
        <Seg value={prefs.theme} options={["dark", "light"]} onChange={(v) => setPrefs({ theme: v as "dark" | "light" })} />
      </Row>
      <Row label={`Story text size (${prefs.fontSize}px)`}>
        <input type="range" min={14} max={24} value={prefs.fontSize} onChange={(e) => setPrefs({ fontSize: Number(e.target.value) })} className="w-full" />
      </Row>
      <Row label="Column">
        <Seg value={prefs.narrowColumn ? "narrow" : "wide"} options={["narrow", "wide"]} onChange={(v) => setPrefs({ narrowColumn: v === "narrow" })} />
      </Row>
      <Row label="Continuity warnings">
        <Seg value={prefs.showWarnings ? "show" : "hide"} options={["show", "hide"]} onChange={(v) => setPrefs({ showWarnings: v === "show" })} />
      </Row>

      <div className="section-title">Narration (this campaign)</div>
      <Row label="Response length">
        <Seg value={n.responseLength} options={["short", "medium", "long"]} onChange={(v) => set("responseLength", v as Narrative["responseLength"])} />
      </Row>
      <Row label="Perspective">
        <Seg value={n.perspective} options={["second", "third", "first"]} onChange={(v) => set("perspective", v as Narrative["perspective"])} />
      </Row>
      <Row label="Tense">
        <Seg value={n.tense} options={["present", "past"]} onChange={(v) => set("tense", v as Narrative["tense"])} />
      </Row>
      <Row label="Detail">
        <Seg value={n.detail} options={["sparse", "balanced", "rich"]} onChange={(v) => set("detail", v as Narrative["detail"])} />
      </Row>
      <Row label="Difficulty">
        <Seg value={n.difficulty} options={["story", "balanced", "hard", "brutal"]} onChange={(v) => set("difficulty", v as Narrative["difficulty"])} />
      </Row>
      <Row label="Tone">
        <input className="field" value={n.tone} onChange={(e) => set("tone", e.target.value)} placeholder="e.g. grounded, melancholic, wry" />
      </Row>
      <Row label="Writing style">
        <textarea className="field" rows={2} value={n.writingStyle} onChange={(e) => set("writingStyle", e.target.value)} placeholder="e.g. Spare prose, short paragraphs, minimal adjectives." />
      </Row>
      <Row label="Content notes">
        <textarea className="field" rows={2} value={n.contentNotes} onChange={(e) => set("contentNotes", e.target.value)} placeholder="Things to avoid or handle gently." />
      </Row>
      <Row label="Suggested actions">
        <div className="flex items-center gap-2">
          <Seg value={n.suggestions ? "on" : "off"} options={["on", "off"]} onChange={(v) => set("suggestions", v === "on")} />
          <input className="field mono" style={{ width: 60 }} type="number" min={3} max={5} value={n.suggestionCount} onChange={(e) => set("suggestionCount", Math.max(3, Math.min(5, Number(e.target.value))))} />
        </div>
      </Row>
      <Row label="System notifications">
        <Seg value={n.notifications} options={["all", "important", "minimal"]} onChange={(v) => set("notifications", v as Narrative["notifications"])} />
      </Row>
      <Row label="Regenerate rerolls dice">
        <Seg value={n.rerollOnRegenerate ? "yes" : "no"} options={["no", "yes"]} onChange={(v) => set("rerollOnRegenerate", v === "yes")} />
      </Row>

      <div className="section-title">AI (this campaign)</div>
      {global && (
        <Row label="Provider">
          <select className="field" value={ai.provider} onChange={(e) => setAi({ ...ai, provider: e.target.value as AiSettings["provider"], mainModel: "", utilityModel: "" })}>
            {Object.entries(global.providers).map(([k, p]) => (
              <option key={k} value={k}>
                {p.label}
                {k !== "demo" && k !== "claude" && !keyReady(global, k) ? " — no key set" : ""}
              </option>
            ))}
          </select>
        </Row>
      )}
      {artifact ? (
        ai.provider === "claude" && <TierRows ai={ai} onChange={(p) => setAi({ ...ai, ...p })} />
      ) : (
        <>
          <Row label="Narrator model">
            <input className="field mono" value={ai.mainModel} placeholder={global?.providers[ai.provider]?.main} onChange={(e) => setAi({ ...ai, mainModel: e.target.value.trim() })} />
          </Row>
          <Row label="Utility model (interpretation, summaries)">
            <input className="field mono" value={ai.utilityModel} placeholder={global?.providers[ai.provider]?.utility} onChange={(e) => setAi({ ...ai, utilityModel: e.target.value.trim() })} />
          </Row>
          <Row label="Effort">
            <Seg value={ai.effort} options={["low", "medium", "high"]} onChange={(v) => setAi({ ...ai, effort: v as AiSettings["effort"] })} />
          </Row>
        </>
      )}
      <Row label={`Context budget (${ai.contextBudget.toLocaleString()} tokens)`}>
        <input type="range" min={6000} max={120000} step={2000} value={ai.contextBudget} onChange={(e) => setAi({ ...ai, contextBudget: Number(e.target.value) })} className="w-full" />
      </Row>
      {!artifact && (
        <Row label="Semantic search (embeddings)">
          <Seg value={ai.embeddings} options={["off", "provider"]} onChange={(v) => setAi({ ...ai, embeddings: v as AiSettings["embeddings"] })} />
        </Row>
      )}
      <Row label="Extra consistency review (costs more)">
        <Seg value={ai.critic ? "on" : "off"} options={["off", "on"]} onChange={(v) => setAi({ ...ai, critic: v === "on" })} />
      </Row>
      <div className="sticky bottom-0 py-2" style={{ background: "var(--bg-2)" }}>
        <button className="btn btn-primary w-full" disabled={!dirty} onClick={save}>
          Save campaign settings
        </button>
      </div>

      {global && !artifact && <KeysSection global={global} onChange={setGlobal} />}

      <div className="section-title">Campaign</div>
      <div className="flex gap-1.5">
        <input className="field" placeholder="Rename campaign…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button
          className="btn"
          disabled={!title.trim()}
          onClick={async () => {
            await api.patch(`/campaigns/${view.campaignId}`, { title });
            setTitle("");
            flash("Renamed");
          }}
        >
          Rename
        </button>
      </div>
      <div className="flex gap-1.5 mt-2 flex-wrap">
        <button className="btn" onClick={() => exportCampaign(view.campaignId, s.player.name)}>
          Export save file
        </button>
        <button
          className="btn"
          onClick={async () => {
            const r = await api.post<{ id: string }>(`/campaigns/${view.campaignId}/duplicate`, {});
            flash("Duplicated");
            go({ name: "game", campaignId: r.id });
          }}
        >
          Duplicate
        </button>
        <button
          className="btn"
          onClick={async () => {
            try {
              const r = await api.post<{ file: string }>(`/backup`, {});
              flash(artifact ? r.file : `Backup written: ${r.file}`);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          {artifact ? "Download full backup" : "Back up all data"}
        </button>
      </div>
    </div>
  );
}

function keyReady(g: GlobalSettings, provider: string) {
  return provider === "local" || !!g.keys[provider];
}

function KeysSection({ global, onChange }: { global: GlobalSettings; onChange: (g: GlobalSettings) => void }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const names: [string, string][] = [
    ["anthropic", "Anthropic API key"],
    ["openai", "OpenAI API key"],
    ["openrouter", "OpenRouter API key"],
    ["gemini", "Gemini API key"],
    ["local_base_url", "Local server URL (e.g. http://localhost:11434/v1)"],
  ];
  const save = async (name: string, value: string | null) => {
    const r = await api.put<{ keys: Record<string, boolean> }>(`/keys/${name}`, { value });
    onChange({ ...global, keys: r.keys });
    setVals({ ...vals, [name]: "" });
    useStore.getState().flash(value ? "Saved on the server" : "Removed");
  };
  return (
    <>
      <div className="section-title">API keys (stored only on your server)</div>
      <p className="text-xs muted mb-2">Keys are saved to data/secrets.json on the machine running Everwake and are never sent back to the browser. Environment variables also work (see .env.example).</p>
      {names.map(([k, label]) => (
        <div key={k} className="mb-2">
          <div className="text-xs mb-1 flex justify-between">
            <span className="dim">{label}</span>
            <span style={{ color: global.keys[k] ? "var(--good)" : "var(--muted)" }}>{global.keys[k] ? "configured" : "not set"}</span>
          </div>
          <div className="flex gap-1.5">
            <input className="field mono" type={k === "local_base_url" ? "text" : "password"} autoComplete="off" value={vals[k] ?? ""} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} placeholder={global.keys[k] ? "•••••• (replace)" : ""} />
            <button className="btn" disabled={!vals[k]?.trim()} onClick={() => save(k, vals[k].trim())}>
              Save
            </button>
            {global.keys[k] && (
              <button className="btn btn-ghost btn-danger" onClick={() => save(k, null)}>
                Clear
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

function diff<T extends object>(a: T, b: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(b) as (keyof T)[]) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out[k] = b[k];
  return out;
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-2.5">
      <div className="text-xs dim mb-1">{label}</div>
      {children}
    </div>
  );
}

export function Seg({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o} aria-pressed={value === o} onClick={() => onChange(o)} className="capitalize">
          {o}
        </button>
      ))}
    </div>
  );
}
