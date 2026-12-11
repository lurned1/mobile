import { useEffect, useRef, type ReactNode } from "react";
import type { TurnView } from "../api";

// Small stroke icon set (original, 24px grid).
const PATHS: Record<string, string> = {
  send: "M4 12h13M12 5l7 7-7 7",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  regen: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  edit: "M4 20h4L19 9l-4-4L4 16v4z",
  continue: "M5 5v14M10 5l9 7-9 7z",
  status: "M5 20V10M12 20V4M19 20v-7",
  quests: "M8 4h11v16H8M5 4h3v16H5zM11 9h5M11 13h5",
  inventory: "M4 8h16v12H4zM8 8V5h8v3M4 13h16",
  skills: "M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z",
  relationships: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a5 5 0 0 1 10 0M11 20a5 5 0 0 1 10 0",
  world: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18",
  journal: "M6 3h12v18H6zM9 7h6M9 11h6M9 15h4",
  memory: "M12 4a5 5 0 0 0-5 5c0 1.6.8 3 2 4v3h6v-3c1.2-1 2-2.4 2-4a5 5 0 0 0-5-5zM10 20h4",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2.2.3-1.4-1.4L16.7 5l-3-1-1 2h-1.4l-1-2-3 1 .3 2.2L6.2 8.6 4 8.3l-1 3 2 1v1.4l-2 1 1 3 2.2-.3 1.4 1.4-.3 2.2 3 1 1-2h1.4l1 2 3-1-.3-2.2 1.4-1.4 2.2.3 1-3-2-1z",
  close: "M6 6l12 12M18 6 6 18",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
  back: "M15 6l-6 6 6 6M9 12h11",
  plus: "M12 5v14M5 12h14",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  rewind: "M11 19 4 12l7-7v14zM20 19l-7-7 7-7v14z",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  menu: "M4 7h16M4 12h16M4 17h16",
};

export function Icon({ name, size = 18, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.info} />
    </svg>
  );
}

/** Renders narration: paragraphs, with quoted dialogue styled distinctly. */
export function Narration({ text }: { text: string }) {
  const paras = text.split(/\n{2,}|\n(?=\S)/).filter((p) => p.trim());
  return (
    <div className="story serif">
      {paras.map((p, i) => (
        <p key={i}>{splitDialogue(p)}</p>
      ))}
    </div>
  );
}

function splitDialogue(p: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(["“][^"”]+["”])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(p))) {
    if (m.index > last) out.push(emphasis(p.slice(last, m.index), k++));
    out.push(
      <span key={k++} className="q">
        {m[1]}
      </span>,
    );
    last = m.index + m[1].length;
  }
  if (last < p.length) out.push(emphasis(p.slice(last), k++));
  return out;
}

function emphasis(s: string, key: number): ReactNode {
  const parts = s.split(/(\*[^*]+\*)/g);
  return (
    <span key={key}>
      {parts.map((x, i) => (x.startsWith("*") && x.endsWith("*") && x.length > 2 ? <em key={i}>{x.slice(1, -1)}</em> : x))}
    </span>
  );
}

const KIND_LABEL: Record<string, string> = {
  level: "Level Up",
  quest_new: "New Quest",
  quest_update: "Quest Updated",
  quest_complete: "Quest Complete",
  quest_failed: "Quest Failed",
  daily: "Daily Quest",
  skill_new: "Skill Acquired",
  skill_level: "Skill Improved",
  skill_evolve: "Skill Evolved",
  item_gain: "Item Acquired",
  item_loss: "Item Lost",
  stat: "Status",
  warning: "Warning",
  currency: "Currency",
  relationship: "Relationship",
  title: "Title",
  achievement: "Achievement",
  world: "World Event",
  check: "Check",
  xp: "Experience",
  damage: "Damage",
  condition: "Condition",
  travel: "Travel",
  info: "System",
};

export function SystemBox({ n, compact }: { n: TurnView["notifications"][number]; compact?: boolean }) {
  // The engine's title is already specific (e.g. "NEW QUEST"); lines carry details.
  const label = KIND_LABEL[n.kind] ?? "System";
  const sameAsLabel = n.title.toLowerCase() === label.toLowerCase();
  return (
    <div className={`sys k-${n.kind} ${compact ? "compact" : ""}`} role="status">
      <div className="sys-title">[{sameAsLabel ? n.title : label}]</div>
      {!sameAsLabel && <div className="sys-name">{n.title}</div>}
      {n.lines.length > 0 && (
        <div className="sys-lines">
          {n.lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="bar">
      <i style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

/** Bar centred on zero for -100..100 values. */
export function CenterBar({ value }: { value: number }) {
  const v = Math.max(-100, Math.min(100, value));
  const left = v >= 0 ? 50 : 50 + v / 2;
  const width = Math.abs(v) / 2;
  return (
    <div className="center-bar">
      <i style={{ left: `${left}%`, width: `${width}%`, background: v >= 0 ? "var(--accent)" : "var(--bad)" }} />
    </div>
  );
}

export function Modal({ onClose, title, children, wide }: { onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    ref.current?.querySelector<HTMLElement>("textarea, input, button")?.focus();
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} style={wide ? { width: "min(960px, 100%)" } : undefined}>
        <div className="flex items-center justify-between px-5 py-3 divider" style={{ borderTop: "none", borderBottom: "1px solid var(--line)" }}>
          <h2 className="text-sm font-semibold tracking-wide">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="muted text-sm py-6 text-center">{children}</div>;
}

export const relColor = (v: number) => (v >= 0 ? "var(--accent)" : "var(--bad)");

export function fmtMinutes(m: number) {
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.round(m / 6) / 10} h`;
  return `${Math.round(m / 144) / 10} days`;
}
