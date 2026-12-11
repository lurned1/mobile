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

- [ ] **Real-provider playtest**: 200+ turns each with Claude and one other provider. Record contradiction rate, latency and cost per turn in TESTING.md, then tune prompts and validator thresholds.
- [ ] **Memory evaluation with a real model**: a recall eval like the benchmark, but with memories extracted by the model.
- [ ] **Vector index** (sqlite-vec or an HNSW sidecar) when a campaign has more than ~20k embedded memories.
- [ ] **Local embeddings** (e.g. a small ONNX model) so semantic recall works offline and with Anthropic-only setups.
- [ ] **Named save slots** list (on top of branches and exports).
- [ ] **Installable PWA**: manifest, service worker, offline shell. Pending the mobile-target decision in PROJECT_STATUS.md.

## Later

- [ ] Streaming narration, with validation on completion.
- [ ] A contradiction checker against locked canon that uses the utility model (beyond the keyword checks).
- [ ] Faction AI: factions pursue goals on the daily tick, with territory and reputation effects.
- [ ] Crafting recipes (materials exist; recipes do not).
- [ ] Achievements as a first-class system (titles exist).
- [ ] Combat encounter mode with initiative for players who want tactical fights.
- [ ] Scenario sharing (import and export scenario packs).
- [ ] Localization; validator heuristics for non-English play.
- [ ] Optional authentication for LAN or hosted play.
- [ ] Native wrapper (Capacitor) if app-store distribution is wanted.

## Done (v0.1)

See [CHANGELOG.md](CHANGELOG.md).
