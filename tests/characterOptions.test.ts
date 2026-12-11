import { describe, expect, it } from "vitest";
import { CHARACTER_OPTIONS, PERSONALITY_GROUPS, choicesToCharacter, randomChoices } from "../src/shared/characterOptions";
import { CharacterInputSchema, DEFAULT_ATTRIBUTES, DEFAULT_ROLES } from "../src/engine/scenario";

describe("character creation options", () => {
  it("uses six default attributes, and every derived stat points at one of them", () => {
    expect(DEFAULT_ATTRIBUTES.map((a) => a.key)).toEqual(["str", "agi", "vit", "int", "per", "cha"]);
    const keys = DEFAULT_ATTRIBUTES.map((a) => a.key);
    for (const v of Object.values(DEFAULT_ROLES)) expect(keys).toContain(v);
  });

  it("random choices are always complete, distinct and valid character input", () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 300; i++) {
      const c = randomChoices({ age: ["17"] }, rnd);
      expect(c.age).toBe("17");
      expect(c.strength1).not.toBe(c.strength2);
      expect(c.weakness1).not.toBe(c.weakness2);
      const g1 = PERSONALITY_GROUPS.find((g) => g.options.includes(c.trait1))!;
      expect(g1.options).not.toContain(c.trait2);
      const parsed = CharacterInputSchema.parse({ name: "Test", ...choicesToCharacter(c) });
      expect(parsed.appearance.length).toBeGreaterThan(10);
      expect(parsed.goals).toEqual([c.goal1]);
    }
  });

  it("builds readable character text from the choices", () => {
    const c = choicesToCharacter({
      age: "17", build: "Lean", height: "Tall", hairColor: "Black", hairStyle: "Cropped short", eyes: "Grey",
      feature: CHARACTER_OPTIONS.feature[0], background: CHARACTER_OPTIONS.background[2], occupation: "Student",
      trait1: "Curious", trait2: "Reserved", strength1: "Observant", strength2: "", weakness1: "Stubborn", weakness2: "Proud",
      goal1: "Find someone who is missing", goal2: "Make true friends",
    });
    expect(c.appearance).toBe("Lean build, tall. Black hair, cropped short; grey eyes.");
    expect(c.personality).toBe("curious and reserved");
    expect(c.strengths).toEqual(["Observant"]);
    expect(c.weaknesses).toEqual(["Stubborn", "Proud"]);
    expect(c.goals).toEqual(["Find someone who is missing", "Make true friends"]);
  });
});
