/**
 * Saves the game database into the artifact's own storage (the `db`
 * capability), in the viewer's private area `data/users/<id>/`.
 *
 * The SQLite file is cut into chunks small enough for one document each.
 * Chunks are content-addressed (named by their SHA-256), so a save uploads
 * only chunks that changed, and the manifest that lists them is written last:
 * a save interrupted half-way leaves the previous manifest, and therefore the
 * previous complete game, in place.
 *
 * Two open copies (two tabs, phone and laptop) would overwrite each other, so
 * every save first checks that the stored manifest is still the one this copy
 * loaded or last wrote. If not, saving stops and the player is told to reload.
 */
import { fromBase64, randomHex, toBase64 } from "../shared/bytes";

/* eslint-disable @typescript-eslint/no-explicit-any */
type DbApi = any;

const CHUNK = 150_000; // bytes before base64; ~200 KB per document, under the 256 KiB limit
const PARALLEL = 4;

interface Manifest {
  format: 1;
  size: number;
  chunkSize: number;
  chunks: string[];
  generation: string;
  savedAt: string;
}

export class SaveConflictError extends Error {}

async function sha256(b: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>));
  return Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function pool<T>(items: T[], fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

export class CloudStore {
  private manifestRef;
  private chunkCol;
  private generation: string | null = null;
  private current = new Set<string>();

  constructor(db: DbApi, uid: string) {
    this.manifestRef = db.doc(`data/users/${uid}/everwake`);
    this.chunkCol = this.manifestRef.collection("chunks");
  }

  /** The saved database image, or null when nothing has been saved yet. */
  async load(onProgress?: (done: number, total: number) => void): Promise<Uint8Array | null> {
    const snap = await this.manifestRef.get();
    if (!snap.exists) {
      this.generation = null;
      return null;
    }
    const m = snap.data() as Manifest;
    const parts: Uint8Array[] = new Array(m.chunks.length);
    let done = 0;
    await pool(
      m.chunks.map((h, i) => [h, i] as const),
      async ([h, i]) => {
        const c = await this.chunkCol.doc(h).get();
        if (!c.exists) throw new Error("Part of your saved games is missing. Nothing was overwritten; reload to try again.");
        const bytes = fromBase64((c.data() as { d: string }).d);
        if ((await sha256(bytes)) !== h) throw new Error("Part of your saved games did not match its checksum. Nothing was overwritten; reload to try again.");
        parts[i] = bytes;
        onProgress?.(++done, m.chunks.length);
      },
    );
    const out = new Uint8Array(m.size);
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.length;
    }
    this.generation = m.generation;
    this.current = new Set(m.chunks);
    return out;
  }

  async save(image: Uint8Array): Promise<void> {
    // Optimistic concurrency: someone else saved since we loaded or last saved.
    const snap = await this.manifestRef.get();
    const stored = snap.exists ? (snap.data() as Manifest).generation : null;
    if (stored !== this.generation) throw new SaveConflictError("Your adventures were changed in another tab or device.");

    const chunks: { hash: string; bytes: Uint8Array }[] = [];
    for (let off = 0; off < image.length; off += CHUNK) {
      const bytes = image.subarray(off, Math.min(off + CHUNK, image.length));
      chunks.push({ hash: await sha256(bytes), bytes });
    }
    const fresh = chunks.filter((c, i) => !this.current.has(c.hash) && chunks.findIndex((x) => x.hash === c.hash) === i);
    await pool(fresh, (c) => this.chunkCol.doc(c.hash).set({ d: toBase64(c.bytes) }));

    const manifest: Manifest = { format: 1, size: image.length, chunkSize: CHUNK, chunks: chunks.map((c) => c.hash), generation: randomHex(8), savedAt: new Date().toISOString() };
    await this.manifestRef.set(manifest as unknown as Record<string, unknown>);
    this.generation = manifest.generation;

    // Remove chunks the new manifest no longer uses. Failures only leave unused data behind.
    const keep = new Set(manifest.chunks);
    const stale = [...this.current].filter((h) => !keep.has(h));
    this.current = keep;
    await pool(stale, (h) => this.chunkCol.doc(h).delete().catch(() => undefined));
  }
}
