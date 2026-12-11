/** World clock, calendar, weather and NPC schedules. All deterministic. */
import { Rng } from "./rng";
import type { CalendarConfig, GameState, Npc } from "./types";

export function minutesPerDay(c: CalendarConfig) {
  return c.hoursPerDay * 60;
}

export function dayOf(minute: number, c: CalendarConfig): number {
  return Math.floor(minute / minutesPerDay(c)) + 1;
}

export function hourOf(minute: number, c: CalendarConfig): number {
  return Math.floor((minute % minutesPerDay(c)) / 60);
}

export function minuteOfHour(minute: number): number {
  return minute % 60;
}

export function weekdayIndex(minute: number, c: CalendarConfig): number {
  return (dayOf(minute, c) - 1) % Math.max(1, c.weekdayNames.length);
}

export function monthIndex(minute: number, c: CalendarConfig): number {
  return Math.floor((dayOf(minute, c) - 1) / c.daysPerMonth) % c.monthNames.length;
}

export function yearOf(minute: number, c: CalendarConfig): number {
  const daysPerYear = c.daysPerMonth * c.monthNames.length;
  return c.startYear + Math.floor((dayOf(minute, c) - 1) / daysPerYear);
}

export function seasonOf(minute: number, c: CalendarConfig): string {
  return c.seasonByMonth[monthIndex(minute, c)] ?? "";
}

export function timeOfDayLabel(minute: number, c: CalendarConfig): string {
  const h = hourOf(minute, c);
  if (h < 5) return "night";
  if (h < 8) return "early morning";
  if (h < 12) return "morning";
  if (h < 14) return "midday";
  if (h < 18) return "afternoon";
  if (h < 21) return "evening";
  return "night";
}

export function formatTime(minute: number, c: CalendarConfig): string {
  const h = hourOf(minute, c);
  const m = minuteOfHour(minute);
  if (c.hoursPerDay !== 24) return `${h}:${String(m).padStart(2, "0")}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function formatDate(minute: number, c: CalendarConfig): string {
  const dayInMonth = ((dayOf(minute, c) - 1) % c.daysPerMonth) + 1;
  const wd = c.weekdayNames[weekdayIndex(minute, c)];
  const year = `${yearOf(minute, c)}${c.yearLabel ? " " + c.yearLabel : ""}`;
  return `${wd}, ${dayInMonth} ${c.monthNames[monthIndex(minute, c)]}, ${year}`;
}

/** "Day 42 · 7:35 AM" */
export function formatStamp(minute: number, c: CalendarConfig): string {
  return `Day ${dayOf(minute, c)} · ${formatTime(minute, c)}`;
}

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} day${days === 1 ? "" : "s"}`);
  if (hours) parts.push(`${hours} h`);
  if (mins && !days) parts.push(`${mins} min`);
  return parts.join(" ");
}

const WEATHER: Record<string, Record<string, string[]>> = {
  temperate: {
    spring: ["light rain", "overcast", "clear and mild", "showers", "breezy and bright", "misty"],
    summer: ["hot and clear", "humid", "thunderstorms in the afternoon", "clear", "warm haze"],
    autumn: ["cool and grey", "steady rain", "crisp and clear", "windy", "fog in the morning"],
    winter: ["cold and clear", "sleet", "light snow", "heavy snow", "freezing fog", "bitter wind"],
  },
  tropical: { any: ["humid and sunny", "monsoon rain", "brief downpour", "sweltering", "sticky overcast"] },
  arid: { any: ["scorching and clear", "dry wind", "dust haze", "cool clear night air", "sandstorm on the horizon"] },
  cold: { any: ["biting cold", "snowfall", "blizzard", "clear and frozen", "grey and icy"] },
  indoor: { any: ["climate-controlled"] },
};

/** Weather is a pure function of (seed, day): no storage needed and identical on replay. */
export function weatherFor(state: GameState, minute = state.minute): string {
  const c = state.calendar;
  const day = dayOf(minute, c);
  const table = WEATHER[state.world.climate] ?? WEATHER.temperate;
  const season = seasonOf(minute, c).toLowerCase();
  const options = table[season] ?? table.any ?? Object.values(table)[0];
  const rng = new Rng(state.world.seed * 31 + day);
  return rng.pick(options);
}

/** Where an NPC is expected to be at a given time, from their schedule (null if no entry). */
export function scheduledLocation(npc: Npc, minute: number, c: CalendarConfig): { locationId: string; activity: string } | null {
  const h = hourOf(minute, c);
  const wd = weekdayIndex(minute, c);
  for (const e of npc.schedule) {
    if (e.days.length && !e.days.includes(wd)) continue;
    const inRange = e.fromHour <= e.toHour ? h >= e.fromHour && h < e.toHour : h >= e.fromHour || h < e.toHour;
    if (inRange) return { locationId: e.locationId, activity: e.activity };
  }
  return null;
}

/** Effective location of an NPC: explicit location unless their schedule says otherwise. */
export function npcLocation(state: GameState, npc: Npc, minute = state.minute): { locationId: string; activity: string } {
  if (state.scene.presentNpcIds.includes(npc.id)) return { locationId: state.player.locationId, activity: "with you" };
  const sched = scheduledLocation(npc, minute, state.calendar);
  return sched ?? { locationId: npc.locationId, activity: "" };
}
