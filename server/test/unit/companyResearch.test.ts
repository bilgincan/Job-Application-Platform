import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { asMock } from '../mocks.ts';

vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const { researchCompany } = await import('../../src/llm/companyResearch.ts');

const usage = { input_tokens: 1000, output_tokens: 100 };
const info = {
  overview: 'Acme builds software.', industry: 'Software', headquarters: 'Berlin', founded: '2015', size: '400', website: 'acme.example',
  products: ['A'], recentNews: Array.from({ length: 7 }, (_, i) => ({ date: '', headline: `n${i}`, summary: '' })), culture: '', talkingPoints: [], caveats: '',
};
const searchBlocks = (id: string, results: unknown) => [
  { type: 'server_tool_use', id, name: 'web_search', input: { query: 'q' } },
  { type: 'web_search_tool_result', tool_use_id: id, content: results },
];
let create: Mock;
let parse: Mock;

beforeEach(() => {
  create = vi.fn();
  parse = vi.fn().mockResolvedValue({ parsed_output: structuredClone(info), model: 'claude-opus-5-5', usage });
  getClient.mockReturnValue({ beta: { messages: { create, parse } } });
});

describe('researchCompany', () => {
  it('searches, resumes paused turns, structures the notes and keeps only cited sources', async () => {
    create
      .mockResolvedValueOnce({ stop_reason: 'pause_turn', usage, content: searchBlocks('s1', [{ type: 'web_search_result', url: 'https://acme.example', title: 'Acme' }, { type: 'web_search_result', url: 'https://spam.example', title: 'Spam' }]) })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', usage, content: [
        ...searchBlocks('s2', [{ type: 'web_search_result', url: 'https://news.example', title: 'News' }]),
        { type: 'text', text: 'Acme is a company. ', citations: [{ url: 'https://acme.example', title: 'Acme' }] },
        { type: 'text', text: 'It raised money.', citations: [{ url: 'https://news.example', title: 'News' }] },
      ] });

    const result = await researchCompany({ name: 'Acme', position: 'Dev', location: 'Berlin', jobUrl: 'https://acme.example/jobs/1' });

    expect(create).toHaveBeenCalledTimes(2);
    const first = create.mock.calls[0][0];
    expect(first.tools).toEqual([{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }]);
    expect(first.messages[0].content).toContain('Role the user applied for: Dev');
    expect(create.mock.calls[1][0].messages.at(-1).role).toBe('assistant'); // resumed with the paused content
    expect(parse.mock.calls[0][0].messages[0].content).toContain('<research_notes>\nAcme is a company. It raised money.');
    expect(parse.mock.calls[0][0].tools).toBeUndefined();

    expect(result.sources).toEqual([{ url: 'https://acme.example', title: 'Acme' }, { url: 'https://news.example', title: 'News' }]);
    expect(result.info.website).toBe(''); // not an http(s) URL
    expect(result.info.recentNews).toHaveLength(5);
    expect(result.searches).toBe(2);
    expect(result.usage).toEqual({ inputTokens: 3000, outputTokens: 300 });
  });

  it('falls back to search results when nothing is cited', async () => {
    create.mockResolvedValueOnce({ stop_reason: 'end_turn', usage, content: [
      ...searchBlocks('s1', [{ type: 'web_search_result', url: 'https://acme.example', title: '' }]),
      { type: 'text', text: 'Notes without citations.' },
    ] });
    const { sources } = await researchCompany({ name: 'Acme' });
    expect(sources).toEqual([{ url: 'https://acme.example', title: 'https://acme.example' }]);
    expect(create.mock.calls[0][0].messages[0].content).not.toContain('Role');
  });

  it('reports search errors, refusals and unreadable output', async () => {
    create.mockResolvedValueOnce({ stop_reason: 'end_turn', usage, content: searchBlocks('s1', { type: 'web_search_tool_result_error', error_code: 'unavailable' }) });
    await expect(researchCompany({ name: 'X' })).rejects.toThrow(/web search error: unavailable/);

    create.mockResolvedValueOnce({ stop_reason: 'end_turn', usage, content: [] });
    await expect(researchCompany({ name: 'X' })).rejects.toThrow(/No information could be gathered about this company\.$/);

    create.mockResolvedValueOnce({ stop_reason: 'refusal', usage, content: [] });
    await expect(researchCompany({ name: 'X' })).rejects.toMatchObject({ status: 422 });

    create.mockResolvedValueOnce({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'notes' }] });
    parse.mockResolvedValueOnce({ parsed_output: null, usage });
    await expect(researchCompany({ name: 'X' })).rejects.toThrow(/could not be read/);
  });

  it('stops resuming after a few paused turns', async () => {
    create.mockResolvedValue({ stop_reason: 'pause_turn', usage, content: [{ type: 'text', text: 'partial ' }] });
    await researchCompany({ name: 'Acme' });
    expect(create).toHaveBeenCalledTimes(4); // first call + 3 resumes
  });

  it('requires an API key', async () => {
    getClient.mockReturnValue(null);
    await expect(researchCompany({ name: 'Acme' })).rejects.toMatchObject({ status: 503 });
  });
});
