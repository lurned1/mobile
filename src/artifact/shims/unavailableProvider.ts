/** API-key providers are not part of the artifact build (it uses the claude.ai plan instead). */
import { AiUnavailableError, type LLMProvider, type LLMRequest, type LLMResult } from "../../ai/providers/types";

class Unavailable implements LLMProvider {
  readonly name = "unavailable";
  constructor(_opts?: unknown) {}
  async generateJSON<T>(_req: LLMRequest<T>): Promise<LLMResult<T>> {
    throw new AiUnavailableError("API-key providers are only available in the local version of Everwake");
  }
}
export { Unavailable as AnthropicProvider, Unavailable as OpenAICompatProvider };
