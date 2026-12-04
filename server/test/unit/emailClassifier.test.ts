import { describe, it, expect, vi, beforeEach } from 'vitest';
import { asMock, fakeLlmClient, structured } from '../mocks.ts';

vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const { classifyEmails, EMAIL_CATEGORIES } = await import('../../src/llm/emailClassifier.ts');

const email = (i: number, text = 'body') => ({ id: `m${i}`, from: 'a@b.c', subject: `Subject ${i}`, date: new Date('2026-12-01'), text });
const ids = (content: string) => [...content.matchAll(/<email id="([^"]+)">/g)].map((m) => m[1]);

let client: ReturnType<typeof fakeLlmClient>;
let parse: ReturnType<typeof fakeLlmClient>['generateStructured'];
beforeEach(() => {
  client = fakeLlmClient();
  parse = client.generateStructured;
  // Classify every email in the request as a rejection from "Acme"
  parse.mockImplementation(async (req) => structured(
    { results: ids(req.content).map((id) => ({ id, category: 'rejection', company: 'Acme', position: '', summary: 's', eventDate: '' })) },
    { usage: { inputTokens: 100, outputTokens: 10 } },
  ));
  getClient.mockReturnValue(client);
});

describe('classifyEmails', () => {
  it('classifies in batches of 10 and sums usage', async () => {
    const emails = Array.from({ length: 23 }, (_, i) => email(i));
    const { byId, usage } = await classifyEmails(emails);
    expect(parse).toHaveBeenCalledTimes(3);
    expect(byId.size).toBe(23);
    expect(byId.get('m5')?.category).toBe('rejection');
    expect(usage).toEqual({ inputTokens: 300, outputTokens: 30 });
    const req = parse.mock.calls[0][0];
    expect(req).toMatchObject({ effort: 'low', schemaName: 'email_classification' });
    expect(req.system).toMatch(/not_job_related/);
    expect(EMAIL_CATEGORIES).toContain('not_job_related');
  });

  it('shortens long bodies and ignores results for unknown ids', async () => {
    parse.mockImplementationOnce(async (req) => {
      expect(req.content).toContain('[…email shortened]');
      return structured({ results: [
        { id: 'm0', category: 'offer', company: 'X', position: '', summary: '', eventDate: '' },
        { id: 'injected', category: 'offer', company: '', position: '', summary: '', eventDate: '' },
      ] });
    });
    const { byId } = await classifyEmails([email(0, 'x'.repeat(7000))]);
    expect([...byId.keys()]).toEqual(['m0']);
  });

  it('skips a refused batch (retried next sync) and fails on unreadable output', async () => {
    parse.mockResolvedValueOnce(structured(null, { stopReason: 'refusal' }));
    expect((await classifyEmails([email(1)])).byId.size).toBe(0);
    parse.mockResolvedValueOnce(structured(null));
    await expect(classifyEmails([email(1)])).rejects.toThrow(/could not be read/);
  });

  it('requires a configured provider', async () => {
    getClient.mockReturnValue(null);
    await expect(classifyEmails([email(1)])).rejects.toMatchObject({ status: 503 });
  });
});
