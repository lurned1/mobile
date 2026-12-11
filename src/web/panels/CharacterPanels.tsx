import { useState } from "react";
import { useStore } from "../store";
import { Bar, Empty, fmtMinutes } from "../components/ui";
import type { ProjectedState } from "../api";
import { askConfirm } from "../platform";

type S = ProjectedState;
const sys = (body: unknown) => useStore.getState().action("/system", { action: body });

// ------------------------------------------------------------------ status
export function StatusPanel({ s }: { s: S }) {
  const p = s.player;
  const d = p.derived;
  const [spend, setSpend] = useState<Record<string, number>>({});
  const pending = Object.values(spend).reduce((a, b) => a + b, 0);
  const commit = async () => {
    for (const [attr, n] of Object.entries(spend)) if (n > 0) await sys({ type: "allocate", attr, points: n });
    setSpend({});
  };
  const sysMode = s.progression.mode !== "off";
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h3 className="text-lg font-semibold">{p.name}</h3>
        {sysMode && <span className="mono dim">Lv. {p.level}</span>}
      </div>
      <div className="dim text-sm">{[p.occupation, p.className, p.age && `age ${p.age}`].filter(Boolean).join(" · ")}</div>
      {p.titles.filter((t) => t.equipped).map((t) => (
        <div key={t.id} className="chip chip-accent mt-2">
          {t.name}
        </div>
      ))}

      <div className="grid gap-2 mt-4 text-sm">
        <Stat label="HP" v={p.hp} max={d.maxHp} color="var(--bad)" />
        <Stat label="MP" v={p.mp} max={d.maxMp} color="var(--sys)" />
        <Stat label="Stamina" v={p.stamina} max={d.maxStamina} color="var(--good)" />
        {sysMode && <Stat label="EXP" v={p.xp} max={p.xpToNext} color="var(--accent-2)" />}
      </div>

      <div className="section-title flex items-center justify-between">
        <span>Attributes</span>
        {p.unspentAttr > 0 && <span className="chip chip-accent">{p.unspentAttr - pending} points</span>}
      </div>
      <div className="grid gap-1">
        {s.progression.attributes.map((a) => (
          <div key={a.key} className="flex items-center gap-2 text-sm" title={a.description}>
            <span className="mono w-10 muted">{a.abbr}</span>
            <span className="flex-1">{a.name}</span>
            <span className="mono w-8 text-right">{(p.attrs[a.key] ?? 0) + (spend[a.key] ?? 0)}</span>
            {p.unspentAttr > 0 && (
              <span className="flex gap-0.5">
                <button className="btn btn-sm" disabled={!spend[a.key]} onClick={() => setSpend({ ...spend, [a.key]: (spend[a.key] ?? 0) - 1 })} aria-label={`Remove point from ${a.name}`}>
                  −
                </button>
                <button className="btn btn-sm" disabled={pending >= p.unspentAttr} onClick={() => setSpend({ ...spend, [a.key]: (spend[a.key] ?? 0) + 1 })} aria-label={`Add point to ${a.name}`}>
                  +
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
      {pending > 0 && (
        <div className="flex gap-2 mt-2">
          <button className="btn btn-primary btn-sm" onClick={commit}>
            Confirm allocation
          </button>
          <button className="btn btn-sm" onClick={() => setSpend({})}>
            Reset
          </button>
        </div>
      )}

      <div className="section-title">Derived</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <KV k="Defense" v={d.defense} />
        <KV k="Speed" v={d.speed} />
        <KV k="Critical" v={`${Math.round(d.critChance * 100)}%`} />
        <KV k="Resistance" v={`${Math.round(d.resistance * 100)}%`} />
        <KV k="Regen / h" v={`${Math.round(d.regenPerHour * 100)}%`} />
        {p.unspentSkill > 0 && <KV k="Skill points" v={p.unspentSkill} />}
      </div>

      <div className="section-title">Conditions</div>
      {p.conditions.length === 0 ? (
        <div className="muted text-sm">None.</div>
      ) : (
        p.conditions.map((c) => (
          <div key={c.id} className="text-sm py-1">
            <b>{c.name}</b> <span className="dim">{c.description}</span>
            {c.expiresAtMinute !== undefined && <span className="muted"> · {fmtMinutes(Math.max(0, c.expiresAtMinute - s.clock.minute))} left</span>}
          </div>
        ))
      )}

      {p.titles.length > 0 && (
        <>
          <div className="section-title">Titles</div>
          {p.titles.map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-sm py-1">
              <span className="flex-1">
                <b>{t.name}</b> <span className="dim">{t.description}</span>
              </span>
              <button className="btn btn-sm" onClick={() => sys({ type: "title", titleId: t.id, equipped: !t.equipped })}>
                {t.equipped ? "Remove" : "Equip"}
              </button>
            </div>
          ))}
        </>
      )}

      <div className="section-title">Background</div>
      <p className="text-sm dim whitespace-pre-wrap">{p.background || "—"}</p>
      {p.goals.length > 0 && (
        <>
          <div className="section-title">Personal goals</div>
          <ul className="text-sm list-disc pl-5 dim">
            {p.goals.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Stat({ label, v, max, color }: { label: string; v: number; max: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span className="muted">{label}</span>
        <span className="mono">
          {Math.round(v)} / {max}
        </span>
      </div>
      <Bar value={v} max={max} color={color} />
    </div>
  );
}

function KV({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="flex justify-between">
      <span className="muted">{k}</span>
      <span className="mono">{v}</span>
    </div>
  );
}

// ------------------------------------------------------------------ quests
export function QuestsPanel({ s }: { s: S }) {
  const [tab, setTab] = useState<"active" | "done" | "failed">("active");
  const groups = {
    active: s.quests.filter((q) => q.status === "active" || q.status === "offered"),
    done: s.quests.filter((q) => q.status === "completed"),
    failed: s.quests.filter((q) => ["failed", "abandoned", "declined", "expired"].includes(q.status)),
  };
  const list = groups[tab].sort((a, b) => Number(b.tracked) - Number(a.tracked) || (a.status === "offered" ? -1 : 1));
  return (
    <div>
      <div className="seg mb-3">
        {(["active", "done", "failed"] as const).map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {k === "active" ? "Active" : k === "done" ? "Completed" : "Failed / Declined"} ({groups[k].length})
          </button>
        ))}
      </div>
      {list.length === 0 && <Empty>No quests here.</Empty>}
      {list.map((q) => (
        <div key={q.id} className="card p-3 mb-2.5">
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="chip">{q.category}</span>
                {q.status === "offered" && <span className="chip chip-accent">offered</span>}
                {q.tracked && <span className="chip chip-accent">tracked</span>}
                <span className="chip">{q.difficulty.replace("_", " ")}</span>
              </div>
              <div className="font-semibold mt-1.5">{q.title}</div>
            </div>
          </div>
          <p className="text-sm dim mt-1">{q.description}</p>
          <ul className="text-sm mt-2 grid gap-0.5">
            {q.objectives.map((o) => (
              <li key={o.id} className={o.status === "done" ? "dim" : o.status === "failed" ? "" : ""} style={o.status === "failed" ? { color: "var(--bad)" } : undefined}>
                <span className="mono mr-1.5">{o.status === "done" ? "☑" : o.status === "failed" ? "☒" : "☐"}</span>
                <span style={o.status === "done" ? { textDecoration: "line-through" } : undefined}>{o.text}</span>
                {o.progress && (
                  <span className="mono muted">
                    {" "}
                    ({o.progress.current}/{o.progress.target})
                  </span>
                )}
                {o.optional && <span className="muted"> (optional)</span>}
              </li>
            ))}
          </ul>
          <div className="text-xs dim mt-2">
            <span className="muted">Rewards: </span>
            {[q.rewards.xp ? `${q.rewards.xp} EXP` : "", ...Object.entries(q.rewards.currency).map(([c, n]) => `${n} ${c}`), ...q.rewards.itemNames, q.rewards.attrPoints ? `${q.rewards.attrPoints} attribute points` : "", ...q.rewards.other].filter(Boolean).join(" · ") || "—"}
          </div>
          {q.minutesLeft !== undefined && (q.status === "active" || q.status === "offered") && (
            <div className="text-xs mt-1" style={{ color: q.minutesLeft < 1440 ? "var(--warn)" : "var(--text-2)" }}>
              Time remaining — {fmtMinutes(Math.max(0, q.minutesLeft))} (until {q.deadlineStamp})
            </div>
          )}
          {q.giverName && <div className="text-xs muted mt-1">From {q.giverName}</div>}
          {(q.status === "active" || q.status === "offered") && (
            <div className="flex gap-1.5 mt-2.5">
              {q.status === "offered" && (
                <>
                  <button className="btn btn-primary btn-sm" onClick={() => sys({ type: "quest", questId: q.id, action: "accept" })}>
                    Accept
                  </button>
                  <button className="btn btn-sm" onClick={() => sys({ type: "quest", questId: q.id, action: "decline" })}>
                    Decline
                  </button>
                </>
              )}
              <button className="btn btn-sm" onClick={() => sys({ type: "quest", questId: q.id, action: q.tracked ? "untrack" : "track" })}>
                {q.tracked ? "Untrack" : "Track"}
              </button>
              {q.status === "active" && q.category !== "daily" && (
                <button className="btn btn-sm btn-ghost btn-danger" onClick={async () => (await askConfirm(`Abandon "${q.title}"? This may have consequences.`)) && sys({ type: "quest", questId: q.id, action: "abandon" })}>
                  Abandon
                </button>
              )}
            </div>
          )}
          {q.category === "daily" && q.status === "active" && <DailyReport q={q} />}
        </div>
      ))}
    </div>
  );
}

function DailyReport({ q }: { q: S["quests"][number] }) {
  const [obj, setObj] = useState(q.objectives.find((o) => o.status === "pending")?.id ?? "");
  const [n, setN] = useState(10);
  if (!obj) return null;
  return (
    <div className="flex flex-wrap gap-1.5 mt-2 items-center text-sm">
      <span className="muted text-xs">Log progress</span>
      <select className="field" style={{ width: "auto", maxWidth: "100%", padding: "0.2rem 0.4rem" }} value={obj} onChange={(e) => setObj(e.target.value)}>
        {q.objectives
          .filter((o) => o.status === "pending")
          .map((o) => (
            <option key={o.id} value={o.id}>
              {o.text}
            </option>
          ))}
      </select>
      <input className="field mono" style={{ width: 70, padding: "0.2rem 0.4rem" }} type="number" min={1} value={n} onChange={(e) => setN(Number(e.target.value))} />
      <button className="btn btn-sm" onClick={() => sys({ type: "report", questId: q.id, objectiveId: obj, amount: n })}>
        Log
      </button>
    </div>
  );
}

// --------------------------------------------------------------- inventory
export function InventoryPanel({ s }: { s: S }) {
  const [inspect, setInspect] = useState<string | null>(null);
  const inv = s.player.inventory;
  const equipped = inv.filter((i) => i.equippedSlot);
  const bag = inv.filter((i) => !i.equippedSlot && i.container === "bag");
  const storage = inv.filter((i) => i.container === "storage");
  const row = (i: (typeof inv)[number]) => {
    const d = i.def;
    const open = inspect === i.instanceId;
    return (
      <div key={i.instanceId} className="py-2 divider">
        <button className="w-full text-left flex items-center gap-2 text-sm" onClick={() => setInspect(open ? null : i.instanceId)} aria-expanded={open}>
          <span className={`flex-1 rarity-${d?.rarity ?? "common"}`}>{d?.name ?? i.itemId}</span>
          {i.qty > 1 && <span className="mono muted">×{i.qty}</span>}
          {i.equippedSlot && <span className="chip">{i.equippedSlot}</span>}
          {i.durability !== undefined && d?.maxDurability && (
            <span className="mono muted text-xs">
              {i.durability}/{d.maxDurability}
            </span>
          )}
        </button>
        {open && d && (
          <div className="text-sm mt-1.5 pl-1">
            <div className="dim">{d.description}</div>
            <div className="text-xs muted mt-1">
              {d.rarity} {d.type}
              {d.value ? ` · value ${d.value}` : ""}
              {d.slot ? ` · slot: ${d.slot}` : ""}
            </div>
            {[...d.effects, ...d.equipEffects].length > 0 && (
              <div className="text-xs mt-1 dim">
                {[...d.equipEffects.map((e) => `While equipped: ${describeEffect(e)}`), ...d.effects.map((e) => `On use: ${describeEffect(e)}`)].join(" · ")}
              </div>
            )}
            <div className="flex gap-1.5 mt-2 flex-wrap">
              {d.slot && !i.equippedSlot && i.container === "bag" && (
                <button className="btn btn-sm" onClick={() => sys({ type: "equip", item: i.instanceId })}>
                  Equip
                </button>
              )}
              {i.equippedSlot && (
                <button className="btn btn-sm" onClick={() => sys({ type: "unequip", item: i.instanceId })}>
                  Unequip
                </button>
              )}
              {d.type === "consumable" && i.container === "bag" && (
                <button className="btn btn-sm" onClick={() => sys({ type: "use", item: i.instanceId })}>
                  Use
                </button>
              )}
              {!i.equippedSlot && d.type !== "quest" && (
                <button className="btn btn-sm" onClick={() => sys({ type: i.container === "bag" ? "store" : "retrieve", item: i.instanceId })}>
                  {i.container === "bag" ? "Move to storage" : "Take from storage"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };
  return (
    <div>
      <div className="flex gap-3 flex-wrap text-sm">
        {s.progression.currencies.map((c) => (
          <span key={c} className="mono">
            {s.player.currency[c] ?? 0} <span className="muted">{c}</span>
          </span>
        ))}
      </div>
      <div className="section-title">Equipped</div>
      {equipped.length ? equipped.map(row) : <div className="muted text-sm">Nothing equipped.</div>}
      <div className="section-title">Bag</div>
      {bag.length ? bag.map(row) : <div className="muted text-sm">Empty.</div>}
      {storage.length > 0 && (
        <>
          <div className="section-title">Storage</div>
          {storage.map(row)}
        </>
      )}
    </div>
  );
}

function describeEffect(e: { kind: string; key?: string; amount?: number; text?: string }) {
  if (e.text) return e.text;
  const amt = e.amount !== undefined ? ` ${e.amount > 0 ? "+" : ""}${e.amount}` : "";
  switch (e.kind) {
    case "attr":
      return `${(e.key ?? "").toUpperCase()}${amt}`;
    case "heal_hp":
      return `restore${amt} HP`;
    case "heal_mp":
      return `restore${amt} MP`;
    case "heal_stamina":
      return `restore${amt} stamina`;
    case "defense":
      return `defense${amt}`;
    case "damage":
      return `damage${amt}`;
    case "cure":
      return `cures ${e.key ?? "a condition"}`;
    default:
      return e.kind;
  }
}

// ------------------------------------------------------------------ skills
export function SkillsPanel({ s }: { s: S }) {
  const skills = s.player.skills;
  if (!skills.length) return <Empty>No skills yet.</Empty>;
  return (
    <div className="grid gap-2.5">
      {skills.map((o) => {
        const d = o.def;
        const ready = (s.player.cooldowns[o.skillId] ?? 0) <= s.clock.minute;
        return (
          <div key={o.skillId} className="card p-3">
            <div className="flex items-center gap-2">
              <span className="font-semibold flex-1">{d?.name ?? o.skillId}</span>
              <span className="chip">{d?.type}</span>
              {!o.revealed && <span className="chip" style={{ color: "var(--warn)" }}>hidden</span>}
              <span className="mono dim text-sm">Lv. {o.level}</span>
            </div>
            <p className="text-sm dim mt-1">{d?.description}</p>
            <div className="mt-2">
              <div className="flex justify-between text-xs muted mb-1">
                <span>Proficiency</span>
                <span className="mono">
                  {o.proficiency} / {o.level * 100}
                </span>
              </div>
              <Bar value={o.proficiency} max={o.level * 100} color="var(--accent)" />
            </div>
            <div className="text-xs muted mt-2 flex gap-3 flex-wrap">
              {d?.cost?.mp ? <span>{d.cost.mp} MP</span> : null}
              {d?.cost?.stamina ? <span>{d.cost.stamina} stamina</span> : null}
              {d?.cooldownMinutes ? <span>Cooldown {fmtMinutes(d.cooldownMinutes)}</span> : null}
              {!ready && <span style={{ color: "var(--warn)" }}>cooling down</span>}
              {d?.evolvesTo && <span>Evolves at Lv. {d.evolvesTo.atLevel}</span>}
              <span>Used {o.uses}×</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
