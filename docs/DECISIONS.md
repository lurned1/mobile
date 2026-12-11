# Decisions

This file records significant choices, the alternatives considered, and why. Where research led away from the brief's suggestion, the entry says so.

<a id="d-001"></a>
## D-001: The engine is authoritative; the AI only proposes

The brief made this its key design decision, and the research agrees: AI Dungeon, SillyTavern and Character.AI all lose state because the model *is* the state.

**Decision:** the model returns structured proposals that the engine validates against limits. Prose never changes state.

**Cost:** more schema work, plus an interpretation call per turn.

<a id="d-002"></a>
## D-002: Vite + React + Hono instead of Next.js

**Context:** the brief suggested Next.js.

**Decision:** Vite (frontend) + Hono (a small Node server) + React 19.

**Reasoning:**
- This is a single-user local app with no SEO or server rendering needs.
- Next.js adds a build server, a routing convention and serverless assumptions that don't fit a long-lived SQLite connection or per-campaign locks.
- Vite builds in under 1 s, and one Node process serves both the API and the static UI.

**Revisit if** the game becomes a hosted multi-user service.

<a id="d-003"></a>
## D-003: SQLite via `node:sqlite` instead of PostgreSQL or better-sqlite3

**Decision:** one SQLite file, with Node's built-in `node:sqlite` (Node ≥ 22.5), including FTS5.

**Reasoning:**
- No server to install.
- Backups are file copies (`VACUUM INTO`).
- Transactions are synchronous and fast.
- No native compilation, which is a common install failure with better-sqlite3 on Windows and phones.

**Risk:** `node:sqlite` is marked experimental in Node 22/23 and prints a warning. All database access goes through one small wrapper class in `src/db/db.ts`, so it can be swapped for better-sqlite3 if the API changes.

PostgreSQL + pgvector would only be justified for a hosted multi-user version.

<a id="d-004"></a>
## D-004: Full-text search first; embeddings optional

**Context:** the brief suggested vector search; the research (see RESEARCH.md) favored hybrid retrieval.

**Decision:** FTS5 BM25 + structured lists (entities, location, unresolved, pinned) by default. Embeddings are an optional extra signal when the chosen provider offers them.

**Reasoning:**
- Works offline and costs nothing.
- Deterministic and testable.
- Exact names and ids matter more in an RPG than fuzzy similarity.
- Anthropic offers no embedding endpoint.

**Measured weakness:** pure paraphrases. See MEMORY_SYSTEM.md.

<a id="d-005"></a>
## D-005: Summary levels are scene → chapter → arc → campaign, not daily

**Context:** the brief listed scene, daily, chapter, arc and campaign summaries.

**Decision:** drop the *daily* level.

**Reasoning:**
- In-game days vary from 1 turn to 300 turns, so daily summaries would be uneven.
- Each extra roll-up level is another lossy re-summarization; recursive summarization is the main source of drift found in the research.
- Every roll-up is fed the original high-importance memory records as well as the level below.
- Facts are extracted before summarization, and originals are never deleted.

<a id="d-006"></a>
## D-006: Separate interpretation and narration calls

**Decision:** a cheap utility-model call classifies intent and proposes checks; the engine resolves them; then the main model narrates the known outcome.

**Alternative:** a single call that decides outcomes itself. That puts success in the model's hands, which is exactly the "automatic success" problem.

**Cost:** about 10–20% more tokens per turn, mostly at utility-model prices.

<a id="d-007"></a>
## D-007: Regenerate keeps the same dice by default

**Decision:** regenerating rewrites the prose and proposals from the same parent state with the **same seed**. A setting enables rerolling.

**Reasoning:** otherwise regenerate becomes "reroll until success", which hollows out consequences. Players who want that can turn it on.

<a id="d-008"></a>
## D-008: Turn tree with an on-path flag instead of copying state per branch

**Decision:** turns form a tree. One path is current. Memories and summaries belong to turns, and retrieval filters by path.

**Result:**
- Undo, redo, regenerate, rewind and edit are all cheap pointer moves plus a replay from the nearest snapshot.
- Abandoned timelines never contaminate the current one, yet remain restorable.

<a id="d-009"></a>
## D-009: Player edits are versioned "edit turns"

**Decision:** memory, fact, canon, status and allocation edits are committed as turns of kind `edit` with events.

**Result:** they can be undone like anything else, they respect branches, and the history shows who changed what. Editing narration text is the only edit that does not touch state.

<a id="d-010"></a>
## D-010: Score-based relevance instead of plain rank fusion

**Context:** the first retrieval used weighted Reciprocal Rank Fusion of all lists. The benchmark (`scripts/benchmark-memory.ts`) measured Recall@1 at 28–32%: context lists such as the present NPC and the location outranked the memory that actually answered the query.

**Decision:** full-text and vector relevance contribute by their real scores (normalized to the best hit, squared). The structural lists still use RRF. Small bonuses are added for matches that are also on-entity or on-location.

**Result:** Recall@1 rose to 88% at 1k, 10k and 100k memories.

<a id="d-011"></a>
## D-011: Original identity, no recreated IP

The System windows, names, scenario and art direction are original. "Solo Leveling-inspired" is interpreted as *genre conventions* (status windows, daily quests, hidden skills), not its characters, terms or visuals.

<a id="d-012"></a>
## D-012: Web UI only, personal use

**Confirmed by the owner (2026-12-11):**
- The web UI is the target, with phones connecting over the home network (`EVERWAKE_HOST=0.0.0.0`).
- No PWA, native app, hosting, accounts or authentication.

<a id="d-014"></a>
## D-014: claude.ai artifact build (no API key)

**Context:** the owner wants to play through their claude.ai subscription, as with an earlier artifact, without an API key.

**Decision:** the same code also builds into a claude.ai artifact (https://claude.ai/artifact/Md12vYBfJ1WpKDAVSTam33).
- **Database:** the official SQLite WASM build (`@sqlite.org/sqlite-wasm`) replaces `node:sqlite` behind a shared `SqlDb` interface. It keeps FTS5, so retrieval is unchanged. sql.js was rejected because it lacks FTS5.
- **Server:** the Hono app runs inside the page; the UI's fetches go to `app.fetch` directly.
- **AI:** a `claude` provider calls the artifact's `sample` capability (Fast/Balanced/Best tiers) and parses JSON from the reply with the same Zod schemas and validator.
- **Saving:** the whole SQLite image is split into 150 KB content-addressed chunks in the artifact's per-user storage, with a manifest written last and a generation check so two tabs cannot overwrite each other. Only changed chunks are uploaded, about 1.5 s after a change.

**Trade-offs:** model choice is limited to the three tiers; no prompt caching; usage counts against the plan's limits; a very large campaign (tens of MB) makes the first load slower. The local Node version is unchanged and still the reference.

<a id="d-013"></a>
## D-013: Default models

**Decision:**
- Anthropic: Claude Opus 5.5 for narration, Claude Haiku 5.5 for utility tasks, with a server-side refusal fallback where supported.
- Other providers have equivalent defaults.

Everything is configurable per campaign, and the demo provider runs without any key.

**Confirmed by the owner (2026-12-11): Claude is the provider.** Once an Anthropic key is present and no provider has been chosen explicitly, the global default switches from the demo narrator to Claude (`GameService.aiDefaults()`). Because Anthropic has no embeddings endpoint, local embeddings are the main next step for paraphrase recall.
