// Creates the LLMClient for the provider chosen in server/.env (LLM_PROVIDER).
import type { Response } from 'express';
import { config } from '../config.ts';
import { LlmError } from './errors.ts';
import type { LLMClient, LlmProvider } from './types.ts';
import { AnthropicClient } from './providers/anthropic.ts';
import { OpenAiClient } from './providers/openai.ts';
import { GeminiClient } from './providers/gemini.ts';
import { OllamaClient } from './providers/ollama.ts';

export { LlmError } from './errors.ts';

let client: LLMClient | null = null;
let clientSettings = ''; // the settings `client` was created with

/** The env variable holding the key for each provider (Ollama runs locally and needs none). */
const KEY_VARS: Record<LlmProvider, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  ollama: '',
};

function apiKey(provider: LlmProvider): string {
  if (provider === 'anthropic') return config.anthropicApiKey;
  if (provider === 'openai') return config.openaiApiKey;
  if (provider === 'gemini') return config.geminiApiKey;
  return '';
}

/** True when the selected provider can be used (it has a key, or needs none). */
export const llmConfigured = (): boolean => config.llmProvider === 'ollama' || Boolean(apiKey(config.llmProvider));

/** Builds a client for a provider from the current config. */
export function createClient(provider: LlmProvider = config.llmProvider): LLMClient {
  const model = config.llmModel;
  switch (provider) {
    case 'anthropic': return new AnthropicClient({ apiKey: config.anthropicApiKey, model });
    case 'openai': return new OpenAiClient({ apiKey: config.openaiApiKey, model, baseUrl: config.openaiBaseUrl });
    case 'gemini': return new GeminiClient({ apiKey: config.geminiApiKey, model });
    case 'ollama': return new OllamaClient({ model, baseUrl: config.ollamaUrl });
  }
}

/** The client for the configured provider (created once per settings); null when not configured. */
export function getClient(): LLMClient | null {
  if (!llmConfigured()) return null;
  const settings = [config.llmProvider, config.llmModel, apiKey(config.llmProvider), config.openaiBaseUrl, config.ollamaUrl].join('|');
  if (!client || settings !== clientSettings) {
    client = createClient();
    clientSettings = settings;
  }
  return client;
}

/** The error for a feature that needs AI when no provider is configured. */
export function notConfigured(task: string): LlmError {
  return new LlmError(`AI is not configured. Set ${KEY_VARS[config.llmProvider]} in server/.env (see LLM_PROVIDER) to ${task}.`, 503);
}

/** LlmErrors as they are; anything else is not an LLM error (null). */
export function toLlmError(err: unknown): LlmError | null {
  return err instanceof LlmError ? err : null;
}

/** For asyncHandler: answers the request when the error is an LLM error. */
export function respondLlmError(err: unknown, res: Response): boolean {
  const llmErr = toLlmError(err);
  if (!llmErr) return false;
  res.status(llmErr.status).json({ error: llmErr.message });
  return true;
}
