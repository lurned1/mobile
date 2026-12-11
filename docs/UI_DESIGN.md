# UI Design

## Principles

1. **The story is the screen.** Narrative text sits in a centered column (760 px, or 1040 px with *wide column*) at the size the player chooses. Everything else is secondary.
2. **Information without leaving the scene.**
   - The header always shows location, date and time, weather, HP and MP, and the tracked quest.
   - Panels open beside the story on desktop and as drawers on mobile. They never replace the story.
3. **System windows are an original design.** They are terse bordered panels with corner brackets, a monospace kind label (`[QUEST UPDATED]`) and a single accent color per kind:
   - violet for level, skill and titles;
   - blue for quests and items;
   - amber for warnings and emergencies;
   - teal for relationships.

   (The exact colors are in `src/web/styles.css`; failures, warnings and conditions use the red "bad" color.) They are inspired by the genre convention, not copied.
4. **Every control works.** There are no placeholder buttons. Controls that can't apply are disabled with a reason; for example, *Redo* is disabled with nothing to redo.
5. **Quiet visuals.** Near-black charcoal (`#0a0b0e` / `#14161c`) with a violet-blue accent (`#8d9bff`); no decorative gradients; subtle motion that respects `prefers-reduced-motion`. A light theme is available.

## Layout

```
Desktop ≥1024px
┌ header: ◂ Campaign · Location · Day 3, 07:35 · ☂ · [GM][DEMO] · tracked quest · HP ▮▮▮ MP ▮▮ · icon rail ┐
│                                                  │                                                     │
│   story feed (scrolls)                           │   side panel (400px): Status / Quests / Inventory / │
│   ─ player line  [Do] ...                        │   Skills / Relationships / World / Journal /         │
│   ─ narration                                    │   Memory / Settings                                  │
│   ─ ┌[QUEST UPDATED]┐                            │                                                     │
│   ─ suggestions                                  │                                                     │
│   composer: [mode ▾] [ text …           ] ▶      │                                                     │
│             Continue · Undo · Redo               │                                                     │
└──────────────────────────────────────────────────┴─────────────────────────────────────────────────────┘

Mobile
┌ header (compact) ┐
│ story feed       │
│ composer         │
├ bottom nav: Story · Status · Quests · Bag · More ┤   panels open as full-height drawers
```

## Story feed

- **Player lines** show a mode chip (Do, Say, Think…) in a muted style.
- **Narration:** quoted dialogue is highlighted.
- **System windows** below the narration are filtered by *Notifications: all / important / minimal*.
- **Per-turn toolbar:**
  - ‹ 2/3 › sibling versions;
  - *Context*: shows what influenced the turn;
  - *Edit* (text only);
  - *Regenerate*;
  - *Rewind here*.
- **Warnings** from the validator appear as small amber lines. **Rolls** (engine checks) can be expanded.
- **Errors** show a banner: "Nothing was saved", with *Retry*, which resends the same request id.

## Composer

- A mode selector with Auto, Do, Say, Think, Observe, Story, OOC and System.
- Enter sends; Shift+Enter adds a new line; the field auto-grows.
- Continue, Undo and Redo sit beside it.
- 3–5 suggested actions appear below the latest turn when enabled. Tapping one sends it as an Auto action. Writing your own action is always possible.

## Panels

| Panel | Contents |
|---|---|
| Status | Level and EXP bar, HP / MP / stamina, attributes with **+** when points are unspent, derived stats, conditions, titles |
| Quests | Active / Offered / Completed / Failed tabs; objectives with checkboxes and counters; Accept, Decline, Track, Abandon; daily log |
| Inventory | Equipment slots, bag and storage lists with rarity colors, inspect, equip, use, store |
| Skills | Grouped by type, level and proficiency bars, cooldowns, costs, evolution hints |
| Relationships | Known characters, nine dimension bars, labelled change history with reasons; GM: secrets, goals, NPC↔NPC links, status |
| World | Here (description, people present, exits), Places, Factions, Lore |
| Journal | Open threads, summaries by level, token usage and cost |
| Memory | Memories (search, add, pin, edit, resolve, remove), Facts, Threads, Canon; GM toggle |
| Settings | Display (theme, font size, width, notifications), Narrative (length, perspective, tone, style, difficulty, suggestions), AI (provider, models, budget, critic), keys, campaign tools |

Keyboard: Alt+C Status, Alt+Q Quests, Alt+I Inventory, Alt+K Skills, Alt+R Relationships, Alt+W World, Alt+J Journal, Alt+M Memory, Alt+, Settings; Esc closes the panel.

## Accessibility

- Body text colors were chosen for high contrast in both themes. They have not been formally audited.
- Focus rings on all controls.
- Labels on icon buttons.
- `aria-live="polite"` on the story feed.
- Reduced-motion support.
- Story font size ranges from 14 to 24 px.

## Verified

Checked with Playwright at 1400×900 and on an emulated iPhone 13: zero console errors, no horizontal overflow, and every panel opens. Screenshots were reviewed during development.
