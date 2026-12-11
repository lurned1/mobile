/**
 * Claude through the artifact's `sample` capability: runs on the viewer's own
 * claude.ai plan, no API key. Each call is memoryless, so the system blocks,
 * the per-turn context and the required JSON shape all go into one prompt.
 */
import { AiFormatError, AiRefusalError, AiUnavailableError, parseWith, type LLMProvider, type LLMRequest, type LLMResult } from "../ai/providers/types";

type Tier = "quick" | "default" | "complex";
type SampleFn = ((input: string, opts?: Record<string, unknown>) => Promise<{ text: string; truncated: boolean; modelTierApplied?: string }>) & {
  limits?: () => Promise<{ maxPromptBytes: number }>;
};
interface SampleError {
  code: string;
  message: string;
  text?: string;
  reason?: string;
}

const asTier = (v: string, fallback: Tier): Tier => (v === "quick" || v === "default" || v === "complex" ? v : fallback);
const MAX_PROMPT_BYTES = 250_000;

export class SampleProvider implements LLMProvider {
  readonly name = "claude";
  constructor(
    private sample: SampleFn,
    private tiers: { main: string; utility: string },
  ) {}

  async generateJSON<T>(req: LLMRequest<T>): Promise<LLMResult<T>> {
    const tier = req.tier === "main" ? asTier(this.tiers.main, "default") : asTier(this.tiers.utility, "quick");
    let prompt = [
      ...req.system,
      req.prompt,
      `Respond with a single JSON object only (no prose before or after it), matching this JSON schema:\n${JSON.stringify(req.jsonSchema)}`,
    ].join("\n\n");
    if (new TextEncoder().encode(prompt).length > MAX_PROMPT_BYTES) prompt = prompt.slice(0, MAX_PROMPT_BYTES / 2) + "\n…\n" + prompt.slice(-MAX_PROMPT_BYTES / 2);
    const t0 = performance.now();
    let res: { text: string; truncated: boolean; modelTierApplied?: string };
    try {
      res = await this.sample(prompt, { modelTier: tier, cache: false, ...(req.signal ? { signal: req.signal } : {}) });
    } catch (err) {
      throw mapError(err as SampleError);
    }
    if (res.truncated) throw new AiFormatError("Claude's reply was cut short.", res.text);
    const data = parseWith(req.schema, res.text);
    return {
      data,
      // The capability does not report token counts; estimate from text length for the usage view.
      usage: { input: Math.ceil(prompt.length / 3.8), output: Math.ceil(res.text.length / 3.8), cacheRead: 0, cacheWrite: 0 },
      model: `claude (${res.modelTierApplied ?? tier})`,
      latencyMs: Math.round(performance.now() - t0),
      cost: 0,
    };
  }
}

function mapError(e: SampleError): Error {
  switch (e?.code) {
    case "refused":
      return new AiRefusalError("Claude declined to continue this scene");
    case "invalid_json":
    case "empty_completion":
      return new AiFormatError(e.message ?? "Claude's reply was not usable", e.text ?? "");
    case "rate_limited":
      return new AiUnavailableError(e.reason === "usage_limit" ? "your claude.ai usage limit has been reached; try again when it resets" : "too many requests at once; wait a moment");
    case "not_granted":
      return new AiUnavailableError("Claude access was not allowed for this page. Reload and choose Allow when asked, or switch to the demo narrator in Settings");
    case "sampling_disabled":
    case "not_declared":
    case "capability_disabled":
    case "capability_removed":
      return new AiUnavailableError("Claude is not available in this view");
    case "session_expired":
      return new AiUnavailableError("your claude.ai session expired; sign in again");
    case "cancelled":
      return new AiUnavailableError("the request was stopped");
    case "prompt_too_large":
      return new AiUnavailableError("the request was too large; lower the context budget in Settings");
    default:
      return new AiUnavailableError(e?.message || "Claude could not be reached");
  }
}
