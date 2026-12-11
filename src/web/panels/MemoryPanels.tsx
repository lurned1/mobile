import { useEffect, useState } from "react";
import { api, type MemoryRecord, type SummaryRecord } from "../api";
import { useStore } from "../store";
import { Empty, Icon } from "../components/ui";
import type { ProjectedState } from "../api";
import { askConfirm } from "../platform";

type S = ProjectedState;

function useCampaignData<T>(path: string, initial: T, deps: unknown[] = []): [T, () => void] {
  const view = useStore((x) => x.view)!;
  const version = useStore((x) => x.version);
  const [data, setData] = useState<T>(initial);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api.get<T>(`/campaigns/${view.campaignId}${path}`).then((d) => alive && setData(d), () => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.campaignId, path, version, tick, ...deps]);
  return [data, () => setTick((t) => t + 1)];
}

const mutate = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    await useStore.getState().load();
  } catch (e) {
    useStore.getState().setError((e as Error).message);
  }
};

// ----------------------------------------------------------------- journal
export function JournalPanel({ s }: { s: S }) {
  const view = useStore((x) => x.view)!;
  const [summaries] = useCampaignData<SummaryRecord[]>("/summaries", []);
  const [usage] = useCampaignData<{ task: string; model: string; calls: number; input: number; output: number; cache_read: number; cost: number; avg_latency: number; failures: number }[]>("/usage", []);
  const levels: SummaryRecord["level"][] = ["campaign", "arc", "chapter", "scene"];
  const open = s.threads.filter((t) => t.status === "open").sort((a, b) => b.importance - a.importance);
  const totalCost = usage.reduce((a, u) => a + (u.cost ?? 0), 0);
  const totalTokens = usage.reduce((a, u) => a + (u.input ?? 0) + (u.output ?? 0), 0);
  return (
    <div className="text-sm">
      <div className="section-title" style={{ marginTop: 0 }}>
        Open threads
      </div>
      {open.length === 0 && <div className="muted">Nothing outstanding.</div>}
      {open.map((t) => (
        <div key={t.id} className="py-1.5 divider">
          <span className="chip mr-1.5">{t.type}</span>
          {t.text}
        </div>
      ))}
      {levels.map((lv) => {
        const items = summaries.filter((x) => x.level === lv).slice(lv === "scene" ? -12 : 0).reverse();
        if (!items.length) return null;
        return (
          <div key={lv}>
            <div className="section-title">{lv === "campaign" ? "The story so far" : `${lv}s`}</div>
            {items.map((x) => (
              <details key={x.id} className="py-1.5 divider" open={lv === "campaign"}>
                <summary className="cursor-pointer">
                  <span className="font-medium">{x.title}</span> <span className="muted text-xs">turns {x.fromDepth}–{x.toDepth}</span>
                </summary>
                <p className="dim mt-1 whitespace-pre-wrap serif" style={{ fontSize: 15 }}>
                  {x.text}
                </p>
              </details>
            ))}
          </div>
        );
      })}
      {summaries.length === 0 && <div className="muted mt-4">Summaries are written automatically as scenes end (every dozen turns or when you change location).</div>}
      <div className="section-title">Session statistics</div>
      <div className="dim text-xs">
        {view.depth} turns · {view.memoryCount} memories · {totalTokens.toLocaleString()} tokens · estimated cost ${totalCost.toFixed(4)}
      </div>
      {usage.length > 0 && (
        <div className="mt-1 text-xs grid gap-0.5">
          {usage.map((u, i) => (
            <div key={i} className="mono muted">
              {u.task} · {u.model} · {u.calls} calls · {Math.round(u.avg_latency)} ms avg{u.failures ? ` · ${u.failures} failed` : ""}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ memory
export function MemoryPanel({ s }: { s: S }) {
  const view = useStore((x) => x.view)!;
  const gm = useStore((x) => x.gm);
  const [tab, setTab] = useState<"memories" | "facts" | "threads" | "canon">("memories");
  return (
    <div className="text-sm">
      <div className="seg mb-3">
        {(
          [
            ["memories", "Memories"],
            ["facts", "Facts"],
            ["threads", "Threads"],
            ["canon", "Canon"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2 mb-3 text-xs">
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={gm} onChange={(e) => useStore.getState().setGm(e.target.checked)} />
          <span>Game-master view (shows secrets and spoilers)</span>
        </label>
      </div>
      {tab === "memories" && <Memories campaignId={view.campaignId} />}
      {tab === "facts" && <Facts s={s} campaignId={view.campaignId} />}
      {tab === "threads" && <Threads s={s} campaignId={view.campaignId} />}
      {tab === "canon" && <Canon s={s} campaignId={view.campaignId} />}
    </div>
  );
}

function Memories({ campaignId }: { campaignId: string }) {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"" | "unresolved" | "pinned">("");
  const path = `/memories?limit=150${search ? `&search=${encodeURIComponent(search)}` : ""}${filter === "unresolved" ? "&status=unresolved" : ""}${filter === "pinned" ? "&pinned=1" : ""}`;
  const [list] = useCampaignData<MemoryRecord[]>(path, []);
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <form
        className="flex gap-1.5 mb-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
        }}
      >
        <input className="field" placeholder="Search memories…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" aria-label="Search">
          <Icon name="search" size={16} />
        </button>
      </form>
      <div className="flex items-center gap-2 mb-3">
        <div className="seg">
          {(
            [
              ["", "All"],
              ["unresolved", "Unresolved"],
              ["pinned", "Pinned"],
            ] as const
          ).map(([k, l]) => (
            <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <button className="btn btn-sm" onClick={() => setAdding((x) => !x)}>
          <Icon name="plus" size={14} /> Add
        </button>
      </div>
      {adding && <AddMemory campaignId={campaignId} onDone={() => setAdding(false)} />}
      {list.length === 0 && <Empty>No memories match.</Empty>}
      {list.map((m) => (
        <MemoryRow key={m.key} m={m} campaignId={campaignId} />
      ))}
    </div>
  );
}

function AddMemory({ campaignId, onDone }: { campaignId: string; onDone: () => void }) {
  const [text, setText] = useState("");
  const [importance, setImportance] = useState(7);
  const [pinned, setPinned] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  return (
    <div className="card p-3 mb-3">
      <textarea className="field" rows={3} placeholder="Something the narrator should remember…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex items-center gap-3 mt-2 text-xs flex-wrap">
        <label className="flex items-center gap-1">
          Importance
          <input className="field mono" style={{ width: 56, padding: "0.15rem 0.3rem" }} type="number" min={1} max={10} value={importance} onChange={(e) => setImportance(Number(e.target.value))} />
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pinned (always included)
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={unresolved} onChange={(e) => setUnresolved(e.target.checked)} /> Unresolved
        </label>
        <span className="flex-1" />
        <button
          className="btn btn-primary btn-sm"
          disabled={!text.trim()}
          onClick={() =>
            mutate(async () => {
              await api.post(`/campaigns/${campaignId}/memories`, { text, importance, pinned, unresolved });
              onDone();
            })
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}

function MemoryRow({ m, campaignId }: { m: MemoryRecord; campaignId: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  const [importance, setImportance] = useState(m.importance);
  const patch = (body: unknown) => mutate(() => api.patch(`/campaigns/${campaignId}/memories/${m.key}`, body));
  return (
    <div className="py-2 divider">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <div className="text-xs muted mb-0.5 flex gap-1.5 items-center flex-wrap">
            <span className="mono">Day {m.day}</span>
            <span className="chip">{m.importance}</span>
            {m.status === "unresolved" && <span className="chip chip-accent">unresolved</span>}
            {m.pinned && <span className="chip chip-accent">pinned</span>}
            {m.source === "user" && <span className="chip">edited by you</span>}
            {m.tags.slice(0, 4).map((t) => (
              <span key={t}>#{t}</span>
            ))}
          </div>
          {editing ? (
            <>
              <textarea className="field" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-1.5 mt-1.5 items-center text-xs">
                Importance
                <input className="field mono" style={{ width: 56, padding: "0.15rem 0.3rem" }} type="number" min={1} max={10} value={importance} onChange={(e) => setImportance(Number(e.target.value))} />
                <span className="flex-1" />
                <button className="btn btn-sm" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    await patch({ text, importance });
                    setEditing(false);
                  }}
                >
                  Save
                </button>
              </div>
            </>
          ) : (
            <div>{m.text}</div>
          )}
        </div>
      </div>
      {!editing && (
        <div className="flex gap-1 mt-1">
          <button className="btn btn-ghost btn-sm" onClick={() => patch({ pinned: !m.pinned })}>
            <Icon name="pin" size={13} /> {m.pinned ? "Unpin" : "Pin"}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
            <Icon name="edit" size={13} /> Edit
          </button>
          {m.status === "unresolved" ? (
            <button className="btn btn-ghost btn-sm" onClick={() => patch({ status: "resolved" })}>
              Mark resolved
            </button>
          ) : (
            <button className="btn btn-ghost btn-sm" onClick={() => patch({ status: "unresolved" })}>
              Mark unresolved
            </button>
          )}
          <button className="btn btn-ghost btn-sm btn-danger" onClick={async () => (await askConfirm("Remove this memory? (Undo restores it.)")) && patch({ deleted: true })}>
            <Icon name="trash" size={13} /> Remove
          </button>
        </div>
      )}
    </div>
  );
}

function Facts({ s, campaignId }: { s: S; campaignId: string }) {
  const gm = useStore((x) => x.gm);
  const [text, setText] = useState("");
  const [canon, setCanon] = useState(true);
  return (
    <div>
      <div className="card p-3 mb-3">
        <div className="label">Add a permanent fact</div>
        <textarea className="field" rows={2} placeholder="e.g. Magic cannot raise the dead." value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex items-center gap-2 mt-2 text-xs">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={canon} onChange={(e) => setCanon(e.target.checked)} /> Lock as canon
          </label>
          <span className="muted">Common knowledge (everyone knows it)</span>
          <span className="flex-1" />
          <button
            className="btn btn-primary btn-sm"
            disabled={!text.trim()}
            onClick={() =>
              mutate(async () => {
                await api.post(`/campaigns/${campaignId}/facts`, { text, canon, common: true, category: "rule" });
                setText("");
              })
            }
          >
            Add
          </button>
        </div>
      </div>
      {s.facts.map((f) => (
        <div key={f.id} className="py-1.5 divider">
          <div className="flex gap-1.5 items-center text-xs muted">
            <span className="chip">{f.category}</span>
            {f.canon && <span className="chip">locked</span>}
            {gm && <span>truth: {f.truth}</span>}
          </div>
          <div className="mt-0.5">{f.text}</div>
          {gm && <div className="text-xs muted">Known by: {Object.keys(f.knownBy).join(", ") || "—"}</div>}
          <div className="flex gap-1 mt-1">
            <button className="btn btn-ghost btn-sm" onClick={() => mutate(() => api.patch(`/campaigns/${campaignId}/facts/${f.id}`, { canon: !f.canon }))}>
              {f.canon ? "Unlock" : "Lock as canon"}
            </button>
            {gm && (
              <select className="field" style={{ width: "auto", padding: "0.1rem 0.3rem", fontSize: 12 }} value={f.truth} onChange={(e) => mutate(() => api.patch(`/campaigns/${campaignId}/facts/${f.id}`, { truth: e.target.value }))}>
                <option value="true">true</option>
                <option value="false">false (misinformation)</option>
                <option value="unknown">unknown</option>
              </select>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function Threads({ s, campaignId }: { s: S; campaignId: string }) {
  const [text, setText] = useState("");
  const [type, setType] = useState("promise");
  const set = (id: string, status: string) => mutate(() => api.patch(`/campaigns/${campaignId}/threads/${id}`, { status }));
  const groups = ["open", "resolved", "abandoned", "failed"] as const;
  return (
    <div>
      <div className="card p-3 mb-3">
        <div className="label">Add an unresolved thread</div>
        <div className="flex gap-1.5">
          <select className="field" style={{ width: "auto" }} value={type} onChange={(e) => setType(e.target.value)}>
            {["promise", "mystery", "favor", "debt", "objective", "foreshadowing", "consequence", "meeting"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="What remains open…" />
          <button
            className="btn btn-primary"
            disabled={!text.trim()}
            onClick={() =>
              mutate(async () => {
                await api.post(`/campaigns/${campaignId}/threads`, { type, text, importance: 7 });
                setText("");
              })
            }
          >
            Add
          </button>
        </div>
      </div>
      {groups.map((g) => {
        const items = s.threads.filter((t) => t.status === g);
        if (!items.length) return null;
        return (
          <div key={g}>
            <div className="section-title">{g}</div>
            {items.map((t) => (
              <div key={t.id} className="py-1.5 divider">
                <span className="chip mr-1.5">{t.type}</span>
                {t.text}
                {t.resolution && <div className="text-xs muted">{t.resolution}</div>}
                <div className="flex gap-1 mt-1">
                  {g === "open" ? (
                    <>
                      <button className="btn btn-ghost btn-sm" onClick={() => set(t.id, "resolved")}>
                        Resolve
                      </button>
                      <button className="btn btn-ghost btn-sm" onClick={() => set(t.id, "abandoned")}>
                        Abandon
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-ghost btn-sm" onClick={() => set(t.id, "open")}>
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Canon({ s, campaignId }: { s: S; campaignId: string }) {
  const [items, setItems] = useState(s.scenario.canon.map((c) => ({ ...c })));
  const dirty = JSON.stringify(items) !== JSON.stringify(s.scenario.canon);
  return (
    <div>
      <p className="dim text-xs mb-3">World rules and lore the narrator always receives. Locked entries cannot be changed by the AI.</p>
      {items.map((c, i) => (
        <div key={i} className="card p-3 mb-2">
          <input className="field mb-1.5" value={c.title} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
          <textarea className="field" rows={3} value={c.text} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
          <div className="flex items-center gap-2 mt-1.5 text-xs">
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={c.locked} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, locked: e.target.checked } : x)))} /> Locked
            </label>
            <span className="flex-1" />
            <button className="btn btn-ghost btn-sm btn-danger" onClick={() => setItems(items.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <div className="flex gap-2">
        <button className="btn btn-sm" onClick={() => setItems([...items, { id: undefined as unknown as string, title: "New entry", text: "", locked: true }])}>
          <Icon name="plus" size={14} /> Add entry
        </button>
        <span className="flex-1" />
        <button className="btn btn-primary btn-sm" disabled={!dirty} onClick={() => mutate(() => api.put(`/campaigns/${campaignId}/canon`, { canon: items }))}>
          Save canon
        </button>
      </div>
    </div>
  );
}
