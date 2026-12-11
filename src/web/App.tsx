import { useEffect } from "react";
import { useStore } from "./store";
import { Home } from "./components/Home";
import { NewCampaign } from "./components/NewCampaign";
import { Game } from "./components/Game";

export function App() {
  const screen = useStore((s) => s.screen);
  const theme = useStore((s) => s.prefs.theme);
  const toast = useStore((s) => s.toast);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0b0c10" : "#f6f5f2");
  }, [theme]);

  // Keep the screen in the URL hash so reloads return to the same adventure.
  useEffect(() => {
    const fromHash = () => {
      const h = location.hash.slice(1);
      const cur = useStore.getState().screen;
      if (h.startsWith("c/")) {
        const id = h.slice(2);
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
    const h = screen.name === "game" ? `#c/${screen.campaignId}` : screen.name === "new" ? "#new" : "#";
    if (location.hash !== h && !(h === "#" && !location.hash)) history.pushState(null, "", h === "#" ? location.pathname : h);
  }, [screen]);

  return (
    <>
      {screen.name === "home" && <Home />}
      {screen.name === "new" && <NewCampaign />}
      {screen.name === "game" && <Game />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
