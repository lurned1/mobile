import type { z } from "zod";

export type AiTask = "interpret" | "narrate" | "summarize" | "catchup" | "ooc" | "critic" | "scenario";

export interface LLMRequest<T> {
  task: AiTask;
  tier: "main" | "utility";
  /** Stable system blocks, most stable first. The last one is marked for prompt caching. */
  system: string[];
  prompt: string;
  schema: z.ZodType<T>;
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
  /** Structured inputs for the offline demo narrator (ignored by real providers). */
  demo?: unknown;
  signal?: AbortSignal;
}

export interface LLMUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface LLMResult<T> {
  data: T;
  usage: LLMUsage;
  model: string;
  latencyMs: number;
  cost: number;
}

export interface LLMProvider {
  readonly name: string;
  generateJSON<T>(req: LLMRequest<T>): Promise<LLMResult<T>>;
  embed?(texts: string[]): Promise<{ vectors: number[][]; model: string }>;
}

/** The model returned something that is not valid JSON for the schema. Retryable. */
export class AiFormatError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
  }
}

/** The provider declined (safety refusal). Not retryable with the same input. */
export class AiRefusalError extends Error {}

/** Network/API failure. Retryable later; nothing was committed. */
export class AiUnavailableError extends Error {}

/** Extracts the first JSON object from model text (tolerates code fences or preambles). */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    /* fall through */
  }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* fall through */
    }
  }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
  throw new Error("No JSON object found");
}

export function parseWith<T>(schema: z.ZodType<T>, text: string): T {
  let obj: unknown;
  try {
    obj = extractJson(text);
  } catch (e) {
    throw new AiFormatError(`Response was not JSON: ${(e as Error).message}`, text);
  }
  const r = schema.safeParse(obj);
  if (!r.success) {
    // Be lenient about missing arrays/nulls: fill and retry once before giving up.
    const filled = fillDefaults(obj);
    const r2 = schema.safeParse(filled);
    if (r2.success) return r2.data;
    throw new AiFormatError(`Response did not match the schema: ${r.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, text);
  }
  return r.data;
}

const ARRAY_KEYS = /^(checks|skills_used|items_used|equip|unequip|addressed_npcs|memory_queries|present_npcs|speaking_npcs|suggestions|new_npcs|relationship_changes|memories|facts_revealed|threads_opened|threads_resolved|quest_proposals|quest_progress|items_gained|items_lost|currency_changes|damage|conditions_added|conditions_removed|npc_status_changes|npc_moves|new_locations|location_changes|scheduled_events|skill_discoveries|rumors|npc_updates|problems)$/;

function fillDefaults(obj: unknown): unknown {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const o = { ...(obj as Record<string, unknown>) };
  for (const k of ["checks", "skills_used", "items_used", "equip", "unequip", "addressed_npcs", "memory_queries", "present_npcs", "speaking_npcs", "suggestions", "new_npcs", "relationship_changes", "memories", "facts_revealed", "threads_opened", "threads_resolved", "quest_proposals", "quest_progress", "items_gained", "items_lost", "currency_changes", "damage", "conditions_added", "conditions_removed", "npc_status_changes", "npc_moves", "new_locations", "location_changes", "scheduled_events", "skill_discoveries"]) {
    if (k in o && o[k] === null) o[k] = [];
  }
  for (const [k, v] of Object.entries(o)) if (ARRAY_KEYS.test(k) && v === undefined) o[k] = [];
  return o;
}

/** USD per million tokens. Unknown models cost 0 in the tracker (shown as "unpriced"). */
export const PRICES: Record<string, { input: number; output: number; cacheRead?: number; cacheWrite?: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
};

export function priceOf(model: string, u: LLMUsage): number {
  const p = PRICES[model];
  if (!p) return 0;
  return (u.input * p.input + u.output * p.output + u.cacheRead * (p.cacheRead ?? p.input) + u.cacheWrite * (p.cacheWrite ?? p.input)) / 1_000_000;
}
