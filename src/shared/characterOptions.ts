/**
 * Fixed choices for character creation. Sources (see docs/RESEARCH.md, "Character creation options"):
 * - personality: both poles of the Big Five (OCEAN) traits;
 * - goals: Reiss's 16 basic desires, phrased as story goals;
 * - backgrounds: genre-neutral versions of D&D 5e backgrounds;
 * - weaknesses: D&D-style character flaws.
 * A scenario can replace any list with `character.options.<key>`.
 */

export interface OptionGroup {
  label: string;
  options: string[];
}

export const CHARACTER_OPTIONS = {
  age: ["16–19 (teenager)", "20–29 (young adult)", "30–44 (adult)", "45–59 (middle-aged)", "60+ (elder)"],
  build: ["Slight", "Lean", "Wiry", "Average", "Athletic", "Broad-shouldered", "Stocky", "Heavyset"],
  height: ["Short", "Below average height", "Average height", "Tall", "Very tall"],
  hairColor: ["Black", "Dark brown", "Light brown", "Auburn", "Red", "Blond", "Silver-white", "Grey"],
  hairStyle: ["Cropped short", "Short and messy", "Shoulder-length", "Long and tied back", "Long and loose", "Braided", "Shaved"],
  eyes: ["Brown", "Dark brown", "Hazel", "Green", "Blue", "Grey", "Amber"],
  feature: [
    "No notable feature",
    "A scar across the face",
    "Freckles",
    "A visible tattoo",
    "Glasses",
    "A birthmark",
    "Weathered, sun-dark skin",
    "Calloused, scarred hands",
    "Unusually striking eyes",
    "A permanent tired look",
  ],
  background: [
    "Grew up poor in a city district, surviving on your wits",
    "Born into a noble or wealthy family",
    "Raised on a farm or in a small village",
    "Raised among scholars and books",
    "From a military family, trained young",
    "Apprenticed to a craftsman or trade guild",
    "Raised in a temple or religious community",
    "Grew up in the wilderness, far from towns",
    "Spent your youth travelling with ships or caravans",
    "A criminal past you would rather keep quiet",
    "Raised by performers: stage, music or travelling show",
    "A refugee who lost your home",
    "An orphan raised by an institution",
    "Lived for years in isolation",
  ],
  occupation: ["Student", "Apprentice", "Soldier", "Merchant", "Scholar", "Labourer", "Healer", "Hunter", "Thief", "Noble heir", "Adventurer", "Drifter"],
  strength: [
    "Quick learner",
    "Sharp memory",
    "Physically tough",
    "Fast reflexes",
    "Good with people",
    "Hard to intimidate",
    "Observant",
    "Patient",
    "Convincing liar",
    "Good with tools",
    "Natural leader",
    "Light on your feet",
    "Resourceful",
    "Calm in a crisis",
  ],
  weakness: [
    "Short temper",
    "Too trusting",
    "Stubborn",
    "Reckless",
    "Proud",
    "Easily distracted",
    "Terrible liar",
    "Physically frail",
    "Bad with money",
    "Holds grudges",
    "Socially awkward",
    "Haunted by the past",
    "Can't refuse a challenge",
    "Afraid of the dark",
  ],
  goal: [
    "Find someone who is missing",
    "Uncover a hidden truth",
    "Protect or provide for your family",
    "Restore your family's honour",
    "Make the world fairer",
    "Win your freedom and answer to no one",
    "Bring order to a chaotic life",
    "Become as strong as possible",
    "Gain power and influence",
    "Find love",
    "Build a fortune",
    "Make true friends",
    "Earn recognition and status",
    "Find peace and safety",
    "Take revenge on someone who wronged you",
    "Be accepted somewhere you belong",
  ],
};

export type OptionKey = keyof typeof CHARACTER_OPTIONS;

/** Big Five traits, both poles of each, grouped for the dropdown. */
export const PERSONALITY_GROUPS: OptionGroup[] = [
  { label: "Openness", options: ["Curious", "Imaginative", "Practical", "Traditional"] },
  { label: "Conscientiousness", options: ["Disciplined", "Meticulous", "Spontaneous", "Easygoing"] },
  { label: "Extraversion", options: ["Outgoing", "Talkative", "Reserved", "Quiet"] },
  { label: "Agreeableness", options: ["Kind", "Trusting", "Blunt", "Suspicious"] },
  { label: "Emotional stability", options: ["Calm", "Steady", "Anxious", "Hot-tempered"] },
];

export function optionsFor(key: OptionKey, overrides?: Record<string, string[]>): string[] {
  const o = overrides?.[key];
  return o && o.length ? o : CHARACTER_OPTIONS[key];
}

export interface CharacterChoices {
  age: string;
  build: string;
  height: string;
  hairColor: string;
  hairStyle: string;
  eyes: string;
  feature: string;
  background: string;
  occupation: string;
  trait1: string;
  trait2: string;
  strength1: string;
  strength2: string;
  weakness1: string;
  weakness2: string;
  goal1: string;
  goal2: string;
}

const pick = <T,>(xs: T[], rnd: () => number) => xs[Math.floor(rnd() * xs.length)];
const pickOther = (xs: string[], not: string, rnd: () => number) => pick(xs.filter((x) => x !== not), rnd) ?? xs[0];

/** A complete random set of choices; every slot is always filled. */
export function randomChoices(overrides?: Record<string, string[]>, rnd: () => number = Math.random): CharacterChoices {
  const o = (k: OptionKey) => optionsFor(k, overrides);
  const traits = PERSONALITY_GROUPS.flatMap((g) => g.options);
  const trait1 = pick(traits, rnd);
  const strength1 = pick(o("strength"), rnd);
  const weakness1 = pick(o("weakness"), rnd);
  const goal1 = pick(o("goal"), rnd);
  return {
    age: pick(o("age"), rnd),
    build: pick(o("build"), rnd),
    height: pick(o("height"), rnd),
    hairColor: pick(o("hairColor"), rnd),
    hairStyle: pick(o("hairStyle"), rnd),
    eyes: pick(o("eyes"), rnd),
    feature: pick(o("feature"), rnd),
    background: pick(o("background"), rnd),
    occupation: pick(o("occupation"), rnd),
    trait1,
    // a second trait from a different Big Five dimension, so the pair never contradicts itself
    trait2: pick(PERSONALITY_GROUPS.filter((g) => !g.options.includes(trait1)).flatMap((g) => g.options), rnd),
    strength1,
    strength2: pickOther(o("strength"), strength1, rnd),
    weakness1,
    weakness2: pickOther(o("weakness"), weakness1, rnd),
    goal1,
    goal2: "",
  };
}

/** Turns the choices into the character fields the engine stores and the narrator reads. */
export function choicesToCharacter(c: CharacterChoices) {
  const feature = c.feature && c.feature !== CHARACTER_OPTIONS.feature[0] ? ` ${c.feature}.` : "";
  return {
    age: c.age,
    appearance: `${c.build} build, ${c.height.toLowerCase()}. ${c.hairColor} hair, ${c.hairStyle.toLowerCase()}; ${c.eyes.toLowerCase()} eyes.${feature}`,
    background: c.background,
    occupation: c.occupation,
    personality: [c.trait1, c.trait2].filter(Boolean).join(" and ").toLowerCase(),
    strengths: [...new Set([c.strength1, c.strength2].filter(Boolean))],
    weaknesses: [...new Set([c.weakness1, c.weakness2].filter(Boolean))],
    goals: [...new Set([c.goal1, c.goal2].filter(Boolean))],
  };
}
