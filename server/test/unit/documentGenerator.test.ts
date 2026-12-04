import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { asMock } from '../mocks.ts';
import type { CvContent, ProfileInput } from '../../src/llm/documentGenerator.ts';

vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const { generateDocumentContent, resolveCv, assertProfileUsable } = await import('../../src/llm/documentGenerator.ts');

// Partial entries (only some fields), as plain objects with _id like subdocuments
const profile = {
  headline: 'Dev', summary: 'Builds web apps',
  experiences: [{ _id: 'e1', title: 'Engineer', company: 'Acme', startDate: '2021-01', endDate: '', description: 'Built Vue apps', location: '' }],
  education: [{ _id: 'd1', school: 'TU', degree: 'BSc', field: 'CS', startDate: '', endDate: '', grade: '', description: '' }],
  projects: [{ _id: 'p1', name: 'Tracker', technologies: ['Vue'], description: '', url: '' }],
} as unknown as ProfileInput;
const user = { name: 'Jane Doe', email: 'jane@example.com' };
const job = { jobDescription: 'We need a Vue developer with testing experience.', company: 'Beta', position: 'Frontend Engineer' };
let parse: Mock;

beforeEach(() => {
  parse = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', parsed_output: { ok: true }, model: 'claude-opus-5-5', usage: { input_tokens: 50, output_tokens: 20 } });
  getClient.mockReturnValue({ beta: { messages: { parse } } });
});

describe('generateDocumentContent', () => {
  it('sends the job and a compact profile with entry ids, with structured output', async () => {
    const result = await generateDocumentContent('cv', job, profile, user);
    expect(result).toEqual({ content: { ok: true }, model: 'claude-opus-5-5', usage: { inputTokens: 50, outputTokens: 20 } });
    const req = parse.mock.calls[0][0];
    expect(req.output_config.format).toBeTruthy();
    expect(req.fallbacks).toBe('default');
    expect(req.system).toMatch(/Never invent employers/);
    const text = req.messages[0].content;
    expect(text).toContain('<job company="Beta" position="Frontend Engineer">');
    const sent = JSON.parse(text.split('<profile>\n')[1].split('\n</profile>')[0]);
    expect(sent.name).toBe('Jane Doe');
    expect(sent.experiences[0]).toEqual({ id: 'e1', title: 'Engineer', company: 'Acme', startDate: '2021-01', description: 'Built Vue apps' }); // empty fields dropped
    expect(sent.projects[0].technologies).toEqual(['Vue']);
    expect(text).not.toContain('jane@example.com'); // email isn't needed by the model
  });

  it('uses a different task for cover letters', async () => {
    await generateDocumentContent('cover_letter', job, profile, user);
    expect(parse.mock.calls[0][0].messages[0].content).toMatch(/^Write a one-page cover letter/);
  });

  it('rejects empty profiles and handles model failures', async () => {
    const empty = { ...profile, experiences: [], education: [], projects: [] };
    expect(() => assertProfileUsable(empty)).toThrow(/About me/);
    await expect(generateDocumentContent('cv', job, empty, user)).rejects.toMatchObject({ status: 400 });

    for (const [response, match] of [
      [{ stop_reason: 'refusal', usage: {} }, /declined/],
      [{ stop_reason: 'max_tokens', usage: {} }, /too long/],
      [{ stop_reason: 'end_turn', parsed_output: null, usage: {} }, /could not be read/],
    ]) {
      parse.mockResolvedValueOnce(response);
      await expect(generateDocumentContent('cv', job, profile, user)).rejects.toThrow(match);
    }
    getClient.mockReturnValue(null);
    await expect(generateDocumentContent('cv', job, profile, user)).rejects.toMatchObject({ status: 503 });
  });
});

describe('resolveCv', () => {
  it('fills in real profile entries and drops unknown or duplicate ids', () => {
    const cv = resolveCv({
      language: 'English', headline: 'h', summary: 's', headings: {} as CvContent['headings'],
      experiences: [{ id: 'e1', bullets: [' Built Vue apps ', '', 'b2'] }, { id: 'invented', bullets: ['x'] }, { id: 'e1', bullets: ['dup'] }],
      education: [{ id: 'd1', highlight: ' Thesis ' }],
      projects: [{ id: 'p1', bullets: ['Tracker app'] }, { id: 'p9', bullets: [] }],
      skills: [{ category: ' Frontend ', items: ['Vue', ' '] }, { category: 'Empty', items: [] }],
    }, profile);
    expect(cv.experiences).toHaveLength(1);
    expect(cv.experiences[0].entry.company).toBe('Acme');
    expect(cv.experiences[0].bullets).toEqual(['Built Vue apps', 'b2']);
    expect(cv.education[0]).toMatchObject({ highlight: 'Thesis' });
    expect(cv.projects.map((p) => p.entry.name)).toEqual(['Tracker']);
    expect(cv.skills).toEqual([{ category: 'Frontend', items: ['Vue'] }]);
  });
});
