# Phase 1 Research: AI narrative / RPG platforms and the "System" genre

Researched 2026-12-11.

**How this was gathered:** All findings come from web search result summaries and snippets. Direct page fetches (WebFetch) were **blocked by this session's network policy**: help.aidungeon.com and solo-leveling.fandom.com both failed DNS resolution in the sandbox. Claims are therefore one step removed from the primary page. Each claim cites the URL the search attributed it to. Where sources disagreed, both versions are given. **[Inferred]** marks my own design reading, not something a source said.

---

## 0. Identification status

| Product | Status | Evidence |
|---|---|---|
| **OOC** | **Identified with high confidence:** *OOC: The Playable Anime* by Wrtn (Korea), Android package `com.newai.ooc`, support@ooc.ai | Google Play listing [1]; app trackers and reviews [2][3][4]. The name is roleplay slang for "out of character" [3]. |
| Not it | *Bala Chat* only uses "Never OOC" in its marketing [1b]. Character.AI, Persona Chat, RolePlai and others turned up only as generic AI character apps [5]. | |
| **Manhua Life** | **Identified with high confidence:** *Manhua Life - Life Simulator*, iOS id6760627521, Android `com.ManhuaLifeLifeSimulator.ManhuaLifeLifeSimulator` | App Store [20], Google Play [21], fan wiki [22]. The developer credit differs: StariStudios on the wiki versus "Jarett Billy" on the store and tracker listings [21][22][23]. It is a solo-dev project [24]. |
| Not it | Manhua *reader* apps such as Read Manhua Online, WebComics and Bilibili Manhua. These are comic readers, not games. | |

**Caveat:** I assumed the user means these two apps because they are the only exact name matches with a game or roleplay angle. If the user meant something else, such as the OOC convention in general, this section needs to be redone.

---

## 1. OOC: The Playable Anime (Wrtn)

**What it is**
- An AI interactive anime-story app. You pick a story or character and write what your protagonist says or does, and the model generates the next scene. The AI also makes the art and scenes [3][6].
- It has two modes [3][6]:
  - **Story mode:** structured titles with a premise and a cast, played scene by scene. Uses credits.
  - **Character mode:** freeform chat with one character. Free and unlimited, but only on the Basic model.
- Continuity tools:
  - "Memories" are split into player-editable long-term entries and AI-managed temporary memories, relationships and goals [6].
  - Also User Notes, output editing, and a `/Recap` command [2][4].
  - One review says the auto-filled Memories panel **cannot be edited** [7]. That conflicts with [6]; the feature may have changed between versions.
- Reception: about 4.2 stars from about 37.5k ratings on Google Play, according to a third-party review site [3]. The Google Play rating is Teen [1].

**Complaints: memory and monetisation**
- **Memory:**
  - A user with 1,300+ messages in one story says `/Recap` does not stop it forgetting key details. They had to re-enter character info by hand and "wasted thousands of credits doing so" (Google Play review, quoted in [2]).
  - Another user: "if you give it clear instructions, it's probably going to forget later down the road and you WILL spend credits fixing it" [2].
  - A hands-on test found memory "good for about 15 to 20 turns". After that it "doesn't say 'I don't know.' It makes something up and sounds sure about it" [7].
- **Credits:**
  - In an analysis of 61 negative reviews, 36% cite an expensive credit system, 18% limited free credits, 15% aggressive monetisation, 23% memory problems and 12% bugs [4]. The sample is small and the method is unclear.
  - One guide puts the premium story model at about 90 credits per message [2].
- **The key lesson:** when memory fails *and* each fix costs the player money, users read the memory failure as a cash grab. Paying to retry or correct the AI's mistakes is a big source of resentment.

**Adopt / avoid**
- Adopt:
  - Split pinned memory (player-editable) from auto memory (AI-managed).
  - Keep relationship and goal records as **structured state**, not prose [6].
- Avoid:
  - Memory panels the player can't edit.
  - A recap command that only makes text. **[Inferred]** A recap should come from engine state.
  - Charging for regenerations caused by AI continuity errors.
  - Confident hallucination. Instead, the engine should be the source of truth and the narrator should not invent facts that aren't in state. **[Inferred]**

---

## 2. AI Dungeon (Latitude)

**Context components** (official help center, via search snippets) [8][9][10][11]

| Component | Role |
|---|---|
| **AI Instructions** | Sets the AI's overall behaviour. Officially the most effective place to steer it away from unwanted words and topics [12]. |
| **Plot Essentials** | "Short-term memory", always in context. The docs advise keeping it concise [9][10]. |
| **Story Cards** (formerly World Info) | "Long-term memory", keyword-triggered. A card enters context only when one of its triggers appears in input or output, then stays active "for a variable period depending on your context size" [13][9]. |
| **Story Summary** | Auto-summary of the story so far [8]. |
| **Memory Bank** | Stored memories, retrieved by relevance to the latest action. A new memory is created **every 6 actions** [8][11]. |
| **Author's Note** | Inserted near the end of the context. Guidance: about 3–4 sentences [10]. An older page says a 300-character limit [10b]. |
| **Front Memory, last action** | Required and never truncated [14]. |

**How context is assembled** [8][14]
- **Required:** Instructions, Plot Essentials, Story Summary, Author's Note, Front Memory and the last action.
- **Dynamic:** Story Cards, Memory Bank and history. These are cut first.
- The leftover budget is split roughly **50% history / 25% Story Cards / 25% Memory Bank**.
- Cards are ranked by how recently and how often their triggers appeared.
- What gets cut first is **disputed:**
  - An older Voyage-era page says Story Cards go first, then history. Among required items, Story Summary is cut first [14].
  - A 2026 third-party guide says AI Instructions are cut before Plot Essentials, and Plot Essentials before Author's Note [15].
  - The in-app **Context Viewer** is the tie-breaker [8].
- Official advice is to compress rules into short style or theme labels to save tokens [11b].

**Actions and controls** [12][16]
- **Do** and **Say** are in-character actions.
- **Story** is direct narration. You can force events, change point of view, or have the AI finish a sentence.
- **See** generates an image.
- **Continue** generates more story without a player turn.
- **Retry** replaces the last output and keeps a "retry stack" of alternatives.
- **Erase** removes the last action and can itself be undone.
- **Undo** steps back as far as the start. **Restore** brings back undone or retried outputs.
- **Scenarios** are starting templates on the Discover or Home pages. Only "Simple Start" and "Character Creator" scenarios can carry scripts [12].

**Complaints and struggles**
- **Cards trigger but aren't sent:** cards can trigger and still not reach the prompt because other content filled the budget first. This is a Reddit report, not official [17].
- **Bad trigger keywords:** triggers that are too broad flood the context. Officially the docs suggest a leading space in keys to avoid matching inside other words [13].
- A thread titled "Dungeon AI's memory system is bad" exists on r/AIDungeon (Feb 2025) [17b]. I could not read its contents.
- An App Store reviewer says that after they deleted memory entries to free space, memory "fills itself back up with new random details after the very next prompt" [18].
- Community tooling such as the **Auto-Cards** script auto-creates and updates cards for named entities. Its own guide still says to hand-write cards for anything the plot depends on [19].

**Adopt / avoid**
- Adopt:
  - Layered memory (always-on core, keyword-triggered entries, retrieved episodic memories, rolling summary).
  - A visible **context viewer**.
  - Retry stack with undo and restore.
  - Separate input verbs such as Do, Say and Story.
- Avoid:
  - Silent truncation.
  - Opaque priority rules that even the docs disagree on.
  - Prose-only state.
- **[Inferred]** Our engine should hold facts that matter (HP, inventory, quest flags, NPC alive or dead) in code and inject them as an always-on structured block. Undo and retry must roll back *engine state*, not just text.

---

## 3. Manhua Life - Life Simulator

**What it is**
- A text-based fantasy **life sim**, played year by year from birth to death [22][21].
- You pick a world: cultivation, magic, medieval kingdoms, or Murim cultivation [21][24].
- It tracks stats such as current Qi, overall Reputation and cultivation realm [24].
- Events can change your path. The game is "inspired by manhua and manhwa" [21][23].
- Patch notes describe [24]:
  - Reworked Murim progression, with "Insight Exhaustion", "Method Attunement" and breakthrough readiness.
  - "Immortal tiers" bringing it to 15 total tiers.
  - Cultivation concealment.
- **There is no evidence it uses an LLM.** It looks like a hand-written event and stat sim in the BitLife style. **[Inferred]** from the listing descriptions.

**Reception**
- About 4.7 on the App Store (214 ratings) and 3.88 on Android per AppBrain [20][23].
- Praise: "makes you feel like you're actually inside of one" [24].
- Complaints:
  - Too few worlds and species [24].
  - Bugs, for example the age+ button stops working after a breakthrough [24].
  - Some reviewers call it "boring" or "frustrating" [23].
  - Some features are still in beta [22].

**Adopt / avoid**
- Adopt:
  - Tiered realm progression with gated breakthroughs that need readiness checks.
  - Time-skip turns ("advance a year") as a pacing tool.
- Avoid:
  - Repetitive events. **[Inferred]** That is the likely cause of the "boring" complaints.
  - Hard-locking the player out of progress after a state change.
- **[Inferred]** The opportunity: Manhua Life shows there is demand for this progression fantasy. An LLM narrator on top of a deterministic realm and stat engine could add the variety it lacks.

---

## 4. Solo Leveling's "System": mechanics only (we will not copy names, characters or art)

Sources are fan wikis and entertainment sites. Details vary between the novel, manhwa, anime and the *Arise* game.

**Status window and stats**
- A "status window" shows level, HP/MP and five stats. English translations name them Strength, Agility, Stamina/Vitality, Intelligence and Sense/Perception [25].
- Stamina/Vitality drives max HP, and Intelligence drives max MP [25].
- **Stat points:**
  - The fan wiki says each level-up raises all stats by 1, plus **3 free points** for each completed daily quest [26].
  - Another fan site says level-ups also grant free allocation points [27].
  - The two conflict.
- In the *Arise* game, a guide ranks allocation priority as STR > AGI > PER > INT > VIT [28]. That is a game-balance ranking, not canon.

**Quest types**
- **Daily quest:**
  - Fixed physical training (100 push-ups, 100 sit-ups, 100 squats, 10 km run) within 24 hours [29].
  - Reward: full status recovery, +3 stat points and a loot box [27][29].
  - Overachieving is counted up to double, and earns a bonus reward [30].
- **Penalty quest:** failing the daily sends the player to a "Penalty Zone" to survive monsters. Sources say 3 hours [31] or 4 hours [27].
- **Emergency quest:** a sudden, high-stakes objective with a severe penalty. In the anime, the penalty for failing is that the heart stops [30].
- **Hidden quests and hidden rewards:** found by exceeding expectations. Example: a bonus box containing a key to a high-rank instance [30].
- **Job change:** a special quest category [25].
- **Instant dungeons:** System-generated private instances, opened with keys. Used as quests or as training grounds [30].

**Skills, titles, store, inventory**
- **Skills:** active (dash, which upgrades over time, and fear/paralysis AoE with a stat debuff) and passive. Skills level up and evolve into stronger versions [32].
- **Titles:** earned by feats and equippable for conditional bonuses. Example: +40% stats against a monster type after slaying many of them [32].
- I found no reliable source on the **inventory** or **store** details. Not verified.

**Why it works** **[Inferred]**
- The System is a *diegetic UI*: game rules are shown as in-world notifications.
- That turns stat growth into narrative beats: "[Quest complete]", "[Level up]", "[New title acquired]".
- Penalty and emergency quests create urgency.
- Hidden rewards for overachieving reward curiosity.
- For us this maps cleanly onto an engine that emits structured events, with the LLM narrating around system notifications.
- Use original names: our own stat labels, quest flavour and "System" voice.

---

## 5. Brief notes on the other references

### NovelAI
- **Lorebook:** entries use case-insensitive keys. `&` means all listed terms must appear [33].
- **Insertion order:** entries are sorted by Insertion Order, and higher values reserve tokens first [33].
- **Cascading activation:** lets entries trigger from non-story context [33].
- **Context Viewer:** shows context build stages, and where Memory, Author's Note, lore and biases landed [34].
- Lesson: a deterministic and inspectable context build is strongly preferred by power users. **[Inferred]**

### Character.AI
- Users complain that bots forget names and facts within a few messages because the context window overflows [35][36].
- **Pinned memories:**
  - Capped at about 15 (free) or 30 (c.ai+), per one source; another says 15 [37].
  - Reported as ignored or surfacing at odd moments [37].
- The 400-character "Chat Memories" box was called too short and did not carry into new chats [37].
- A blog reports a May 2026 replacement: three layers, *Story Memory* (user-written), auto *Facts* and a *Memory Usage* meter [38]. Not confirmed officially.
- Lesson: show the player how much memory is used, and auto-extract facts as editable items.

### SillyTavern
- **World Info / lorebooks:**
  - Keyword-activated entries.
  - **Scan depth** sets how many recent messages are scanned; a guide gives the default as 2 [39].
  - "Constant" entries are always on.
  - **Recursive activation**: entries activate other entries, with a max-steps cap and "prevent further recursion" [39][40].
  - Insertion at a set **depth**, where depth 0 is the bottom of the prompt [39].
- **Author's Note:** has a depth setting too. The official page exists [41], but I could not retrieve its details.
- **Chat Vectorization** (Vector Storage extension):
  - Embeds each message for semantic retrieval. Off by default [42][43].
  - The docs explicitly say it "does not guarantee… improved memory" [42].
  - A third party notes that the changing retrieved block breaks prompt caching [43].
- **Summarize extension:** auto-generates rolling summaries of chat events [44].
- Lesson: keyword plus vector plus summary is the community standard. Keep the dynamic blocks **late** in the prompt so the stable prefix stays cacheable. **[Inferred]**

### AI Roguelite (Steam 1889620)
- Locations, NPCs, enemies, items, crafting recipes and mechanics are AI-generated [45].
- Actions resolve with a **dice roll influenced by stats and skills, plus an AI plausibility check**. A failed roll is reflected in the story [45].
- Reviews: "Very Positive" [45]. I could not get review text.
- The 2D sequel is "Mixed" [46].
- Lesson: an LLM can *classify* an action (plausibility, which stat applies). The dice and the numbers should stay in code.

### Friends & Fables (fables.gg)
- An AI GM ("Franz") with 5e-style character sheets, XP, inventory, HP and location tracking, skill checks, saves and spells [47][48].
- **User complaints** (from their own feedback board):
  - Hallucinations, and "sometimes simply lies about what happened" [49].
  - NPCs appearing in places they hadn't reached yet [49].
  - Using the wrong stat for a Monk's attack [50].
  - Roll problems, so a player started rolling their own dice [50].
  - Re-rolling 3–4 times per message [49].
- The DreamGen review is more positive on memory [51].
- Lesson: **even with tracked sheets, letting the LLM run the rules causes rule errors.** Rules and locations must be engine-authoritative. **[Inferred]** from the complaints.

### Infinite Worlds (infiniteworlds.app)
- A browser AI text adventure by solo dev Friendly Fox Games, launched Feb 2024. 500 starting credits [52].
- It takes the character's skills and background into account [52].
- GPT-4 per-turn instructions [53].
- A "Storyteller Mode" side panel gives live steering instructions [54]. Secondary source.
- Shareable worlds [54].
- I found little mechanical detail or review text.

### D&D 5e: action resolution
- An ability check is d20 + ability modifier (+ proficiency) against a DC [55][56].
- Typical DCs: Very easy 5, Easy 10, Medium 15, Hard 20, Very hard 25, Nearly impossible 30 [56].
- **Advantage and disadvantage:**
  - Roll 2d20 and keep the higher or lower.
  - Multiple sources don't stack. If both apply, they cancel [55][56].
  - Passive checks get ±5 [55].
- The 2024 rules are in a separate SRD [55].
- Lesson: a ready-made, well-understood framework. The LLM proposes the stat and DC tier from a fixed list, and the engine rolls.

---

## 6. Cross-cutting takeaways (memory and continuity first)

1. **Every product's top complaint is forgetting**: OOC [2][7], AI Dungeon [17][18], Character.AI [35][37] and Friends & Fables [49]. Prose memory alone fails over hundreds of turns.
2. **Use layered memory**, as AI Dungeon, NovelAI and SillyTavern all converged on:
   - An always-on core (Plot Essentials or Memory).
   - Keyword-triggered lore (Story Cards, Lorebook, World Info).
   - Retrieved episodic memories (Memory Bank or vectors).
   - A rolling summary.
   - A near-the-end steering note (Author's Note).
3. **Make the engine authoritative** **[Inferred]** from F&F and Roguelite. Stats, HP, inventory, quests, NPC location and alive status, and time should live in code. Inject them as a compact structured block every turn. The LLM narrates; it does not decide outcomes.
4. **Make memory transparent and editable:** a context viewer [8][34], a memory-usage meter [38], and editable auto-memories. Users resent hidden, uneditable memory [7][18].
5. **Never silently drop triggered lore** [17]. Use deterministic budgets and priority, and log what was cut.
6. **Make undo and retry state-aware:** a retry stack plus undo and restore [12], rolling back engine state too.
7. **Don't monetise error correction** [2][4].
8. **Use "System" notifications as the bridge:** engine events become diegetic messages that the narrator wraps in prose (§4). Daily, penalty, emergency and hidden quests, titles and evolving skills are strong, copyable *mechanic patterns*. Use original names.
9. **Use 5e-style d20 + modifier vs DC** with advantage and disadvantage as a familiar, transparent resolution core [55][56].

---

## Sources

[1] https://play.google.com/store/apps/details?id=com.newai.ooc&hl=en_CA, https://play.google.com/store/apps/details?id=com.newai.ooc&hl=en
[1b] https://play.google.com/store/apps/details?id=com.balchat.android&hl=en_US
[2] https://www.isekaizero.ai/blog/ooc-review ; https://www.isekaizero.ai/blog/ooc-the-playable-anime
[3] https://mwm.ai/apps/ooc-the-playable-anime/6761247061 ; https://worldos.cc/blog/ooc-the-playable-anime
[4] https://glotier.com/games/ooc
[5] https://apps.apple.com/app/id6480217280 ; https://apps.apple.com/us/app/pixelchat-character-chat-ai/id6502113245
[6] https://techyorker.com/ooc-playable-anime-how-interactive-stories-credits-and-event-rewards-work/ ; https://androidexperto.com/how-oocs-playable-anime-stories-and-free-event-rewards-work/
[7] https://aicompanionguides.com/blog/ooc-the-playable-anime-review-2026/
[8] https://help.aidungeon.com/faq/what-goes-into-the-context-sent-to-the-ai (search snippet only; the page fetch was blocked)
[9] https://help.aidungeon.com/new-player-guide
[10] https://latitudegames.notion.site/What-is-Author-s-Note-9c65d8d7a3db436aa8428ba1aaa23b69 ; https://latitudegames.notion.site/What-is-Plot-Essentials-73d2b368ceaa4c19abede68421cd9f6a
[10b] https://help.aidungeon.io/faq/what-is-the-authors-note
[11] https://latitudegames.notion.site/39c9c77873304481b0f1ea0491703539
[11b] https://help.aidungeon.com/how-do-i-manage-context
[12] https://help.aidungeon.com/faq/how-to-play ; https://help.aidungeon.com/faq/the-basics
[13] https://help.aidungeon.com/faq/story-cards ; https://help.aidungeon.io/faq/all-about-world-info
[14] https://help.voyage.io/how-do-i-manage-context
[15] https://arcanumrpgs.com/blog/ai-dungeon-ai-instructions/
[16] https://help.aidungeon.com/faq/what-are-adventures
[17] https://libreddit.0x0c.link/r/AIDungeon/comments/1fkdb5p/ai_wont_make_use_of_story_cards
[17b] https://axebps-redlib.hf.space/r/AIDungeon/comments/1ivhg9n/dungeon_ais_memory_system_is_bad/megiow3/?context=3 (title only)
[18] https://apps.apple.com/app/id1491268416
[19] https://www.roborhythms.com/ai-dungeon-auto-cards/
[20] https://apps.apple.com/us/app/manhua-life-life-simulator/id6760627521
[21] https://play.google.com/store/apps/details?id=com.ManhuaLifeLifeSimulator.ManhuaLifeLifeSimulator&hl=en_US ; https://mwm.ai/apps/manhua-life-life-simulator/6760627521
[22] https://manhua-life-life-simulator.fandom.com/wiki/Manhua_Life_-_Life_Simulator_Wiki
[23] https://www.appbrain.com/app/manhua-life-life-simulator/com.ManhuaLifeLifeSimulator.ManhuaLifeLifeSimulator
[24] https://www.lifesimulator.io/app/ios/6760627521 ; https://www.bladerpg.com/en/cultivation-games-mobile/ (patch notes and review quotes as surfaced by search)
[25] https://grokipedia.com/page/Solo_Leveling
[26] https://solo-leveling.fandom.com/wiki/System (search snippet only; the fetch was blocked)
[27] https://www.sung-jin-woo.in/the-system (fan site, flagged as low reliability)
[28] https://game8.co/games/Solo-Leveling-Arise/archives/458275 ; https://www.gamezebo.com/walkthroughs/solo-leveling-arise-stats-guide/
[29] https://davia.ai/stories/3aed1759-e278-4e46-92b8-8c77473eb0ff (fan-made story, non-canonical)
[30] https://beebom.com/solo-leveling-system-explained ; https://fictionhorizon.com/solo-leveling-what-is-the-hell-like-dungeon-jinwoo-entered-is-it-really-an-s-rank-his-hidden-quest-explained/ ; https://solo-leveling.fandom.com/wiki/Instant_Dungeon_Arc
[31] https://anibase.net/en/anime/mRqYl/Solo-Leveling ; https://shapes.inc/sololevelingsimulator/faq
[32] https://screenrant.com/solo-leveling-jinwoo-all-abilities-shadow-monarch-powers-explained/ ; https://www.cbr.com/solo-leveling-anime-manhwa-sung-jinwoo-major-abilities-skills-explained/ ; https://solo-leveling.fandom.com/wiki/Bloodlust
[33] https://docs.novelai.net/en/text/lorebook
[34] https://docs.novelai.net/ja/text/editor-jp/advancedsettings/
[35] https://dev.to/kinthai/why-characterai-forgets-you-and-what-persistent-memory-actually-requires-1b23
[36] https://www.sikayetvar.com/en/characterai-us/characterai-keeps-forgetting-context-how-can-i-improve-memory-q-37399
[37] https://www.roborhythms.com/character-ai-adds-chat-memories/ ; https://www.memorylake.ai/en/blogs/character-ai-forgets-relationship-history
[38] https://www.roborhythms.com/character-ai-adds-chat-memories/ (Story Memory replacement claim; unconfirmed)
[39] https://docs.sillytavern.app/usage/core-concepts/worldinfo/ ; https://rentry.org/world-info-encyclopedia
[40] https://github.com/aikohanasaki/SillyTavern-LorebookOrdering
[41] https://docs.sillytavern.app/usage/core-concepts/authors-note/ (not retrieved)
[42] https://docs.sillytavern.app/extensions/chat-vectorization/
[43] https://www.roborhythms.com/sillytavern-memory/ ; https://deepwiki.com/SillyTavern/SillyTavern/6.3-vector-search-and-embeddings
[44] https://docs.sillytavern.app/extensions/summarize/
[45] https://store.steampowered.com/app/1889620/AI_Roguelite
[46] https://store.steampowered.com/app/2800150
[47] https://www.fables.gg/ ; https://creati.ai/ai-tools/fables-gg
[48] https://www.pcgamer.com/software/ai/generative-ai-is-dividing-rpg-fans-can-ai-really-play-dungeons-and-dragons-and-should-it
[49] https://feedback.fables.gg/p/core-gameplay-is-unreliable-and-full-of-hallucinations ; https://feedback.fables.gg/p/review-of-system-after-30-hours-of-play
[50] https://feedback.fables.gg/p/my-review-of-friends-and-fables ; https://friendsfables.featurebase.app/p/my-overall-experience
[51] https://dreamgen.com/blog/articles/friends-and-fables-review
[52] https://www.gamedeveloper.com/press-release/play-a-unique-adventure-created-just-for-you-ai-text-based-adventure-game-infinite-worlds-launches-globally-today
[53] https://decrypt.co/217340/infinite-worlds-generative-ai-text-adventure-game
[54] https://www.bestaitools.com/tool/infinite-worlds/
[55] https://5thsrd.org/rules/abilities/ability_checks/
[56] https://www.dndbeyond.com/sources/basic-rules/using-ability-scores
