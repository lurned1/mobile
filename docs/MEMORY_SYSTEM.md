# Memory System

Long adventures fall apart when the model is the only thing remembering. In Everwake the model remembers nothing between turns. Each turn it is given a freshly assembled, budgeted context built from durable stores. If the model forgets something mid-scene, the game has not forgotten it, and the next turn's context will contain it again.

## The eight layers

| # | Layer | Where it lives | How it reaches the model |
|---|---|---|---|
| 1 | **Permanent world information**: history, geography, rules, power system, canon | Scenario → game state (`world`, `canon`, facts with `canon: true`) | `worldBible()` in the system prompt. It is stable, so it is **cached** by providers that support prompt caching. Canon edits create an event. |
| 2 | **Structured game state**: stats, HP, inventory, quests, relationships, location, time, conditions, factions | Event log → reducer → `head_state` | The *THE PLAYER CHARACTER*, *QUESTS* and *CHARACTERS PRESENT* sections, rendered from state every turn. The model can only *propose* changes. |
| 3 | **Short-term memory**: the current scene | `turns` on the current path | *RECENT EVENTS*: verbatim recent turns, newest first, up to 60% of the variable budget |
| 4 | **Episodic memory**: discrete events with participants, location, importance, status, tags, visibility | `memories` (+ FTS5) | *RELEVANT MEMORIES*, ranked by hybrid retrieval (below). Records are created by the narrator's `memories` proposals and by the engine itself (quests, deaths, missed meetings, items). |
| 5 | **Semantic memory**: meaning-based recall | `embeddings` (optional) | One signal in retrieval, never the only one |
| 6 | **Character-specific memory**: personality, goals, secrets, schedule, relationships, what each NPC knows | NPC records + fact `knownBy` + memory `visibility` | A dossier for each present or mentioned NPC: full for present characters, brief for others. It includes **only facts that NPC knows** and memories they witnessed. |
| 7 | **Hierarchical summaries**: scene → chapter → arc → campaign | `summaries` | *THE STORY SO FAR*: the newest summaries of each level, 22% of the variable budget |
| 8 | **Narrative continuity**: promises, mysteries, appointments, foreshadowing, favors, scheduled events | `threads` and `scheduled` in game state | *OPEN STORY THREADS*, always included. The engine checks deadlines and missed meetings on its own. |

### Truth versus belief

A **fact** has an objective `truth` (true / false / unknown) and a `knownBy` map of entity → `{how, believes}`. This separates four things:

- what is true (GM view);
- what the player knows (Memory panel, player context);
- what each NPC knows or believes, including **misinformation**: a false fact an NPC believes;
- rumors (`category: "rumor"`).

The validator rejects narration in which an NPC voices a secret they do not know, detected by the fact's leak keywords. See [AI_INSTRUCTIONS.md](AI_INSTRUCTIONS.md#validation).

## Retrieval

`src/memory/retrieval.ts` builds candidate lists from the memories on the current timeline:

| List | Weight | Notes |
|---|---|---|
| Full-text (FTS5 BM25) over the player's input + interpreter's `memory_queries` | Score-based: (bm25 / best)² × 0.08 | Porter stemming; location aliases such as "archives" → *Academy Archives* |
| Semantic similarity (if embeddings on) | Same scale | Brute-force cosine over stored vectors |
| Entity: memories involving NPCs **mentioned** in the input | RRF 0.9 | |
| Entity: memories involving NPCs **present** | RRF 0.6 | |
| Mentioned location | RRF 0.6 | |
| Current location | RRF 0.3 | |
| Unresolved (promises, debts, mysteries) | RRF 0.8 | |
| Recent and important | RRF 0.3 | |

Then:

- A text match that also involves the relevant entity gets +0.01; one at the mentioned location gets +0.006.
- Importance adds 0.003 × importance; recency adds 0.004 × e^(−age/14 days); unresolved status adds +0.006.
- **Pinned memories are always included.**
- Memories from turns already shown verbatim are excluded, so nothing is sent twice.

Every turn stores a **context report** listing which memories, facts, summaries, threads and NPC dossiers were included. *Context* on any turn shows it. That answers "why did the narrator say that?".

**Why score-based relevance?** The first version fused everything with plain RRF. The benchmark showed that "context" lists (present NPC, location) outvoted the one memory that actually answered the question: Recall@1 was 28–32%. Weighting by the real BM25 score fixed this, raising Recall@1 to 88%. See [DECISIONS.md](DECISIONS.md#d-010).

## Context budget

`buildContext()` assembles sections in priority order. The fixed sections are always included:

1. System prompt: narrator rules + world bible (cached).
2. Player sheet, characters present (full dossiers), other relevant characters (brief), the deceased.
3. Engine resolution of this turn.
4. Quests, open threads, what the player knows.

The remaining budget (`contextBudget`, default 24k tokens for narration, 50% of that for interpretation; at least 1,500 tokens always remain for the variable sections) goes to:

- summaries 22%;
- retrieved memories (what is left after the summaries share);
- the verbatim transcript 60%.

Unused share flows to the next section. Token counts are estimated (chars ÷ 3.8) and the report shows the totals.

## Summaries without "summary drift"

- Every 12 turns, or when the location changes, a **scene summary** is written from the verbatim turns **plus** the structured memory records for those turns.
- Every 6 scenes make a **chapter**; every 5 chapters make an **arc**; arcs roll up into the **campaign** summary.
- Each roll-up is fed the summaries below it **and the original high-importance memory records** for its span (importance ≥ 7 for chapters, ≥ 8 for arcs, ≥ 9 for the campaign). Detail is reintroduced at every level instead of being diluted by summarizing summaries.
- Facts are extracted into memories and facts **before** summarization, at commit time. A summary can be lost or poor and nothing structured is lost.
- Originals are never deleted. Summaries record `source_ids`.

This differs from the brief, which listed *daily* summaries. A daily level would add a fourth hop of re-summarization without improving recall. See [DECISIONS.md](DECISIONS.md#d-005).

## Player control

The Memory panel lets the player:

- search, add, pin, edit, resolve and remove memories, with the edit history kept;
- add, lock and correct facts;
- open, resolve, abandon and reopen threads;
- edit canon;
- switch to a GM view showing secrets and NPC knowledge.

Every change is an *edit turn*, so it is versioned, can be undone, and is timeline-aware.

## Scaling

These numbers are **measured** with `npm run bench:memory` (or `npx tsx scripts/benchmark-memory.ts 1000 10000`) (`scripts/benchmark-memory.ts`) on the development container. 25 "needle" memories are hidden among N filler memories and queried by paraphrased questions. No embeddings were used, because this measures the offline path.

| Memories in a campaign | Roughly corresponds to | Recall@1 | Recall@10 | Median retrieval | Full context build | DB size |
|---|---|---|---|---|---|---|
| 1,000 | ~2,000–5,000 turns | 88% | 92% | 2.5 ms | 6 ms | 0.5 MB |
| 10,000 | ~20,000–50,000 turns | 88% | 88% | 14 ms | 26 ms | 3.1 MB |
| 100,000 | ~200,000+ turns | 88% | 88%* | 121 ms (186 ms slowest) | 236 ms | 81 MB |

\*Measured before the v2 indexes; the indexes changed latency, not ranking.

The measured misses are **paraphrases with no shared words**, such as "afraid" vs "terrified" or "damage" vs "spilled oil". Embeddings are the fix for those, and are why they exist as an option. The 1,000-turn promise test (`tests/pipeline.test.ts`) ranks the promise first.

### What happens at different adventure lengths

| Messages | What the model sees | What changes |
|---|---|---|
| **100** | Nearly everything verbatim | Summaries have just started; retrieval rarely matters |
| **1,000** | ~20–40 recent turns verbatim, about 80 scene summaries (newest shown), relevant memories | Retrieval carries continuity. Cost per turn stays flat (bounded by the 24k-token default budget, with the system prompt cached). |
| **10,000** | Same budget: recent turns, chapter and arc summaries, retrieved memories | Retrieval ~15 ms. Old details survive only if they were extracted as memories or facts. The Memory panel is how players fix gaps. |
| **100,000** | Same budget | Retrieval ~120–240 ms; the DB is tens of MB. Brute-force vector search would be slow at this size (≈100k × dims floats per query). A vector index such as sqlite-vec is on the roadmap. Event replay is bounded by the snapshot every 50 turns. |

**Honest limitations:**

- Recall depends on extraction. If the narrator never recorded something as a memory, a fact or a thread, only the summaries hold it.
- Keyword retrieval misses pure paraphrases unless embeddings are on.
- Token estimates are approximate.
- These numbers come from synthetic data with the demo narrator. Real-model recall has not been measured, because no API key was available while building.
