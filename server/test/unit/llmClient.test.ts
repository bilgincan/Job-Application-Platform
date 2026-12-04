import { describe, it, expect, afterEach } from 'vitest';
import { toLlmError, LlmError, llmConfigured, getClient, createClient, notConfigured } from '../../src/llm/client.ts';
import { AnthropicClient } from '../../src/llm/providers/anthropic.ts';
import { OpenAiClient } from '../../src/llm/providers/openai.ts';
import { GeminiClient } from '../../src/llm/providers/gemini.ts';
import { OllamaClient } from '../../src/llm/providers/ollama.ts';
import { config } from '../../src/config.ts';

const original = { ...config };
afterEach(() => Object.assign(config, original));

describe('LLM client', () => {
  it('creates one client when a key is configured, none without', () => {
    expect(llmConfigured()).toBe(true);
    const client = getClient();
    expect(client).toBeInstanceOf(AnthropicClient);
    expect(getClient()).toBe(client);
    config.anthropicApiKey = '';
    expect(llmConfigured()).toBe(false);
    expect(getClient()).toBeNull();
  });

  it('creates a new client when the settings change', () => {
    const first = getClient();
    Object.assign(config, { llmProvider: 'openai', openaiApiKey: 'sk-test', llmModel: 'gpt-5' });
    const second = getClient();
    expect(second).toBeInstanceOf(OpenAiClient);
    expect(second).not.toBe(first);
    expect(second?.model).toBe('gpt-5');
  });

  it('builds a client for each provider', () => {
    expect(createClient('anthropic')).toBeInstanceOf(AnthropicClient);
    expect(createClient('openai')).toBeInstanceOf(OpenAiClient);
    expect(createClient('gemini')).toBeInstanceOf(GeminiClient);
    expect(createClient('ollama')).toBeInstanceOf(OllamaClient);
    expect(createClient('gemini').provider).toBe('gemini');
  });

  it('needs the key of the selected provider (Ollama needs none)', () => {
    Object.assign(config, { llmProvider: 'gemini', geminiApiKey: '' });
    expect(llmConfigured()).toBe(false);
    expect(notConfigured('analyze CVs')).toMatchObject({ status: 503, message: 'AI is not configured. Set GEMINI_API_KEY in server/.env (see LLM_PROVIDER) to analyze CVs.' });
    config.geminiApiKey = 'g';
    expect(llmConfigured()).toBe(true);
    Object.assign(config, { llmProvider: 'ollama' });
    expect(getClient()).toBeInstanceOf(OllamaClient);
  });
});

describe('toLlmError', () => {
  it('passes LlmErrors through and ignores other errors', () => {
    const own = new LlmError('x', 418);
    expect(toLlmError(own)).toBe(own);
    expect(toLlmError(new Error('boom'))).toBeNull();
    expect(new LlmError('y').status).toBe(400);
  });
});
