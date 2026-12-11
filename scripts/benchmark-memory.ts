/**
 * Retrieval benchmark: how well and how fast does the memory system find a
 * specific old event among many? Seeds a campaign with N synthetic memories
 * (plausible filler about known characters and places) plus 25 "needle"
 * memories, then asks paraphrased questions about each needle and records the
 * rank at which it comes back. Lexical + structured retrieval only (no
 * embeddings), which is the zero-cost default.
 *
 *   npx tsx scripts/benchmark-memory.ts [sizes...]     e.g. 1000 10000 100000
 */
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { openDb } from "../src/db/db";
import { Repo } from "../src/db/repo";
import { Secrets } from "../src/ai/registry";
import { DemoProvider } from "../src/ai/providers/demo";
import { GameService } from "../src/game/service";
import { mentionedEntities, retrieveMemories } from "../src/memory/retrieval";
import { buildContext } from "../src/memory/context";
import { Rng } from "../src/engine/rng";

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const SIZES = sizes.length ? sizes : [1000, 10000, 100000];

const NEEDLES: { text: string; npc: string; q: string }[] = [
  { text: "Rhen promised Elias to bring his brother Tomas home before the thaw.", npc: "npc_elias", q: "Did I make Elias any promise about Tomas?" },
  { text: "Maren Holt hid a brass key to the lower archive inside a hollow atlas.", npc: "npc_maren", q: "Where did Maren put the key to the lower archive?" },
  { text: "Kara Dunmore lost a sparring wager to Rhen and owes him twelve marks.", npc: "npc_kara", q: "How much does Kara owe me from the wager?" },
  { text: "Osric Bell admitted he once forged a survey pass for a student.", npc: "npc_osric", q: "What did Osric confess about the survey passes?" },
  { text: "Headmistress Varga forbade Rhen from entering the Undervault without an escort.", npc: "npc_ilse", q: "What did the Headmistress say about the Undervault?" },
  { text: "Elias's mother sends letters every month from Harrowfield, unsigned.", npc: "npc_elias", q: "Where does Elias's mother write from?" },
  { text: "A caravan driver named Petra sold Rhen a cracked compass that points south.", npc: "", q: "Who sold me the broken compass?" },
  { text: "Rhen spilled lamp oil on the archive's eastern map table and never told Maren.", npc: "npc_maren", q: "Did I ever damage anything in the archives?" },
  { text: "Kara's family crest is a heron over three waves.", npc: "npc_kara", q: "What is on Kara's family crest?" },
  { text: "The night watchman at the Blue Lantern is allergic to snowberries.", npc: "", q: "Who at the Blue Lantern has an allergy?" },
  { text: "Rhen agreed to tutor Kara in aether theory every Moonday evening.", npc: "npc_kara", q: "What did I agree to do for Kara on Moonday?" },
  { text: "Tomas carved his initials into the third pillar of the training yard.", npc: "npc_tomas", q: "Where did Tomas carve his initials?" },
  { text: "Maren keeps a pressed bluebell from her late husband in the returns ledger.", npc: "npc_maren", q: "What does Maren keep in the returns ledger?" },
  { text: "Elias is terrified of deep water since a ferry accident as a child.", npc: "npc_elias", q: "What is Elias afraid of?" },
  { text: "Rhen borrowed Osric's lantern and returned it with a broken handle.", npc: "npc_osric", q: "Did I return Osric's lantern in good shape?" },
  { text: "The Headmistress drinks bitter chicory tea and hates honey.", npc: "npc_ilse", q: "What does the Headmistress drink?" },
  { text: "A grey cat sleeps on the radiator in Lecture Hall Three every afternoon.", npc: "", q: "Is there an animal in Lecture Hall Three?" },
  { text: "Rhen overheard two wardens arguing about a missing supply cart near the gate.", npc: "", q: "What were the wardens arguing about?" },
  { text: "Kara challenged Rhen to a rematch on the first day of spring.", npc: "npc_kara", q: "When is Kara's rematch?" },
  { text: "Elias showed Rhen a map with an X marked beside the old cistern.", npc: "npc_elias", q: "What did Elias mark on the map?" },
  { text: "Maren refused to lend Rhen the sealed survey index without the Headmistress's signature.", npc: "npc_maren", q: "Why wouldn't Maren lend me the survey index?" },
  { text: "Osric sings old marching songs when he sweeps the Great Hall.", npc: "npc_osric", q: "What does Osric do while sweeping?" },
  { text: "Rhen found a silver button stamped with an owl in the Undervault Gate ledger box.", npc: "", q: "What did I find in the ledger box at the gate?" },
  { text: "The Headmistress owes the Frontier Wardens a favor from the winter of 1039.", npc: "npc_ilse", q: "Does the Headmistress owe anyone a favor?" },
  { text: "Tomas wrote that the second gallery smelled of cloves and wet iron.", npc: "npc_tomas", q: "What did Tomas say the second gallery smelled like?" },
];

const SUBJ = ["Elias", "Kara", "Maren", "Osric", "a first-year", "a warden", "the cook", "a merchant", "Rhen", "two students"];
const VERB = ["talked about", "complained about", "joked about", "argued over", "studied", "cleaned", "walked past", "asked about", "ignored", "noticed"];
const OBJ = ["the weather", "the exams", "supper", "the training schedule", "the notice board", "the cold", "a lost glove", "the caravans", "the library hours", "a broken window", "aether exercises", "the chapel bell", "the frozen fountain", "the price of coal"];
const PLACE = ["in the hallway", "at the market", "in the Great Hall", "near the archives", "in the yard", "at the tavern", "by the gate", "in class"];

async function run(n: number) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "everwake-bench-"));
  const db = openDb(path.join(tmp, "bench.db"));
  const repo = new Repo(db);
  const svc = new GameService(repo, new Secrets(path.join(tmp, "s.json")), { scenariosDir: path.resolve("scenarios"), providerOverride: () => new DemoProvider() });
  const id = svc.createCampaign({ scenarioId: "northern-academy", character: { name: "Rhen Ashby" } });
  const head = repo.getHead(id);
  const s = head.state;
  const rng = new Rng(n);
  const needleAt = new Set(Array.from({ length: NEEDLES.length }, (_, i) => Math.floor(((i + 0.5) / NEEDLES.length) * n)));
  let k = 0;
  const t0 = Date.now();
  db.tx(() => {
    for (let i = 0; i < n; i++) {
      const minute = s.minute - (n - i) * 30; // spread across the past
      if (needleAt.has(i) && k < NEEDLES.length) {
        const nd = NEEDLES[k++];
        repo.insertMemory(id, head.turnId, s, { kind: "episodic", text: nd.text, importance: 4 + (k % 4), status: "none", participants: ["player", ...(nd.npc ? [nd.npc] : [])], tags: [], visibility: ["player"], source: "bench", minute }, i);
      } else {
        const text = `${rng.pick(SUBJ)} ${rng.pick(VERB)} ${rng.pick(OBJ)} ${rng.pick(PLACE)}.`;
        const npc = rng.pick(["npc_elias", "npc_kara", "npc_maren", "npc_osric", "", "", ""]);
        repo.insertMemory(id, head.turnId, s, { kind: "episodic", text, importance: rng.int(1, 6), status: "none", participants: ["player", ...(npc ? [npc] : [])], tags: [], visibility: ["player"], source: "bench", minute }, i);
      }
    }
  });
  const seedMs = Date.now() - t0;
  const ranks: number[] = [];
  const times: number[] = [];
  for (const nd of NEEDLES) {
    const q = nd.q;
    const t = performance.now();
    const hits = retrieveMemories(repo, s, id, { text: q, presentNpcIds: [], mentionedIds: mentionedEntities(s, q), locationId: s.player.locationId, limit: 10 });
    times.push(performance.now() - t);
    ranks.push(hits.findIndex((h) => h.memory.text === nd.text));
  }
  const t1 = performance.now();
  const ctx = buildContext(repo, s, id, { budget: 24000, playerText: NEEDLES[0].q });
  const ctxMs = performance.now() - t1;
  const found = (k: number) => ranks.filter((r) => r >= 0 && r < k).length / ranks.length;
  const sorted = [...times].sort((a, b) => a - b);
  const dbSize = fs.statSync(path.join(tmp, "bench.db")).size + (fs.existsSync(path.join(tmp, "bench.db-wal")) ? fs.statSync(path.join(tmp, "bench.db-wal")).size : 0);
  console.log(
    `| ${n.toLocaleString()} | ${(found(1) * 100).toFixed(0)}% | ${(found(5) * 100).toFixed(0)}% | ${(found(10) * 100).toFixed(0)}% | ${sorted[Math.floor(sorted.length / 2)].toFixed(1)} ms | ${sorted[sorted.length - 1].toFixed(1)} ms | ${ctxMs.toFixed(0)} ms | ${(dbSize / 1e6).toFixed(1)} MB | ${(seedMs / 1000).toFixed(1)} s |`,
  );
  const missed = NEEDLES.filter((_, i) => ranks[i] < 0 || ranks[i] >= 10).map((x) => x.q);
  if (missed.length) console.log(`   missed at top-10: ${missed.join(" / ")}`);
  void ctx;
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("| Memories | Recall@1 | Recall@5 | Recall@10 | Median query | Slowest query | Full context build | DB size | Seed time |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const n of SIZES) await run(n);
