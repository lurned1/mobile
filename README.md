# Everwake

**An AI-narrated text RPG whose game engine never forgets.**

Everwake is a text role-playing game you run on your own computer. An AI model is the narrator and plays every character. A deterministic game engine owns everything that has to stay true:

- stats, health and inventory
- money, skills and quests
- time, travel and who is alive
- who knows which secrets

Before a turn is saved, the engine resolves its mechanics and then validates the narration. Every event is stored in a database. The story can therefore keep its integrity over thousands of turns, through branching timelines, and across months away from the game.

The easiest way to play is the [claude.ai version](#play-on-claudeai-no-api-key), which needs no key. A scripted **demo narrator** is included, so you can install and play without an API key. For real storytelling, connect Anthropic Claude, OpenAI, Google Gemini, OpenRouter, or a local model such as Ollama, LM Studio or llama.cpp.

## Play on claude.ai (no API key)

Everwake also runs as a private claude.ai artifact: **https://claude.ai/artifact/Md12vYBfJ1WpKDAVSTam33**

- Claude narrates using your claude.ai plan, so you need no API key and get no separate bill. Usage counts against your plan's limits.
- The first time Claude is asked, claude.ai asks you to allow it.
- Your campaigns save automatically to the artifact's private storage on your account (the badge in the header shows *Saved*). They come back on any device where you're signed in.
- Play in one tab at a time. A second tab is refused rather than overwriting your save.
- **Export** (per campaign) and **Download full backup** (Settings) save files to your device.
- Settings → AI lets you pick the narrator's speed: Fast, Balanced or Best.

To rebuild it: `npm run build:artifact` writes `dist/artifact/`, which is published as the artifact's files.

## Quick start (local)

Requirements: **Node.js 22.5 or newer**. Nothing else: the database is SQLite, built into Node.

```bash
git clone <this repository> everwake && cd everwake
npm install
npm run build        # build the web interface
npm start            # → http://127.0.0.1:8787
```

Open http://127.0.0.1:8787 and choose **New adventure** → *The Northern Academy* (the included demo scenario). Then create a character and play.

For development, `npm run dev` starts the API server with auto-reload and the Vite UI at http://localhost:5173.

### Connecting an AI model

**Using Claude (recommended):** create an API key in the Claude Console, then either paste it under **AI setup** on the home screen or put `ANTHROPIC_API_KEY=…` in `.env`. Once a key is set and no other provider has been chosen, Everwake uses Claude automatically: Claude Opus 5.5 narrates, and Claude Haiku 5.5 handles cheap background work such as summaries. Existing campaigns switch over too.

Other providers: open **AI setup** on the home screen, choose a provider and paste a key. Keys are stored only on your machine, in `data/secrets.json` (file mode 0600). They are never sent back to the browser. You can also put keys in a `.env` file instead; see [`.env.example`](.env.example).

| Provider | Default narrator / utility models | Notes |
|---|---|---|
| Anthropic | `claude-opus-5-5` / `claude-haiku-5-5` | Structured outputs, prompt caching, server-side refusal fallback |
| OpenAI | `gpt-5` / `gpt-5-mini` | Structured outputs; embeddings available |
| OpenRouter | `anthropic/claude-opus-5-5` / `anthropic/claude-haiku-5-5` | Any OpenRouter model id works |
| Gemini | `gemini-2.5-pro` / `gemini-2.5-flash` | OpenAI-compatible endpoint; embeddings available |
| Local | `llama3.1:8b` | Any OpenAI-compatible server (`LOCAL_LLM_BASE_URL`, e.g. `http://localhost:11434/v1`) |

Every model name can be changed per campaign under **Settings → AI**.

### Playing from a phone

Everwake is a responsive web app. To play from a phone on the same Wi-Fi, start the server with `EVERWAKE_HOST=0.0.0.0 npm start` and open `http://<your-computer's-LAN-IP>:8787`.

Anyone on that network can then reach the server, and there is no login. Only do this on a network you trust. See [ROADMAP.md](ROADMAP.md) for the planned installable version.

## Your data

- **Everything lives in `data/everwake.db`**, a single SQLite file. Every turn is saved automatically when it commits.
- The server writes a **daily backup** to `data/backups/` and keeps the last 10. You can also back up on demand from **Settings → Back up all data**.
- **Export** any adventure as a JSON save file, from its Settings panel or the download icon on the home screen. **Import** it on any Everwake install.
- **Migrations** upgrade the database automatically when you update. The current schema version is stored in the `meta` table.

To move to a new computer, copy `data/everwake.db`, or export and import your adventures.

## How it works (one paragraph)

Each turn goes through a fixed pipeline. The engine never trusts the narrator with numbers or facts.

1. A small, cheap model **interprets** what the player is attempting.
2. The **engine resolves** the mechanics with seeded dice: checks, skill costs, travel time, the clock, and the world moving on.
3. Memory **retrieval** assembles a context within a token budget.
4. The narrator **writes** the scene and **proposes** changes, such as items, relationship shifts, quests and memories.
5. The engine **validates** every proposal.
6. A continuity **checker** rejects drafts that break agency, knowledge or continuity rules, and the narrator retries up to 3 times.
7. Everything is **committed** in one transaction as an append-only event log.

Undo, regenerate and rewind move a pointer in a tree of turns, so abandoned timelines never contaminate the active one. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/MEMORY_SYSTEM.md](docs/MEMORY_SYSTEM.md).

## Commands

`npm run build:artifact` builds the claude.ai version into `dist/artifact/`.

| Command | What it does |
|---|---|
| `npm start` | Serve the built app (API + UI) |
| `npm run dev` | Development: API with auto-reload and the Vite UI |
| `npm run build` | Build the web UI into `dist/web` |
| `npm test` | Run the test suite (engine tests and end-to-end reliability tests) |
| `npm run typecheck` | TypeScript check |
| `npm run tables` | Print the level 1–100 progression table |
| `npx tsx scripts/benchmark-memory.ts 1000 10000 100000` | Memory retrieval benchmark |

## Documentation

| Document | Contents |
|---|---|
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | What works, what is partial, completion checklist |
| [ROADMAP.md](ROADMAP.md) | Next steps |
| [CHANGELOG.md](CHANGELOG.md) | Version history |
| [docs/RESEARCH.md](docs/RESEARCH.md) | Platform and technique research, with sources and limitations |
| [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md) | Gameplay, mechanics, formulas, progression tables |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, turn pipeline, data flow |
| [docs/MEMORY_SYSTEM.md](docs/MEMORY_SYSTEM.md) | The memory layers, retrieval, scaling to 100,000 messages |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Tables, event log, snapshots, migrations |
| [docs/AI_INSTRUCTIONS.md](docs/AI_INSTRUCTIONS.md) | Prompt structure, structured outputs, validation rules |
| [docs/UI_DESIGN.md](docs/UI_DESIGN.md) | Visual language, screens, responsive behavior |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture decisions and where they differ from the brief |
| [docs/TESTING.md](docs/TESTING.md) | Test plan, measured results, known gaps |

## Writing your own scenario

Use **New adventure → Create your own scenario**. Describe a world, optionally answer the guided questions, and the AI drafts a complete scenario for you to review and edit. You can also copy [`scenarios/northern-academy.json`](scenarios/northern-academy.json), edit it, and place it in `scenarios/` or `data/scenarios/`.

A scenario defines:

- **The world:** canon and custom rules, the calendar and climate, and locations with travel times.
- **People:** factions, and characters with schedules, goals, secrets and relationships.
- **Mechanics:** items, skills, the attributes and currency, and the leveling system (or none).
- **The story setup:** facts and who knows them, open threads, starting quests, scheduled events, and the opening scene.

## License and content

The demo scenario, its characters and the whole interface are original to this project. The game takes inspiration from genre conventions (status windows, daily quests, evolving skills) but recreates no existing work.
