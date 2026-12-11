import { useEffect } from "react";
import { useStore, type PanelId } from "../store";
import { Adventure } from "./Adventure";
import { Bar, Icon } from "./ui";
import { SyncBadge } from "./SyncBadge";
import { InventoryPanel, QuestsPanel, SkillsPanel, StatusPanel } from "../panels/CharacterPanels";
import { RelationshipsPanel, WorldPanel } from "../panels/WorldPanels";
import { JournalPanel, MemoryPanel } from "../panels/MemoryPanels";
import { SettingsPanel } from "../panels/SettingsPanel";

const PANELS: { id: PanelId; label: string; key: string }[] = [
  { id: "status", label: "Status", key: "c" },
  { id: "quests", label: "Quests", key: "q" },
  { id: "inventory", label: "Inventory", key: "i" },
  { id: "skills", label: "Skills", key: "k" },
  { id: "relationships", label: "Relationships", key: "r" },
  { id: "world", label: "World", key: "w" },
  { id: "journal", label: "Journal", key: "j" },
  { id: "memory", label: "Memory", key: "m" },
  { id: "settings", label: "Settings", key: "," },
];
const MOBILE_NAV: PanelId[] = ["status", "quests", "inventory", "relationships", "journal"];

export function Game() {
  const view = useStore((s) => s.view);
  const panel = useStore((s) => s.panel);
  const error = useStore((s) => s.error);
  const { setPanel, go } = useStore.getState();

  // Alt+key opens panels; Escape closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useStore.getState().panel && !document.querySelector(".modal")) setPanel(null);
      if (!e.altKey) return;
      const p = PANELS.find((x) => x.key === e.key.toLowerCase());
      if (p) {
        e.preventDefault();
        setPanel(useStore.getState().panel === p.id ? null : p.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPanel]);

  if (!view) {
    return (
      <div className="h-full grid place-items-center">
        {error ? (
          <div className="text-center">
            <div style={{ color: "var(--bad)" }}>{error}</div>
            <button className="btn mt-3" onClick={() => go({ name: "home" })}>
              Back to campaigns
            </button>
          </div>
        ) : (
          <div className="muted">Loading…</div>
        )}
      </div>
    );
  }
  const s = view.state;
  const p = s.player;
  const d = p.derived;
  const tracked = s.quests.find((q) => q.tracked && q.status === "active");

  return (
    <div className="app-shell">
      <header className="flex items-center gap-3 px-3 sm:px-4 h-14 border-b" style={{ borderColor: "var(--line)", background: "var(--bg-2)" }}>
        <button className="icon-btn" onClick={() => go({ name: "home" })} aria-label="Back to campaigns" title="Campaigns">
          <Icon name="back" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold truncate">{s.location.name}</div>
          <div className="text-xs muted truncate mono">
            {s.clock.stamp} · {s.clock.weather}
            {view.state.gm && <span style={{ color: "var(--warn)" }}> · GM VIEW</span>}
            {view.ai.provider === "demo" && <span style={{ color: "var(--warn)" }}> · demo narrator</span>}
          </div>
        </div>
        <SyncBadge />
        {tracked && (
          <button className="hidden md:block text-xs text-right max-w-64 truncate dim hover:text-[var(--text)]" onClick={() => setPanel("quests")} title="Tracked quest">
            <div className="muted">Tracking</div>
            <div className="truncate">{tracked.title}</div>
          </button>
        )}
        <button className="hidden sm:grid gap-1 w-40 text-left" onClick={() => setPanel("status")} aria-label="Open status">
          <div className="flex justify-between text-xs">
            <span className="dim">{p.name.split(" ")[0]}</span>
            {s.progression.mode !== "off" && <span className="mono muted">Lv. {p.level}</span>}
          </div>
          <Bar value={p.hp} max={d.maxHp} color="var(--bad)" />
          <Bar value={p.mp} max={d.maxMp} color="var(--sys)" />
        </button>
        <nav className="rail items-center gap-0.5 ml-1" aria-label="Panels">
          {PANELS.map((x) => (
            <button key={x.id} className="icon-btn" aria-pressed={panel === x.id} title={`${x.label} (Alt+${x.key.toUpperCase()})`} onClick={() => setPanel(panel === x.id ? null : x.id)} style={panel === x.id ? { color: "var(--accent)", background: "var(--surface-2)" } : undefined}>
              <Icon name={x.id} />
            </button>
          ))}
        </nav>
        <button className="icon-btn lg:hidden" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Settings">
          <Icon name="settings" />
        </button>
      </header>

      <div className="flex flex-col min-h-0 min-w-0">
        <div className={`game-grid flex-1 min-h-0 ${panel ? "with-panel" : ""}`}>
          <main className="min-h-0 min-w-0">
            <Adventure />
          </main>
          {panel && (
            <>
              <div className="scrim" onClick={() => setPanel(null)} />
              <aside className="side-panel" aria-label={PANELS.find((x) => x.id === panel)?.label}>
                <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-3" style={{ background: "var(--bg-2)", borderBottom: "1px solid var(--line)" }}>
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <Icon name={panel} size={16} />
                    {PANELS.find((x) => x.id === panel)?.label}
                  </div>
                  <div className="flex items-center gap-1">
                    <select className="field lg:hidden" style={{ width: "auto", padding: "0.2rem 0.4rem", fontSize: 13 }} value={panel} onChange={(e) => setPanel(e.target.value as PanelId)} aria-label="Switch panel">
                      {PANELS.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                    <button className="icon-btn" onClick={() => setPanel(null)} aria-label="Close panel">
                      <Icon name="close" />
                    </button>
                  </div>
                </div>
                <div className="p-4">
                  {panel === "status" && <StatusPanel s={s} />}
                  {panel === "quests" && <QuestsPanel s={s} />}
                  {panel === "inventory" && <InventoryPanel s={s} />}
                  {panel === "skills" && <SkillsPanel s={s} />}
                  {panel === "relationships" && <RelationshipsPanel s={s} />}
                  {panel === "world" && <WorldPanel s={s} />}
                  {panel === "journal" && <JournalPanel s={s} />}
                  {panel === "memory" && <MemoryPanel s={s} />}
                  {panel === "settings" && <SettingsPanel key={view.headTurnId} s={s} />}
                </div>
              </aside>
            </>
          )}
        </div>
        <nav className="bottom-nav" aria-label="Panels">
          {MOBILE_NAV.map((id) => (
            <button key={id} aria-pressed={panel === id} onClick={() => setPanel(panel === id ? null : id)}>
              <Icon name={id} size={20} />
              {PANELS.find((x) => x.id === id)?.label}
            </button>
          ))}
          <button aria-pressed={!!panel && !MOBILE_NAV.includes(panel) && panel !== "settings"} onClick={() => setPanel(panel && !MOBILE_NAV.includes(panel) ? null : "world")}>
            <Icon name="menu" size={20} />
            More
          </button>
        </nav>
      </div>
    </div>
  );
}
