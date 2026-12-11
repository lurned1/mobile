import { create } from "zustand";
import { api, ApiError, newClientId, type CampaignView, type InputMode, type TurnView } from "./api";

export type PanelId = "status" | "quests" | "inventory" | "skills" | "relationships" | "world" | "journal" | "memory" | "settings";
export type Screen = { name: "home" } | { name: "new" } | { name: "game"; campaignId: string };

export interface UiPrefs {
  theme: "dark" | "light";
  fontSize: number; // px for story text
  narrowColumn: boolean;
  showWarnings: boolean;
}

const PREFS_KEY = "everwake.ui";
const loadPrefs = (): UiPrefs => {
  try {
    return { theme: "dark", fontSize: 18, narrowColumn: true, showWarnings: true, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return { theme: "dark", fontSize: 18, narrowColumn: true, showWarnings: true };
  }
};

interface Pending {
  mode: InputMode;
  text: string;
  clientId: string;
}

interface Store {
  screen: Screen;
  view: CampaignView | null;
  gm: boolean;
  panel: PanelId | null;
  pending: Pending | null;
  /** The last turn that failed to send; Retry re-sends it with the same clientId. */
  lastFailed: Pending | null;
  error: string | null;
  toast: string | null;
  prefs: UiPrefs;
  /** Bumped after any change so panels re-fetch their own data. */
  version: number;

  go(screen: Screen): void;
  setPanel(p: PanelId | null): void;
  setGm(gm: boolean): void;
  setPrefs(p: Partial<UiPrefs>): void;
  setError(e: string | null): void;
  flash(msg: string): void;
  load(campaignId?: string): Promise<void>;
  play(mode: InputMode, text: string): Promise<void>;
  retry(): Promise<void>;
  action(path: string, body?: unknown): Promise<void>;
  appendOlder(turns: TurnView[]): void;
}

export const useStore = create<Store>((set, get) => ({
  screen: { name: "home" },
  view: null,
  gm: false,
  panel: null,
  pending: null,
  lastFailed: null,
  error: null,
  toast: null,
  prefs: loadPrefs(),
  version: 0,

  go(screen) {
    set({ screen, view: null, error: null, pending: null, panel: null, gm: false });
    if (screen.name === "game") void get().load(screen.campaignId);
  },
  setPanel(panel) {
    set({ panel });
  },
  setGm(gm) {
    set({ gm });
    void get().load();
  },
  setPrefs(p) {
    const prefs = { ...get().prefs, ...p };
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    set({ prefs });
  },
  setError(error) {
    set({ error });
  },
  flash(toast) {
    set({ toast });
    setTimeout(() => get().toast === toast && set({ toast: null }), 3500);
  },
  async load(campaignId) {
    const id = campaignId ?? (get().screen as { campaignId?: string }).campaignId;
    if (!id) return;
    try {
      const view = await api.get<CampaignView>(`/campaigns/${id}?gm=${get().gm ? 1 : 0}`);
      set((s) => ({ view, version: s.version + 1 }));
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  async play(mode, text) {
    const id = get().view?.campaignId;
    if (!id || get().pending) return;
    const pending = { mode, text, clientId: newClientId() };
    set({ pending, error: null });
    await submit(id, pending, set, get);
  },
  async retry() {
    // Re-sends the same clientId so a turn that was actually committed is not duplicated.
    const id = get().view?.campaignId;
    const p = get().lastFailed;
    if (!id || !p || get().pending) return;
    set({ pending: p, error: null });
    await submit(id, p, set, get);
  },
  async action(path, body) {
    const id = get().view?.campaignId;
    if (!id) return;
    try {
      await api.post(`/campaigns/${id}${path}`, body ?? {});
      await get().load();
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  appendOlder(turns) {
    const v = get().view;
    if (!v) return;
    const have = new Set(v.turns.map((t) => t.id));
    set({ view: { ...v, turns: [...turns.filter((t) => !have.has(t.id)), ...v.turns] } });
  },
}));

async function submit(id: string, p: Pending, set: (s: Partial<Store>) => void, get: () => Store) {
  try {
    await api.post(`/campaigns/${id}/turn`, { mode: p.mode, text: p.text, clientId: p.clientId });
    set({ pending: null, lastFailed: null });
    await get().load();
  } catch (e) {
    const err = e as ApiError;
    set({ pending: null, lastFailed: p, error: err.message });
    if (err.status === 409) await get().load();
  }
}
