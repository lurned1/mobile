# Testing

```bash
npm test                 # all Vitest suites (≈13 s)
npm run typecheck        # tsc, no emit
npm run bench:memory     # retrieval benchmark: npx tsx scripts/benchmark-memory.ts 1000 10000 100000
npm run tables           # prints the level 1–100 progression table
npm run smoke            # end-to-end script against a temporary database
```

The tests use the **demo narrator** and an **in-memory database**, so they are deterministic, free, and run offline. Faults (malformed JSON, provider errors, player dialogue, a dead character speaking, secret leaks) are injected through `DemoProvider.faults`. Each fault test asserts that its fault was actually consumed, so a test cannot pass without exercising the failure path.

## Measured vs. predicted

Everything in **Measured** was run in this repository's development container (Linux, Node 22). Everything in **Not yet measured** is a prediction or an open gap, labelled as such.

### Measured: automated tests (40/40 passing, on both `node:sqlite` and SQLite WASM via `npm run test:wasm`)

| Requirement from the brief | Test |
|---|---|
| Recalling a promise made 1,000 turns earlier | `recalls a promise made 1,000 turns earlier`: plays 1,000 turns, then checks the promise ranks top-5 in retrieval, appears in the narrator's context, and its thread is still open |
| Returning to a location after several in-game months | `returns to a location after months away and finds it changed` |
| Interacting with an NPC after a long absence | Covered by the two tests above (Elias's dossier, promise and relationship after 1,000 turns) |
| Preventing a character from knowing a secret | `prevents a character from revealing a secret they never learned` (pipeline + direct validator check) |
| Consistent inventory across save files | `export → import reproduces inventory, quests and memories exactly` |
| Preventing duplicate quest rewards | `never grants quest rewards twice`, `deduplicates quests by title` |
| Regenerating a response after receiving an item | `regenerating after receiving an item never duplicates it` |
| Editing a decision made 50 turns earlier | `editing a decision 50 turns back isolates the abandoned timeline's memories` |
| Consistent world time | `time never runs backwards`, `travel takes the route's time…` |
| Resolving conflicting memories | `resolves conflicting memories: a corrected memory replaces the old version everywhere` (and undo restores it) |
| Recovering from malformed AI responses | `recovers from a malformed AI response by retrying` |
| Recovering from interrupted API requests | `commits nothing when the AI keeps failing or the request is interrupted` |
| Preventing duplicate submissions | `ignores duplicate submissions with the same client id`, `refuses a second concurrent turn` |
| Exhausted context window | `never exceeds the context budget, even when tiny` |
| Preserving personality over long sessions | `keeps character personalities fixed over a long session` (150 turns) |
| Claude used by default once a key is set | `uses Claude automatically once an Anthropic key is set…` |
| Player agency | `rejects narration that writes the player's dialogue, and regenerates` |
| Dead stay dead / invented abilities | `keeps the dead dead`, `rejects abilities the player does not have`, engine integrity tests |
| Save/rollback reliability | `undo and redo restore the exact state`, `state rebuilt from snapshots + event replay equals the stored head` |

### Measured: metrics

| Metric | Result | How |
|---|---|---|
| Engine + pipeline time per turn (excluding the model) | **10.0 ms/turn** over 1,000 turns | Demo narrator, in-memory DB, with summarization |
| Promise recall after 1,000 turns | **Rank 1** | Same run |
| Context size at turn 1,000 | **3,557 tokens** (budget 16,000) | Same run; the demo narrator writes short prose, so real narration would use more of the budget |
| Retrieval Recall@1 / @10, 1k memories | **88% / 92%** | `bench:memory`, 25 paraphrased needle queries |
| Retrieval Recall@1 / @10, 10k memories | **88% / 88%** | Same |
| Retrieval Recall@1, 100k memories | **88%** | Same, one run |
| Median retrieval latency, 1k / 10k / 100k memories | **1.6–2.5 ms / 8.7–14 ms / 121 ms** | Ranges cover the two runs done; the 100k figure is after the v2 indexes (197 ms before) |
| Full context build, 1k / 10k / 100k memories | **5–6 ms / 17–26 ms / 236 ms** | Same |
| Quest tracking and state integrity | All integrity tests pass; replay equals head after 1,000 turns | Tests above |
| UI | Zero console errors; every panel, undo, redo, regenerate and the mobile layout work | Playwright scripted run, desktop 1400×900 and iPhone 13 |

### Not yet measured (predictions and gaps)

- **Real-model narration quality, contradiction frequency, character consistency, latency and cost per turn.** No API key was available while building, so no real provider has been called.
  - *Prediction:* with Claude Opus 5.5 (narration) and Claude Haiku 5.5 (utility), a turn would send about 8–20k input tokens, most of the system prompt served from cache.
  - Latency would be dominated by the narration call: several seconds.
  - Real cost is recorded per call in the Journal panel once a key is used.
- **Recall with real extraction.** The demo narrator extracts few memories (63 in 1,000 turns). A real model will extract more, which helps recall but adds candidates.
- **Paraphrase recall with embeddings.** The misses ("afraid" vs "terrified", "damage" vs "spilled oil", "wardens arguing" at 10k+) should be fixed by embeddings. This has not been tested because embeddings need a provider key.
- **Months-long real use**, migrations across real version upgrades, and very large exports (>100 MB).

### Measured: claude.ai artifact

- `tests/cloudStore.test.ts`: chunked save and load round-trip, unchanged chunks not re-uploaded, conflict detection, corrupt-chunk detection.
- `tests/artifact.test.ts`: a full turn through the `claude` provider on the WASM database with a stand-in `sample`; Claude errors (refusal, bad JSON, not allowed) leave the campaign unchanged.
- Browser run of the built page with a stand-in for Claude: create a character, play two turns, reload and find them restored, export, cancel a delete. No console errors; mobile layout checked.
- The page also started cleanly in a local copy of the artifact viewer.

**Not yet measured:** play with real Claude in the artifact (quality, latency, plan usage).

## Adding a test

Use `tests/helpers.ts`: `makeService()`, `newCampaign()` and `play()`. To simulate a misbehaving model, push a fault before playing:

```ts
DemoProvider.faults.push({ task: "narrate", kind: "malformed", remaining: 1 });
```
