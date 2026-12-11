/**
 * Deterministic continuity checks on a narration draft, run before anything is
 * committed. "hard" problems cause a regeneration with feedback (bounded);
 * "soft" problems are recorded as warnings on the turn.
 *
 * These are heuristics: they catch common, concrete failures cheaply. An optional
 * LLM critic pass can be enabled for deeper (but costlier) review.
 */
import { findNpc, knows, normalize } from "../engine/ops";
import type { EngineNote } from "../engine/tx";
import type { GameState } from "../engine/types";
import type { Narration } from "./schemas";

export interface ValidationResult {
  hard: string[];
  soft: string[];
}

const SPEECH_VERBS = "say|said|says|reply|replied|replies|answer|answered|answers|shout|shouted|shouts|whisper|whispered|whispers|ask|asked|asks|tell|told|tells|mutter|muttered|mutters|respond|responded|responds|murmur|murmured|call|called|snap|snapped|add|added";

export function quotes(text: string): string[] {
  const out: string[] = [];
  const re = /["“]([^"”]{2,})["”]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}

function shingles(text: string, n = 4): Set<string> {
  const w = normalize(text).split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

export function overlap(a: string, b: string): number {
  const A = shingles(a);
  const B = shingles(b);
  if (A.size < 8) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / A.size;
}

function firstSentence(t: string) {
  return normalize(t.split(/(?<=[.!?])\s/)[0] ?? "");
}

export interface ValidateInput {
  narration: Narration;
  state: GameState; // state after applying the draft's proposals
  baseState: GameState; // state before the turn
  playerInput: string;
  mode: string;
  recentNarrations: string[];
  notes: EngineNote[];
  revealedFactTexts: string[];
}

export function validateNarration(v: ValidateInput): ValidationResult {
  const hard: string[] = [];
  const soft: string[] = [];
  const n = v.narration;
  const text = n.narration ?? "";
  const s = v.state;

  if (text.trim().length < 20) hard.push("The narration is empty or too short.");

  // --- Player agency -----------------------------------------------------
  const subject = s.settings.perspective === "second" ? "you" : s.settings.perspective === "first" ? "i" : normalize(s.player.name).split(" ")[0];
  const inputNorm = normalize(v.playerInput);
  const speechRe = new RegExp(`\\b${subject}\\s+(?:${SPEECH_VERBS})\\b[^.!?"“]{0,40}["“]([^"”]{3,})["”]`, "gi");
  let m: RegExpExecArray | null;
  while ((m = speechRe.exec(text))) {
    const q = normalize(m[1]);
    if (q && !inputNorm.includes(q) && !(q.length > 12 && inputNorm.includes(q.slice(0, Math.floor(q.length * 0.7))))) {
      hard.push(`You wrote dialogue for the player character ("${m[1].slice(0, 60)}"). Never invent the player's words.`);
      break;
    }
  }
  const decideRe = new RegExp(`\\b${subject}\\s+(?:decide|decides|decided|choose|chooses|chose|resolve to|make up (?:your|their|his|her) mind|agree to|agreed to|promise|promised)\\b`, "i");
  if (decideRe.test(text) && !/\b(decide|choose|agree|promise)\b/i.test(v.playerInput)) hard.push("You made a decision for the player character. Describe the situation and stop at the choice.");
  const feelRe = new RegExp(`\\b${subject}\\s+(?:feel|feels|felt)\\s+(?:a\\s+)?(?:surge|wave|pang|rush|flood|stab)?\\s*(?:of\\s+)?(anger|rage|love|fear|terror|joy|sadness|guilt|shame|grief|hatred|affection|jealousy|despair)`, "i");
  if (feelRe.test(text)) soft.push("Narration assigned an emotion to the player character.");

  // --- Dead and absent characters -----------------------------------------
  const present = new Set(s.scene.presentNpcIds);
  for (const name of [...n.speaking_npcs, ...n.present_npcs]) {
    const npc = findNpc(s, name) ?? findNpc(v.baseState, name);
    if (!npc) continue;
    if (npc.status === "dead") hard.push(`${npc.name} is dead and cannot appear or speak.`);
  }
  for (const npc of Object.values(s.npcs)) {
    if (npc.status !== "dead") continue;
    const first = normalize(npc.name).split(" ")[0];
    const re = new RegExp(`\\b${first}\\b[^.!?]{0,40}\\b(?:${SPEECH_VERBS})\\b`, "i");
    if (re.test(normalize(text)) && !/\b(memory|remember|grave|corpse|body|ghost|dream|died|death|dead|funeral)\b/i.test(text)) {
      hard.push(`${npc.name} is dead, but the narration has them speaking.`);
    }
  }
  for (const name of n.speaking_npcs) {
    const npc = findNpc(s, name);
    if (npc && npc.status !== "dead" && !present.has(npc.id)) {
      const rejected = v.notes.find((x) => x.rejected && x.text.startsWith(npc.name));
      hard.push(rejected ? `${rejected.text} They cannot speak in this scene.` : `${npc.name} speaks but is not present.`);
    }
  }

  // --- Knowledge boundaries -------------------------------------------------
  // Keywords that already appear in public descriptions (known places, common or
  // player-known facts) are not evidence of a leak.
  // (NPC checks use only truly public text; narration checks also allow what the player already knows.)
  const blob = (parts: string[]) => ` ${normalize(parts.join(" "))} `;
  const worldBlob = blob([...Object.values(s.locations).filter((l) => l.discovered).map((l) => l.description), ...Object.values(s.facts).filter((f) => f.common).map((f) => f.text)]);
  const playerBlob = blob(Object.values(s.facts).filter((f) => knows(s, "player", f)).map((f) => f.text));
  const isPublic = (k: string) => worldBlob.includes(` ${normalize(k)}`);
  const playerKnowsWords = (k: string) => playerBlob.includes(` ${normalize(k)}`);
  const paragraphs = text.split(/\n+/);
  for (const fact of Object.values(s.facts)) {
    if (fact.common || !fact.leakKeywords.length) continue;
    const keywords = fact.leakKeywords.filter((k) => !isPublic(k));
    const multi = keywords.filter((k) => k.includes(" "));
    // NPC dialogue revealing a fact the NPC does not know.
    for (const p of paragraphs) {
      const qs = quotes(p);
      if (!qs.length) continue;
      const speakers = Object.values(s.npcs).filter((npc) => present.has(npc.id) && new RegExp(`\\b${normalize(npc.name).split(" ")[0]}\\b`, "i").test(normalize(p)));
      if (!speakers.length) continue;
      const said = normalize(qs.join(" "));
      const hits = keywords.filter((k) => said.includes(normalize(k)));
      const strong = hits.some((h) => h.includes(" ")) || hits.length >= 2;
      if (strong && speakers.every((sp) => !knows(s, sp.id, fact))) {
        hard.push(`${speakers.map((x) => x.name).join("/")} said something revealing "${fact.text}", which they do not know.`);
      }
    }
    // Narration stating a secret the player has not learned (and is not learning now).
    if (!knows(s, "player", fact) && fact.category === "secret") {
      const learnedNow = v.revealedFactTexts.some((t) => normalize(t).includes(normalize(fact.text).slice(0, 30)));
      const narrationOnly = normalize(paragraphs.map((p) => p.replace(/["“][^"”]*["”]/g, "")).join(" "));
      if (!learnedNow && multi.some((k) => !playerKnowsWords(k) && narrationOnly.includes(normalize(k)))) {
        soft.push(`The narration may reveal a secret the player does not know: "${fact.text}".`);
      }
    }
  }

  // --- Repetition -----------------------------------------------------------
  // Canonical location descriptions may recur when the player looks around again.
  const stripCanon = (t: string) => Object.values(s.locations).reduce((acc, l) => (l.description ? acc.split(l.description).join(" ") : acc), t);
  const fresh = stripCanon(text);
  for (const prev of v.recentNarrations.slice(-3)) {
    if (!prev) continue;
    const o = overlap(fresh, stripCanon(prev));
    if (o > 0.3) {
      hard.push(`Large parts of the narration repeat a recent turn (${Math.round(o * 100)}% overlap). Write fresh prose.`);
      break;
    }
    if (firstSentence(fresh) && firstSentence(fresh).length > 12 && firstSentence(fresh) === firstSentence(stripCanon(prev))) {
      hard.push("The narration opens with the same sentence as a recent turn.");
      break;
    }
  }

  // --- Engine outcomes --------------------------------------------------------
  const checks = v.notes.filter((x) => x.kind === "check");
  if (checks.length && checks.every((c) => /FAILURE/.test(c.text)) && /\b(succeed|succeeds|successfully|you manage to|effortlessly)\b/i.test(text)) {
    soft.push("The engine resolved the attempt as a failure, but the narration may describe success.");
  }

  // --- Suggestions ------------------------------------------------------------
  if (s.settings.suggestions && n.suggestions.length < 2) soft.push("Too few suggested actions were provided.");

  return { hard: [...new Set(hard)], soft: [...new Set(soft)] };
}

/** Removes engine-style status boxes the narrator was told not to write. */
export function sanitizeNarration(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s*\[(?:NEW QUEST|QUEST[^\]]*|LEVEL UP|STATUS|SYSTEM|ITEM[^\]]*|SKILL[^\]]*|RELATIONSHIP[^\]]*)\]\s*$/i.test(line))
    .filter((line) => !/^\s*[+−-]\s?\d+\s*(EXP|XP)\b/i.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
