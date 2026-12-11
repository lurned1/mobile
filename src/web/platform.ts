/**
 * Things the local server build and the claude.ai artifact build do differently
 * in the browser: confirm dialogs, saving files, and the save-status line.
 */
import { create } from "zustand";
import { api } from "./api";
import { useStore } from "./store";

type SaveFile = (filename: string, data: string) => Promise<void>;
let saveFileImpl: SaveFile = async (filename, data) => {
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
export function setSaveFile(f: SaveFile) {
  saveFileImpl = f;
}
export const saveFile = (filename: string, data: string) => saveFileImpl(filename, data);

export type SyncStatus = { state: "off" | "saved" | "saving" | "error" | "conflict"; detail?: string };

interface PlatformState {
  confirm: { message: string; resolve: (ok: boolean) => void } | null;
  sync: SyncStatus;
}
export const usePlatform = create<PlatformState>(() => ({ confirm: null, sync: { state: "off" } }));

/** In-page replacement for window.confirm (which sandboxed frames refuse). */
export function askConfirm(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    usePlatform.getState().confirm?.resolve(false);
    usePlatform.setState({
      confirm: {
        message,
        resolve: (ok) => {
          usePlatform.setState({ confirm: null });
          resolve(ok);
        },
      },
    });
  });
}

export const setSyncStatus = (sync: SyncStatus) => usePlatform.setState({ sync });

/** Fetches a campaign export through the API and offers it as a file. */
export async function exportCampaign(id: string, title: string) {
  try {
    const data = await api.get<unknown>(`/campaigns/${id}/export`);
    const name = `everwake-${title.replace(/[^\w-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "campaign"}.json`;
    await saveFile(name, JSON.stringify(data));
    useStore.getState().flash("Save file exported");
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "declined") return;
    useStore.getState().flash(`Export failed: ${(e as Error).message ?? code ?? "unknown error"}`);
  }
}
