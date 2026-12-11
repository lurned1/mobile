# Project Status

_Last updated: 2026-12-11_

## Summary

Everwake is a working, installable local game with a full gameplay loop:

- persistent event-sourced state, branching saves, and an 8-layer memory system;
- validated AI narration with multiple providers and an offline demo narrator;
- a progression, quest, relationship and world simulation;
- a responsive web UI.

It also runs as a private claude.ai artifact on the owner's plan, with no API key (see README).

All 40 automated tests pass on both database drivers (`node:sqlite` and SQLite WASM); typecheck and both builds pass.

## Phase checklist

| Phase | Status | Notes |
|---|---|---|
| 1. Research | ✅ Done, with limits | [docs/RESEARCH.md](docs/RESEARCH.md). Several sites could not be fetched from the build environment; claims are sourced from search results and marked where unverified. |
| 2. Game design | ✅ | [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md) with the formulas and the level 1–100 table |
| 3. Technical design | ✅ | [ARCHITECTURE](docs/ARCHITECTURE.md), [MEMORY_SYSTEM](docs/MEMORY_SYSTEM.md), [DATABASE_SCHEMA](docs/DATABASE_SCHEMA.md), [AI_INSTRUCTIONS](docs/AI_INSTRUCTIONS.md) |
| 4. UI/UX | ✅ | [docs/UI_DESIGN.md](docs/UI_DESIGN.md) |
| 5. Core development | ✅ | Gameplay loop, character and scenario creation, saving, AI integration |
| 6. Advanced systems | ✅ (v1) | Memory, quests, progression, relationships, validation, world simulation |
| 7. Testing | ✅ (offline) | [docs/TESTING.md](docs/TESTING.md). Real-provider testing is pending an API key. |
| 8. Refinement | 🔄 Ongoing | See [ROADMAP.md](ROADMAP.md) |

## Feature checklist

- [x] Input modes: Auto, Do, Say, Think, Observe, Story, OOC, Continue, System
- [x] The engine resolves checks before narration; validator with bounded retries and a fallback
- [x] Memory layers 1–8, hybrid retrieval, per-turn context report
- [x] Truth / belief / rumor / misinformation; per-NPC knowledge
- [x] Scene / chapter / arc / campaign summaries from source records
- [x] Stats, derived stats, levels 1–100+, attribute and skill points, milestones, soft cap
- [x] Skills: active, passive, hidden, unique, proficiency, evolution, combos, cooldowns, costs
- [x] Inventory: slots, rarity, durability, consumables, quest items, storage, currencies
- [x] Quests: 11 categories, objectives, deadlines, rewards granted once, dedupe, dailies
- [x] Relationships: nine dimensions, reasons, history, NPC↔NPC
- [x] World: calendar, weather, seasons, schedules, travel routing, economy drift, factions, scheduled events, off-screen catch-up
- [x] Saves: autosave per turn, undo, redo, regenerate, edit, rewind, branches, duplicate, export and import, daily backups, migrations
- [x] Character creation (point-buy), scenario creation (guided or freeform with an AI draft and review)
- [x] Memory management UI with a GM view
- [x] Providers: Anthropic, OpenAI, Gemini, OpenRouter, local (Ollama, LM Studio), Demo
- [x] Token and cost tracking
- [ ] Real-provider playtesting (needs an API key)
- [ ] Vector index for very large campaigns (brute-force cosine today)
- [ ] Named manual save slots beyond branches, duplicates and exports (see Known issues)

## Decisions (confirmed 2026-12-11)

- **AI provider: Claude.** It is used automatically once an Anthropic key is set. Other providers stay available but are not the focus.
- **Platform: web.** Play in a browser on the computer running the server, or on a phone over the home network. No PWA, native app or hosted version is planned.
- **Personal use only.** No accounts, multi-user support or public hosting.
- **Research identification confirmed:** OOC = *OOC: The Playable Anime* (Wrtn); Manhua Life = *Manhua Life – Life Simulator* (iOS).

## Open items

- **Real playtest with Claude** in the artifact. Narration quality, latency and plan usage per turn are still unmeasured: only a stand-in for Claude was available while building.
- **Semantic recall:** Anthropic has no embeddings endpoint, so paraphrase recall needs local embeddings (see the roadmap).
- The GitHub repository is currently public. For personal use you may want to make it private (GitHub → Settings → Danger Zone → Change visibility). Saves and keys are never committed either way.

## Known issues and limitations

- Keyword retrieval misses pure paraphrases unless embeddings are enabled. Anthropic has no embedding endpoint, so use OpenAI, Gemini or a local model for embeddings.
- Vector search is brute-force. It is fine for tens of thousands of memories but slow at 100k+.
- `node:sqlite` is experimental in Node 22/23 and prints a warning at startup.
- The server has no authentication, by design (personal use). Bind it to `0.0.0.0` only on your home network.
- Validator heuristics are English-only and can produce false positives. They are shown as warnings, and soft issues never block a turn.
- "Save slots" are implemented as branches, campaign duplicates and exports, rather than a separate slot list.
- Artifact version: no prompt caching, only three model tiers, and usage counts against claude.ai plan limits (each turn makes 2–3 Claude calls). Playing in two tabs at once is refused.
- The demo narrator is a deterministic stand-in for testing. It is not representative of real story quality.
