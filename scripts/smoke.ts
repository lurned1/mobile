import path from "node:path";
import { openDb } from "../src/db/db";
import { Repo } from "../src/db/repo";
import { Secrets } from "../src/ai/registry";
import { GameService } from "../src/game/service";

const dir = process.argv[2] ?? "/tmp";
const db = openDb(path.join(dir, "smoke.db"));
const svc = new GameService(new Repo(db), new Secrets(path.join(dir, "secrets.json")), { scenariosDir: path.resolve("scenarios"), inlineMaintenance: true });
const id = svc.createCampaign({ scenarioId: "northern-academy", character: { name: "Rhen Ashby", age: 17, appearance: "lean", background: "Scholarship student", personality: "careful", occupation: "student", startLocation: null, attrs: { str: 10, agi: 12, vit: 11, int: 14, per: 12, cha: 9, luk: 10, wil: 12 }, goals: ["Find Tomas"], strengths: [], weaknesses: [], notes: "" } });
const inputs: [string, string][] = [["say", "\"Elias, I promise I'll help you find your brother.\""], ["do", "I head to the Archives"], ["do", "I search the survey logs carefully"], ["observe", "I look around"], ["system", "/status"], ["ooc", "What am I doing?"], ["do", "I do 50 push-ups"]];
for (const [mode, text] of inputs) {
  try {
    const r = await svc.playTurn(id, { mode: mode as never, text });
    console.log(`\n>>> [${mode}] ${text}\n${r.turn.narration}\n  notes:`, r.turn.notifications?.map((n) => n.title).join(" | "), "\n  warnings:", JSON.stringify(r.turn.warnings ?? []));
  } catch (e) { console.log("ERR", mode, text, (e as Error).stack); }
}
const v = svc.view(id);
console.log("\nclock", v.state.clock, "loc", v.state.location?.name, "mem", v.memoryCount);
svc.undo(id); console.log("undo ok");
const rg = await svc.regenerate(id);
console.log("regen", rg.narration.slice(0, 120));
console.log(JSON.stringify(svc.listMemories(id, { limit: 5 }).map((m) => m.text)));
const ex = svc.exportCampaign(id);
const nid = svc.importCampaign(JSON.parse(JSON.stringify(ex)));
console.log("import", nid, svc.view(nid).depth, v.depth);
