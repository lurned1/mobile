/**
 * Spoiler-safe projection of the game state for the client. The full state
 * (with secrets, hidden quests, other characters' knowledge) is only sent when
 * the player explicitly opens the game-master view.
 */
import { dayOf, formatDate, formatStamp, formatTime, npcLocation, seasonOf, timeOfDayLabel, weatherFor } from "../engine/clock";
import { derivedStats, xpToNext } from "../engine/formulas";
import { getRelationship, knows } from "../engine/ops";
import type { GameState } from "../engine/types";

const PLAYER_THREAD_TYPES = new Set(["promise", "meeting", "favor", "debt", "objective", "mystery", "consequence"]);

export function projectState(s: GameState, gm = false) {
  const pc = s.player;
  const d = derivedStats(s);
  const knownNpcs = Object.values(s.npcs).filter((n) => gm || n.metPlayer || s.scene.presentNpcIds.includes(n.id));
  return {
    gm,
    campaignId: s.campaignId,
    scenario: { id: s.scenario.id, title: s.scenario.title, genre: s.scenario.genre, premise: s.scenario.premise, canon: s.scenario.canon, customRules: s.scenario.customRules, narratorInstructions: gm ? s.scenario.narratorInstructions : "" },
    clock: {
      minute: s.minute,
      day: dayOf(s.minute, s.calendar),
      stamp: formatStamp(s.minute, s.calendar),
      date: formatDate(s.minute, s.calendar),
      time: formatTime(s.minute, s.calendar),
      timeOfDay: timeOfDayLabel(s.minute, s.calendar),
      season: seasonOf(s.minute, s.calendar),
      weather: weatherFor(s),
    },
    turn: s.turn,
    progression: { mode: s.progression.mode, systemName: s.progression.systemName, attributes: s.progression.attributes, currencies: s.progression.currencies, maxLevel: s.progression.maxLevel },
    settings: s.settings,
    player: {
      ...pc,
      skills: Object.values(pc.skills).filter((o) => gm || o.revealed).map((o) => ({ ...o, def: s.skills[o.skillId] })),
      inventory: pc.inventory.map((i) => ({ ...i, def: s.items[i.itemId] })),
      xpToNext: xpToNext(pc.level, s.progression),
      derived: d,
    },
    location: { ...s.locations[pc.locationId], connections: (s.locations[pc.locationId]?.connections ?? []).map((c) => ({ ...c, name: s.locations[c.to]?.name })) },
    locations: Object.values(s.locations).filter((l) => gm || l.discovered),
    factions: Object.values(s.factions).map((f) => ({ ...f, memberIds: gm ? f.memberIds : [] })),
    present: s.scene.presentNpcIds,
    npcs: knownNpcs.map((n) => {
      const rel = getRelationship(s, n.id, "player");
      const where = npcLocation(s, n);
      return {
        id: n.id,
        name: n.name,
        status: n.status,
        importance: n.importance,
        age: n.age,
        gender: n.gender,
        species: n.species,
        appearance: n.appearance,
        occupation: n.occupation,
        personality: gm ? n.personality : { traits: n.personality.traits, speech: "", values: [], flaws: [] },
        background: gm ? n.background : "",
        goals: gm ? n.goals : [],
        lastSeenMinute: n.lastSeenMinute,
        lastSeenStamp: n.lastSeenMinute !== null ? formatStamp(n.lastSeenMinute, s.calendar) : null,
        present: s.scene.presentNpcIds.includes(n.id),
        whereabouts: gm ? s.locations[where.locationId]?.name : undefined,
        relationship: { dims: rel.dims, label: rel.label, history: rel.history.slice(-20) },
        relationsWithOthers: gm
          ? Object.values(s.relationships)
              .filter((r) => r.from === n.id && r.to !== "player")
              .map((r) => ({ to: r.to, toName: s.npcs[r.to]?.name, label: r.label, dims: r.dims }))
          : [],
        knowledge: gm ? Object.values(s.facts).filter((f) => f.knownBy[n.id]).map((f) => ({ id: f.id, text: f.text, believes: f.knownBy[n.id].believes, truth: f.truth })) : [],
      };
    }),
    quests: Object.values(s.quests)
      .filter((q) => gm || q.category !== "hidden" || q.status !== "offered")
      .map((q) => ({
        ...q,
        objectives: q.objectives.filter((o) => gm || !o.hidden),
        giverName: q.giverId ? s.npcs[q.giverId]?.name : undefined,
        deadlineStamp: q.deadlineMinute !== undefined ? formatStamp(q.deadlineMinute, s.calendar) : undefined,
        minutesLeft: q.deadlineMinute !== undefined ? q.deadlineMinute - s.minute : undefined,
        rewards: { ...q.rewards, itemNames: q.rewards.items.map((i) => s.items[i.itemId]?.name ?? i.itemId) },
      })),
    facts: Object.values(s.facts).filter((f) => gm || knows(s, "player", f)),
    threads: Object.values(s.threads).filter((t) => gm || PLAYER_THREAD_TYPES.has(t.type)),
    world: { priceIndex: s.world.priceIndex, scheduled: gm ? s.world.scheduled : s.world.scheduled.filter((e) => e.fired && e.public) },
  };
}

export type ProjectedState = ReturnType<typeof projectState>;
