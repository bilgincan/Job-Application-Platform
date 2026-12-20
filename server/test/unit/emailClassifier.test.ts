import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { asMock } from '../mocks.ts';

vi.mock('../../src/llm/usage.ts', () => ({ recordUsage: vi.fn(), budgetExceeded: vi.fn().mockResolvedValue(false) }));
vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const { classifyEmails, EMAIL_CATEGORIES } = await import('../../src/llm/emailClassifier.ts');

const email = (i: number, text = 'body') => ({ id: `m${i}`, from: 'a@b.c', subject: `Subject ${i}`, date: new Date('2026-12-01'), text });
const ids = (content: string) => [...content.matchAll(/<email id="([^"]+)">/g)].map((m) => m[1]);

let parse: Mock;
beforeEach(() => {
  // Classify every email in the request as a rejection from "Acme"
  parse = vi.fn(async (req) => ({
    stop_reason: 'end_turn',
    parsed_output: { results: ids(req.messages[0].content).map((id) => ({ id, category: 'rejection', company: 'Acme', position: '', summary: 's', eventDate: '' })) },
    usage: { input_tokens: 100, output_tokens: 10 },
  }));
  getClient.mockReturnValue({ beta: { messages: { parse } } });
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
    expect(req.output_config.effort).toBe('low');
    expect(req.system).toMatch(/not_job_related/);
    expect(EMAIL_CATEGORIES).toContain('not_job_related');
  });

  it('shortens long bodies and ignores results for unknown ids', async () => {
    parse.mockImplementationOnce(async (req) => {
      expect(req.messages[0].content).toContain('[…email shortened]');
      return {
        stop_reason: 'end_turn',
        parsed_output: { results: [{ id: 'm0', category: 'offer', company: 'X', position: '', summary: '', eventDate: '' }, { id: 'injected', category: 'offer', company: '', position: '', summary: '', eventDate: '' }] },
        usage: { input_tokens: 1, output_tokens: 1 },
      };
    });
    const { byId } = await classifyEmails([email(0, 'x'.repeat(7000))]);
    expect([...byId.keys()]).toEqual(['m0']);
  });

  it('skips a refused batch (retried next sync) and fails on unreadable output', async () => {
    parse.mockResolvedValueOnce({ stop_reason: 'refusal', usage: { input_tokens: 1, output_tokens: 0 } });
    expect((await classifyEmails([email(1)])).byId.size).toBe(0);
    parse.mockResolvedValueOnce({ stop_reason: 'end_turn', parsed_output: null, usage: { input_tokens: 1, output_tokens: 0 } });
    await expect(classifyEmails([email(1)])).rejects.toThrow(/could not be read/);
  });

  it('requires an API key', async () => {
    getClient.mockReturnValue(null);
    await expect(classifyEmails([email(1)])).rejects.toMatchObject({ status: 503 });
  });
});

describe('monthly AI limit', () => {
  it('stops between batches when the limit is reached and reports it', async () => {
    const usage = await import('../../src/llm/usage.ts');
    asMock(usage.budgetExceeded).mockResolvedValue(true);
    const { byId, limitReached } = await classifyEmails(Array.from({ length: 23 }, (_, i) => email(i)));
    expect(limitReached).toBe(true);
    expect(parse).toHaveBeenCalledTimes(1); // only the first batch ran
    expect(byId.size).toBe(10);
    expect(usage.recordUsage).toHaveBeenCalledTimes(1);
  });
});

describe('budget check between batches', () => {
  it('does not take a batch that another worker already took while it waited', async () => {
    const usage = await import('../../src/llm/usage.ts');
    asMock(usage.budgetExceeded).mockImplementation(() => new Promise((r) => setTimeout(() => r(false), 20)));
    const { byId, limitReached } = await classifyEmails(Array.from({ length: 15 }, (_, i) => email(i))); // 2 batches, 3 workers
    expect(limitReached).toBe(false);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(byId.size).toBe(15);
  });
});
