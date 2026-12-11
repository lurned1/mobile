/**
 * Builds the configured provider. API keys come from the server environment or
 * from data/secrets.json (written by the Settings screen). They never leave the
 * server: the client only learns whether a key is configured.
 */
import fs from "node:fs";
import path from "node:path";
import type { AiSettings } from "../shared/api";
import { AnthropicProvider } from "./providers/anthropic";
import { DemoProvider } from "./providers/demo";
import { OpenAICompatProvider } from "./providers/openaiCompat";
import { AiUnavailableError, type LLMProvider } from "./providers/types";

export type SecretName = "anthropic" | "openai" | "openrouter" | "gemini" | "local_base_url";

export const DEFAULT_AI: AiSettings = {
  provider: "demo",
  mainModel: "",
  utilityModel: "",
  effort: "medium",
  contextBudget: 24000,
  maxOutputTokens: 6000,
  embeddings: "off",
  embeddingModel: "",
  critic: false,
};

export const PROVIDER_DEFAULTS: Record<AiSettings["provider"], { main: string; utility: string; embedding: string; label: string }> = {
  demo: { main: "demo-narrator", utility: "demo-narrator", embedding: "", label: "Demo narrator (offline, scripted — for trying the app and for tests)" },
  claude: { main: "default", utility: "quick", embedding: "", label: "Claude (uses your claude.ai plan)" },
  anthropic: { main: "claude-opus-5-5", utility: "claude-haiku-5-5", embedding: "", label: "Anthropic Claude" },
  openai: { main: "gpt-5", utility: "gpt-5-mini", embedding: "text-embedding-3-small", label: "OpenAI" },
  openrouter: { main: "anthropic/claude-opus-5-5", utility: "anthropic/claude-haiku-5-5", embedding: "", label: "OpenRouter" },
  gemini: { main: "gemini-2.5-pro", utility: "gemini-2.5-flash", embedding: "text-embedding-004", label: "Google Gemini" },
  local: { main: "llama3.1:8b", utility: "llama3.1:8b", embedding: "nomic-embed-text", label: "Local (Ollama / LM Studio / llama.cpp)" },
};

export class Secrets {
  private data: Partial<Record<SecretName, string>> = {};
  constructor(private file: string) {
    try {
      this.data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      this.data = {};
    }
  }
  get(name: SecretName): string | undefined {
    const env: Record<SecretName, string | undefined> = {
      anthropic: process.env.ANTHROPIC_API_KEY,
      openai: process.env.OPENAI_API_KEY,
      openrouter: process.env.OPENROUTER_API_KEY,
      gemini: process.env.GEMINI_API_KEY,
      local_base_url: process.env.LOCAL_LLM_BASE_URL,
    };
    return this.data[name] || env[name] || undefined;
  }
  set(name: SecretName, value: string | null) {
    if (value) this.data[name] = value;
    else delete this.data[name];
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
  }
  status(): Record<SecretName, boolean> {
    return {
      anthropic: !!this.get("anthropic"),
      openai: !!this.get("openai"),
      openrouter: !!this.get("openrouter"),
      gemini: !!this.get("gemini"),
      local_base_url: !!this.get("local_base_url"),
    };
  }
}

export function resolveAi(ai: Partial<AiSettings> | undefined): AiSettings {
  const merged = { ...DEFAULT_AI, ...(ai ?? {}) };
  const d = PROVIDER_DEFAULTS[merged.provider] ?? PROVIDER_DEFAULTS.demo;
  return { ...merged, mainModel: merged.mainModel || d.main, utilityModel: merged.utilityModel || d.utility, embeddingModel: merged.embeddingModel || d.embedding };
}

export function makeProvider(aiIn: Partial<AiSettings>, secrets: Secrets): LLMProvider {
  const ai = resolveAi(aiIn);
  switch (ai.provider) {
    case "anthropic":
      return new AnthropicProvider({ apiKey: secrets.get("anthropic"), mainModel: ai.mainModel, utilityModel: ai.utilityModel, effort: ai.effort });
    case "openai":
      return new OpenAICompatProvider({ name: "openai", baseUrl: "https://api.openai.com/v1", apiKey: secrets.get("openai"), mainModel: ai.mainModel, utilityModel: ai.utilityModel, jsonMode: "json_schema", embeddingModel: ai.embeddingModel });
    case "openrouter":
      return new OpenAICompatProvider({ name: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: secrets.get("openrouter"), mainModel: ai.mainModel, utilityModel: ai.utilityModel, jsonMode: "json_object", extraHeaders: { "X-Title": "Everwake" } });
    case "gemini":
      return new OpenAICompatProvider({ name: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: secrets.get("gemini"), mainModel: ai.mainModel, utilityModel: ai.utilityModel, jsonMode: "json_object", embeddingModel: ai.embeddingModel });
    case "claude":
      throw new AiUnavailableError("The claude.ai provider only works inside the Everwake artifact. Choose Anthropic (API key) here instead.");
    case "local":
      return new OpenAICompatProvider({ name: "local", baseUrl: secrets.get("local_base_url") ?? "http://127.0.0.1:11434/v1", mainModel: ai.mainModel, utilityModel: ai.utilityModel, jsonMode: "json_object", embeddingModel: ai.embeddingModel });
    default:
      return new DemoProvider();
  }
}
