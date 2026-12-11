# Game Design

Everwake is an open-ended text RPG. The player can follow the main story, ignore it, or pursue their own goals indefinitely. The world keeps moving regardless. This document covers the rules. All numbers live in [`src/engine/formulas.ts`](../src/engine/formulas.ts), and the AI never calculates them.

## 1. The core loop

1. The player types an action in any of nine **input modes**, or just types naturally in **Auto**.
2. The engine works out what that means mechanically. It rolls checks, spends resources, moves the clock and the player, and advances the world.
3. The narrator writes what happens, bound by the engine's results.
4. System notifications report what changed: quests, items, levels, relationships.

| Mode | Purpose | Mechanics |
|---|---|---|
| Auto | Type naturally; the interpreter decides | As detected |
| Do | Attempt an action | Checks, skills, items, travel, time |
| Say | Speak aloud | Social checks only when persuading, lying or threatening |
| Think | Internal thought | No one hears it; a little time passes |
| Observe | Examine surroundings | Perception checks when searching |
| Story | Add narrative detail | Cannot override game state: items, stats and deaths still go through the engine |
| OOC | Talk to the narrator out of character | No story time passes; spoilers only when explicitly asked for |
| Continue | Let the scene progress | Time passes; nobody acts for the player |
| System | Game commands | `status`, `quests`, `inventory`, `skills`, `accept <quest>`, `allocate 2 str`, `equip <item>`… |

The player is never the centre of every event. Characters have schedules (where they are each hour of each weekday), goals, and opinions that start neutral or wary.

## 2. Action resolution

A **check** has an attribute, a difficulty, an optional challenge level (the level of an opponent or obstacle), an optional skill, and an optional situational modifier (±0.1 for clever or poor approaches).

- **Effective attribute** = attribute + equipment, title and condition effects. Above the soft cap of 60, points count half.
- **Target** = difficulty target × challenge scale.
  - Difficulty targets: trivial 0 (auto-success), easy 6, moderate 10, hard 15, very hard 22, legendary 33.
  - Challenge scale = `(10 + 0.5·attrPointsPerLevel·(challengeLevel − 1)) / 10`, i.e. it assumes a focused build puts half its points into its main attribute, whatever the number of attributes. A moderate check against a level-N challenge is a coin flip for a character who focused their points on that attribute.
- **Chance** = `1 / (1 + (target / effective)^4)`, shifted by the difficulty setting (story +12%, hard −6%, brutal −12%), then clamped to **3%–97%**. Nothing is ever certain except trivial tasks.
- **Skill bonus:** a relevant skill adds `checkBonusPerLevel × skill level` to the effective attribute.
- **Outcome tiers** come from a seeded roll:
  - **Critical success:** roll < chance × min(0.5, crit chance).
  - **Success.**
  - **Partial success:** within 8% of the threshold. It succeeds at a cost.
  - **Failure.**
  - **Critical failure:** the worst 12% of failures.

Dice are seeded from `campaign : turn : mode : input`. Regenerating a turn rewrites the prose but keeps the dice, unless *Regenerate rerolls dice* is enabled. This stops players from rerolling until they succeed. See [DECISIONS.md](DECISIONS.md#d-007).

Challenge level defaults to **1** (world-scaled). Everyday tasks stay feasible at any player level. Only genuinely levelled opponents and obstacles scale.

## 3. Progression

### Experience

```
EXP to next level   = round(50 · L^1.6 + 50 · L)
Action EXP          = EXP-to-next(L) · fraction(difficulty) · levelDiff · settingMult
                      fraction: easy 2%, moderate 5%, hard 12%, very hard 25%, legendary 50%
                      (failures earn 20%: you learn from trying)
Quest EXP           = EXP-to-next(L) · {trivial 5%, easy 15%, moderate 35%, hard 70%, very hard 120%, legendary 250%} · settingMult
levelDiff           = clamp(1 + 0.15 · (challenge − player level), 0.1, 2)   ← diminishing returns for easy prey
settingMult         = story 1.25, balanced 1, hard 0.9, brutal 0.8
```

Experience requirements grow polynomially (exponent 1.6). Quest and action rewards are fractions of the current requirement, so **the pace is roughly constant**: about three moderate quests, or twenty moderate accomplishments, per level at every level. Diminishing returns come from the level-difference factor. Farming weak opponents is worth up to 90% less.

### Attributes

Six by default, following Solo Leveling's System stats (Strength, Agility, Vitality, Intelligence, Sense) plus D&D's Charisma:

| Attribute | Covers |
|---|---|
| STR Strength | Physical power, lifting, striking, forcing |
| AGI Agility | Speed, reflexes, balance, stealth, precision; critical chance |
| VIT Vitality | Health, endurance, defense, recovery |
| INT Intelligence | Reasoning, knowledge, magic or technical power |
| PER Perception | Awareness, intuition, reading people, and willpower (like D&D's Wisdom) |
| CHA Charisma | Persuasion, presence, deception, leadership |

Luck and Willpower were folded in: critical chance moved to Agility (as in *Solo Leveling: Arise*), regeneration to Vitality, and mental resistance to Perception. Scenarios can still define their own attribute list. Campaigns started before this change keep the eight attributes they were created with.

### Points

- Every level: **+3 attribute points** and **+1 skill point**.
- Milestones every 10 levels: **+5 / +2** extra, and the narrator is told a milestone was reached.
- Attributes above **60** count half (soft cap).

### Derived statistics (default attribute roles; scenarios can remap them)

| Stat | Formula |
|---|---|
| Max HP | 50 + 10·VIT + 5·level |
| Max MP | 20 + 8·INT + 2·level |
| Max stamina | 50 + 5·VIT + 2·level |
| Defense | 2·VIT + equipment defense |
| Speed | 10 + 0.5·AGI |
| Critical chance | 5% + 45%·(1 − e^(−AGI/120)) |
| Regeneration / hour | 2% + 0.05%·VIT of max |
| Resistance | 60%·(1 − e^(−PER/150)) |

Level-ups fully restore HP, MP and stamina.

### Sample progression table (levels 1–100)

Generated by `npm run tables`. Columns:

- *Max HP* assumes a third of all attribute points went into Vitality.
- The check column shows a moderate check against a **level-matched** challenge, first for an untouched attribute (10), then for a focused one.

| Level | EXP to next | Total EXP to reach | Attr pts | Skill pts | Max HP* | Moderate check @10 / @matching attr** | Typical quest EXP (moderate) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 100 | 0 | 0 | 0 | 155 | 50% / 50% | 35 |
| 2 | 252 | 100 | 3 | 1 | 170 | 36% / 54% | 88 |
| 3 | 440 | 352 | 3 | 1 | 185 | 26% / 50% | 154 |
| 4 | 659 | 792 | 3 | 1 | 200 | 18% / 53% | 231 |
| 5 | 907 | 1,451 | 3 | 1 | 215 | 13% / 50% | 317 |
| 6 | 1,179 | 2,358 | 3 | 1 | 230 | 10% / 53% | 413 |
| 7 | 1,475 | 3,537 | 3 | 1 | 245 | 7% / 50% | 516 |
| 8 | 1,793 | 5,012 | 3 | 1 | 260 | 5% / 52% | 628 |
| 9 | 2,132 | 6,805 | 3 | 1 | 275 | 4% / 50% | 746 |
| 10 | 2,491 | 8,937 | 8 | 3 | 310 | 3% / 60% | 872 |
| 15 | 4,558 | 25,350 | 3 | 1 | 385 | 3% / 59% | 1,595 |
| 20 | 7,034 | 52,940 | 8 | 3 | 470 | 3% / 63% | 2,462 |
| 25 | 9,873 | 93,650 | 3 | 1 | 545 | 3% / 60% | 3,456 |
| 30 | 13,044 | 149,231 | 8 | 3 | 640 | 3% / 63% | 4,565 |
| 35 | 16,523 | 221,291 | 3 | 1 | 715 | 3% / 62% | 5,783 |
| 40 | 20,292 | 311,332 | 8 | 3 | 810 | 3% / 64% | 7,102 |
| 45 | 24,336 | 420,772 | 3 | 1 | 885 | 3% / 62% | 8,518 |
| 50 | 28,641 | 550,959 | 8 | 3 | 970 | 3% / 64% | 10,024 |
| 55 | 33,197 | 703,179 | 3 | 1 | 1045 | 3% / 63% | 11,619 |
| 60 | 37,995 | 878,667 | 8 | 3 | 1140 | 3% / 64% | 13,298 |
| 65 | 43,027 | 1,078,614 | 3 | 1 | 1215 | 3% / 63% | 15,059 |
| 70 | 48,284 | 1,304,175 | 8 | 3 | 1310 | 3% / 64% | 16,899 |
| 75 | 53,761 | 1,556,464 | 3 | 1 | 1385 | 3% / 64% | 18,816 |
| 80 | 59,452 | 1,836,566 | 8 | 3 | 1470 | 3% / 64% | 20,808 |
| 85 | 65,350 | 2,145,539 | 3 | 1 | 1545 | 3% / 63% | 22,873 |
| 90 | 71,451 | 2,484,411 | 8 | 3 | 1640 | 3% / 64% | 25,008 |
| 95 | 77,751 | 2,854,186 | 3 | 1 | 1715 | 3% / 64% | 27,213 |
| 100 | 84,245 | 3,255,851 | 8 | 3 | 1810 | 3% / 64% | 29,486 |

Challenge scale at level 1/25/50/100: 1.00 / 4.60 / 8.35 / 15.85

The untouched-attribute column falls to 3% by level 9. That is intended: a level-50 opponent is not beaten with untrained Strength. Ordinary tasks use challenge level 1 and stay achievable. A specialist stays at 50–64% against level-matched challenges for the whole range.

### Damage

```
damage = maxHP · severity · levelDiff · (1 − min(0.6, DEF/(DEF+100))) · (1 − 0.5·resistance)
severity: scratch 4%, light 10%, moderate 22%, severe 40%, critical 65%
```

Damage scales with max HP, so it stays meaningful at every level. HP 0 adds the *Incapacitated* condition; it does not end the game. The narrator decides what being incapacitated means in the scene.

## 4. Skills

- **Types:** active, passive, hidden (owned but not shown until revealed), and unique.
- **Fields:** cost (MP / stamina / HP), cooldown (in-game minutes), max level, scaling attribute, check bonus per level, prerequisites, evolution target and level, combo components.
- **Proficiency** grows with use: trivial 2 to legendary 45 per use, depending on difficulty. Leveling needs 100 × level. Skills improve only through relevant use.
- **Evolution:** at the configured level a skill turns into another skill. In the demo, *Aether Pulse* becomes *Aether Lance* at level 5.
- **Combinations:** owning all of a combo's components unlocks it automatically, as with the hidden *Still Mind* in the demo.
- **AI-discovered skills** need a hard-won success or a quest completion, and at least 10 turns since the last one. Otherwise the proposal is rejected.

## 5. Items and inventory

- Each item has: rarity (common → mythic), type (weapon, armor, accessory, consumable, material, quest, key, misc), stacking, durability, value, use effects and equip effects.
- **Equipment slots:** head, body, hands, feet, main hand, off hand, two accessories. Broken gear (durability 0) gives no bonuses.
- **Containers:** *bag* (carried) and *storage* (left at home).
- **Integrity:** every item instance has a unique id. Taking more than you have, equipping into a wrong slot, and using what you don't own are all rejected.
- **AI-proposed items** are capped by player level: rarity (uncommon below level 5 … mythic at 70+) and value (`50·L^1.6 + 100`). Duplicates of an existing definition reuse it. Each turn allows a limited number of items and one currency gain. Windfalls larger than three very-hard quests are rejected.

## 6. Quests

- **Categories:** main, side, daily, hidden, emergency, character, faction, personal, chain, world, repeatable.
- **Every quest has:** a unique id, title, description, objectives (with optional counters, optional or hidden flags), status, difficulty, giver, related characters and places, prerequisites, deadline, rewards (computed by the engine from difficulty and level), failure consequences, and a link to a narrative thread.
- **Lifecycle:** *offered* → accepted (*active*) or *declined*. An active quest becomes *completed*, *failed*, *abandoned* or *expired*. Progress on an offered quest accepts it implicitly.
- **No repeats:** quests are deduplicated by normalized title and word overlap. Rewards are flagged as granted and never paid twice.
- **AI throttling:** at most one AI-proposed quest per turn, at least three turns apart, with at most 25 open. Prompts tell the narrator to propose quests only when someone asks for something concrete.
- **Daily quests** (scenario-defined) are issued each in-game day. Unfinished ones fail at midnight and apply a penalty condition, as with the demo's *Ledger Fatigue*. Players report progress by typing it or with the *Log progress* control.
- **Deadlines** are checked whenever time advances.

## 7. Relationships

Relationships are **directional** (how A regards B). Each has nine dimensions:

| Dimension | Range |
|---|---|
| trust, respect, friendship, loyalty, fear, resentment, rivalry, suspicion | −100 to 100 |
| familiarity | 0 to 100 |

There is also a free-text label ("older brother", "rival").

- Changes need a **reason**, which is stored in a history of the last 60 changes. Changes are **capped per turn by importance**: ±4 routine, ±8 notable, ±15 major.
- The narrator can **never** change the player's own feelings. Dead characters' opinions are frozen.
- Relationships also exist **between characters**, defined in the scenario and adjustable by the narrator.
- **Missed meetings** are detected by the engine, not the narrator. In the demo, missing the archives meeting applies trust −3 and resentment +2 automatically, with a memory recording why.

## 8. Living world

- **Clock:** an integer number of minutes that never runs backwards. Each scenario can set its own calendar: month and weekday names, seasons, and the year label.
- **Weather** is a pure function of seed, day and climate, so it is stable across regenerations.
- **Schedules:** NPCs are where their schedule says unless they are in the player's scene. Characters can only join a scene if they could plausibly arrive within 20 minutes.
- **Travel:** Dijkstra routing over connected locations, with time variance, stamina cost and scene reset. Unconnected places cannot be reached instantly.
- **Daily tick**, run once per in-game day even after skipping weeks:
  - the price index drifts;
  - faction relations drift;
  - daily quests are issued or failed;
  - scheduled events fire;
  - missed meetings and overdue promises are flagged;
  - conditions expire.
- **Off-screen catch-up:** returning somewhere after 7 or more days triggers a cheap catch-up call. It proposes location changes, NPC developments and rumors, all validated by the engine. Simulation detail is tiered: important characters near the player get detail, distant ones get a summary line or nothing. See [MEMORY_SYSTEM.md](MEMORY_SYSTEM.md#scaling).

## 9. Knowledge and secrets

Every **fact** records:

- its objective truth: true, false (misinformation) or unknown;
- its category: lore, secret, event, rumor, rule, character or place;
- whether it is locked canon;
- **who knows it** and how (witnessed, told, rumor, inferred, innate), and whether they believe it.

NPCs receive only facts they know. The player sees only facts they know. The game-master view shows everything. Narration in which a character voices a secret they don't know is rejected before it is saved.

## 10. Character and scenario creation

- **Characters:** the name is typed; everything else is chosen from dropdowns (with a *Randomize details* button), so every character is described in consistent terms the narrator can use:
  - age; occupation; background (genre-neutral versions of D&D 5e backgrounds);
  - appearance: build, height, eyes, hair colour, hair style, distinguishing feature;
  - two personality traits from different Big Five dimensions (both poles of each: e.g. Curious/Practical, Outgoing/Reserved);
  - one or two strengths, one or two weaknesses (D&D-style flaws);
  - one or two goals, based on Reiss's 16 basic desires (power, curiosity, family, honour, vengeance…).
  - Option lists live in `src/shared/characterOptions.ts`. A scenario can replace any list with `character.options` (the Northern Academy limits age to 16–20), and its `suggestedOccupations` become the occupation list. Attributes use a **point-buy**: a pool of 10 by default. Lowering an attribute below the base (minimum base − 3) returns points.
- **Scenarios** can be written by hand as JSON, or drafted by the AI from a description plus optional guided answers:
  - title, genre and universe;
  - premise, power system and limits;
  - important characters and starting location;
  - difficulty, progression display and narrative style;
  - custom rules.

  The draft is shown in full for review. It is validated with a dry-run build before saving.
- **Genres** are just content. Progression can be shown as *System* windows, kept *subtle* (numbers hidden from prose), or turned *off* for modern life or historical play.
