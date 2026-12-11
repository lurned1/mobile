/**
 * Prints the default level 1–100 progression table as Markdown (used in GAME_DESIGN.md).
 *   npx tsx scripts/progression-table.ts
 */
import { DEFAULT_PROGRESSION } from "../src/engine/scenario";
import { challengeScale, pointsForLevel, questXp, successChance, totalXpForLevel, xpToNext } from "../src/engine/formulas";

const p = DEFAULT_PROGRESSION;
console.log("| Level | EXP to next | Total EXP to reach | Attr pts | Skill pts | Max HP* | Moderate check @10 / @matching attr** | Typical quest EXP (moderate) |");
console.log("|---:|---:|---:|---:|---:|---:|---:|---:|");
let attrTotal = 0;
for (let l = 1; l <= 100; l++) {
  const pts = l === 1 ? { attr: 0, skill: 0 } : pointsForLevel(l, p);
  attrTotal += pts.attr;
  const show = l <= 10 || l % 5 === 0;
  if (!show) continue;
  // *Max HP for a character who put a third of their points into Vitality.
  const vit = 10 + Math.round(attrTotal / 3);
  const maxHp = 50 + 10 * vit + 5 * l;
  // **Chance of a moderate check against a level-l challenge with attr 10, and with the attr a focused build would have.
  const focused = 10 + Math.round(attrTotal / 2);
  const c10 = successChance(10, "moderate", l, p, "balanced");
  const cf = successChance(focused, "moderate", l, p, "balanced");
  console.log(`| ${l} | ${xpToNext(l, p).toLocaleString()} | ${totalXpForLevel(l, p).toLocaleString()} | ${pts.attr} | ${pts.skill} | ${maxHp} | ${Math.round(c10 * 100)}% / ${Math.round(cf * 100)}% | ${questXp("moderate", l, p, "balanced").toLocaleString()} |`);
}
console.log(`\nChallenge scale at level 1/25/50/100: ${[1, 25, 50, 100].map((l) => challengeScale(l, p).toFixed(2)).join(" / ")}`);
