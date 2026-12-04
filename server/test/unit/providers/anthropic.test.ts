import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { AnthropicClient, mapAnthropicError, type AnthropicSdk } from '../../../src/llm/providers/anthropic.ts';
import { LlmError } from '../../../src/llm/errors.ts';

const usage = { input_tokens: 1000, output_tokens: 100 };
const schema = z.object({ name: z.string() });
const searchBlocks = (id: string, results: unknown) => [
  { type: 'server_tool_use', id, name: 'web_search', input: { query: 'q' } },
  { type: 'web_search_tool_result', tool_use_id: id, content: results },
];
const structuredReq = { system: 'sys', schema, schemaName: 'thing', maxTokens: 100, effort: 'medium' as const };
const researchReq = { system: 'sys', prompt: 'Research Acme', maxSearches: 8, maxTokens: 1000, effort: 'medium' as const };
// Build SDK error instances without going through their HTTP-specific constructors
const sdkError = (Cls: abstract new (...args: never[]) => Error, props = {}) => Object.assign(Object.create(Cls.prototype), { message: 'msg', ...props });

let create: Mock;
let parse: Mock;
let client: AnthropicClient;

beforeEach(() => {
  create = vi.fn();
  parse = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', parsed_output: { name: 'x' }, model: 'claude-opus-5-5', usage });
  client = new AnthropicClient({ apiKey: 'k', model: 'claude-opus-5-5', sdk: { beta: { messages: { create, parse } } } as unknown as AnthropicSdk });
});

describe('AnthropicClient.generateStructured', () => {
  it('sends structured output with fallbacks, effort and document blocks', async () => {
    const result = await client.generateStructured({
      ...structuredReq,
      content: [{ type: 'pdf', data: 'UERG' }, { type: 'document', text: 'cv text' }, { type: 'text', text: 'Extract' }],
    });
    expect(result).toEqual({ output: { name: 'x' }, stopReason: 'end', model: 'claude-opus-5-5', usage: { inputTokens: 1000, outputTokens: 100 } });
    const req = parse.mock.calls[0][0];
    expect(req).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 100, fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'], system: 'sys' });
    expect(req.output_config.effort).toBe('medium');
    expect(req.output_config.format).toBeTruthy();
    expect(req.messages[0].content).toEqual([
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'UERG' } },
      { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'cv text' } },
      { type: 'text', text: 'Extract' },
    ]);
  });

  it('passes plain text through and maps stop reasons', async () => {
    parse.mockResolvedValueOnce({ stop_reason: 'refusal', parsed_output: null, model: 'm', usage });
    const refused = await client.generateStructured({ ...structuredReq, content: 'hello' });
    expect(parse.mock.calls[0][0].messages[0].content).toBe('hello');
    expect(refused).toMatchObject({ output: null, stopReason: 'refusal' });

    parse.mockResolvedValueOnce({ stop_reason: 'max_tokens', model: 'm', usage });
    expect((await client.generateStructured({ ...structuredReq, content: 'x' })).stopReason).toBe('max_tokens');
  });

  it('translates SDK errors', async () => {
    parse.mockRejectedValueOnce(sdkError(Anthropic.RateLimitError));
    await expect(client.generateStructured({ ...structuredReq, content: 'x' })).rejects.toMatchObject({ status: 429 });
    const boom = new Error('boom');
    parse.mockRejectedValueOnce(boom);
    await expect(client.generateStructured({ ...structuredReq, content: 'x' })).rejects.toBe(boom);
  });
});

describe('AnthropicClient.webResearch', () => {
  it('resumes paused turns and keeps only cited sources', async () => {
    create
      .mockResolvedValueOnce({ stop_reason: 'pause_turn', model: 'claude-opus-5-5', usage, content: searchBlocks('s1', [{ type: 'web_search_result', url: 'https://acme.example', title: 'Acme' }, { type: 'web_search_result', url: 'https://spam.example', title: 'Spam' }]) })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', model: 'claude-opus-5-5', usage, content: [
        ...searchBlocks('s2', [{ type: 'web_search_result', url: 'https://news.example', title: 'News' }]),
        { type: 'text', text: 'Acme is a company. ', citations: [{ url: 'https://acme.example', title: 'Acme' }] },
        { type: 'text', text: 'It raised money.', citations: [{ url: 'https://news.example', title: 'News' }] },
      ] });

    const result = await client.webResearch(researchReq);

    expect(create).toHaveBeenCalledTimes(2);
    const first = create.mock.calls[0][0];
    expect(first.tools).toEqual([{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }]);
    expect(first.messages[0]).toEqual({ role: 'user', content: 'Research Acme' });
    expect(create.mock.calls[1][0].messages.at(-1).role).toBe('assistant'); // resumed with the paused content
    expect(result).toMatchObject({
      text: 'Acme is a company. It raised money.',
      sources: [{ url: 'https://acme.example', title: 'Acme' }, { url: 'https://news.example', title: 'News' }],
      searches: 2, searchErrors: [], stopReason: 'end',
      usage: { inputTokens: 2000, outputTokens: 200 },
    });
  });

  it('falls back to search results when nothing is cited, and reports search errors', async () => {
    create.mockResolvedValueOnce({ stop_reason: 'end_turn', model: 'm', usage, content: [
      ...searchBlocks('s1', [{ type: 'web_search_result', url: 'https://acme.example', title: '' }]),
      ...searchBlocks('s2', { type: 'web_search_tool_result_error', error_code: 'unavailable' }),
      { type: 'text', text: 'Notes without citations.' },
    ] });
    const result = await client.webResearch(researchReq);
    expect(result.sources).toEqual([{ url: 'https://acme.example', title: 'https://acme.example' }]);
    expect(result.searchErrors).toEqual(['unavailable']);
  });

  it('stops resuming after a few paused turns', async () => {
    create.mockResolvedValue({ stop_reason: 'pause_turn', model: 'm', usage, content: [{ type: 'text', text: 'partial ' }] });
    const result = await client.webResearch(researchReq);
    expect(create).toHaveBeenCalledTimes(4); // first call + 3 resumes
    expect(result.text).toBe('partial '.repeat(4));
  });

  it('translates SDK errors', async () => {
    create.mockRejectedValueOnce(sdkError(Anthropic.AuthenticationError));
    await expect(client.webResearch(researchReq)).rejects.toMatchObject({ status: 503, message: /ANTHROPIC_API_KEY/ });
  });
});

describe('mapAnthropicError', () => {
  it.each([
    [Anthropic.AuthenticationError, 503, /key is invalid/],
    [Anthropic.PermissionDeniedError, 503, /access to this model/],
    [Anthropic.NotFoundError, 503, /claude-opus-5-5.*was not found/],
    [Anthropic.RateLimitError, 429, /rate limited/],
    [Anthropic.BadRequestError, 400, /rejected the request/],
    [Anthropic.APIConnectionError, 502, /Could not reach/],
    [Anthropic.InternalServerError, 502, /returned an error/],
  ])('maps %o', (Cls, status, message) => {
    const err = mapAnthropicError(sdkError(Cls, { status: 500 }), 'claude-opus-5-5');
    expect(err).toBeInstanceOf(LlmError);
    expect(err?.status).toBe(status);
    expect(err?.message).toMatch(message);
  });

  it('passes LlmErrors through and ignores unrelated errors', () => {
    const own = new LlmError('x', 418);
    expect(mapAnthropicError(own, 'm')).toBe(own);
    expect(mapAnthropicError(new Error('boom'), 'm')).toBeNull();
  });
});
