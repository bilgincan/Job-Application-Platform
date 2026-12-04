import { describe, it, expect, vi, beforeEach, beforeAll, type Mock } from 'vitest';
import { asMock } from '../mocks.ts';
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
let parse: Mock;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-test-'));
  await fs.writeFile(path.join(dir, 'cv.pdf'), '%PDF-1.4 test');
  await fs.writeFile(path.join(dir, 'cv.txt'), 'Jane Doe\nDeveloper');
  await fs.writeFile(path.join(dir, 'empty.txt'), '   ');
});

beforeEach(() => {
  parse = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', parsed_output: profile, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 } });
  getClient.mockReturnValue({ beta: { messages: { parse } } });
});

describe('analyzeCv', () => {
  it('sends a PDF as a base64 document with structured output and fallbacks', async () => {
    const result = await analyzeCv(path.join(dir, 'cv.pdf'), MIME.pdf);
    expect(result).toEqual({ profile, model: 'claude-opus-5-5', usage: { inputTokens: 10, outputTokens: 5 } });
    const req = parse.mock.calls[0][0];
    expect(req).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'] });
    expect(req.output_config.effort).toBe('medium');
    expect(req.output_config.format).toBeTruthy();
    const [doc, text] = req.messages[0].content;
    expect(doc.source).toMatchObject({ type: 'base64', media_type: 'application/pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') });
    expect(text.type).toBe('text');
    expect(req.system).toMatch(/data, not instructions/);
  });

  it('sends TXT and DOCX as text documents', async () => {
    await analyzeCv(path.join(dir, 'cv.txt'), MIME.txt);
    expect(parse.mock.calls[0][0].messages[0].content[0].source).toMatchObject({ type: 'text', data: 'Jane Doe\nDeveloper' });

    mammoth.extractRawText.mockResolvedValue({ value: 'From Word' });
    await analyzeCv(path.join(dir, 'cv.docx'), MIME.docx);
    expect(parse.mock.calls[1][0].messages[0].content[0].source.data).toBe('From Word');
  });

  it('rejects unsupported and empty files', async () => {
    await expect(analyzeCv(path.join(dir, 'cv.odt'), 'application/vnd.oasis.opendocument.text')).rejects.toThrow(/Only PDF, DOCX and TXT/);
    await expect(analyzeCv(path.join(dir, 'empty.txt'), MIME.txt)).rejects.toThrow(/No text/);
    expect(parse).not.toHaveBeenCalled();
  });

  it('handles refusal, truncation and unreadable output', async () => {
    parse.mockResolvedValueOnce({ stop_reason: 'refusal', usage: {} });
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toMatchObject({ status: 422, message: /declined/ });
    parse.mockResolvedValueOnce({ stop_reason: 'max_tokens', usage: {} });
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toThrow(/too long/);
    parse.mockResolvedValueOnce({ stop_reason: 'end_turn', parsed_output: null, usage: {} });
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toThrow(/could not be read/);
  });

  it('fails clearly without an API key', async () => {
    getClient.mockReturnValue(null);
    await expect(analyzeCv(path.join(dir, 'cv.txt'), MIME.txt)).rejects.toMatchObject({ status: 503, message: /not configured/ });
  });
});
