# Database Schema

There is one SQLite file (default `data/everwake.db`), opened with Node's built-in `node:sqlite`. Settings: WAL mode, `foreign_keys = ON`, `busy_timeout`. Migrations live in `src/db/db.ts` and run in order inside transactions. The current version is in `meta.schema_version`.

## Tables (schema v2)

| Table | Purpose | Key columns |
|---|---|---|
| `meta` | Schema version and app metadata | `key`, `value` |
| `campaigns` | One row per adventure | `id`, `title`, `scenario_id`, `character_name`, `head_turn_id`, `head_state` (cached JSON of the head), `ai_settings` (per-campaign overrides), timestamps |
| `turns` | The turn **tree** | `parent_id`, `depth`, `on_path` (1 = on the current timeline), `kind` (opening / play / system / ooc / edit), `mode`, `input`, `narration`, `suggestions`, `notifications`, `notes` (engine rolls), `context` (report of what influenced the response), `warnings`, `seed`, `client_id` (unique per campaign; idempotency), `minute`, `location_id`, `usage`, `edited` |
| `events` | Event log; the source of truth for state | `turn_id`, `seq`, `type`, `payload` (JSON) |
| `snapshots` | Full state every 50 turns, for fast replay | `turn_id`, `state` |
| `memories` | Episodic memory records (layer 4/6) | `key` (stable id, e.g. `m_…`; edits create a new row with the same key on a new turn, keeping history), `kind`, `minute`, `day`, `location_id`, `participants` (JSON ids), `text`, `importance` 1–10, `status` (none / unresolved / resolved), `tags`, `visibility` (who witnessed it), `pinned`, `deleted`, `source` (ai / engine / player), `source_turn` |
| `memories_fts` | FTS5 index over `text` and `tags` (porter stemming); kept in sync by triggers | |
| `summaries` | Scene / chapter / arc / campaign summaries | `level`, `from_depth`…`to_depth`, `from_minute`…`to_minute`, `title`, `text`, `source_ids` (memory keys that fed it) |
| `embeddings` | Optional vectors per memory row | `memory_rowid`, `model`, `dims`, `vector` (Float32 blob) |
| `usage` | One row per AI call | `task`, `provider`, `model`, tokens, cache read/write, `cost`, `latency_ms`, `ok` |
| `app_settings` | Global AI settings (not keys) | `key`, `value` |

### Indexes

- **v1:** `turns(campaign_id, on_path, depth)`, `turns(parent_id)`, unique `turns(campaign_id, client_id)`, `events(turn_id, seq)`, `memories(campaign_id, key)`, `memories(turn_id)`, `memories(campaign_id, importance)`, `summaries(campaign_id, level, to_depth)`, `usage(campaign_id)`.
- **v2:** `memories(campaign_id, location_id, importance, minute)`, `memories(campaign_id, status, importance, minute)`, `memories(campaign_id, minute)`, then `ANALYZE`. This cut the median retrieval time at 100k memories from 197 ms to 121 ms.

## What lives where

| Kind of data | Stored in |
|---|---|
| Player stats, inventory, quests, NPCs, relationships, facts and knowledge, factions, locations, clock, threads, canon | Game state, produced by `events` and cached in `campaigns.head_state` and `snapshots` |
| Story text | `turns` |
| Episodic memories | `memories` + `memories_fts` (+ `embeddings`) |
| Summaries | `summaries` |

Memories and summaries belong to a turn. Whether they are visible depends on that turn being on the current path, which is how branching isolates them.

## Adding a migration

Append `{ version: N + 1, sql }` to `MIGRATIONS` in `src/db/db.ts`. Never edit an existing migration. If a game-state shape changes, add an upgrade step in the reducer's state loader so old snapshots and exports still load. Exports carry `format: "everwake-campaign"` and a format `version`; import rejects files from a newer format version rather than guessing.

## Backups

- **Automatic:** on server start, one copy per day is written with `VACUUM INTO` to `data/backups/`, keeping 10. Set `EVERWAKE_BACKUPS=off` to disable.
- **Manual:** *Settings → Backup now*.
- **Per-campaign:** *Export* writes a portable JSON file containing every turn, event, memory and summary, all branches included.
