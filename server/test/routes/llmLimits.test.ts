import { describe, it, expect, beforeAll, vi } from 'vitest';
import { asMock } from '../mocks.ts';
import { useTestDb, api, registerUser, db, type TestUser } from '../helpers.ts';

// The real document generator runs with a fake Claude client, so usage is recorded end to end
vi.mock('../../src/llm/client.ts', async (importOriginal) => ({ ...(await importOriginal()), getClient: vi.fn() }));
vi.mock('../../src/llm/cvAnalyzer.ts', () => ({ analyzeCv: vi.fn() }));
const getClient = asMock((await import('../../src/llm/client.ts')).getClient);
const analyzeCv = asMock((await import('../../src/llm/cvAnalyzer.ts')).analyzeCv);
const { ensureDefaultAdmin } = await import('../../src/services/adminSeed.ts');
const LlmUsage = (await import('../../src/models/LlmUsage.ts')).default;

useTestDb();

const JD = 'We are hiring a Frontend Engineer to build Vue 3 applications with TypeScript and testing.';
const letter = { language: 'English', subject: 'Application', greeting: 'Hi,', paragraphs: ['One.'], closing: 'Bye' };
let admin: { Authorization: string };
let alice: TestUser;

beforeAll(async () => {
  await ensureDefaultAdmin(() => {});
  admin = { Authorization: `Bearer ${(await api().post('/api/auth/login').send({ login: 'admin', password: '$adm23in67' })).body.token}` };
  alice = await registerUser({ name: 'Alice' });
  await api().post('/api/profile/education').set(alice.auth).send({ school: 'TU', degree: 'BSc' });
  getClient.mockReturnValue({ beta: { messages: { parse: vi.fn().mockResolvedValue({
    stop_reason: 'end_turn', model: 'claude-opus-5-5', parsed_output: letter, usage: { input_tokens: 1200, output_tokens: 300 },
  }) } } });
});

const generate = (user: TestUser) => api().post('/api/documents/generate').set(user.auth).send({ type: 'cover_letter', jobDescription: JD });

describe('tracking', () => {
  it('records the tokens of each AI request for the user and feature', async () => {
    expect((await generate(alice)).status).toBe(201);
    const docs = await LlmUsage.find({ user: alice.user.id });
    expect(docs.map((d) => [d.feature, d.totalTokens, d.model])).toEqual([['document_generation', 1500, 'claude-opus-5-5']]);

    const mine = (await api().get('/api/llm/usage').set(alice.auth)).body;
    expect(mine).toMatchObject({ used: 1500, limit: null, remaining: null, blocked: false, byFeature: { document_generation: 1500 } });
    expect(mine.month).toMatch(/^\d{4}-\d{2}$/);
    expect((await api().get('/api/llm/usage')).status).toBe(401);
  });

  it('charges usage during impersonation to the user, noting the admin', async () => {
    const as = { Authorization: `Bearer ${(await api().post(`/api/admin/users/${alice.user.id}/impersonate`).set(admin)).body.token}` };
    expect((await api().post('/api/documents/generate').set(as).send({ type: 'cover_letter', jobDescription: JD })).status).toBe(201);
    const last = await LlmUsage.findOne({ user: alice.user.id }).sort({ createdAt: -1 });
    expect(last?.impersonator).toBeTruthy();
  });
});

describe('admin settings and reports', () => {
  it('saves and validates the app-wide limits', async () => {
    expect((await api().get('/api/admin/llm/settings').set(admin)).body).toEqual({ defaultUserMonthlyLimit: null, totalMonthlyLimit: null });
    const put = (body: object) => api().put('/api/admin/llm/settings').set(admin).send(body);
    expect((await put({ defaultUserMonthlyLimit: 100000, totalMonthlyLimit: '' })).body).toEqual({ defaultUserMonthlyLimit: 100000, totalMonthlyLimit: null });
    for (const bad of [-1, 1.5, 'lots', 1e13]) expect((await put({ defaultUserMonthlyLimit: bad })).status).toBe(400);
    expect((await put({ totalMonthlyLimit: -5 })).body.error).toMatch(/total limit/);
    expect((await api().get('/api/admin/llm/settings').set(alice.auth)).status).toBe(403);
  });

  it('reports usage per user and feature for a month', async () => {
    const res = (await api().get('/api/admin/llm/usage').set(admin)).body;
    expect(res).toMatchObject({ isCurrentMonth: true, total: { tokens: 3000, calls: 2 }, settings: { defaultUserMonthlyLimit: 100000 } });
    expect(res.byFeature.find((f: { feature: string }) => f.feature === 'document_generation')).toMatchObject({ tokens: 3000, calls: 2 });
    expect(res.byFeature).toHaveLength(4);
    expect(res.users[0]).toMatchObject({ name: 'Alice', tokens: 3000, limit: 100000, limitSource: 'default', limitMode: 'default' });
    expect(res.users.find((u: { role: string }) => u.role === 'admin')).toMatchObject({ tokens: 0 });

    const old = (await api().get('/api/admin/llm/usage').query({ month: '2020-01' }).set(admin)).body;
    expect(old).toMatchObject({ month: '2020-01', isCurrentMonth: false, total: { tokens: 0 } });
    expect((await api().get('/api/admin/llm/usage').query({ month: 'January' }).set(admin)).status).toBe(400);
  });

  it('sets per-user limits', async () => {
    const put = (body: object) => api().put(`/api/admin/users/${alice.user.id}/llm-limit`).set(admin).send(body);
    expect((await put({ mode: 'custom', tokens: 5000 })).body).toEqual({ limitMode: 'custom', customLimit: 5000 });
    expect((await put({ mode: 'custom' })).body.error).toMatch(/Enter a token limit/);
    expect((await put({ mode: 'custom', tokens: -1 })).status).toBe(400);
    expect((await put({ mode: 'weekly' })).status).toBe(400);
    expect((await api().put('/api/admin/users/nope/llm-limit').set(admin).send({ mode: 'default' })).status).toBe(404);
    const row = (await api().get('/api/admin/llm/usage').set(admin)).body.users.find((u: { id: string }) => u.id === alice.user.id);
    expect(row).toMatchObject({ limit: 5000, limitSource: 'custom', customLimit: 5000 });
    const log = (await api().get('/api/admin/audit').set(admin)).body.map((e: { action: string; details: string }) => [e.action, e.details]);
    expect(log).toContainEqual(['user.llm_limit', '5,000 tokens per month']);
    expect(log).toContainEqual(['llm.settings', 'default per user: 100,000, total: none']);
  });
});

describe('enforcement', () => {
  it('refuses AI requests once the user is over their limit, without calling Claude', async () => {
    await api().put(`/api/admin/users/${alice.user.id}/llm-limit`).set(admin).send({ mode: 'custom', tokens: 2000 }); // used 3000
    const res = await generate(alice);
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: 'llm_limit', error: /allowance for this month \(2,000 tokens\)/ });

    const doc = (await api().post('/api/documents').set(alice.auth).field('type', 'cv').attach('file', Buffer.from('%PDF-1.4'), { filename: 'cv.pdf', contentType: 'application/pdf' })).body;
    expect((await api().post(`/api/documents/${doc.id}/analyze`).set(alice.auth)).status).toBe(429);
    expect(analyzeCv).not.toHaveBeenCalled();
    expect((await api().post('/api/companies/research').set(alice.auth).send({ name: 'Acme' })).status).toBe(429);
    expect((await api().get('/api/llm/usage').set(alice.auth)).body).toMatchObject({ blocked: true, blockedBy: 'user', remaining: 0 });

    // Non-AI features keep working
    expect((await api().get('/api/applications').set(alice.auth)).status).toBe(200);

    await api().put(`/api/admin/users/${alice.user.id}/llm-limit`).set(admin).send({ mode: 'unlimited' });
    expect((await generate(alice)).status).toBe(201);
  });

  it('pauses AI for everyone when the total limit is reached', async () => {
    const bob = await registerUser({ name: 'Bob' });
    await api().post('/api/profile/education').set(bob.auth).send({ school: 'TU', degree: 'BSc' });
    const used = (await api().get('/api/admin/llm/usage').set(admin)).body.total.tokens;
    await api().put('/api/admin/llm/settings').set(admin).send({ defaultUserMonthlyLimit: null, totalMonthlyLimit: used });
    const res = await generate(bob);
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/limit for this app/);
    await api().put('/api/admin/llm/settings').set(admin).send({ totalMonthlyLimit: null });
    expect((await generate(bob)).status).toBe(201);
    expect(await db().collection('llmusages').countDocuments()).toBe(4); // 3 for Alice, 1 for Bob; refused requests cost nothing
  });
});
