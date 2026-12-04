import { describe, it, expect, beforeAll, vi } from 'vitest';
import { asMock } from '../mocks.ts';
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'superagent';
import { useTestDb, api, registerUser, type TestUser } from '../helpers.ts';

vi.mock('../../src/llm/cvAnalyzer.ts', () => ({ analyzeCv: vi.fn() }));
vi.mock('../../src/llm/documentGenerator.ts', async (importOriginal) => ({ ...(await importOriginal()), generateDocumentContent: vi.fn() }));
const analyzeCv = asMock((await import('../../src/llm/cvAnalyzer.ts')).analyzeCv);
const generateDocumentContent = asMock((await import('../../src/llm/documentGenerator.ts')).generateDocumentContent);
const { LlmError } = await import('../../src/llm/client.ts');

useTestDb();

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
let alice: TestUser;
let bob: TestUser;
beforeAll(async () => {
  alice = await registerUser();
  bob = await registerUser();
});

/** Collects a binary response body into a Buffer. */
const binary = (res: Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (d: Buffer) => chunks.push(d));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

const upload = (user: TestUser, { type = 'cv', label = '', name = 'cv.pdf', mime = 'application/pdf', data = PDF } = {}) =>
  api().post('/api/documents').set(user.auth).field('type', type).field('label', label).attach('file', data, { filename: name, contentType: mime });

describe('documents API', () => {
  it('uploads, lists, renames, serves and deletes a document', async () => {
    const res = await upload(alice, { label: 'Backend EN', name: 'Lebenslauf_Müller.pdf' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'cv', label: 'Backend EN', originalName: 'Lebenslauf_Müller.pdf', size: PDF.length });
    expect(res.body).not.toHaveProperty('storedName');
    const id = res.body.id;

    expect((await api().get('/api/documents').set(alice.auth)).body).toHaveLength(1);

    const renamed = await api().patch(`/api/documents/${id}`).set(alice.auth).send({ label: 'Backend DE', type: 'cover_letter' });
    expect(renamed.body).toMatchObject({ label: 'Backend DE', type: 'cover_letter' });

    const view = await api().get(`/api/documents/${id}/file`).set(alice.auth).buffer(true).parse(binary);
    expect(view.headers['content-type']).toMatch(/application\/pdf/);
    expect(view.headers['content-disposition']).toMatch(/^inline;.*Lebenslauf_M%C3%BCller\.pdf/);
    expect(Buffer.compare(view.body, PDF)).toBe(0);
    const download = await api().get(`/api/documents/${id}/file?download`).set(alice.auth);
    expect(download.headers['content-disposition']).toMatch(/^attachment/);

    const dir = path.join(process.env.UPLOAD_DIR!, alice.user.id);
    expect(fs.readdirSync(dir)).toHaveLength(1);
    expect((await api().delete(`/api/documents/${id}`).set(alice.auth)).status).toBe(204);
    expect(fs.readdirSync(dir)).toHaveLength(0);
  });

  it('rejects bad file types, document types and missing files', async () => {
    expect((await upload(alice, { name: 'x.exe', mime: 'application/x-msdownload' })).body.error).toMatch(/Only PDF/);
    expect((await upload(alice, { type: 'photo' })).body.error).toMatch(/type must be one of/);
    expect((await api().post('/api/documents').set(alice.auth).field('type', 'cv')).body.error).toMatch(/file is required/);
    expect((await upload(alice, { data: Buffer.alloc(10 * 1024 * 1024 + 1) })).body.error).toMatch(/larger than 10 MB/);
  });

  it('keeps documents private', async () => {
    const id = (await upload(alice)).body.id;
    for (const [method, url] of [['get', `/api/documents/${id}/file`], ['patch', `/api/documents/${id}`], ['delete', `/api/documents/${id}`], ['post', `/api/documents/${id}/analyze`], ['get', '/api/documents/nope/file']] as const) {
      expect((await api()[method](url).set(bob.auth)).status).toBe(404);
    }
  });

  it('analyzes a CV into a cleaned proposal without saving it', async () => {
    const id = (await upload(alice)).body.id;
    analyzeCv.mockResolvedValue({
      model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1 },
      profile: {
        headline: ' Dev ', summary: 'Summary',
        experiences: [
          { title: 'Senior', company: 'Acme', location: '', employmentType: '', startDate: '2021-04', endDate: '', description: '' },
          { title: 'Dev', company: 'OldCo', location: '', employmentType: '', startDate: '2018-13', endDate: '2017-01', description: '' },
          { title: '', company: '', location: '', employmentType: '', startDate: '', endDate: '', description: '' },
        ],
        education: [{ school: 'TU', degree: 'BSc', field: '', location: '', startDate: 'unknown', endDate: '2018', grade: '', description: '' }],
        projects: [{ name: 'P', role: '', url: 'not a url', technologies: [], startDate: '', endDate: '', description: '' }],
      },
    });
    const res = await api().post(`/api/documents/${id}/analyze`).set(alice.auth);
    expect(res.status).toBe(200);
    expect(res.body.skipped).toBe(1);
    expect(res.body.proposal.headline).toBe('Dev');
    expect(res.body.proposal.experiences[1]).toMatchObject({ startDate: '2018-01', endDate: '' }); // repaired, end<start cleared
    expect(res.body.proposal.education[0]).toMatchObject({ startDate: '', endDate: '2018-01' });
    expect(res.body.proposal.projects[0].url).toBe('');
    expect((await api().get('/api/profile').set(alice.auth)).body.experiences).toHaveLength(0); // nothing saved

    analyzeCv.mockRejectedValue(new LlmError('AI features are not configured.', 503));
    expect((await api().post(`/api/documents/${id}/analyze`).set(alice.auth)).status).toBe(503);
    analyzeCv.mockRejectedValue(new Error('unexpected'));
    expect((await api().post(`/api/documents/${id}/analyze`).set(alice.auth)).status).toBe(500);
  });
});

describe('POST /api/documents/generate', () => {
  const JD = 'We are hiring a Frontend Engineer to build Vue 3 applications with TypeScript and testing.';
  const headings = { summary: 'Profile', experience: 'Experience', education: 'Education', projects: 'Projects', skills: 'Skills', present: 'Present' };

  it('generates a tailored CV PDF from the profile and saves it as a document', async () => {
    const user = await registerUser({ name: 'Jane Doe' });
    const exp = (await api().post('/api/profile/experiences').set(user.auth).send({ company: 'Acme', title: 'Engineer', startDate: '2021-01' })).body;
    const appId = (await api().post('/api/applications').set(user.auth).send({ company: 'Beta GmbH', position: 'Frontend Engineer' })).body.id;
    generateDocumentContent.mockResolvedValue({ content: {
      language: 'English', headline: 'Frontend Engineer', summary: 'Vue developer.', headings,
      experiences: [{ id: exp.id, bullets: ['Built Vue apps'] }, { id: 'made-up', bullets: ['Invented job'] }],
      education: [], projects: [], skills: [{ category: 'Frontend', items: ['Vue'] }],
    } });

    const res = await api().post('/api/documents/generate').set(user.auth)
      .send({ type: 'cv', jobDescription: JD, company: 'Beta GmbH', position: 'Frontend Engineer', applicationId: appId });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'cv', generated: true, label: 'CV – Beta GmbH – Frontend Engineer', originalName: 'CV_Jane_Doe_Beta_GmbH.pdf', mimeType: 'application/pdf', company: 'Beta GmbH' });
    expect(String(res.body.application)).toBe(appId);

    const [type, job, profile] = generateDocumentContent.mock.calls[0];
    expect(type).toBe('cv');
    expect(job).toMatchObject({ company: 'Beta GmbH', position: 'Frontend Engineer', jobDescription: JD });
    expect(profile.experiences).toHaveLength(1);

    const file = await api().get(`/api/documents/${res.body.id}/file`).set(user.auth).buffer(true).parse(binary);
    expect(file.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await api().get('/api/documents').set(user.auth)).body[0].generated).toBe(true);
  });

  it('generates a cover letter', async () => {
    const user = await registerUser();
    await api().post('/api/profile/education').set(user.auth).send({ school: 'TU', degree: 'BSc' });
    generateDocumentContent.mockResolvedValue({ content: { language: 'English', subject: 'Application', greeting: 'Dear team,', paragraphs: ['One.', 'Two.'], closing: 'Kind regards' } });
    const res = await api().post('/api/documents/generate').set(user.auth).send({ type: 'cover_letter', jobDescription: JD });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'cover_letter', label: 'Cover letter', application: null });
    expect(generateDocumentContent.mock.lastCall?.[1].company).toBe('the company');
  });

  it('validates input and reports AI errors', async () => {
    const user = await registerUser();
    expect((await api().post('/api/documents/generate').set(user.auth).send({ type: 'resume', jobDescription: JD })).status).toBe(400);
    expect((await api().post('/api/documents/generate').set(user.auth).send({ type: 'cv', jobDescription: 'too short' })).body.error).toMatch(/job description/);

    generateDocumentContent.mockRejectedValue(new LlmError('Your "About me" section is empty.', 400));
    const empty = await api().post('/api/documents/generate').set(user.auth).send({ type: 'cv', jobDescription: JD });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toMatch(/About me/);

    generateDocumentContent.mockRejectedValue(new Error('boom'));
    expect((await api().post('/api/documents/generate').set(user.auth).send({ type: 'cv', jobDescription: JD })).status).toBe(500);
    expect((await api().post('/api/documents/generate').send({ type: 'cv', jobDescription: JD })).status).toBe(401);
  });
});
