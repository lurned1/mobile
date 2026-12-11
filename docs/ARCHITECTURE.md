# Architecture

## Overview

```
┌────────────── browser (React 19 + Zustand + Tailwind v4, built by Vite) ──────────────┐
│ Adventure feed · composer · side panels · memory manager · settings                    │
└──────────────── fetch /api/* (JSON) ───────────────────────────────────────────────────┘
                              │   API keys never reach the browser
┌──────────── Node ≥ 22.5 server (Hono, src/server) ────────────────────────────────────┐
│ GameService (src/game/service.ts) ── turn pipeline, branching, maintenance             │
│   ├─ Engine (src/engine)   pure reducer, formulas, clock, seeded RNG, validated ops    │
│   ├─ Memory (src/memory)   retrieval (FTS5 + structure + optional vectors), context     │
│   ├─ AI (src/ai)           provider registry, prompts, Zod schemas, validator          │
│   └─ Repo (src/db)         node:sqlite, migrations, event log, snapshots, memories     │
└──────────────── one SQLite file: data/everwake.db ─────────────────────────────────────┘
```

The key rule is that **the engine is authoritative and the AI proposes.** Every number, item, quest, location, death and piece of knowledge is engine state. The narrator returns structured JSON. Prose is one field of it; the rest is a list of *proposed* changes, each validated against limits before it becomes an event.

## Turn pipeline

```mermaid
flowchart TD
    A[Player input + clientId] --> L{Duplicate clientId? Busy?}
    L -->|duplicate| R[Return stored turn]
    L -->|busy| X[409, nothing saved]
    L -->|ok| B[Interpret intent — utility model, JSON]
    B --> C[Retrieve memories: FTS5 + entities + location + unresolved + pinned]
    C --> D[Load head state]
    D --> E[Engine: checks, costs, travel, time, daily tick, world events]
    E --> F[Narrate — main model, JSON with proposals]
    F --> G[Validate: agency, dead/absent speakers, secrets, repetition, failure-as-success, proposal limits]
    G --> H{Hard issues?}
    H -->|yes, attempt < 3| I[Regenerate with the issues as feedback]
    I --> G
    H -->|still failing| S[Sanitized fallback: keep engine outcome, strip violations, add warning]
    H -->|no| J[Commit in one SQLite transaction: turn + events + memories + snapshot]
    S --> J
    J --> K[Maintenance: summaries, embeddings — after the response, failures never affect the turn]
    K --> M[Return view: narration, notifications, suggestions, warnings]
```

- **Interpretation and resolution happen before narration.** The narrator is told the outcome ("Perception check, moderate, 38%, rolled failure"), so it cannot grant success by itself.
- **Transactions.** A turn and all its consequences are one `BEGIN … COMMIT`. If a provider times out, refuses or returns malformed output after retries, nothing is written and the UI offers *Retry* with the same `clientId`.
- **Idempotency.** A unique index on `(campaign_id, client_id)` turns double submissions into a replay of the stored result.
- **Concurrency.** Each campaign has an in-process lock, so a second turn while one is in flight gets a 409.

## Event sourcing and branching

- State changes are **events** (`src/engine/events.ts`) applied by a pure reducer. A turn stores its events. The head state is cached on the campaign row, and a full snapshot is stored every 50 turns.
- Turns form a **tree** (`parent_id`). The current timeline is the path flagged `on_path = 1`.
  - **Undo** moves the head to the parent.
  - **Redo** moves forward along the remembered child.
  - **Regenerate** creates a sibling of the current turn from the same parent state.
  - **Rewind** moves the head to any earlier turn.
  - **Edit narration** changes text only, never state.
- Retrieval only reads memories whose `turn_id` is on the current path. **Abandoned timelines cannot leak into the story.** They stay in the tree and can be switched back to with the sibling arrows.
- Replaying events from the nearest snapshot reproduces the head state exactly. This is tested: replay equals the cached state after 1,000 turns.

## Provider layer

`src/ai/registry.ts` picks a provider per task tier:

- **main** (narration);
- **utility** (interpretation, summaries, catch-up, critic);
- **embeddings** (optional).

| Provider | Implementation |
|---|---|
| Anthropic | Official `@anthropic-ai/sdk`, structured outputs via JSON schema, prompt caching on the system blocks, server-side refusal fallback |
| OpenAI, Gemini, OpenRouter, Ollama, LM Studio, any OpenAI-compatible endpoint | `openaiCompat.ts` using `fetch`, JSON mode / `response_format` where supported, then Zod |
| Demo | Deterministic offline narrator for trying the game and for tests. Clearly labelled in the UI. |

Every call goes through Zod validation and a bounded retry. JSON is extracted even when wrapped in code fences, missing arrays are filled once, and anything still invalid is retried. Usage (tokens, cache reads and writes, cost estimate, latency) is recorded per call.

## Security

- API keys live in `.env` or in `data/secrets.json`, entered through the UI. The keys endpoint is **write-only** and returns only "is set" booleans. Both files are git-ignored.
- The server binds to `127.0.0.1` by default. Binding to `0.0.0.0` for phone play prints a warning: there is no authentication, so use it only on a trusted network.
- AI output is rendered as text, never HTML.

## claude.ai artifact build

`vite.artifact.config.ts` builds the same engine, service, Hono app and UI into one page. Differences from the local build:

- `src/artifact/wasmDb.ts` implements `SqlDb` on SQLite WASM (FTS5 included).
- The Hono app is called in-page (`app.fetch`) instead of over HTTP.
- `src/artifact/sampleProvider.ts` sends one prompt per call to the artifact's `sample` capability and validates the JSON reply with the usual schemas.
- `src/artifact/cloudStore.ts` saves the database image as content-addressed chunks plus a manifest, with a generation check against concurrent tabs.

See [D-014](DECISIONS.md#d-014).

## Directory map

| Path | Purpose |
|---|---|
| `src/engine` | Types, formulas, clock and weather, RNG, ops (validated mutations), reducer, scenario builder |
| `src/db` | SQLite wrapper and migrations (`db.ts`); all queries (`repo.ts`) |
| `src/memory` | `retrieval.ts` (hybrid ranking), `context.ts` (budgeted context assembly) |
| `src/ai` | Prompts, Zod schemas, validator, providers |
| `src/game` | `service.ts` (the pipeline, branching, maintenance, import/export), `view.ts` (player and GM projections) |
| `src/server` | Hono routes and the entry point (static hosting, backups) |
| `src/web` | React UI |
| `src/artifact` | claude.ai build: SQLite WASM driver, `sample` provider, chunked cloud save, boot page |
| `scenarios` | Built-in scenarios (JSON) |
| `tests` | Vitest suites; `scripts` holds the benchmark, progression table and smoke test |
