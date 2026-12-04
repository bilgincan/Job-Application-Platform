import { describe, it, expect, beforeAll, vi } from 'vitest';
import { useTestDb, api, registerUser } from '../helpers.js';

vi.mock('../../src/llm/companyResearch.js', () => ({ researchCompany: vi.fn() }));
const { researchCompany } = await import('../../src/llm/companyResearch.js');
const { LlmError } = await import('../../src/llm/client.js');

useTestDb();

let alice;
let appId;
beforeAll(async () => {
  alice = await registerUser();
  const add = async (body) => (await api().post('/api/applications').set(alice.auth).send(body)).body.id;
  appId = await add({ company: 'ACME GmbH', position: 'Frontend Engineer', status: 'interviewing', location: 'Berlin', jobUrl: 'https://acme.example/jobs/1' });
  await add({ company: 'Acme', position: 'Backend Engineer', status: 'rejected' });
  await add({ company: 'acme gmbh.', position: 'Data Engineer', status: 'applied' });
  await add({ company: 'Acmeco', position: 'Other company', status: 'applied' });
});

describe('companies API', () => {
  it('lists the applications sent to a company with status counts', async () => {
    const res = await api().get('/api/companies').query({ name: 'Acme' }).set(alice.auth);
    expect(res.status).toBe(200);
    expect(res.body.applications.map((a) => a.position).sort()).toEqual(['Backend Engineer', 'Data Engineer', 'Frontend Engineer']);
    expect(res.body.byStatus).toEqual({ interviewing: 1, rejected: 1, applied: 1 });
    expect(res.body.profile).toBeNull();
    expect((await api().get('/api/companies').query({ name: ' ' }).set(alice.auth)).status).toBe(400);
  });

  it('researches a company with the application as context and caches the result', async () => {
    researchCompany.mockResolvedValue({ info: { overview: 'Logistics software', industry: 'Software' }, sources: [{ url: 'https://acme.example', title: 'Acme' }], model: 'm', usage: { inputTokens: 1, outputTokens: 1 }, searches: 2 });
    const res = await api().post('/api/companies/research').set(alice.auth).send({ name: 'ACME GmbH', applicationId: appId });
    expect(res.status).toBe(200);
    expect(res.body.profile.info.industry).toBe('Software');
    expect(researchCompany).toHaveBeenCalledWith({ name: 'ACME GmbH', position: 'Frontend Engineer', location: 'Berlin', jobUrl: 'https://acme.example/jobs/1' });

    const cached = await api().get('/api/companies').query({ name: 'acme' }).set(alice.auth);
    expect(cached.body.profile.sources).toHaveLength(1);

    const other = await registerUser();
    expect((await api().get('/api/companies').query({ name: 'Acme' }).set(other.auth)).body).toMatchObject({ applications: [], profile: null });
  });

  it('handles bad input, errors and concurrent runs', async () => {
    expect((await api().post('/api/companies/research').set(alice.auth).send({})).status).toBe(400);

    researchCompany.mockResolvedValue({ info: {}, sources: [], model: 'm', usage: {}, searches: 0 });
    expect((await api().post('/api/companies/research').set(alice.auth).send({ name: 'Beta', applicationId: 'nope' })).status).toBe(200);
    expect(researchCompany).toHaveBeenLastCalledWith({ name: 'Beta', position: undefined, location: undefined, jobUrl: undefined });

    researchCompany.mockRejectedValue(new LlmError('No information could be gathered.', 502));
    expect((await api().post('/api/companies/research').set(alice.auth).send({ name: 'Errorco' })).status).toBe(502);

    let release;
    researchCompany.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ info: {}, sources: [], model: 'm', usage: {}, searches: 0 }); }));
    const first = api().post('/api/companies/research').set(alice.auth).send({ name: 'Slow' }).then((r) => r);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect((await api().post('/api/companies/research').set(alice.auth).send({ name: 'slow' })).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
  });
});
