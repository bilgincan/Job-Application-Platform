import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { z } from 'zod';
import { OllamaClient } from '../../../src/llm/providers/ollama.ts';
import { jsonResponse } from '../../helpers.ts';

const schema = z.object({ name: z.string() });
const structuredReq = { system: 'sys', schema, schemaName: 'thing', maxTokens: 100, effort: 'medium' as const };
let fetchMock: Mock;
let client: OllamaClient;
const sent = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  client = new OllamaClient({ model: 'llama3.1', baseUrl: 'http://ollama.local:11434/' });
});
afterEach(() => vi.unstubAllGlobals());

describe('OllamaClient', () => {
  it('sends the schema as format to the chat API', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ model: 'llama3.1:8b', message: { content: '{"name":"Acme"}' }, done_reason: 'stop', prompt_eval_count: 12, eval_count: 4 }));
    const result = await client.generateStructured({ ...structuredReq, content: [{ type: 'document', text: 'cv' }, { type: 'text', text: 'Extract' }] });

    expect(result).toEqual({ output: { name: 'Acme' }, stopReason: 'end', model: 'llama3.1:8b', usage: { inputTokens: 12, outputTokens: 4 } });
    expect(fetchMock.mock.calls[0][0]).toBe('http://ollama.local:11434/api/chat');
    expect(sent()).toMatchObject({
      model: 'llama3.1', stream: false, options: { num_predict: 100 },
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: '<document>\ncv\n</document>\n\nExtract' }],
    });
    expect(sent().format.properties).toEqual({ name: { type: 'string' } });
  });

  it('reports truncated and unreadable answers', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: { content: '{"na' }, done_reason: 'length' }));
    expect(await client.generateStructured({ ...structuredReq, content: 'x' })).toMatchObject({ output: null, stopReason: 'max_tokens', model: 'llama3.1' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: { content: 'hello' } }));
    expect((await client.generateStructured({ ...structuredReq, content: 'x' })).output).toBeNull();
  });

  it('explains when Ollama is not running or the model is missing', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(client.generateStructured({ ...structuredReq, content: 'x' })).rejects.toMatchObject({ status: 502, message: /ollama serve/ });
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'model "llama3.1" not found, try pulling it first' }, { status: 404 }));
    await expect(client.generateStructured({ ...structuredReq, content: 'x' })).rejects.toMatchObject({ status: 503, message: /"llama3.1" was not found at Ollama/ });
  });

  it('cannot read PDFs or search the web', async () => {
    await expect(client.generateStructured({ ...structuredReq, content: [{ type: 'pdf', data: 'UERG' }] })).rejects.toMatchObject({ status: 400, message: /cannot read PDF/ });
    await expect(client.webResearch()).rejects.toMatchObject({ status: 501 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
