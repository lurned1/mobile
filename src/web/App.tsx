import { useEffect } from "react";
import { useStore } from "./store";
import { Home } from "./components/Home";
import { NewCampaign } from "./components/NewCampaign";
import { Game } from "./components/Game";
import { Modal } from "./components/ui";
import { usePlatform } from "./platform";
import { SyncBanner } from "./components/SyncBadge";

export function App() {
  const screen = useStore((s) => s.screen);
  const theme = useStore((s) => s.prefs.theme);
  const toast = useStore((s) => s.toast);
  const confirmReq = usePlatform((p) => p.confirm);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0b0c10" : "#f6f5f2");
  }, [theme]);

  // Keep the screen in the URL hash so reloads return to the same adventure.
  useEffect(() => {
    const fromHash = () => {
      const h = location.hash.slice(1);
      const cur = useStore.getState().screen;
      if (h.startsWith("play-")) {
        const id = `c_${h.slice(5)}`;
        if (cur.name !== "game" || cur.campaignId !== id) useStore.getState().go({ name: "game", campaignId: id });
      } else if (h === "new") {
        if (cur.name !== "new") useStore.getState().go({ name: "new" });
      } else if (cur.name !== "home") useStore.getState().go({ name: "home" });
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  useEffect(() => {
    // Plain #names only (letters, digits, hyphens): they survive being embedded as a claude.ai artifact.
    const h = screen.name === "game" ? `#play-${screen.campaignId.replace(/^c_/, "")}` : screen.name === "new" ? "#new" : "";
    if (location.hash.slice(1) !== h.slice(1)) {
      try {
        if (h) location.hash = h;
        else history.replaceState(null, "", location.pathname + location.search);
      } catch {
        /* sandboxed frames may refuse history changes; the in-memory screen still works */
      }
    }
  }, [screen]);

  return (
    <>
      {screen.name === "home" && <Home />}
      {screen.name === "new" && <NewCampaign />}
      {screen.name === "game" && <Game />}
      <SyncBanner />
      {confirmReq && (
        <Modal title="Are you sure?" onClose={() => confirmReq.resolve(false)}>
          <p className="text-sm dim mb-4">{confirmReq.message}</p>
          <div className="flex justify-end gap-2">
            <button className="btn" onClick={() => confirmReq.resolve(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={() => confirmReq.resolve(true)}>
              Continue
            </button>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
