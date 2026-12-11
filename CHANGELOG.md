# Changelog

## Unreleased

- **Character creation uses dropdowns** for everything but the name (age, occupation, background, six appearance choices, two Big Five traits, strengths, weaknesses, goals), with *Randomize details*. Scenarios can override any list.
- **Six default attributes** (STR, AGI, VIT, INT, PER, CHA): Luck and Willpower folded into Agility, Vitality and Perception. Existing campaigns keep their attributes.
- Check difficulty scaling no longer depends on the number of attributes (balance unchanged at six).
- **claude.ai artifact version:** plays with Claude on the owner's claude.ai plan, no API key. SQLite WASM in the page, chunked cloud saves with conflict detection, a sync badge, in-page confirmations, exports through downloads. `npm run build:artifact`.
- Shared `SqlDb` interface; the test suite also runs on the WASM driver (`npm run test:wasm`).
- Node-only APIs (`zlib`, `Buffer`, `crypto`) replaced with portable helpers.
- Claude becomes the default narrator automatically once an Anthropic key is configured.
- Documented the owner's decisions: Claude only, web UI only, personal use.

## 0.1.0 (2026-12-11)

First playable version.

### Engine and persistence
- Event-sourced engine with a pure reducer, seeded dice, and validated operations for stats, items, quests, relationships, facts, time and travel.
- SQLite storage (`node:sqlite`, WAL, FTS5), with migrations v1 and v2 (retrieval indexes).
- Turn tree with undo, redo, regenerate, edit, rewind, sibling switching, duplicate, export and import, and daily backups.

### Memory and AI
- 8-layer memory: world canon, game state, recent transcript, episodic memories, optional embeddings, NPC knowledge, hierarchical summaries, narrative threads.
- Hybrid retrieval with score-based relevance; a budgeted context with a per-turn report.
- Turn pipeline: interpret → engine → narrate → validate (3 attempts) → atomic commit. Idempotent submissions and a per-campaign lock.
- Providers: Anthropic (structured outputs, prompt caching, refusal fallback), OpenAI-compatible (OpenAI, Gemini, OpenRouter, Ollama, LM Studio), and an offline Demo narrator.
- AI scenario drafting with review.

### Game systems
- Progression formulas and the level 1–100 table.
- Skills with proficiency, evolution and combos.
- Equipment, durability and storage.
- 11 quest categories with dailies and deadlines.
- Nine-dimension relationships.
- Calendar, weather, schedules, travel, economy and factions, scheduled events, off-screen catch-up.

### UI
- Dark and light themes; System windows.
- Story feed with per-turn controls; composer with modes.
- Nine panels; mobile drawers and bottom nav; memory manager with a GM view.

### Tooling
- 33 automated tests, a memory benchmark, a progression-table script and a smoke script.
- Docs: README, research, design, architecture, memory, schema, AI instructions, UI, decisions, testing, status, roadmap.
