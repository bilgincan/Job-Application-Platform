import Anthropic from '@anthropic-ai/sdk';
import type { Response } from 'express';
import { config } from '../config.ts';

let client: Anthropic | null = null;

/** True when an API key is configured (see server/.env). */
export const llmConfigured = (): boolean => Boolean(config.anthropicApiKey);

/** Lazily created Anthropic client; null when no key is configured. */
export function getClient(): Anthropic | null {
  if (!llmConfigured()) return null;
  client ??= new Anthropic({ apiKey: config.anthropicApiKey, timeout: 5 * 60 * 1000, maxRetries: 2 });
  return client;
}

/** Thrown for problems the user can fix (missing key, unsupported file…). */
export class LlmError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Token counts reported back to the client. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Translate SDK errors into messages that make sense in the UI. */
export function toLlmError(err: unknown): LlmError | null {
  if (err instanceof LlmError) return err;
  if (err instanceof Anthropic.AuthenticationError) {
    return new LlmError('The Anthropic API key is invalid. Check ANTHROPIC_API_KEY in server/.env.', 503);
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new LlmError('The Anthropic API key does not have access to this model.', 503);
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new LlmError(`Model "${config.llmModel}" was not found. Check LLM_MODEL in server/.env.`, 503);
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new LlmError('The AI service is rate limited right now. Please try again in a minute.', 429);
  }
  if (err instanceof Anthropic.BadRequestError) {
    return new LlmError(`The AI service rejected the request: ${err.message}`, 400);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new LlmError('Could not reach the AI service. Check your internet connection.', 502);
  }
  if (err instanceof Anthropic.APIError) {
    return new LlmError(`The AI service returned an error (${err.status}). Please try again.`, 502);
  }
  return null; // not an LLM error: let the generic handler deal with it
}

/** For asyncHandler: answers the request when the error is an LLM error. */
export function respondLlmError(err: unknown, res: Response): boolean {
  const llmErr = toLlmError(err);
  if (!llmErr) return false;
  res.status(llmErr.status).json({ error: llmErr.message, ...(llmErr.code ? { code: llmErr.code } : {}) });
  return true;
}
