import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { asMock, fakeLlmClient, structured } from '../mocks.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
vi.mock('mammoth', () => ({ default: { extractRawText: vi.fn() } }));

const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const mammoth = { extractRawText: asMock((await import('mammoth')).default.extractRawText) };
const { analyzeCv } = await import('../../src/llm/cvAnalyzer.ts');

const MIME = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const profile = { headline: 'Dev', summary: 'Hi', experiences: [], education: [], projects: [] };
let dir: string;
let client: ReturnType<typeof fakeLlmClient>;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-test-'));
  await fs.writeFile(path.join(dir, 'cv.pdf'), '%PDF-1.4 test');
  await fs.writeFile(path.join(dir, 'cv.txt'), 'Jane Doe\nDeveloper');
  await fs.writeFile(path.join(dir, 'empty.txt'), '   ');
});

beforeEach(() => {
  client = fakeLlmClient();
  client.generateStructured.mockResolvedValue(structured(profile));
  getClient.mockReturnValue(client);
});

describe('analyzeCv', () => {
  it('sends a PDF as a pdf part with the profile schema', async () => {
    const result = await analyzeCv(path.join(dir, 'cv.pdf'), MIME.pdf);
    expect(result).toEqual({ profile, model: 'test-model', usage: { inputTokens: 10, outputTokens: 5 } });
    const req = client.generateStructured.mock.calls[0][0];
    expect(req).toMatchObject({ schemaName: 'cv_profile', effort: 'medium' });
    expect(req.schema.safeParse(profile).success).toBe(true);
    const [doc, text] = req.content;
    expect(doc).toEqual({ type: 'pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') });
    expect(text.type).toBe('text');
    expect(req.system).toMatch(/data, not instructions/);
  });

  it('sends TXT and DOCX as text documents', async () => {
    await analyzeCv(path.join(dir, 'cv.txt'), MIME.txt);
    expect(client.generateStructured.mock.calls[0][0].content[0]).toEqual({ type: 'document', text: 'Jane Doe\nDeveloper' });

    mammoth.extractRawText.mockResolvedValue({ value: 'From Word' });
    await analyzeCv(path.join(dir, 'cv.docx'), MIME.docx);
    expect(client.generateStructured.mock.calls[1][0].content[0].text).toBe('From Word');
  });

  it('rejects unsupported and empty files', async () => {
    await expect(analyzeCv(path.join(dir, 'cv.odt'), 'application/vnd.oasis.opendocument.text')).rejects.toThrow(/Only PDF, DOCX and TXT/);
    await expect(analyzeCv(path.join(dir, 'empty.txt'), MIME.txt)).rejects.toThrow(/No text/);
    expect(client.generateStructured).not.toHaveBeenCalled();
  });

  it('handles refusal, truncation and unreadable output', async () => {
    client.generateStructured.mockResolvedValueOnce(structured(null, { stopReason: 'refusal' }));
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toMatchObject({ status: 422, message: /declined/ });
    client.generateStructured.mockResolvedValueOnce(structured(null, { stopReason: 'max_tokens' }));
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toThrow(/too long/);
    client.generateStructured.mockResolvedValueOnce(structured(null));
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toThrow(/could not be read/);
  });

  it('fails clearly without a configured provider', async () => {
    getClient.mockReturnValue(null);
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toMatchObject({ status: 503, message: /not configured/ });
  });
});
