import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { z } from 'zod';
import { GeminiClient } from '../../../src/llm/providers/gemini.ts';
import { jsonResponse } from '../../helpers.ts';

const schema = z.object({ name: z.string() });
const structuredReq = { system: 'sys', schema, schemaName: 'thing', maxTokens: 100, effort: 'medium' as const };
const researchReq = { system: 'sys', prompt: 'Research Acme', maxSearches: 8, maxTokens: 1000, effort: 'medium' as const };
const usageMetadata = { promptTokenCount: 40, candidatesTokenCount: 8, thoughtsTokenCount: 2 };
const answer = (text: string, extra: Record<string, unknown> = {}) => ({
  modelVersion: 'gemini-2.5-pro-001', usageMetadata,
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking…', thought: true }, { text }] }, ...extra }],
});
let fetchMock: Mock;
let client: GeminiClient;
const sent = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  client = new GeminiClient({ apiKey: 'g-key', model: 'gemini-2.5-pro' });
});
afterEach(() => vi.unstubAllGlobals());

describe('GeminiClient.generateStructured', () => {
  it('asks for JSON matching the schema and skips thought parts', async () => {
    fetchMock.mockResolvedValue(jsonResponse(answer('{"name":"Acme"}')));
    const result = await client.generateStructured({
      ...structuredReq,
      content: [{ type: 'pdf', data: 'UERG' }, { type: 'document', text: 'cv' }, { type: 'text', text: 'Extract' }],
    });

    expect(result).toEqual({ output: { name: 'Acme' }, stopReason: 'end', model: 'gemini-2.5-pro-001', usage: { inputTokens: 40, outputTokens: 10 } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent');
    expect(init.headers['x-goog-api-key']).toBe('g-key');
    const body = sent();
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'sys' }] });
    expect(body.generationConfig).toMatchObject({ maxOutputTokens: 100, responseMimeType: 'application/json' });
    expect(body.generationConfig.responseJsonSchema.properties).toEqual({ name: { type: 'string' } });
    expect(body.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'application/pdf', data: 'UERG' } },
      { text: '<document>\ncv\n</document>' },
      { text: 'Extract' },
    ]);
  });

  it('maps finish reasons and blocked prompts', async () => {
    const ask = () => client.generateStructured({ ...structuredReq, content: 'x' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }));
    expect(await ask()).toMatchObject({ output: null, stopReason: 'refusal', model: 'gemini-2.5-pro', usage: { inputTokens: 0, outputTokens: 0 } });
    fetchMock.mockResolvedValueOnce(jsonResponse({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"na' }] } }] }));
    expect(await ask()).toMatchObject({ output: null, stopReason: 'max_tokens' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ candidates: [{ finishReason: 'RECITATION' }] }));
    expect((await ask()).stopReason).toBe('refusal');
    fetchMock.mockResolvedValueOnce(jsonResponse(answer('garbage')));
    expect(await ask()).toMatchObject({ output: null, stopReason: 'end' });
  });

  it('treats a 400 about the API key as an invalid key', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'API key not valid. Please pass a valid API key.' } }, { status: 400 }));
    await expect(client.generateStructured({ ...structuredReq, content: 'x' })).rejects.toMatchObject({ status: 503, message: /GEMINI_API_KEY/ });
  });
});

describe('GeminiClient.webResearch', () => {
  it('uses Google Search grounding for sources and search counts', async () => {
    fetchMock.mockResolvedValue(jsonResponse(answer('Acme makes things.', {
      groundingMetadata: {
        webSearchQueries: ['acme company', 'acme news'],
        groundingChunks: [{ web: { uri: 'https://acme.example', title: 'acme.example' } }, { web: { uri: 'https://acme.example' } }, {}],
      },
    })));
    const result = await client.webResearch(researchReq);
    expect(sent().tools).toEqual([{ google_search: {} }]);
    expect(result).toEqual({
      text: 'Acme makes things.',
      sources: [{ url: 'https://acme.example', title: 'acme.example' }],
      searches: 2, searchErrors: [], stopReason: 'end', model: 'gemini-2.5-pro-001',
      usage: { inputTokens: 40, outputTokens: 10 },
    });
  });

  it('works without grounding metadata', async () => {
    fetchMock.mockResolvedValue(jsonResponse(answer('From memory.')));
    expect(await client.webResearch(researchReq)).toMatchObject({ text: 'From memory.', sources: [], searches: 0 });
  });
});
