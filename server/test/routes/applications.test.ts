import { describe, it, expect, beforeAll } from 'vitest';
import { useTestDb, api, registerUser, type TestUser } from '../helpers.ts';

useTestDb();

let alice: TestUser;
let bob: TestUser;
beforeAll(async () => {
  alice = await registerUser();
  bob = await registerUser();
});

const full = {
  company: 'Acme GmbH', position: 'Frontend Engineer', status: 'interviewing', location: 'Munich', jobUrl: 'https://acme.example/jobs/1',
  appliedDate: '2026-11-20', expectedStartDate: '2027-02-01', currency: 'EUR', salaryExpectation: '75000', salaryOffered: 69000,
  jobDescription: 'Build Vue apps.', notes: '', evil: 'x',
};

describe('applications API', () => {
  it('creates, reads, updates and deletes an application', async () => {
    const created = await api().post('/api/applications').set(alice.auth).send(full);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ company: 'Acme GmbH', salaryExpectation: 75000, status: 'interviewing' });
    expect(created.body).not.toHaveProperty('evil');
    expect(created.body).not.toHaveProperty('user');
    const id = created.body.id;

    expect((await api().get(`/api/applications/${id}`).set(alice.auth)).body.position).toBe('Frontend Engineer');
    expect((await api().get('/api/applications').set(alice.auth)).body).toHaveLength(1);

    const updated = await api().put(`/api/applications/${id}`).set(alice.auth).send({ company: 'Acme GmbH', salaryOffered: '' });
    expect(updated.body).toMatchObject({ position: '', salaryOffered: null, status: 'to_apply' }); // full replace

    const patched = await api().patch(`/api/applications/${id}/status`).set(alice.auth).send({ status: 'offer' });
    expect(patched.body.status).toBe('offer');
    expect((await api().patch(`/api/applications/${id}/status`).set(alice.auth).send({ status: 'nope' })).status).toBe(400);

    expect((await api().delete(`/api/applications/${id}`).set(alice.auth)).status).toBe(204);
    expect((await api().get(`/api/applications/${id}`).set(alice.auth)).status).toBe(404);
  });

  it('validates input', async () => {
    expect((await api().post('/api/applications').set(alice.auth).send({ position: 'x' })).body.error).toBe('company is required');
    expect((await api().post('/api/applications').set(alice.auth).send({ company: 'x', salaryExpectation: -5 })).status).toBe(400);
    const id = (await api().post('/api/applications').set(alice.auth).send({ company: 'Valid' })).body.id;
    expect((await api().put(`/api/applications/${id}`).set(alice.auth).send({ company: '' })).status).toBe(400);
  });

  it('keeps applications private and handles bad ids', async () => {
    const id = (await api().post('/api/applications').set(alice.auth).send({ company: 'Private' })).body.id;
    expect((await api().get(`/api/applications/${id}`).set(bob.auth)).status).toBe(404);
    expect((await api().put(`/api/applications/${id}`).set(bob.auth).send({ company: 'hack' })).status).toBe(404);
    expect((await api().patch(`/api/applications/${id}/status`).set(bob.auth).send({ status: 'offer' })).status).toBe(404);
    expect((await api().delete(`/api/applications/${id}`).set(bob.auth)).status).toBe(404);
    expect((await api().get('/api/applications').set(bob.auth)).body).toHaveLength(0);
    for (const req of [api().get('/api/applications/nope'), api().put('/api/applications/nope'), api().patch('/api/applications/nope/status'), api().delete('/api/applications/nope')]) {
      expect((await req.set(alice.auth).send({ company: 'x', status: 'offer' })).status).toBe(404);
    }
    expect((await api().get('/api/applications')).status).toBe(401);
  });
});
