import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { z } from 'zod';
import { OpenAiClient } from '../../../src/llm/providers/openai.ts';
import { jsonResponse } from '../../helpers.ts';

const schema = z.object({ name: z.string() });
const structuredReq = { system: 'sys', schema, schemaName: 'thing', maxTokens: 100, effort: 'max' as const };
const researchReq = { system: 'sys', prompt: 'Research Acme', maxSearches: 8, maxTokens: 1000, effort: 'medium' as const };
const usage = { input_tokens: 30, output_tokens: 7 };
const message = (content: unknown[]) => ({ type: 'message', content });
let fetchMock: Mock;
const sent = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('OpenAiClient.generateStructured', () => {
  it('sends a strict JSON schema to the Responses API and parses the answer', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ model: 'gpt-5-2025', status: 'completed', usage, output: [
      { type: 'reasoning' },
      message([{ type: 'output_text', text: '{"name":"Acme"}' }]),
    ] }));
    const client = new OpenAiClient({ apiKey: 'sk-test', model: 'gpt-5', baseUrl: 'https://llm.example/v1/' });
    const result = await client.generateStructured({
      ...structuredReq,
      content: [{ type: 'pdf', data: 'UERG' }, { type: 'document', text: 'cv' }, { type: 'text', text: 'Extract' }],
    });

    expect(result).toEqual({ output: { name: 'Acme' }, stopReason: 'end', model: 'gpt-5-2025', usage: { inputTokens: 30, outputTokens: 7 } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://llm.example/v1/responses');
    expect(init.headers.Authorization).toBe('Bearer sk-test');
    const body = sent();
    expect(body).toMatchObject({ model: 'gpt-5', store: false, instructions: 'sys', max_output_tokens: 100, reasoning: { effort: 'high' } });
    expect(body.text.format).toMatchObject({ type: 'json_schema', name: 'thing', strict: true });
    expect(body.text.format.schema.$schema).toBeUndefined();
    expect(body.text.format.schema.required).toEqual(['name']);
    expect(body.input[0].content).toEqual([
      { type: 'input_file', filename: 'document.pdf', file_data: 'data:application/pdf;base64,UERG' },
      { type: 'input_text', text: '<document>\ncv\n</document>' },
      { type: 'input_text', text: 'Extract' },
    ]);
  });

  it('only sends an effort to reasoning models', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ output: [message([{ type: 'output_text', text: '{"name":"a"}' }])] }));
    await new OpenAiClient({ apiKey: 'k', model: 'gpt-4.1' }).generateStructured({ ...structuredReq, content: 'x' });
    expect(sent().reasoning).toBeUndefined();
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses');
  });

  it('reports refusals, truncation and answers that do not fit the schema', async () => {
    const client = new OpenAiClient({ apiKey: 'k', model: 'gpt-5' });
    const ask = () => client.generateStructured({ ...structuredReq, content: 'x' });

    fetchMock.mockResolvedValueOnce(jsonResponse({ output: [message([{ type: 'refusal', refusal: 'no' }])] }));
    expect(await ask()).toMatchObject({ output: null, stopReason: 'refusal', usage: { inputTokens: 0, outputTokens: 0 } });
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }));
    expect(await ask()).toMatchObject({ output: null, stopReason: 'max_tokens' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [] }));
    expect((await ask()).stopReason).toBe('refusal');
    fetchMock.mockResolvedValueOnce(jsonResponse({ output: [message([{ type: 'output_text', text: '{"other":1}' }])] }));
    expect(await ask()).toMatchObject({ output: null, stopReason: 'end' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ output: [message([{ type: 'output_text', text: 'not json' }])] }));
    expect((await ask()).output).toBeNull();
  });

  it('maps HTTP and network errors', async () => {
    const client = new OpenAiClient({ apiKey: 'k', model: 'gpt-5' });
    const ask = () => client.generateStructured({ ...structuredReq, content: 'x' });

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'Incorrect API key' } }, { status: 401 }));
    await expect(ask()).rejects.toMatchObject({ status: 503, message: /OPENAI_API_KEY/ });
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'no such model' } }, { status: 404 }));
    await expect(ask()).rejects.toMatchObject({ status: 503, message: /"gpt-5" was not found at OpenAI/ });
    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 429 }));
    await expect(ask()).rejects.toMatchObject({ status: 429 });
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'Invalid schema' } }, { status: 400 }));
    await expect(ask()).rejects.toMatchObject({ status: 400, message: /rejected the request: Invalid schema/ });
    fetchMock.mockResolvedValueOnce(new Response('oops', { status: 500 }));
    await expect(ask()).rejects.toMatchObject({ status: 502, message: /returned an error \(500\)/ });
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(ask()).rejects.toMatchObject({ status: 502, message: /Could not reach OpenAI/ });
  });
});

describe('OpenAiClient.webResearch', () => {
  it('uses the web_search tool and collects cited pages', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ model: 'gpt-5', usage, output: [
      { type: 'web_search_call', status: 'completed' },
      { type: 'web_search_call', status: 'failed' },
      message([
        { type: 'output_text', text: 'Acme makes things. ', annotations: [{ type: 'url_citation', url: 'https://acme.example', title: 'Acme' }] },
        { type: 'output_text', text: 'More.', annotations: [{ type: 'url_citation', url: 'https://acme.example', title: 'Acme' }, { type: 'file_citation' }] },
      ]),
    ] }));
    const result = await new OpenAiClient({ apiKey: 'k', model: 'gpt-5' }).webResearch(researchReq);

    expect(sent()).toMatchObject({ input: 'Research Acme', instructions: 'sys', tools: [{ type: 'web_search' }], max_tool_calls: 8, reasoning: { effort: 'medium' } });
    expect(result).toEqual({
      text: 'Acme makes things. More.',
      sources: [{ url: 'https://acme.example', title: 'Acme' }],
      searches: 2, searchErrors: ['failed'], stopReason: 'end', model: 'gpt-5',
      usage: { inputTokens: 30, outputTokens: 7 },
    });
  });
});
