import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { useTestDb, api, registerUser } from '../helpers.js';

vi.mock('../../src/llm/cvAnalyzer.js', () => ({ analyzeCv: vi.fn() }));
const { analyzeCv } = await import('../../src/llm/cvAnalyzer.js');
const { LlmError } = await import('../../src/llm/client.js');

useTestDb();

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
let alice;
let bob;
beforeAll(async () => {
  alice = await registerUser();
  bob = await registerUser();
});

const upload = (user, { type = 'cv', label = '', name = 'cv.pdf', mime = 'application/pdf', data = PDF } = {}) =>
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

    const view = await api().get(`/api/documents/${id}/file`).set(alice.auth).buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(view.headers['content-type']).toMatch(/application\/pdf/);
    expect(view.headers['content-disposition']).toMatch(/^inline;.*Lebenslauf_M%C3%BCller\.pdf/);
    expect(Buffer.compare(view.body, PDF)).toBe(0);
    const download = await api().get(`/api/documents/${id}/file?download`).set(alice.auth);
    expect(download.headers['content-disposition']).toMatch(/^attachment/);

    const dir = path.join(process.env.UPLOAD_DIR, alice.user.id);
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
    for (const [method, url] of [['get', `/api/documents/${id}/file`], ['patch', `/api/documents/${id}`], ['delete', `/api/documents/${id}`], ['post', `/api/documents/${id}/analyze`], ['get', '/api/documents/nope/file']]) {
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
