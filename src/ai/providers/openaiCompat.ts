/**
 * OpenAI-compatible chat completions: OpenAI, OpenRouter, Google Gemini (via its
 * OpenAI-compatible endpoint) and local servers such as Ollama or LM Studio.
 */
import { AiFormatError, AiUnavailableError, parseWith, priceOf, type LLMProvider, type LLMRequest, type LLMResult } from "./types";

export interface OpenAICompatOptions {
  name: string;
  baseUrl: string;
  apiKey?: string;
  mainModel: string;
  utilityModel: string;
  /** "json_schema" (OpenAI strict), "json_object", or "none" (prompted JSON only). */
  jsonMode: "json_schema" | "json_object" | "none";
  embeddingModel?: string;
  extraHeaders?: Record<string, string>;
}

export class OpenAICompatProvider implements LLMProvider {
  readonly name: string;
  constructor(private opts: OpenAICompatOptions) {
    this.name = opts.name;
  }

  private headers() {
    return {
      "content-type": "application/json",
      ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
      ...(this.opts.extraHeaders ?? {}),
    };
  }

  async generateJSON<T>(req: LLMRequest<T>): Promise<LLMResult<T>> {
    const model = req.tier === "main" ? this.opts.mainModel : this.opts.utilityModel;
    const started = Date.now();
    const schemaHint = `\n\nRespond with a single JSON object only, matching this JSON schema:\n${JSON.stringify(req.jsonSchema)}`;
    const body: Record<string, unknown> = {
      model,
      max_tokens: req.maxTokens,
      messages: [
        { role: "system", content: req.system.filter(Boolean).join("\n\n") },
        { role: "user", content: req.prompt + (this.opts.jsonMode === "json_schema" ? "" : schemaHint) },
      ],
    };
    if (this.opts.jsonMode === "json_schema") body.response_format = { type: "json_schema", json_schema: { name: req.task, schema: req.jsonSchema, strict: true } };
    else if (this.opts.jsonMode === "json_object") body.response_format = { type: "json_object" };

    let res: Response;
    try {
      res = await fetch(`${this.opts.baseUrl.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: this.headers(), body: JSON.stringify(body), signal: req.signal });
    } catch (e) {
      throw new AiUnavailableError(`Could not reach ${this.name} at ${this.opts.baseUrl}: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (res.status === 400 && this.opts.jsonMode === "json_schema") {
        // Model without strict schema support: degrade to json_object and retry.
        this.opts.jsonMode = "json_object";
        return this.generateJSON(req);
      }
      throw new AiUnavailableError(`${this.name} returned HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string; refusal?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    };
    const choice = json.choices?.[0];
    const text = choice?.message?.content ?? "";
    if (choice?.finish_reason === "length") throw new AiFormatError("The response was cut off (max tokens).", text);
    const cached = json.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const usage = { input: (json.usage?.prompt_tokens ?? 0) - cached, output: json.usage?.completion_tokens ?? 0, cacheRead: cached, cacheWrite: 0 };
    const data = parseWith(req.schema, text);
    return { data, usage, model: json.model ?? model, latencyMs: Date.now() - started, cost: priceOf(model, usage) };
  }

  async embed(texts: string[]) {
    if (!this.opts.embeddingModel) throw new AiUnavailableError("No embedding model configured.");
    const res = await fetch(`${this.opts.baseUrl.replace(/\/$/, "")}/embeddings`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ model: this.opts.embeddingModel, input: texts }),
    });
    if (!res.ok) throw new AiUnavailableError(`Embeddings failed: HTTP ${res.status}`);
    const json = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    const vectors = json.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    return { vectors, model: this.opts.embeddingModel };
  }
}
