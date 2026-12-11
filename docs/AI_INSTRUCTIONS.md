# AI Instructions

How Everwake talks to language models. The prompts live in [`src/ai/prompts.ts`](../src/ai/prompts.ts), the response schemas in [`src/ai/schemas.ts`](../src/ai/schemas.ts), and the validator in [`src/ai/validate.ts`](../src/ai/validate.ts).

## Tasks and model tiers

| Task | Tier | Output | When |
|---|---|---|---|
| `interpret` | utility | Mode, checks (attribute, difficulty, challenge level), travel target, skills and items used, time spent, addressed NPCs, memory queries | Every play turn |
| `narrate` | main | Prose + proposals (see below) + suggestions | Every play turn |
| `critic` | utility | Problems list | Optional (*Settings → Extra consistency review*) |
| `summarize` | utility | Title + summary | Background, after commit |
| `catchup` | utility | Location changes, NPC developments, rumors | When returning somewhere after ≥ 7 days |
| `ooc` | main | Plain answer | OOC mode |
| `scenario` | main | A scenario JSON draft | Scenario creator |

Defaults are Claude Opus 5.5 for main and Claude Haiku 5.5 for utility on Anthropic; each provider has its own defaults, and every model is configurable. Utility tasks are cheap extraction and classification, which is why they use a small model.

## Prompt layout (for caching)

```
system[0]  NARRATOR_RULES          — identical for every campaign and turn      ┐ cached prefix
system[1]  worldBible(state)       — scenario canon, rules, power system, style ┘ (cache_control on the last system block)
user       per-turn context        — sheet, present characters, resolution, quests,
                                     threads, summaries, memories, transcript, player input
```

Nothing that changes every turn (time, HP, transcript) goes into the system blocks. Canon edits are the only thing that invalidates the cache.

## The narrator's rules (summary)

The full text is `NARRATOR_RULES`.

- **Player agency is absolute.** Never write the player's dialogue, thoughts, feelings or decisions. Actions are attempts. The outcome is whatever the engine resolved.
- **The world is indifferent.** NPCs have their own goals and are not automatically impressed. They know only what their dossier says.
- **Continuity:** keep canon, the dead, locations and travel times. The player has only what their sheet lists.
- **Pacing:** quiet moments are allowed; no melodrama; no repeated phrasing; weave in threads only when they are relevant.
- **The engine writes all System windows and numbers.**
- **Record-keeping** is sparse and justified: 0–3 memories, small relationship changes with reasons, rare quests.

## Narration response (structured)

```
narration, suggestions[],
present_npcs[], speaking_npcs[], new_npcs[], npc_moves[], npc_status_changes[], npc_updates[],
relationship_changes[{from,to,dims,reason,importance}],
memories[{text,importance,participants,tags,unresolved}],
facts_revealed[], threads_opened[], threads_resolved[],
quest_proposals[], quest_progress[],
items_gained[], items_lost[], currency_changes[], damage[], conditions_added[], conditions_removed[],
new_locations[], location_changes[], scheduled_events[], skill_discoveries[], time_extra_minutes
```

Every array is a **proposal**. The engine (`applyNarration` in `service.ts`) enforces limits:

- relationship caps by importance;
- item rarity and value caps by level;
- duplicate-quest and quest-spam guards;
- a currency windfall cap;
- no reviving the dead;
- no teleporting;
- no unknown skills;
- no editing the player's own feelings.

Rejected proposals are listed in the turn's notes, so the player can see what was refused and why.

## Validation

Hard issues trigger a regeneration. The issues are sent back as feedback, with **up to 3 attempts**.

| Hard issue | Detection |
|---|---|
| Empty narration | Length |
| Dialogue for the player | Player subject + speech verb + quote, unless the player wrote that line |
| A decision for the player | "you decide / agree / promise…", unless the player said so |
| A dead character appears or speaks | `present_npcs` / `speaking_npcs` + name-near-speech-verb scan |
| An absent character speaks | Speaker not present and couldn't arrive (schedule within 20 min) |
| An NPC reveals a secret they don't know | Leak keywords inside that NPC's quoted speech. Keywords that also appear in common knowledge, discovered locations or (for narration) player-known facts are ignored. |
| Repetition | ≥ 55% word overlap with a recent turn (after stripping canonical location descriptions), or the same opening sentence (> 40 characters) |

| Soft issue (kept, shown as a warning) | |
|---|---|
| An emotion assigned to the player | "you feel a surge of anger" |
| Narration may reveal a secret the player doesn't know | Outside quotes |
| Failure narrated as success | Failure tier + success words |
| Too few suggestions | |

If all attempts fail, the **fallback** commits the engine's outcome with sanitized narration (offending sentences removed) plus a visible warning, so the game never stalls. If the provider is unavailable, refuses, or returns malformed output after retries, **nothing is committed** and the player can retry.

## OOC and spoilers

OOC questions get the same context (without advancing time). Game-master secrets are included only when the player turned on *spoilers* for that question.

## Writing your own scenario

See `scenarios/northern-academy.json`. Useful fields:

- `narrativeStyle`, `rules[]`, `powerSystem`: go into the cached world bible.
- Facts: `knownBy`, `leakKeywords` (phrases that would only be said by someone who knows the secret), `canon`, `common`.
- NPCs: `personality`, `speech`, `goals`, `secrets` (fact ids), `schedule`.
- `progression`: attributes, roles, curve, currencies, display (`system` / `subtle` / `off`).
