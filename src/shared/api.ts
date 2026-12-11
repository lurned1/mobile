/** Types shared by the server and the web client. */
import type { EngineNote, Notification } from "../engine/tx";

export type InputMode = "auto" | "do" | "say" | "think" | "observe" | "story" | "ooc" | "continue" | "system";

export interface TurnView {
  id: number;
  parentId: number | null;
  depth: number;
  kind: "init" | "play" | "system" | "ooc" | "edit";
  mode: InputMode | null;
  input: string | null;
  narration: string;
  suggestions: string[];
  notifications: Notification[];
  notes: EngineNote[];
  warnings: string[];
  minute: number;
  stamp: string;
  locationName: string;
  edited: boolean;
  /** How many alternative versions (siblings) exist for this turn. */
  siblingCount: number;
  siblingIndex: number;
  createdAt: string;
}

export interface MemoryRecord {
  rowid: number;
  key: string;
  turnId: number;
  kind: "episodic" | "world" | "user" | "system";
  minute: number;
  day: number;
  locationId: string | null;
  participants: string[];
  text: string;
  importance: number;
  status: "unresolved" | "resolved" | "none";
  tags: string[];
  visibility: string[];
  pinned: boolean;
  deleted: boolean;
  source: string;
  sourceTurn: number;
}

export interface SummaryRecord {
  id: number;
  turnId: number;
  level: "scene" | "chapter" | "arc" | "campaign";
  fromDepth: number;
  toDepth: number;
  fromMinute: number;
  toMinute: number;
  title: string;
  text: string;
  sourceIds: string[];
}

export interface CampaignListItem {
  id: string;
  title: string;
  scenarioId: string;
  characterName: string;
  createdAt: string;
  updatedAt: string;
  turns: number;
  stamp: string;
  locationName: string;
  level: number;
}

export interface ContextReport {
  memoryKeys: string[];
  summaryIds: number[];
  factIds: string[];
  threadIds: string[];
  npcIds: string[];
  sections: { name: string; tokens: number }[];
  totalTokens: number;
  budget: number;
}

export interface AiSettings {
  provider: "demo" | "claude" | "anthropic" | "openai" | "openrouter" | "gemini" | "local";
  mainModel: string;
  utilityModel: string;
  effort: "low" | "medium" | "high";
  contextBudget: number; // tokens of input to aim for
  maxOutputTokens: number;
  embeddings: "off" | "provider";
  embeddingModel: string;
  critic: boolean; // optional LLM consistency pass for flagged turns
}
