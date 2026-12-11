/** Byte helpers that work the same in Node and in the browser. */
import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";

export const gzipJson = (v: unknown): Uint8Array => gzipSync(strToU8(JSON.stringify(v)));
export const gunzipJson = <T>(b: Uint8Array): T => JSON.parse(strFromU8(gunzipSync(b instanceof Uint8Array ? b : new Uint8Array(b))));

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
