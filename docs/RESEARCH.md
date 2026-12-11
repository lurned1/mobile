# Research (Phase 1)

Researched on 2026-12-11. The full reports, with every citation, are in:

- [research-platforms.md](research-platforms.md): OOC, AI Dungeon, Manhua Life, Solo Leveling's System, NovelAI, Character.AI, SillyTavern, AI Roguelite, Friends & Fables, Infinite Worlds, D&D 5e. 56 numbered sources.
- [research-memory.md](research-memory.md): agent memory, RAG for stories, consistency checking, procedural narrative, event sourcing, prompt caching, embeddings.

This document summarizes the findings and records how they shaped Everwake.

## Limitations: read this first

- **No primary pages were fetched.** This environment's network policy blocked direct page fetches. Findings come from web-search result summaries and snippets, each attributed to the URL the search returned. Help-center pages (help.aidungeon.com) and fan wikis could not be opened directly.
- **No screenshots or gameplay videos were viewed**, and no app was installed or played. Descriptions of other products' interfaces come from text. Everwake's UI is therefore designed from the requirements, not from visual study.
- Community sentiment comes from review sites, feedback boards and a few Reddit mirrors that surfaced in search. It is indicative, not a survey.
- Where something is my inference rather than a source's statement, the full reports mark it **[Inferred]**.

## Identifying "OOC" and "Manhua Life"

| Name in brief | Identified as | Confidence | Notes |
|---|---|---|---|
| OOC | **OOC: The Playable Anime** by Wrtn, Android `com.newai.ooc` | High | The only exact match that is an AI roleplay product. "OOC" is also general roleplay slang for "out of character". |
| Manhua Life | **Manhua Life - Life Simulator**, iOS id6760627521 | High | A **non-AI**, choice-driven life simulator by a solo developer. Its developer credit differs between sources (StariStudios vs. "Jarett Billy"). |

If you meant different products, the platform section needs to be redone. The architecture does not depend on these two identifications.

## What each platform teaches

| Platform | Does well | Struggles with | Taken into Everwake |
|---|---|---|---|
| **OOC** (Wrtn) | Character-led anime scenarios; polished presentation | Forgetting; monetized retries and corrections | Unlimited regenerate, edit and undo, all free and state-aware |
| **AI Dungeon** | Do/Say/Story/See input modes; Story Cards; Plot Essentials; Author's Note; Memory Bank; context viewer | Story Cards not used reliably; memory that is opaque and hard to fix | The input modes (plus Think, Observe, OOC, Continue and System); always-on canon; a per-turn context inspector; editable memories |
| **Manhua Life** | Life-sim stats, relationships and random events with lasting consequences | Scripted rather than open-ended | Multi-dimensional relationships with reasons; a world that moves on via daily ticks, schedules and scheduled events |
| **Solo Leveling's System** (mechanics only) | Status windows; daily quests with penalties; hidden and emergency quests; titles; evolving skills | n/a (fiction) | An original "System" notification style; daily quests with penalty conditions; hidden skills and quests; skill evolution; titles. **No names, characters or art copied.** |
| **NovelAI** | Lorebook with keyword activation and budgets | Requires manual curation | Budgeted, prioritized context sections |
| **Character.AI** | Character voice | Long-term memory is the most common complaint | Per-character dossiers with knowledge boundaries |
| **SillyTavern** | World Info, vector chat memory, summarization extensions, author's note | Setup complexity | Hybrid retrieval with optional embeddings; summaries that never replace sources |
| **AI Roguelite** | LLM narration over real game mechanics | Inconsistent outcomes | The engine is authoritative and the LLM only proposes |
| **Friends & Fables** | AI game master with D&D-style rules | User reports of hallucinated state after long play | State lives in code; validation before every commit |
| **D&D 5e** | A transparent check (d20 + modifier vs. DC), advantage and disadvantage | n/a | Logistic chance against difficulty targets, with outcomes in four tiers |

**The common thread:** every product's top complaint is that it **forgets**. Each mature product converged on some layering of always-on facts, keyword-triggered lore, retrieved memories, a rolling summary and a steering note. None of them makes the *game state* authoritative in code. Everwake does.

## Memory and consistency research: key findings

1. **Generative Agents** (Park et al., 2023) score retrieval by recency, importance and relevance, and use reflection. → Everwake combines relevance with importance and recency boosts, and keeps hierarchical summaries.
2. **MemGPT / Letta** use tiered memory: core context, recall, archival. → The always-in-context state sheet, retrieved episodic memory, and the archived source turns.
3. **Story-level RAG and long-context evaluations** find that pure vector similarity misses entity- and time-specific facts, and that hybrid lexical, structured and vector retrieval does better. → Five structured retrieval lists, BM25, and optional embeddings.
4. **Recursive summarization loses detail at every level.** → At most one level of summarizing summaries, always alongside the original high-importance records. Facts are extracted into structured records *before* summarization. See [DECISIONS.md](DECISIONS.md#d-005).
5. **Consistency checking:** cheap deterministic checks catch the common failures (dead characters, knowledge leaks, written player dialogue). An LLM critic is optional and costlier.
6. **Event sourcing** gives deterministic replay, undo, branches and audit for free when every state change is an event.
7. **Prompt caching** rewards a stable prefix: rules, then the world bible, then per-turn content. Anthropic and OpenAI both discount cached input heavily.
8. **Embeddings:** Anthropic has no embeddings endpoint (it recommends Voyage AI). OpenAI, Gemini and local servers have one. Everwake therefore makes embeddings optional and keeps lexical plus structured retrieval as the zero-cost default.

## Technology research

| Question | Finding | Decision |
|---|---|---|
| SQLite in Node without native builds | Node 22.5+ ships `node:sqlite` with FTS5 (verified: SQLite 3.54.1 in this environment) | Use it. No compiler is needed on the user's machine. |
| Next.js vs. a separate server | A long-running local server with background maintenance and file-based secrets fits a plain Node server better | Vite + React for the UI; Hono for the API |
| Structured output | The Anthropic SDK supports `output_config.format` (JSON schema). OpenAI supports `json_schema`. Many local servers support only `json_object`. | Zod schemas → JSON Schema. Fallback to prompted JSON with tolerant parsing. |
| Refusal fallback | Anthropic offers server-side `fallbacks: "default"` for Opus 5.5, Sonnet 5.5 and the Fable models | Enabled automatically for those models |

See [DECISIONS.md](DECISIONS.md) for the reasoning and the alternatives considered.

## Character creation options (added 2026-12-11)

Character details are fixed dropdowns. The lists are original wording built on these frameworks:

- **Stats.** Solo Leveling's System raises Strength, Intelligence, Agility, Sense and Vitality ([Sportskeeda](https://www.sportskeeda.com/anime/solo-leveling-how-sung-jin-woo-s-rank-points-enhance-power-explained)); the game *Solo Leveling: Arise* calls Sense "Perception", and gives Agility critical rate ([Game8](https://game8.co/games/Solo-Leveling-Arise/archives/458275), [EarlyGame](https://earlygame.com/guides/mobile-gaming/solo-leveling-arise-stats-guide)). D&D 5e's Wisdom combines perception and insight ([D&D Beyond basic rules](https://www.dndbeyond.com/sources/dnd/basic-rules-2014/using-ability-scores)). Treating willpower as part of the same stat is a reasonable reading of Wisdom saving throws, not an explicit rule.
- **Personality.** The Big Five (OCEAN) describe each trait as a scale between two poles, e.g. curious vs conventional, outgoing vs reserved ([Wikipedia](https://en.wikipedia.org/wiki/Big_Five_personality_traits); [Journal of Big Data, table 1](https://journalofbigdata.springeropen.com/articles/10.1186/s40537-021-00459-1/tables/1)). Two traits are chosen from different dimensions so they never contradict each other.
- **Goals.** Steven Reiss's 16 basic desires (acceptance, curiosity, family, honour, idealism, independence, order, physical activity, power, romance, saving, social contact, status, tranquility, vengeance, eating) ([Ohio State University](https://news.osu.edu/new-theory-of-motivation-lists-16-basic-desires-that-guide-us/); [Game Developer](https://www.gamedeveloper.com/design/sixteen-ways-to-motivate-is-your-game-tapping-into-them-)). Eating was dropped as a story goal; "find someone who is missing" was added for mystery plots.
- **Backgrounds and flaws.** Genre-neutral versions of the D&D 5e backgrounds (urchin, noble, folk hero, sage, soldier, guild artisan, acolyte, outlander, sailor, criminal, entertainer, hermit) and of its flaw idea.

