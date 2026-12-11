/**
 * Structured outputs the AI must return. Every field is required (use empty
 * arrays / null) so the same schema works with strict structured-output modes.
 * The AI only *proposes*; ops.ts validates and applies.
 */
import { z } from "zod";

const difficulty = z.enum(["trivial", "easy", "moderate", "hard", "very_hard", "legendary"]);
const severity = z.enum(["scratch", "light", "moderate", "severe", "critical"]);
const relDim = z.enum(["trust", "respect", "friendship", "familiarity", "loyalty", "fear", "resentment", "rivalry", "suspicion"]);

export const InterpretationSchema = z.object({
  intent_summary: z.string().describe("One sentence: what the player is attempting. Never more than the player stated."),
  resolved_mode: z.enum(["do", "say", "think", "observe", "story", "continue"]),
  checks: z
    .array(
      z.object({
        description: z.string(),
        attribute: z.string().describe("Attribute key or abbreviation, e.g. agi"),
        difficulty,
        challenge_level: z.number().nullable().describe("Level of the opposing creature/person/obstacle, or null for mundane tasks"),
        skill: z.string().nullable().describe("Name of a skill the player OWNS that applies, else null"),
        modifier: z.enum(["advantage", "none", "disadvantage"]),
        on_failure: z.enum(["harm", "setback", "none"]),
        harm_severity: severity.nullable(),
      }),
    )
    .describe("Only for uncertain actions with meaningful stakes. Empty for talking, thinking, trivial actions."),
  skills_used: z.array(z.string()).describe("Active skills the player explicitly uses this turn"),
  items_used: z.array(z.string()).describe("Consumables the player explicitly uses this turn"),
  equip: z.array(z.string()),
  unequip: z.array(z.string()),
  travel_to: z.string().nullable().describe("Known location the player sets out for, or null"),
  time_minutes: z.number().describe("Realistic in-world minutes this action takes"),
  addressed_npcs: z.array(z.string()),
  memory_queries: z.array(z.string()).describe("Up to 3 short search phrases for past events relevant to this turn"),
  is_rest: z.boolean(),
});
export type Interpretation = z.infer<typeof InterpretationSchema>;

export const NarrationSchema = z.object({
  narration: z.string(),
  present_npcs: z.array(z.string()).describe("Names of characters physically present at the END of this turn"),
  speaking_npcs: z.array(z.string()),
  suggestions: z.array(z.string()),
  scene_changed: z.boolean(),
  extra_minutes: z.number().describe("Additional in-world minutes beyond the action itself, usually 0"),
  new_npcs: z.array(
    z.object({
      name: z.string(),
      age: z.string(),
      gender: z.string(),
      appearance: z.string(),
      occupation: z.string(),
      traits: z.array(z.string()),
      speech: z.string(),
      goals: z.array(z.string()),
      importance: z.number().describe("1 background, 2 recurring, 3 central"),
      relationship_to_player: z.string(),
    }),
  ),
  relationship_changes: z.array(
    z.object({
      npc: z.string(),
      toward: z.string().describe("'player' or another character's name"),
      changes: z.array(z.object({ dimension: relDim, amount: z.number() })),
      reason: z.string(),
      importance: z.number().describe("1-10; how significant the moment is"),
    }),
  ),
  memories: z.array(
    z.object({
      text: z.string().describe("A self-contained record of a meaningful event, with names, as a third-person fact"),
      importance: z.number(),
      participants: z.array(z.string()),
      witnesses: z.array(z.string()).describe("Characters who saw/heard it (they will remember it)"),
      tags: z.array(z.string()),
      unresolved: z.boolean(),
    }),
  ),
  facts_revealed: z.array(
    z.object({
      text: z.string(),
      truth: z.enum(["true", "false", "unknown"]),
      category: z.enum(["lore", "secret", "event", "rumor", "rule", "character", "place"]),
      learned_by: z.array(z.string()).describe("'player' and/or character names who learned it this turn"),
      how: z.enum(["witnessed", "told", "rumor", "inferred"]),
      existing_fact_id: z.string().nullable(),
    }),
  ),
  threads_opened: z.array(
    z.object({
      type: z.enum(["promise", "mystery", "foreshadowing", "meeting", "favor", "consequence", "objective", "object", "plot", "debt"]),
      text: z.string(),
      importance: z.number(),
      involved: z.array(z.string()),
      location: z.string().nullable(),
      due_in_hours: z.number().nullable(),
    }),
  ),
  threads_resolved: z.array(z.object({ thread_id: z.string(), outcome: z.enum(["resolved", "abandoned", "failed"]), resolution: z.string() })),
  quest_proposals: z.array(
    z.object({
      title: z.string(),
      description: z.string(),
      category: z.enum(["main", "side", "hidden", "emergency", "character", "faction", "personal", "chain", "world"]),
      difficulty,
      objectives: z.array(z.string()),
      giver: z.string().nullable(),
      time_limit_days: z.number().nullable(),
      reward_hint: z.string().nullable(),
    }),
  ),
  quest_progress: z.array(z.object({ quest_id: z.string(), objective_id: z.string(), status: z.enum(["done", "failed", "progress"]), count: z.number().nullable() })),
  items_gained: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      type: z.enum(["weapon", "armor", "accessory", "consumable", "material", "quest", "tool", "misc"]),
      rarity: z.enum(["common", "uncommon", "rare", "epic", "legendary", "mythic"]),
      quantity: z.number(),
      source: z.string(),
    }),
  ),
  items_lost: z.array(z.object({ name: z.string(), quantity: z.number(), reason: z.string() })),
  currency_changes: z.array(z.object({ amount: z.number(), reason: z.string() })),
  damage: z.array(z.object({ severity, source: z.string(), challenge_level: z.number().nullable() })),
  conditions_added: z.array(z.object({ name: z.string(), description: z.string(), duration_hours: z.number().nullable() })),
  conditions_removed: z.array(z.string()),
  npc_status_changes: z.array(z.object({ npc: z.string(), status: z.enum(["alive", "dead", "missing", "unknown"]), reason: z.string() })),
  npc_moves: z.array(z.object({ npc: z.string(), to_location: z.string(), reason: z.string() })),
  new_locations: z.array(z.object({ name: z.string(), kind: z.string(), description: z.string(), travel_minutes: z.number() })),
  location_changes: z.array(z.object({ location: z.string(), change: z.string() })),
  scheduled_events: z.array(z.object({ text: z.string(), in_hours: z.number(), location: z.string().nullable(), public: z.boolean() })),
  skill_discoveries: z.array(z.object({ name: z.string(), description: z.string(), type: z.enum(["active", "passive"]), reason: z.string() })),
});
export type Narration = z.infer<typeof NarrationSchema>;

export const SummarySchema = z.object({
  title: z.string(),
  summary: z.string(),
});
export type SummaryOut = z.infer<typeof SummarySchema>;

export const CatchupSchema = z.object({
  location_changes: z.array(z.object({ location: z.string(), change: z.string() })),
  npc_updates: z.array(z.object({ npc: z.string(), development: z.string(), moved_to: z.string().nullable(), goal_progress: z.number().nullable() })),
  rumors: z.array(z.string()),
});
export type CatchupOut = z.infer<typeof CatchupSchema>;

export const OocSchema = z.object({ answer: z.string() });
export type OocOut = z.infer<typeof OocSchema>;

export const CriticSchema = z.object({
  consistent: z.boolean(),
  problems: z.array(z.string()),
});
export type CriticOut = z.infer<typeof CriticSchema>;

/** JSON Schema for providers with structured output support. */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema) as Record<string, unknown>;
  delete js.$schema;
  stripDescriptions(js);
  return js;
}

// Some structured-output implementations reject unknown keywords; descriptions are moved to the prompt.
function stripDescriptions(node: unknown) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach(stripDescriptions);
  const o = node as Record<string, unknown>;
  delete o.description;
  for (const v of Object.values(o)) stripDescriptions(v);
}

/** Human-readable field guide for prompts (from the Zod descriptions). */
export function describeSchema(schema: z.ZodType): string {
  const js = z.toJSONSchema(schema) as Record<string, unknown>;
  const lines: string[] = [];
  walk(js, "", lines);
  return lines.join("\n");
}

function walk(node: unknown, path: string, lines: string[]) {
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  if (path && typeof o.description === "string") lines.push(`- ${path}: ${o.description}`);
  if (o.properties) for (const [k, v] of Object.entries(o.properties as Record<string, unknown>)) walk(v, path ? `${path}.${k}` : k, lines);
  if (o.items) walk(o.items, `${path}[]`, lines);
}
