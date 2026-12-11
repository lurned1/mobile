import { usePlatform } from "../platform";

/** Save status for the artifact build (the local build saves synchronously and shows nothing). */
export function SyncBadge() {
  const sync = usePlatform((p) => p.sync);
  if (sync.state === "off") return null;
  const text = { saved: "Saved", saving: "Saving…", error: "Not saved", conflict: "Not saved" }[sync.state];
  const color = sync.state === "saved" ? "var(--muted)" : sync.state === "saving" ? "var(--text-2)" : "var(--bad)";
  return (
    <span className="text-xs whitespace-nowrap" style={{ color }} title={sync.detail ?? text} role="status">
      {text}
    </span>
  );
}

/** Persistent explanation when saving has stopped. */
export function SyncBanner() {
  const sync = usePlatform((p) => p.sync);
  if (sync.state !== "conflict" && !(sync.state === "error" && sync.detail)) return null;
  return (
    <div className="fixed left-0 right-0 bottom-0 z-50 px-4 py-2.5 text-sm text-center" style={{ background: "color-mix(in srgb, var(--bad) 22%, var(--bg-2))", borderTop: "1px solid var(--line)" }}>
      {sync.detail}
    </div>
  );
}
