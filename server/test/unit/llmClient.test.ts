import { describe, it, expect } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { toLlmError, LlmError, llmConfigured, getClient } from '../../src/llm/client.ts';
import { config } from '../../src/config.ts';

// Build SDK error instances without going through their HTTP-specific constructors
const sdkError = (Cls: abstract new (...args: never[]) => Error, props = {}) => Object.assign(Object.create(Cls.prototype), { message: 'msg', ...props });

describe('LLM client', () => {
  it('creates one client when a key is configured, none without', () => {
    expect(llmConfigured()).toBe(true);
    expect(getClient()).toBe(getClient());
    const key = config.anthropicApiKey;
    config.anthropicApiKey = '';
    try {
      expect(llmConfigured()).toBe(false);
      expect(getClient()).toBeNull();
    } finally {
      config.anthropicApiKey = key;
    }
  });
});

describe('toLlmError', () => {
  it.each([
    [Anthropic.AuthenticationError, 503, /key is invalid/],
    [Anthropic.PermissionDeniedError, 503, /access to this model/],
    [Anthropic.NotFoundError, 503, /claude-opus-5-5.*was not found/],
    [Anthropic.RateLimitError, 429, /rate limited/],
    [Anthropic.BadRequestError, 400, /rejected the request/],
    [Anthropic.APIConnectionError, 502, /Could not reach/],
    [Anthropic.InternalServerError, 502, /returned an error/],
  ])('maps %o', (Cls, status, message) => {
    const err = toLlmError(sdkError(Cls, { status: 500 }));
    expect(err).toBeInstanceOf(LlmError);
    expect(err?.status).toBe(status);
    expect(err?.message).toMatch(message);
  });

  it('passes LlmErrors through and ignores unrelated errors', () => {
    const own = new LlmError('x', 418);
    expect(toLlmError(own)).toBe(own);
    expect(toLlmError(new Error('boom'))).toBeNull();
    expect(new LlmError('y').status).toBe(400);
  });
});
