/** Claude via the official Anthropic SDK: prompt caching, structured outputs, refusal fallbacks. */
import Anthropic from "@anthropic-ai/sdk";
import { AiFormatError, AiRefusalError, AiUnavailableError, parseWith, priceOf, type LLMProvider, type LLMRequest, type LLMResult } from "./types";

export interface AnthropicOptions {
  apiKey?: string;
  mainModel: string;
  utilityModel: string;
  effort: "low" | "medium" | "high";
}

// Server-side refusal fallbacks are supported on these model families (not Haiku).
const SUPPORTS_FALLBACKS = /^claude-(opus-5|sonnet-5-5|fable-5)/;

export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";
  private client: Anthropic;
  private noStructured = new Set<string>();

  constructor(private opts: AnthropicOptions) {
    // With no explicit key the SDK resolves ANTHROPIC_API_KEY or an `ant auth login` profile.
    this.client = new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  }

  async generateJSON<T>(req: LLMRequest<T>): Promise<LLMResult<T>> {
    const model = req.tier === "main" ? this.opts.mainModel : this.opts.utilityModel;
    const started = Date.now();
    const system = req.system
      .filter((s) => s.trim())
      .map((text, i, arr) => ({ type: "text" as const, text, ...(i === arr.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}) }));
    const structured = !this.noStructured.has(model);
    const prompt = structured ? req.prompt : `${req.prompt}\n\nRespond with a single JSON object only, matching this JSON schema:\n${JSON.stringify(req.jsonSchema)}`;
    const fallback = SUPPORTS_FALLBACKS.test(model);

    let resp: Anthropic.Beta.BetaMessage;
    try {
      resp = await this.client.beta.messages.create(
        {
          model,
          max_tokens: req.maxTokens,
          ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
          system,
          messages: [{ role: "user", content: prompt }],
          output_config: {
            effort: req.tier === "utility" ? "low" : this.opts.effort,
            ...(structured ? { format: { type: "json_schema" as const, schema: req.jsonSchema } } : {}),
          },
        },
        { signal: req.signal },
      );
    } catch (e) {
      if (e instanceof Anthropic.BadRequestError && structured && /schema|format|output_config/i.test(e.message)) {
        // The schema used a feature structured outputs does not accept: fall back to prompted JSON.
        this.noStructured.add(model);
        return this.generateJSON(req);
      }
      if (e instanceof Anthropic.AuthenticationError) throw new AiUnavailableError("Anthropic rejected the API key. Check it in Settings or your .env file.");
      if (e instanceof Anthropic.RateLimitError) throw new AiUnavailableError("Anthropic rate limit reached. Wait a moment and retry.");
      if (e instanceof Anthropic.APIConnectionError) throw new AiUnavailableError("Could not reach the Anthropic API (network problem or interrupted request).");
      if (e instanceof Anthropic.APIError) throw new AiUnavailableError(`Anthropic API error ${e.status}: ${e.message}`);
      throw e;
    }

    const usage = {
      input: resp.usage.input_tokens ?? 0,
      output: resp.usage.output_tokens ?? 0,
      cacheRead: resp.usage.cache_read_input_tokens ?? 0,
      cacheWrite: resp.usage.cache_creation_input_tokens ?? 0,
    };
    const latencyMs = Date.now() - started;
    if (resp.stop_reason === "refusal") throw new AiRefusalError(`The model declined this turn${resp.stop_details?.explanation ? `: ${resp.stop_details.explanation}` : "."}`);
    const text = resp.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    if (resp.stop_reason === "max_tokens") throw new AiFormatError("The response was cut off (max tokens). Increase the output limit in Settings.", text);
    const data = parseWith(req.schema, text);
    return { data, usage, model: resp.model ?? model, latencyMs, cost: priceOf(model, usage) };
  }
}
