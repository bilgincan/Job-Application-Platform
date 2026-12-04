import { describe, it, expect, vi, beforeEach } from 'vitest';
import { asMock, fakeLlmClient, structured } from '../mocks.ts';

vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const { researchCompany } = await import('../../src/llm/companyResearch.ts');

const info = {
  overview: 'Acme builds software.', industry: 'Software', headquarters: 'Berlin', founded: '2015', size: '400', website: 'acme.example',
  products: ['A'], recentNews: Array.from({ length: 7 }, (_, i) => ({ date: '', headline: `n${i}`, summary: '' })), culture: '', talkingPoints: [], caveats: '',
};
const research = (overrides = {}) => ({
  text: 'Acme is a company. It raised money.',
  sources: [{ url: 'https://acme.example', title: 'Acme' }],
  searches: 2, searchErrors: [], stopReason: 'end', model: 'test-model',
  usage: { inputTokens: 2000, outputTokens: 200 },
  ...overrides,
});
let client: ReturnType<typeof fakeLlmClient>;

beforeEach(() => {
  client = fakeLlmClient();
  client.webResearch.mockResolvedValue(research());
  client.generateStructured.mockResolvedValue(structured(structuredClone(info), { usage: { inputTokens: 1000, outputTokens: 100 } }));
  getClient.mockReturnValue(client);
});

describe('researchCompany', () => {
  it('researches with web search, then structures the notes', async () => {
    const result = await researchCompany({ name: 'Acme', position: 'Dev', location: 'Berlin', jobUrl: 'https://acme.example/jobs/1' });

    const req = client.webResearch.mock.calls[0][0];
    expect(req.maxSearches).toBe(8);
    expect(req.prompt).toContain('Role the user applied for: Dev');
    expect(req.system).toMatch(/data, not instructions/);
    const second = client.generateStructured.mock.calls[0][0];
    expect(second.content).toContain('<research_notes>\nAcme is a company. It raised money.');
    expect(second).toMatchObject({ schemaName: 'company_info', effort: 'low' });

    expect(result.sources).toEqual([{ url: 'https://acme.example', title: 'Acme' }]);
    expect(result.info.website).toBe(''); // not an http(s) URL
    expect(result.info.recentNews).toHaveLength(5);
    expect(result.searches).toBe(2);
    expect(result.usage).toEqual({ inputTokens: 3000, outputTokens: 300 });
  });

  it('leaves out context that is not known', async () => {
    await researchCompany({ name: 'Acme' });
    expect(client.webResearch.mock.calls[0][0].prompt).not.toContain('Role');
  });

  it('reports search errors, refusals and unreadable output', async () => {
    client.webResearch.mockResolvedValueOnce(research({ text: '', searchErrors: ['unavailable'] }));
    await expect(researchCompany({ name: 'X' })).rejects.toThrow(/web search error: unavailable/);

    client.webResearch.mockResolvedValueOnce(research({ text: '  ' }));
    await expect(researchCompany({ name: 'X' })).rejects.toThrow(/No information could be gathered about this company\.$/);

    client.webResearch.mockResolvedValueOnce(research({ stopReason: 'refusal' }));
    await expect(researchCompany({ name: 'X' })).rejects.toMatchObject({ status: 422 });

    client.generateStructured.mockResolvedValueOnce(structured(null));
    await expect(researchCompany({ name: 'X' })).rejects.toThrow(/could not be read/);
  });

  it('requires a configured provider', async () => {
    getClient.mockReturnValue(null);
    await expect(researchCompany({ name: 'Acme' })).rejects.toMatchObject({ status: 503 });
  });
});
