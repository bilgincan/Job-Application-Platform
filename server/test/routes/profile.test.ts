import { describe, it, expect, beforeAll, vi } from 'vitest';
import { useTestDb, api, registerUser, jsonResponse, type TestUser } from '../helpers.ts';

useTestDb();

let user: TestUser;
beforeAll(async () => {
  user = await registerUser();
});

describe('profile API', () => {
  it('creates an empty profile on first access and updates the header', async () => {
    const res = await api().get('/api/profile').set(user.auth);
    expect(res.body).toMatchObject({ headline: '', summary: '', experiences: [], education: [], projects: [] });
    const put = await api().put('/api/profile').set(user.auth).send({ headline: ' Full-stack dev ', summary: 'Hi' });
    expect(put.body).toMatchObject({ headline: 'Full-stack dev', summary: 'Hi' });
  });

  it('adds, edits, sorts and deletes section entries', async () => {
    const add = (body: object) => api().post('/api/profile/experiences').set(user.auth).send(body);
    const old = await add({ company: 'OldCo', title: 'Intern', startDate: '2019-01', endDate: '2020-06' });
    expect(old.status).toBe(201);
    await add({ company: 'Acme', title: 'Engineer', startDate: '2021-03' });
    expect((await api().get('/api/profile').set(user.auth)).body.experiences.map((e: { company: string }) => e.company)).toEqual(['Acme', 'OldCo']);

    const edited = await api().put(`/api/profile/experiences/${old.body.id}`).set(user.auth).send({ company: 'OldCo', title: 'Junior', startDate: '2019-01' });
    expect(edited.body.title).toBe('Junior');
    expect((await api().put(`/api/profile/experiences/${old.body.id}`).set(user.auth).send({ company: '' })).status).toBe(400);

    expect((await api().delete(`/api/profile/experiences/${old.body.id}`).set(user.auth)).status).toBe(204);
    expect((await api().delete(`/api/profile/experiences/${old.body.id}`).set(user.auth)).status).toBe(404);
  });

  it('rejects unknown sections, bad ids and invalid entries', async () => {
    expect((await api().post('/api/profile/hobbies').set(user.auth).send({})).status).toBe(404);
    expect((await api().post('/api/profile/education').set(user.auth).send({ degree: 'BSc' })).status).toBe(400);
    expect((await api().put('/api/profile/education/nope').set(user.auth).send({ school: 'x', degree: 'y' })).status).toBe(404);
    expect((await api().put('/api/profile/education/507f1f77bcf86cd799439011').set(user.auth).send({ school: 'x', degree: 'y' })).status).toBe(404);
    expect((await api().delete('/api/profile/education/nope').set(user.auth)).status).toBe(404);
  });

  it('imports entries in append and replace mode, skipping invalid ones', async () => {
    const fresh = await registerUser();
    const body = {
      mode: 'append', headline: 'From CV', summary: 'Summary',
      experiences: [{ company: 'A', title: 'T', startDate: '2020-01' }, { title: 'missing company' }],
      education: [{ school: 'TU', degree: 'BSc' }],
    };
    let res = await api().post('/api/profile/import').set(fresh.auth).send(body);
    expect(res.body).toMatchObject({ imported: { experiences: 1, education: 1 }, skipped: 1 });
    expect(res.body.profile.headline).toBe('From CV');
    res = await api().post('/api/profile/import').set(fresh.auth).send(body);
    expect(res.body.profile.experiences).toHaveLength(2);
    res = await api().post('/api/profile/import').set(fresh.auth).send({ mode: 'replace', experiences: [{ company: 'B', title: 'T', startDate: '2022-01' }] });
    expect(res.body.profile.experiences.map((e: { company: string }) => e.company)).toEqual(['B']);
    expect(res.body.profile.education).toHaveLength(2); // untouched section kept
  });

  it('previews GitHub repos, saves the username and flags existing projects', async () => {
    const fresh = await registerUser();
    await api().post('/api/profile/projects').set(fresh.auth).send({ name: 'existing', url: 'https://github.com/octo/existing' });
    const repo = (name: string) => ({ name, html_url: `https://github.com/octo/${name}`, description: '', homepage: null, language: 'Go', topics: [], fork: false, archived: false, private: false, stargazers_count: 0, created_at: '2020-01-01T00:00:00Z', pushed_at: '2020-02-01T00:00:00Z' });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ login: 'octo', html_url: 'https://github.com/octo', public_repos: 2 }))
      .mockResolvedValueOnce(jsonResponse([repo('existing'), repo('new-one')])));

    const res = await api().post('/api/profile/github/preview').set(fresh.auth).send({ github: 'https://github.com/octo' });
    expect(res.status).toBe(200);
    expect(res.body.repos.map((r: { project: { name: string }; meta: { alreadyAdded: boolean } }) => [r.project.name, r.meta.alreadyAdded])).toEqual([['existing', true], ['new-one', false]]);
    expect((await api().get('/api/profile').set(fresh.auth)).body.githubUsername).toBe('octo');

    expect((await api().post('/api/profile/github/preview').set(fresh.auth).send({ github: 'bad name' })).status).toBe(400);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, { status: 404 })));
    expect((await api().post('/api/profile/github/preview').set(fresh.auth).send({ github: 'ghost' })).status).toBe(404);
  });
});
