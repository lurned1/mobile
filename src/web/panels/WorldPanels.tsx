import { useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { CenterBar, Empty } from "../components/ui";
import type { ProjectedState } from "../api";

type S = ProjectedState;
const DIMS = ["trust", "respect", "friendship", "familiarity", "loyalty", "fear", "resentment", "rivalry", "suspicion"] as const;

// ------------------------------------------------------------ relationships
export function RelationshipsPanel({ s }: { s: S }) {
  const [open, setOpen] = useState<string | null>(null);
  const gm = useStore((x) => x.gm);
  const npcs = [...s.npcs].sort((a, b) => Number(b.present) - Number(a.present) || b.importance - a.importance);
  if (!npcs.length) return <Empty>You haven't met anyone yet.</Empty>;
  return (
    <div className="grid gap-2">
      {npcs.map((n) => {
        const isOpen = open === n.id;
        const r = n.relationship;
        const top = DIMS.filter((d) => d !== "familiarity" && Math.abs(r.dims[d]) >= 10).sort((a, b) => Math.abs(r.dims[b]) - Math.abs(r.dims[a])).slice(0, 3);
        return (
          <div key={n.id} className="card">
            <button className="w-full text-left p-3" onClick={() => setOpen(isOpen ? null : n.id)} aria-expanded={isOpen}>
              <div className="flex items-center gap-2">
                <span className="font-semibold flex-1">{n.name}</span>
                {n.present && <span className="chip chip-accent">here</span>}
                {n.status !== "alive" && <span className="chip" style={{ color: n.status === "dead" ? "var(--bad)" : "var(--warn)" }}>{n.status}</span>}
              </div>
              <div className="text-xs dim mt-0.5">
                {[n.occupation, r.label].filter(Boolean).join(" · ")}
                {top.length > 0 && <span className="muted"> — {top.map((d) => `${d} ${r.dims[d] > 0 ? "+" : ""}${r.dims[d]}`).join(", ")}</span>}
              </div>
            </button>
            {isOpen && (
              <div className="px-3 pb-3 text-sm">
                {n.appearance && <p className="dim mb-2">{n.appearance}</p>}
                {n.personality.traits.length > 0 && <div className="text-xs muted mb-2">Seems: {n.personality.traits.join(", ")}</div>}
                <div className="section-title" style={{ marginTop: 6 }}>
                  How they regard you
                </div>
                <div className="dim-table">
                  {DIMS.map((d) => (
                    <Row key={d} d={d} v={r.dims[d]} />
                  ))}
                </div>
                <div className="section-title">Why it changed</div>
                {r.history.length === 0 ? (
                  <div className="muted text-xs">No recorded changes.</div>
                ) : (
                  <div className="grid gap-1 text-xs">
                    {[...r.history].reverse().map((h, i) => (
                      <div key={i}>
                        <span className="mono">
                          {Object.entries(h.changes)
                            .map(([k, v]) => `${k} ${(v as number) > 0 ? "+" : ""}${v}`)
                            .join(", ")}
                        </span>{" "}
                        <span className="dim">— {h.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
                {n.lastSeenStamp && <div className="text-xs muted mt-2">Last seen {n.lastSeenStamp}</div>}
                {gm && <GmNpc n={n} />}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Row({ d, v }: { d: string; v: number }) {
  return (
    <>
      <span className="dim capitalize">{d}</span>
      {d === "familiarity" ? (
        <div className="bar">
          <i style={{ width: `${Math.max(0, v)}%`, background: "var(--text-2)" }} />
        </div>
      ) : (
        <CenterBar value={v} />
      )}
      <span className="mono text-right">{v}</span>
    </>
  );
}

function GmNpc({ n }: { n: S["npcs"][number] }) {
  const view = useStore((x) => x.view)!;
  const { load, setError } = useStore.getState();
  const setStatus = async (status: string) => {
    try {
      await api.patch(`/campaigns/${view.campaignId}/npcs/${n.id}`, { status });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="mt-3 p-2.5 rounded-lg text-xs" style={{ background: "var(--bg)", border: "1px dashed var(--line-2)" }}>
      <div className="label" style={{ color: "var(--warn)" }}>
        Game-master view
      </div>
      {n.whereabouts && <div>Now at: {n.whereabouts}</div>}
      <div className="mt-1">
        Personality: {n.personality.traits.join(", ")}; speech: {n.personality.speech}; values: {n.personality.values.join(", ")}; flaws: {n.personality.flaws.join(", ")}
      </div>
      {n.background && <div className="mt-1 dim">{n.background}</div>}
      {n.goals.length > 0 && (
        <div className="mt-1">
          Goals:{" "}
          {n.goals.map((g) => (
            <span key={g.id}>
              {g.text} ({g.status}, {g.progress}%){"; "}
            </span>
          ))}
        </div>
      )}
      {n.knowledge.length > 0 && (
        <div className="mt-1">
          Knows:
          <ul className="list-disc pl-4">
            {n.knowledge.map((k) => (
              <li key={k.id}>
                {k.text} {!k.believes && <i>(doesn't believe it)</i>} {k.truth === "false" && <i>(untrue)</i>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {n.relationsWithOthers.length > 0 && (
        <div className="mt-1">
          Relationships:{" "}
          {n.relationsWithOthers.map((r) => (
            <span key={r.to}>
              {r.toName} ({r.label || "—"}, trust {r.dims.trust}){"; "}
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-1 mt-2 items-center">
        <span className="muted">Status:</span>
        <select className="field" style={{ width: "auto", padding: "0.15rem 0.35rem" }} value={n.status} onChange={(e) => setStatus(e.target.value)}>
          {["alive", "dead", "missing", "unknown"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ world
export function WorldPanel({ s }: { s: S }) {
  const [tab, setTab] = useState<"here" | "places" | "factions" | "lore">("here");
  const loc = s.location;
  return (
    <div>
      <div className="seg mb-3">
        {(
          [
            ["here", "Here"],
            ["places", "Places"],
            ["factions", "Factions"],
            ["lore", "Lore & facts"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === "here" && (
        <div className="text-sm">
          <div className="font-semibold">{loc.name}</div>
          <p className="dim mt-1">{loc.description}</p>
          <div className="text-xs muted mt-2">
            {s.clock.date} · {s.clock.time} · {s.clock.season}, {s.clock.weather}
          </div>
          <div className="section-title">Ways onward</div>
          {loc.connections.length === 0 && <div className="muted">None known.</div>}
          {loc.connections.map((c) => (
            <button key={c.to} className="flex w-full items-center gap-2 py-1.5 divider text-left hover:text-[var(--accent)]" onClick={() => useStore.getState().play("do", `I go to ${c.name}.`)} disabled={!!useStore.getState().pending} title="Travel there">
              <span className="flex-1">{c.name}</span>
              <span className="mono muted text-xs">{c.minutes} min</span>
            </button>
          ))}
          {loc.changes.length > 0 && (
            <>
              <div className="section-title">Changes you've noticed</div>
              {loc.changes.slice(-8).map((c, i) => (
                <div key={i} className="dim py-0.5">
                  {c.text}
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {tab === "places" && (
        <div className="grid gap-1.5 text-sm">
          {s.locations.map((l) => (
            <div key={l.id} className="py-1.5 divider">
              <div className="flex items-center gap-2">
                <span className="flex-1 font-medium">{l.name}</span>
                <span className="chip">{l.kind}</span>
              </div>
              <div className="dim text-xs mt-0.5">{l.description}</div>
            </div>
          ))}
        </div>
      )}
      {tab === "factions" && (
        <div className="grid gap-2 text-sm">
          {s.factions.map((f) => (
            <div key={f.id} className="card p-3">
              <div className="flex items-center gap-2">
                <span className="font-semibold flex-1">{f.name}</span>
                {f.playerRank && <span className="chip chip-accent">{f.playerRank}</span>}
              </div>
              <p className="dim text-xs mt-1">{f.description}</p>
              <div className="text-xs mt-2 flex items-center gap-2">
                <span className="muted w-24">Your standing</span>
                <div className="flex-1">
                  <CenterBar value={f.playerStanding} />
                </div>
                <span className="mono w-8 text-right">{f.playerStanding}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {tab === "lore" && <LoreTab s={s} />}
    </div>
  );
}

function LoreTab({ s }: { s: S }) {
  const gm = useStore((x) => x.gm);
  return (
    <div className="text-sm">
      {s.scenario.canon.length > 0 && (
        <>
          <div className="section-title" style={{ marginTop: 0 }}>
            Established canon
          </div>
          {s.scenario.canon.map((c, i) => (
            <div key={i} className="py-1.5 divider">
              <div className="font-medium">
                {c.title} {c.locked && <span className="chip">locked</span>}
              </div>
              <div className="dim text-xs mt-0.5 whitespace-pre-wrap">{c.text}</div>
            </div>
          ))}
        </>
      )}
      <div className="section-title">{gm ? "All facts (game-master view)" : "What you know"}</div>
      {s.facts.length === 0 && <div className="muted">Nothing recorded.</div>}
      {s.facts.map((f) => (
        <div key={f.id} className="py-1.5 divider">
          <span className="chip mr-1.5">{f.category}</span>
          {f.text}
          {gm && (
            <span className="text-xs muted">
              {" "}
              — truth: {f.truth}; known by: {Object.keys(f.knownBy).join(", ") || "nobody"}
            </span>
          )}
        </div>
      ))}
      {s.world.scheduled.length > 0 && (
        <>
          <div className="section-title">Events</div>
          {s.world.scheduled.map((e) => (
            <div key={e.id} className="py-1 dim text-xs">
              {e.text} {gm && <span className="muted">({e.fired ? "happened" : "upcoming"})</span>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
