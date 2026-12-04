// Provider-neutral LLM interface. The app's AI features (CV analysis, document
// generation, email classification, company research) only use LLMClient, so the
// provider (Anthropic, OpenAI, Gemini or Ollama) can be switched in server/.env.
import type { z } from 'zod';

export const LLM_PROVIDERS = ['anthropic', 'openai', 'gemini', 'ollama'] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** How hard the model should think. Providers without such a setting ignore it. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Input the model reads. */
export type ContentPart =
  | { type: 'text'; text: string }
  /** A PDF file, base64 encoded */
  | { type: 'pdf'; data: string }
  /** The text of a document (e.g. extracted from DOCX) */
  | { type: 'document'; text: string };

/** Why the model stopped. */
export type StopReason = 'end' | 'refusal' | 'max_tokens';

export interface StructuredRequest<T> {
  system: string;
  content: string | ContentPart[];
  /** The model's answer must match this schema. */
  schema: z.ZodType<T>;
  /** Short identifier for the schema (some APIs require one), e.g. "cv_profile" */
  schemaName: string;
  maxTokens: number;
  effort: Effort;
}

export interface StructuredResult<T> {
  /** The parsed answer; null if the model stopped early or returned something that doesn't match the schema. */
  output: T | null;
  stopReason: StopReason;
  /** The model that actually answered */
  model: string;
  usage: TokenUsage;
}

export interface Source {
  url: string;
  title: string;
}

export interface WebResearchRequest {
  system: string;
  prompt: string;
  /** Upper limit on web searches, where the provider supports one */
  maxSearches: number;
  maxTokens: number;
  effort: Effort;
}

export interface WebResearchResult {
  /** The model's notes */
  text: string;
  /** Pages from the actual search results and citations (never from model-written text) */
  sources: Source[];
  searches: number;
  /** Error codes reported by the search tool, if any */
  searchErrors: string[];
  stopReason: StopReason;
  model: string;
  usage: TokenUsage;
}

/**
 * A chat model behind one of the supported APIs. Implementations translate API
 * errors into LlmError (see errors.ts), so callers never see provider-specific errors.
 */
export interface LLMClient {
  readonly provider: LlmProvider;
  readonly model: string;
  /** One request whose answer is JSON matching `schema`. */
  generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
  /** Let the model search the web and write notes. Throws LlmError (501) if the provider can't search. */
  webResearch(request: WebResearchRequest): Promise<WebResearchResult>;
}
