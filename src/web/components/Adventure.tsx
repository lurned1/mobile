import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type InputMode, type TurnView } from "../api";
import { useStore } from "../store";
import { Icon, Modal, Narration, SystemBox } from "./ui";
import { askConfirm } from "../platform";

const MODES: { id: InputMode; label: string; hint: string }[] = [
  { id: "auto", label: "Auto", hint: "Type naturally; the game works out what you mean" },
  { id: "do", label: "Do", hint: "Attempt an action" },
  { id: "say", label: "Say", hint: "Speak aloud" },
  { id: "think", label: "Think", hint: "An inner thought (no one hears it)" },
  { id: "observe", label: "Observe", hint: "Examine your surroundings" },
  { id: "story", label: "Story", hint: "Add narrative detail (cannot override game state)" },
  { id: "ooc", label: "OOC", hint: "Talk to the narrator out of character; no story time passes" },
  { id: "system", label: "System", hint: "Commands: status, quests, inventory, skills, accept <quest>, allocate 2 str, equip <item>…" },
];
const MODE_LABEL: Record<string, string> = { do: "Do", say: "Say", think: "Think", observe: "Observe", story: "Story", ooc: "OOC", continue: "Continue", system: "System", auto: "" };

export function Adventure() {
  const view = useStore((s) => s.view)!;
  const pending = useStore((s) => s.pending);
  const error = useStore((s) => s.error);
  const lastFailed = useStore((s) => s.lastFailed);
  const prefs = useStore((s) => s.prefs);
  const gm = useStore((s) => s.gm);
  const { play, retry, action, setError, appendOlder } = useStore.getState();
  const feedRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<TurnView | null>(null);
  const [ctxTurn, setCtxTurn] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const stick = useRef(true);

  const turns = view.turns;
  const last = turns[turns.length - 1];
  const settings = view.state.settings;
  const minImportance = settings.notifications === "all" ? 1 : settings.notifications === "important" ? 2 : 3;

  useLayoutEffect(() => {
    const el = feedRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [turns.length, last?.id, pending]);

  const onScroll = () => {
    const el = feedRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  };

  const loadOlder = async () => {
    setLoadingOlder(true);
    try {
      const older = await api.get<TurnView[]>(`/campaigns/${view.campaignId}/turns?before=${turns[0].depth}&limit=40`);
      const el = feedRef.current;
      const prevH = el?.scrollHeight ?? 0;
      stick.current = false;
      appendOlder(older);
      requestAnimationFrame(() => el && (el.scrollTop += el.scrollHeight - prevH));
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <div className="flex flex-col min-h-0 h-full">
      <div ref={feedRef} onScroll={onScroll} className="flex-1 overflow-y-auto" aria-live="polite" aria-label="Story">
        <div className="mx-auto px-4 sm:px-6 pt-6 pb-4" style={{ maxWidth: prefs.narrowColumn ? 760 : 1040, fontSize: prefs.fontSize }}>
          {turns[0] && turns[0].depth > 0 && (
            <div className="text-center mb-6">
              <button className="btn btn-sm" onClick={loadOlder} disabled={loadingOlder}>
                {loadingOlder ? "Loading…" : "Load earlier turns"}
              </button>
            </div>
          )}
          {turns.map((t) => (
            <Turn
              key={t.id}
              t={t}
              isLast={t.id === last?.id}
              minImportance={minImportance}
              gm={gm}
              showWarnings={prefs.showWarnings}
              busy={!!pending}
              onEdit={() => setEditing(t)}
              onContext={() => setCtxTurn(t.id)}
              onSibling={(d) => action(`/turns/${t.id}/sibling`, { direction: d })}
              onRegenerate={() => action("/regenerate", { turnId: t.id })}
              onRewind={async () => (await askConfirm("Rewind to just before this turn? Later turns stay saved as another branch (use the ‹ › arrows to return).")) && action(`/turns/${t.id}/rewind`)}
            />
          ))}
          {pending && (
            <div className="turn-enter mt-6">
              {pending.text && <PlayerLine mode={pending.mode} text={pending.text} />}
              <div className="typing mt-4" aria-label="The narrator is writing">
                <span />
                <span />
                <span />
              </div>
            </div>
          )}
          {!pending && last && settings.suggestions && last.suggestions.length > 0 && (
            <div className="mt-5 grid gap-1.5" style={{ fontSize: 14 }}>
              <div className="section-title" style={{ margin: "0 0 0.25rem" }}>
                Suggested
              </div>
              {last.suggestions.map((s, i) => (
                <button key={i} className="text-left px-3 py-2 rounded-lg dim hover:bg-[var(--surface)] border border-transparent hover:border-[var(--line)] transition-colors" onClick={() => play("auto", s)}>
                  <span className="muted mono mr-2">{i + 1}</span>
                  {s}
                </button>
              ))}
              <div className="muted text-xs px-3 pt-1">Or write your own action below.</div>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="mx-auto w-full px-4 sm:px-6" style={{ maxWidth: prefs.narrowColumn ? 760 : 1040 }}>
          <div className="card px-3 py-2 mb-2 flex items-start gap-3 text-sm" style={{ borderColor: "color-mix(in srgb, var(--bad) 40%, transparent)" }}>
            <span style={{ color: "var(--bad)" }} className="flex-1">
              {error}
            </span>
            {lastFailed && (
              <button className="btn btn-sm" onClick={retry}>
                Retry
              </button>
            )}
            <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setError(null)} aria-label="Dismiss">
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
      )}

      <Composer />

      {editing && <EditModal turn={editing} onClose={() => setEditing(null)} />}
      {ctxTurn !== null && <ContextModal campaignId={view.campaignId} turnId={ctxTurn} onClose={() => setCtxTurn(null)} />}
    </div>
  );
}

function PlayerLine({ mode, text }: { mode: string | null; text: string }) {
  const label = mode ? MODE_LABEL[mode] : "";
  return (
    <div className="player-line">
      {label && <span className="chip chip-accent mr-2 align-middle">{label}</span>}
      <span style={{ whiteSpace: "pre-wrap" }}>{text}</span>
    </div>
  );
}

interface TurnProps {
  t: TurnView;
  isLast: boolean;
  minImportance: number;
  gm: boolean;
  showWarnings: boolean;
  busy: boolean;
  onEdit(): void;
  onContext(): void;
  onSibling(d: number): void;
  onRegenerate(): void;
  onRewind(): void;
}

function Turn({ t, isLast, minImportance, gm, showWarnings, busy, onEdit, onContext, onSibling, onRegenerate, onRewind }: TurnProps) {
  const [showNotes, setShowNotes] = useState(false);
  if (t.kind === "edit") {
    return <div className="muted text-xs my-3 mono">· {t.input} ·</div>;
  }
  const notes = t.notifications.filter((n) => n.importance >= minImportance && (gm || !n.hidden));
  const canAlt = t.kind === "play" || t.kind === "ooc";
  return (
    <section className={`group mt-6 ${isLast ? "turn-enter" : ""}`} aria-label={`Turn ${t.depth}`}>
      {t.input && t.kind !== "init" && <PlayerLine mode={t.mode} text={t.input} />}
      <div className={t.input ? "mt-4" : ""}>
        {t.kind === "system" ? (
          <div className="sys compact mono" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
            {t.narration}
          </div>
        ) : t.kind === "ooc" ? (
          <div className="card px-4 py-3 text-sm dim" style={{ whiteSpace: "pre-wrap" }}>
            <div className="label">Narrator (out of character)</div>
            {t.narration}
          </div>
        ) : (
          <Narration text={t.narration} />
        )}
      </div>
      {notes.map((n, i) => (
        <SystemBox key={i} n={n} compact={n.importance < 2} />
      ))}
      {showWarnings && t.warnings.length > 0 && (
        <div className="text-xs mt-1" style={{ color: "var(--warn)" }}>
          {t.warnings.map((w, i) => (
            <div key={i}>⚠ {w}</div>
          ))}
        </div>
      )}
      {showNotes && t.notes.length > 0 && (
        <div className="card text-xs mono px-3 py-2 mt-2 dim">
          {t.notes.map((n, i) => (
            <div key={i} style={n.rejected ? { color: "var(--warn)" } : undefined}>
              {n.rejected ? "✕ " : "· "}
              {n.text}
            </div>
          ))}
        </div>
      )}
      <div className={`flex flex-wrap items-center gap-1 mt-2 text-xs muted ${isLast ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"} transition-opacity`} style={{ fontSize: 12 }}>
        <span className="mono mr-1 whitespace-nowrap">{t.stamp}</span>
        {t.edited && <span className="chip">edited</span>}
        {t.siblingCount > 1 && (
          <span className="inline-flex items-center">
            <button className="icon-btn" style={{ width: 24, height: 24 }} disabled={busy} onClick={() => onSibling(-1)} aria-label="Previous version">
              <Icon name="left" size={14} />
            </button>
            <span className="mono">
              {t.siblingIndex + 1}/{t.siblingCount}
            </span>
            <button className="icon-btn" style={{ width: 24, height: 24 }} disabled={busy} onClick={() => onSibling(1)} aria-label="Next version">
              <Icon name="right" size={14} />
            </button>
          </span>
        )}
        <span className="flex-1" />
        {t.notes.length > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => setShowNotes((x) => !x)} title="What the game engine resolved this turn">
            {showNotes ? "Hide rolls" : "Rolls"}
          </button>
        )}
        {t.kind === "play" && (
          <button className="btn btn-ghost btn-sm" onClick={onContext} title="Which memories and facts the narrator was given">
            <Icon name="memory" size={14} /> Context
          </button>
        )}
        {t.kind !== "system" && (
          <button className="btn btn-ghost btn-sm" onClick={onEdit} disabled={busy} title="Edit the text of this response">
            <Icon name="edit" size={14} /> Edit
          </button>
        )}
        {canAlt && (
          <button className="btn btn-ghost btn-sm" onClick={onRegenerate} disabled={busy} title="Write a new version of this turn (the old one stays available)">
            <Icon name="regen" size={14} /> Regenerate
          </button>
        )}
        {t.kind !== "init" && !isLast && (
          <button className="btn btn-ghost btn-sm" onClick={onRewind} disabled={busy} title="Go back to just before this turn to choose differently">
            <Icon name="rewind" size={14} /> Rewind here
          </button>
        )}
      </div>
    </section>
  );
}

function Composer() {
  const view = useStore((s) => s.view)!;
  const pending = useStore((s) => s.pending);
  const { play, action } = useStore.getState();
  const [mode, setMode] = useState<InputMode>("auto");
  const [text, setText] = useState("");
  const ta = useRef<HTMLTextAreaElement>(null);
  const prefs = useStore((s) => s.prefs);

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(220, el.scrollHeight)}px`;
  }, [text]);

  const send = () => {
    const t = text.trim();
    if (pending) return;
    if (!t && mode !== "continue") {
      void play("continue", "");
      return;
    }
    void play(mode, t);
    setText("");
  };

  const canUndo = view.depth > 0 && !pending;
  return (
    <div className="border-t" style={{ borderColor: "var(--line)", background: "var(--bg)" }}>
      <div className="mx-auto px-3 sm:px-6 py-2.5" style={{ maxWidth: prefs.narrowColumn ? 760 : 1040 }}>
        <div className="flex items-center gap-2 mb-2 overflow-x-auto">
          <div className="seg shrink-0" role="group" aria-label="Input mode">
            {MODES.map((m) => (
              <button key={m.id} aria-pressed={mode === m.id} title={m.hint} onClick={() => setMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            ref={ta}
            className="field serif"
            rows={1}
            value={text}
            placeholder={MODES.find((m) => m.id === mode)?.hint}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            style={{ fontSize: 16, minHeight: 44 }}
            aria-label="Your action"
          />
          <button className="btn btn-primary" style={{ height: 44 }} onClick={send} disabled={!!pending} aria-label={text.trim() ? "Send" : "Continue"}>
            <Icon name={text.trim() ? "send" : "continue"} />
          </button>
        </div>
        <div className="flex items-center gap-1 mt-1.5">
          <button className="btn btn-ghost btn-sm" onClick={() => play("continue", "")} disabled={!!pending} title="Let the scene continue without acting">
            <Icon name="continue" size={14} /> Continue
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => action("/undo")} disabled={!canUndo} title="Undo the last turn (redo brings it back)">
            <Icon name="undo" size={14} /> Undo
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => action("/redo")} disabled={!view.canRedo || !!pending}>
            <Icon name="redo" size={14} /> Redo
          </button>
          <span className="flex-1" />
          <span className="muted text-xs hidden sm:inline">Enter to send · Shift+Enter for a new line</span>
        </div>
      </div>
    </div>
  );
}

function EditModal({ turn, onClose }: { turn: TurnView; onClose: () => void }) {
  const [text, setText] = useState(turn.narration);
  const { load, setError } = useStore.getState();
  const view = useStore((s) => s.view)!;
  const save = async () => {
    try {
      await api.put(`/campaigns/${view.campaignId}/turns/${turn.id}/narration`, { narration: text });
      onClose();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title="Edit response" onClose={onClose}>
      <p className="text-sm dim mb-3">
        This changes the text you and the narrator see from now on. Game state (items, quests, relationships) is not changed by editing prose. To change what happened mechanically, use <b>Rewind here</b> or <b>Regenerate</b>, or fix records in the Memory panel.
      </p>
      <textarea className="field serif" rows={14} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex justify-end gap-2 mt-3">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" onClick={save} disabled={!text.trim()}>
          Save
        </button>
      </div>
    </Modal>
  );
}

interface ContextData {
  sections: { name: string; tokens: number }[];
  totalTokens: number;
  budget: number;
  memories: { key: string; text: string; importance: number; day: number; status: string }[];
  summaries: { id: number; level: string; title: string; text: string }[];
  factIds: string[];
  threadIds: string[];
  npcIds: string[];
}

function ContextModal({ campaignId, turnId, onClose }: { campaignId: string; turnId: number; onClose: () => void }) {
  const [data, setData] = useState<ContextData | null | undefined>(undefined);
  useEffect(() => {
    api.get<ContextData | null>(`/campaigns/${campaignId}/turns/${turnId}/context`).then(setData, () => setData(null));
  }, [campaignId, turnId]);
  return (
    <Modal title="What the narrator was given" onClose={onClose}>
      {data === undefined ? (
        <div className="muted">Loading…</div>
      ) : data === null ? (
        <div className="muted">No context was recorded for this turn.</div>
      ) : (
        <div className="text-sm">
          <div className="dim mb-3">
            {data.totalTokens.toLocaleString()} of {data.budget.toLocaleString()} budgeted tokens. Characters: {data.npcIds.length}, facts: {data.factIds.length}, open threads: {data.threadIds.length}.
          </div>
          <div className="grid gap-1 mb-4">
            {data.sections.map((s) => (
              <div key={s.name} className="flex items-center gap-3">
                <span className="w-44 dim">{s.name}</span>
                <div className="bar flex-1">
                  <i style={{ width: `${Math.min(100, (s.tokens / Math.max(1, data.totalTokens)) * 100)}%`, background: "var(--accent)" }} />
                </div>
                <span className="mono muted w-16 text-right">{s.tokens}</span>
              </div>
            ))}
          </div>
          <div className="section-title">Retrieved memories</div>
          {data.memories.length === 0 && <div className="muted">None.</div>}
          {data.memories.map((m) => (
            <div key={m.key} className="py-1.5 divider">
              <span className="mono muted mr-2">Day {m.day}</span>
              <span className="chip mr-2">{m.importance}</span>
              {m.text}
            </div>
          ))}
          {data.summaries.length > 0 && <div className="section-title">Summaries</div>}
          {data.summaries.map((s) => (
            <div key={s.id} className="py-1.5 divider">
              <span className="chip mr-2">{s.level}</span>
              <b>{s.title}</b> <span className="dim">{s.text}</span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
