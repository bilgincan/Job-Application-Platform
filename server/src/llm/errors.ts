/** Thrown for problems the user can fix or should see (missing key, unsupported file, rate limit…). */
export class LlmError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** What the error messages need to know about the provider. */
export interface ProviderInfo {
  /** Display name, e.g. "OpenAI" */
  label: string;
  /** Env variable holding the key, e.g. "OPENAI_API_KEY" (empty if the provider needs none) */
  keyVar: string;
  model: string;
}

/** Translate an HTTP error from an LLM API into a message that makes sense in the UI. */
export function httpError(status: number, detail: string, p: ProviderInfo): LlmError {
  // Gemini answers 400 (not 401) for a bad key
  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(detail))) {
    return new LlmError(
      p.keyVar
        ? `The ${p.label} API key is invalid or has no access to this model. Check ${p.keyVar} in server/.env.`
        : `${p.label} refused the request (${status}).`,
      503
    );
  }
  if (status === 404) return new LlmError(`Model "${p.model}" was not found at ${p.label}. Check LLM_MODEL in server/.env.`, 503);
  if (status === 429) return new LlmError('The AI service is rate limited right now. Please try again in a minute.', 429);
  if (status === 400 || status === 422) return new LlmError(`The AI service rejected the request: ${detail || status}`, 400);
  return new LlmError(`The AI service returned an error (${status}). Please try again.`, 502);
}
