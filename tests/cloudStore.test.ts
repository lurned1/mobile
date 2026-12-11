/**
 * The artifact's save store, against an in-memory stand-in for the artifact
 * `db` capability (same document API subset: doc/collection/get/set/delete).
 */
import { describe, expect, it } from "vitest";
import { CloudStore, SaveConflictError } from "../src/artifact/cloudStore";

function fakeDb(opts: { failSetsAfter?: number } = {}) {
  const docs = new Map<string, Record<string, unknown>>();
  let sets = 0;
  const stats = { sets: 0, deletes: 0 };
  const doc = (path: string) => ({
    async get() {
      const d = docs.get(path);
      return { exists: !!d, data: () => (d ? structuredClone(d) : undefined) };
    },
    async set(v: Record<string, unknown>) {
      if (opts.failSetsAfter !== undefined && sets >= opts.failSetsAfter) throw { code: "unavailable", message: "network" };
      sets++;
      stats.sets++;
      expect(JSON.stringify(v).length).toBeLessThan(256 * 1024);
      docs.set(path, structuredClone(v));
    },
    async delete() {
      stats.deletes++;
      docs.delete(path);
    },
    collection: (name: string) => ({ doc: (id: string) => doc(`${path}/${name}/${id}`) }),
  });
  return { api: { doc }, docs, stats, setFail: (n?: number) => ((opts.failSetsAfter = n), (sets = 0)) };
}

const image = (n: number, seed = 1) => {
  const b = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) b[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 24;
  return b;
};

describe("artifact save store", () => {
  it("round-trips a multi-chunk database image", async () => {
    const db = fakeDb();
    const a = new CloudStore(db.api, "u1");
    expect(await a.load()).toBeNull();
    const img = image(700_000);
    await a.save(img);
    const b = new CloudStore(db.api, "u1");
    expect(await b.load()).toEqual(img);
  });

  it("uploads only the chunks that changed and deletes ones no longer used", async () => {
    const db = fakeDb();
    const s = new CloudStore(db.api, "u1");
    await s.load();
    const img = image(700_000);
    await s.save(img);
    const before = db.stats.sets;
    img[650_000] ^= 0xff; // change one byte in the last chunk
    await s.save(img);
    expect(db.stats.sets - before).toBe(2); // one chunk + the manifest
    expect(db.stats.deletes).toBe(1);
    expect(await new CloudStore(db.api, "u1").load()).toEqual(img);
  });

  it("refuses to overwrite a save made by another open copy", async () => {
    const db = fakeDb();
    const tab1 = new CloudStore(db.api, "u1");
    const tab2 = new CloudStore(db.api, "u1");
    await tab1.load();
    await tab2.load();
    await tab1.save(image(1000, 1));
    await expect(tab2.save(image(1000, 2))).rejects.toBeInstanceOf(SaveConflictError);
    expect(await new CloudStore(db.api, "u1").load()).toEqual(image(1000, 1));
  });

  it("keeps the previous complete save when a save is interrupted", async () => {
    const db = fakeDb();
    const s = new CloudStore(db.api, "u1");
    await s.load();
    const v1 = image(500_000, 1);
    await s.save(v1);
    db.setFail(1); // the second upload of the next save fails
    await expect(s.save(image(500_000, 2))).rejects.toBeTruthy();
    db.setFail(undefined);
    expect(await new CloudStore(db.api, "u1").load()).toEqual(v1);
    // And the same copy can still save afterwards.
    const v3 = image(500_000, 3);
    await s.save(v3);
    expect(await new CloudStore(db.api, "u1").load()).toEqual(v3);
  });
});
