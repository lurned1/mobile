import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { Icon } from "./ui";
import { askConfirm } from "../platform";
import { PERSONALITY_GROUPS, choicesToCharacter, optionsFor, randomChoices, type CharacterChoices, type OptionGroup, type OptionKey } from "../../shared/characterOptions";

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
  character: { pointPool: number; baseAttr: number; maxStartAttr: number; startLocations: string[]; suggestedOccupations: string[]; backgroundHint: string; options?: Record<string, string[]> };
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
  const [name, setName] = useState("");
  const [startLocation, setStartLocation] = useState("");
  const [ch, setCh] = useState<CharacterChoices | null>(null);
  const [attrs, setAttrs] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { go } = useStore.getState();

  useEffect(() => {
    api.get<ScenarioDetail>(`/scenarios/${scenarioId}`).then((d) => {
      setSc(d);
      setAttrs(Object.fromEntries(d.resolvedAttributes.map((a) => [a.key, d.character.baseAttr])));
      setStartLocation(d.character.startLocations[0] ?? "");
      setCh(randomChoices(overridesOf(d)));
    }, (e) => setErr((e as Error).message));
  }, [scenarioId]);
  if (!sc || !ch) return <div className="muted">{err ?? "Loading…"}</div>;

  const overrides = overridesOf(sc);
  const opts = (k: OptionKey) => optionsFor(k, overrides);
  const cc = sc.character;
  const spent = Object.values(attrs).reduce((a, v) => a + (v - cc.baseAttr), 0);
  const left = cc.pointPool - spent;
  const minAttr = Math.max(1, cc.baseAttr - 3);
  const set = (k: keyof CharacterChoices) => (v: string) => setCh({ ...ch, [k]: v });
  const preview = choicesToCharacter(ch);

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ id: string }>("/campaigns", {
        scenarioId,
        character: { name, ...preview, attrs, startLocation: startLocation || undefined },
      });
      go({ name: "game", campaignId: r.id });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const startOptions = cc.startLocations.map((k) => sc.locations.find((l) => l.key === k)).filter(Boolean) as { key: string; name: string }[];
  const traitGroups = (other: string) => PERSONALITY_GROUPS.filter((g) => !g.options.includes(other));
  return (
    <>
      <div className="muted text-xs uppercase tracking-wider">{sc.title}</div>
      <div className="flex items-end justify-between gap-3 mt-1">
        <h1 className="text-xl font-semibold">Create your character</h1>
        <button className="btn btn-sm" onClick={() => setCh(randomChoices(overrides))}>
          Randomize details
        </button>
      </div>
      {cc.backgroundHint && <p className="dim text-sm mt-1 serif">{cc.backgroundHint}</p>}

      <div className="section-title">Identity</div>
      <div className="grid sm:grid-cols-3 gap-3">
        <F label="Name *">
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </F>
        <Pick label="Age" value={ch.age} options={opts("age")} onChange={set("age")} />
        <Pick label="Occupation" value={ch.occupation} options={opts("occupation")} onChange={set("occupation")} />
        <Pick label="Background" value={ch.background} options={opts("background")} onChange={set("background")} wide />
        {startOptions.length > 1 && (
          <F label="Starting location">
            <select className="field" value={startLocation} onChange={(e) => setStartLocation(e.target.value)}>
              {startOptions.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.name}
                </option>
              ))}
            </select>
          </F>
        )}
      </div>

      <div className="section-title">Appearance</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Pick label="Build" value={ch.build} options={opts("build")} onChange={set("build")} />
        <Pick label="Height" value={ch.height} options={opts("height")} onChange={set("height")} />
        <Pick label="Eyes" value={ch.eyes} options={opts("eyes")} onChange={set("eyes")} />
        <Pick label="Hair colour" value={ch.hairColor} options={opts("hairColor")} onChange={set("hairColor")} />
        <Pick label="Hair style" value={ch.hairStyle} options={opts("hairStyle")} onChange={set("hairStyle")} />
        <Pick label="Distinguishing feature" value={ch.feature} options={opts("feature")} onChange={set("feature")} />
      </div>

      <div className="section-title">Personality and drive</div>
      <div className="grid grid-cols-2 gap-3">
        <PickGrouped label="Main trait" value={ch.trait1} groups={traitGroups(ch.trait2)} onChange={set("trait1")} />
        <PickGrouped label="Second trait" value={ch.trait2} groups={traitGroups(ch.trait1)} onChange={set("trait2")} />
        <Pick label="Strength" value={ch.strength1} options={opts("strength").filter((o) => o !== ch.strength2)} onChange={set("strength1")} />
        <Pick label="Second strength" value={ch.strength2} options={opts("strength").filter((o) => o !== ch.strength1)} onChange={set("strength2")} optional />
        <Pick label="Weakness" value={ch.weakness1} options={opts("weakness").filter((o) => o !== ch.weakness2)} onChange={set("weakness1")} />
        <Pick label="Second weakness" value={ch.weakness2} options={opts("weakness").filter((o) => o !== ch.weakness1)} onChange={set("weakness2")} optional />
        <Pick label="Main goal" value={ch.goal1} options={opts("goal").filter((o) => o !== ch.goal2)} onChange={set("goal1")} />
        <Pick label="Second goal" value={ch.goal2} options={opts("goal").filter((o) => o !== ch.goal1)} onChange={set("goal2")} optional />
      </div>
      <p className="text-xs muted mt-2 serif" style={{ fontSize: 13 }}>
        {preview.appearance} {cap(preview.personality)}. {preview.background}.
      </p>
      <p className="text-xs muted mt-1">Personality is used to describe you consistently. The narrator still never decides what you feel or say.</p>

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
            <span className="flex-1">
              {a.name}
              <span className="block text-xs muted">{a.description}</span>
            </span>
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
        <button className="btn btn-primary" disabled={!name.trim() || left < 0 || busy} onClick={start}>
          {busy ? "Starting…" : "Begin"}
        </button>
      </div>
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function overridesOf(d: ScenarioDetail): Record<string, string[]> {
  const o = { ...(d.character.options ?? {}) };
  if (!o.occupation && d.character.suggestedOccupations.length) o.occupation = d.character.suggestedOccupations;
  return o;
}

function Pick({ label, value, options, onChange, optional, wide }: { label: string; value: string; options: string[]; onChange: (v: string) => void; optional?: boolean; wide?: boolean }) {
  return (
    <F label={label} wide={wide}>
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        {optional && <option value="">None</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </F>
  );
}

function PickGrouped({ label, value, groups, onChange }: { label: string; value: string; groups: OptionGroup[]; onChange: (v: string) => void }) {
  return (
    <F label={label}>
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </F>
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
