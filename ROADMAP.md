# Roadmap

Priorities follow the brief:

1. memory and consistency;
2. freedom and consequences;
3. reliable mechanics;
4. storytelling;
5. world depth;
6. progression;
7. UI;
8. cost.

## Next (v0.2)

- [ ] **Claude playtest**: 200+ turns with Claude. Record contradiction rate, latency and cost per turn in TESTING.md, then tune prompts and validator thresholds.
- [ ] **Memory evaluation with a real model**: a recall eval like the benchmark, but with memories extracted by the model.
- [ ] **Vector index** (sqlite-vec or an HNSW sidecar) when a campaign has more than ~20k embedded memories.
- [ ] **Local embeddings** (e.g. a small ONNX model running in the server) so semantic recall works with Claude, which has no embeddings endpoint. This is the main remaining memory gain: it fixes the paraphrase misses.
- [ ] **Named save slots** list (on top of branches and exports).

## Later

- [ ] Streaming narration, with validation on completion.
- [ ] A contradiction checker against locked canon that uses the utility model (beyond the keyword checks).
- [ ] Faction AI: factions pursue goals on the daily tick, with territory and reputation effects.
- [ ] Crafting recipes (materials exist; recipes do not).
- [ ] Achievements as a first-class system (titles exist).
- [ ] Combat encounter mode with initiative for players who want tactical fights.
- [ ] Scenario sharing (import and export scenario packs).
- [ ] Localization; validator heuristics for non-English play.

## Not planned

These are out of scope for personal use:

- Native or installable mobile apps; the web UI is the target.
- Hosting, accounts and multi-user support.

## Done (v0.1)

See [CHANGELOG.md](CHANGELOG.md).
