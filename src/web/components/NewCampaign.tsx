import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { Icon } from "./ui";
import { askConfirm } from "../platform";

interface ScenarioSummary {
  id: string;
  title: string;
  genre: string;
  premise: string;
  file: string;
}
interface ScenarioDetail {
  id: string;
  title: string;
  premise: string;
  genre: string;
  character: { pointPool: number; baseAttr: number; maxStartAttr: number; startLocations: string[]; suggestedOccupations: string[]; backgroundHint: string };
  locations: { key: string; name: string }[];
  resolvedAttributes: { key: string; name: string; abbr: string; description: string }[];
}

export function NewCampaign() {
  const [step, setStep] = useState<"pick" | "create" | "character">("pick");
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const { go } = useStore.getState();
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto px-5 py-8" style={{ maxWidth: 820 }}>
        <button className="btn btn-ghost btn-sm mb-4" onClick={() => (step === "pick" ? go({ name: "home" }) : setStep("pick"))}>
          <Icon name="back" size={14} /> Back
        </button>
        {step === "pick" && (
          <PickScenario
            onPick={(id) => {
              setScenarioId(id);
              setStep("character");
            }}
            onCreate={() => setStep("create")}
          />
        )}
        {step === "create" && (
          <CreateScenario
            onSaved={(id) => {
              setScenarioId(id);
              setStep("character");
            }}
          />
        )}
        {step === "character" && scenarioId && <CreateCharacter scenarioId={scenarioId} />}
      </div>
    </div>
  );
}

function PickScenario({ onPick, onCreate }: { onPick: (id: string) => void; onCreate: () => void }) {
  const [list, setList] = useState<ScenarioSummary[]>([]);
  const refresh = () => api.get<ScenarioSummary[]>("/scenarios").then(setList);
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <>
      <h1 className="text-xl font-semibold">Choose a scenario</h1>
      <p className="dim text-sm mt-1 mb-5">A scenario defines the world, its rules and its people. You can also write your own.</p>
      <div className="grid gap-2.5">
        {list.map((s) => (
          <div key={s.id} className="card p-4 flex gap-3 items-start">
            <button className="flex-1 text-left" onClick={() => onPick(s.id)}>
              <div className="flex items-center gap-2">
                <span className="font-semibold">{s.title}</span>
                <span className="chip">{s.genre}</span>
                {!s.file && <span className="chip chip-accent">custom</span>}
              </div>
              <p className="dim text-sm mt-1.5 serif" style={{ fontSize: 15 }}>
                {s.premise}
              </p>
            </button>
            {!s.file && (
              <button
                className="icon-btn"
                aria-label={`Delete scenario ${s.title}`}
                onClick={async () => {
                  if (await askConfirm(`Delete the custom scenario "${s.title}"? Existing adventures keep their copy.`)) {
                    await api.del(`/scenarios/${s.id}`);
                    void refresh();
                  }
                }}
              >
                <Icon name="trash" size={16} />
              </button>
            )}
          </div>
        ))}
        <button className="card p-4 text-left border-dashed hover:border-[var(--accent)] transition-colors" style={{ borderStyle: "dashed" }} onClick={onCreate}>
          <div className="font-semibold flex items-center gap-2">
            <Icon name="plus" size={16} /> Create your own scenario
          </div>
          <div className="dim text-sm mt-1">Describe a world in your own words, or answer a few guided questions. Missing details can be drafted for you to review.</div>
        </button>
      </div>
    </>
  );
}

const GUIDED: { key: string; label: string; placeholder: string; long?: boolean }[] = [
  { key: "title", label: "Title", placeholder: "The Salt Archive" },
  { key: "genre", label: "Genre", placeholder: "fantasy, modern life, cultivation, academy, sci-fi, historical…" },
  { key: "universe", label: "Universe / setting", placeholder: "Where and when is this?", long: true },
  { key: "premise", label: "Premise and starting situation", placeholder: "Who is the player, and what is happening when the story opens?", long: true },
  { key: "powerSystem", label: "Power system and limits", placeholder: "How does magic / technology / cultivation work? What can't it do?", long: true },
  { key: "characters", label: "Important characters", placeholder: "Names and a line about each", long: true },
  { key: "startLocation", label: "Starting location", placeholder: "A harbor town at dusk" },
  { key: "difficulty", label: "Difficulty", placeholder: "story, balanced, hard or brutal" },
  { key: "progressionMode", label: "Progression display", placeholder: "system (visible windows), subtle, or off" },
  { key: "style", label: "Narrative style", placeholder: "Tone, pacing, prose style", long: true },
  { key: "rules", label: "Custom rules (one per line)", placeholder: "No one can fly.\nDeath is permanent.", long: true },
];

function CreateScenario({ onSaved }: { onSaved: (id: string) => void }) {
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ draft: unknown; issues: string[] }>("/scenarios/generate", { description, fields });
      setDraft(JSON.stringify(r.draft, null, 2));
      setIssues(r.issues);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setErr(null);
    try {
      const sc = await api.post<{ id: string }>("/scenarios", JSON.parse(draft));
      onSaved(sc.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <>
      <h1 className="text-xl font-semibold">Create a scenario</h1>
      <p className="dim text-sm mt-1 mb-5">Describe it freely, fill in any guided fields you care about, then draft it. You review and edit the full scenario before anything is saved.</p>
      <label className="label">Description</label>
      <textarea className="field serif" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="A drowned city where divers salvage memories from flooded houses…" />
      <details className="mt-3">
        <summary className="cursor-pointer text-sm dim">Guided setup (optional)</summary>
        <div className="grid sm:grid-cols-2 gap-3 mt-3">
          {GUIDED.map((g) => (
            <div key={g.key} className={g.long ? "sm:col-span-2" : ""}>
              <label className="label">{g.label}</label>
              {g.long ? (
                <textarea className="field" rows={2} placeholder={g.placeholder} value={fields[g.key] ?? ""} onChange={(e) => setFields({ ...fields, [g.key]: e.target.value })} />
              ) : (
                <input className="field" placeholder={g.placeholder} value={fields[g.key] ?? ""} onChange={(e) => setFields({ ...fields, [g.key]: e.target.value })} />
              )}
            </div>
          ))}
        </div>
      </details>
      <div className="flex gap-2 mt-4">
        <button className="btn btn-primary" disabled={busy || (!description.trim() && !Object.values(fields).some((v) => v.trim()))} onClick={generate}>
          {busy ? "Drafting…" : draft ? "Draft again" : "Draft scenario"}
        </button>
      </div>
      {err && <div className="mt-3 text-sm" style={{ color: "var(--bad)" }}>{err}</div>}
      {draft && (
        <div className="mt-6">
          <div className="section-title">Review and edit (JSON)</div>
          <p className="dim text-xs mb-2">Everything here is editable: locations and travel times, characters, secrets and who knows them, quests, the opening scene. See scenarios/northern-academy.json for a complete example.</p>
          {issues.length > 0 && (
            <div className="card p-3 mb-2 text-xs" style={{ color: "var(--warn)" }}>
              Problems to fix before saving:
              <ul className="list-disc pl-5 mt-1">
                {issues.map((i, k) => (
                  <li key={k}>{i}</li>
                ))}
              </ul>
            </div>
          )}
          <textarea className="field mono" rows={22} style={{ fontSize: 12.5 }} value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
          <div className="flex justify-end mt-2">
            <button className="btn btn-primary" onClick={save}>
              Save scenario and continue
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function CreateCharacter({ scenarioId }: { scenarioId: string }) {
  const [sc, setSc] = useState<ScenarioDetail | null>(null);
  const [c, setC] = useState({ name: "", age: "", appearance: "", background: "", personality: "", occupation: "", strengths: "", weaknesses: "", goals: "", notes: "", startLocation: "" });
  const [attrs, setAttrs] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { go } = useStore.getState();

  useEffect(() => {
    api.get<ScenarioDetail>(`/scenarios/${scenarioId}`).then((d) => {
      setSc(d);
      setAttrs(Object.fromEntries(d.resolvedAttributes.map((a) => [a.key, d.character.baseAttr])));
      setC((x) => ({ ...x, startLocation: d.character.startLocations[0] ?? "" }));
    }, (e) => setErr((e as Error).message));
  }, [scenarioId]);
  if (!sc) return <div className="muted">{err ?? "Loading…"}</div>;

  const cc = sc.character;
  const spent = Object.values(attrs).reduce((a, v) => a + (v - cc.baseAttr), 0);
  const left = cc.pointPool - spent;
  const minAttr = Math.max(1, cc.baseAttr - 3);
  const list = (s: string) => s.split(/\n|,/).map((x) => x.trim()).filter(Boolean);
  const set = (k: keyof typeof c, v: string) => setC({ ...c, [k]: v });

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ id: string }>("/campaigns", {
        scenarioId,
        character: { ...c, strengths: list(c.strengths), weaknesses: list(c.weaknesses), goals: list(c.goals), attrs, startLocation: c.startLocation || undefined },
      });
      go({ name: "game", campaignId: r.id });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const startOptions = cc.startLocations.map((k) => sc.locations.find((l) => l.key === k)).filter(Boolean) as { key: string; name: string }[];
  return (
    <>
      <div className="muted text-xs uppercase tracking-wider">{sc.title}</div>
      <h1 className="text-xl font-semibold mt-1">Create your character</h1>
      {cc.backgroundHint && <p className="dim text-sm mt-1 serif">{cc.backgroundHint}</p>}
      <div className="grid sm:grid-cols-2 gap-3 mt-5">
        <F label="Name *">
          <input className="field" value={c.name} onChange={(e) => set("name", e.target.value)} maxLength={60} />
        </F>
        <F label="Age">
          <input className="field" value={c.age} onChange={(e) => set("age", e.target.value)} />
        </F>
        <F label="Occupation">
          <input className="field" list="occupations" value={c.occupation} onChange={(e) => set("occupation", e.target.value)} />
          <datalist id="occupations">
            {cc.suggestedOccupations.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </F>
        {startOptions.length > 1 && (
          <F label="Starting location">
            <select className="field" value={c.startLocation} onChange={(e) => set("startLocation", e.target.value)}>
              {startOptions.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.name}
                </option>
              ))}
            </select>
          </F>
        )}
        <F label="Appearance" wide>
          <textarea className="field" rows={2} value={c.appearance} onChange={(e) => set("appearance", e.target.value)} />
        </F>
        <F label="Background" wide>
          <textarea className="field" rows={3} value={c.background} onChange={(e) => set("background", e.target.value)} />
        </F>
        <F label="Personality" wide>
          <textarea className="field" rows={2} value={c.personality} onChange={(e) => set("personality", e.target.value)} placeholder="Used to describe you consistently. The narrator still never decides what you feel or say." />
        </F>
        <F label="Strengths (comma separated)">
          <input className="field" value={c.strengths} onChange={(e) => set("strengths", e.target.value)} />
        </F>
        <F label="Weaknesses (comma separated)">
          <input className="field" value={c.weaknesses} onChange={(e) => set("weaknesses", e.target.value)} />
        </F>
        <F label="Personal goals (one per line)" wide>
          <textarea className="field" rows={2} value={c.goals} onChange={(e) => set("goals", e.target.value)} />
        </F>
        <F label="Anything else the narrator should know" wide>
          <textarea className="field" rows={2} value={c.notes} onChange={(e) => set("notes", e.target.value)} />
        </F>
      </div>

      <div className="section-title flex justify-between">
        <span>Attributes</span>
        <span className={left < 0 ? "" : "chip chip-accent"} style={left < 0 ? { color: "var(--bad)" } : undefined}>
          {left} points left
        </span>
      </div>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5">
        {sc.resolvedAttributes.map((a) => (
          <div key={a.key} className="flex items-center gap-2 text-sm" title={a.description}>
            <span className="mono muted w-10">{a.abbr}</span>
            <span className="flex-1">{a.name}</span>
            <button className="btn btn-sm" disabled={attrs[a.key] <= minAttr} onClick={() => setAttrs({ ...attrs, [a.key]: attrs[a.key] - 1 })} aria-label={`Lower ${a.name}`}>
              −
            </button>
            <span className="mono w-6 text-center">{attrs[a.key]}</span>
            <button className="btn btn-sm" disabled={left <= 0 || attrs[a.key] >= cc.maxStartAttr} onClick={() => setAttrs({ ...attrs, [a.key]: attrs[a.key] + 1 })} aria-label={`Raise ${a.name}`}>
              +
            </button>
          </div>
        ))}
      </div>
      <p className="text-xs muted mt-2">Lowering an attribute below {cc.baseAttr} gives you points to spend elsewhere (minimum {minAttr}, maximum {cc.maxStartAttr}).</p>

      {err && <div className="mt-4 text-sm" style={{ color: "var(--bad)" }}>{err}</div>}
      <div className="flex justify-end mt-6">
        <button className="btn btn-primary" disabled={!c.name.trim() || left < 0 || busy} onClick={start}>
          {busy ? "Starting…" : "Begin"}
        </button>
      </div>
    </>
  );
}

function F({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
