import { describe, it, expect, beforeAll, vi } from 'vitest';
import { asMock } from '../mocks.ts';
import mongoose from 'mongoose';
import type { EmailClassification } from '../../src/llm/emailClassifier.ts';
import type { ParsedEmail } from '../../src/services/gmail.ts';
import { useTestDb, api, registerUser, jsonResponse, db, type TestUser } from '../helpers.ts';

vi.mock('../../src/llm/emailClassifier.ts', async (importOriginal) => ({ ...(await importOriginal()), classifyEmails: vi.fn() }));
const classifyEmails = asMock((await import('../../src/llm/emailClassifier.ts')).classifyEmails);
const { config } = await import('../../src/config.ts');
const { encrypt } = await import('../../src/services/crypto.ts');
const { GMAIL_SCOPE } = await import('../../src/services/gmail.ts');

useTestDb();

const b64 = (s: string) => Buffer.from(s).toString('base64url');
type MessageId = 'm1' | 'm2' | 'm3' | 'm4' | 'm5';
const INBOX: Record<MessageId, { subject: string; from: string; day: number }> = {
  m1: { subject: 'Invitation to second interview round', from: 'jane@acme.example', day: 1 },
  m2: { subject: 'Your application at Beta', from: 'jobs@beta.example', day: 2 },
  m3: { subject: 'Your weekly digest', from: 'news@site.example', day: 2 },
  m4: { subject: 'We received your application', from: 'no-reply@greenhouse.io', day: 3 },
  m5: { subject: 'Coding challenge', from: 'talent@acme.example', day: 4 },
};
const RESULTS: Record<MessageId, Omit<EmailClassification, 'id'>> = {
  m1: { category: 'interview_invitation', company: 'Acme GmbH', position: 'Frontend Engineer', summary: 'Second round.', eventDate: '2026-12-10' },
  m2: { category: 'rejection', company: 'Beta Inc.', position: '', summary: 'Rejected.', eventDate: 'soon' },
  m3: { category: 'not_job_related', company: '', position: '', summary: '', eventDate: '' },
  m4: { category: 'application_received', company: 'Gamma AG', position: 'Data Engineer', summary: 'Received.', eventDate: '' },
  m5: { category: 'assessment', company: 'Acme', position: '', summary: 'Coding challenge.', eventDate: '' },
};

const classified = (emails: ParsedEmail[]) =>
  new Map(emails.map((e) => [e.id, { id: e.id, ...RESULTS[e.id as MessageId] }]));

/** Fake Google OAuth + Gmail API behind global fetch. */
function fakeGoogle({ refreshOk = true } = {}) {
  const calls: { url: URL; options: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit = {}) => {
    const u = new URL(url);
    calls.push({ url: u, options });
    if (u.href === config.google.tokenUrl) {
      const p = new URLSearchParams(String(options.body));
      if (p.get('grant_type') === 'authorization_code') {
        return p.get('code') === 'good'
          ? jsonResponse({ access_token: 'at-1', refresh_token: 'rt-secret', scope: GMAIL_SCOPE })
          : jsonResponse({ error: 'invalid_grant' }, { status: 400 });
      }
      return refreshOk ? jsonResponse({ access_token: 'at-2' }) : jsonResponse({ error: 'invalid_grant' }, { status: 400 });
    }
    if (u.href.startsWith(config.google.revokeUrl)) return jsonResponse({});
    if (u.pathname.endsWith('/users/me/profile')) return jsonResponse({ emailAddress: 'me@gmail.com' });
    if (u.pathname.endsWith('/users/me/messages')) return jsonResponse({ messages: Object.keys(INBOX).map((id) => ({ id })) });
    const id = u.pathname.split('/').pop() as MessageId;
    const m = INBOX[id];
    return jsonResponse({ id, threadId: `t${id}`, internalDate: String(Date.UTC(2026, 11, m.day)), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: m.from }, { name: 'Subject', value: m.subject }], body: { data: b64(`Body of ${id}`) } } });
  }));
  return calls;
}

async function connect(user: TestUser) {
  const { body } = await api().get('/api/gmail/connect').set(user.auth);
  const state = new URL(body.url).searchParams.get('state');
  return api().get('/api/gmail/callback').query({ code: 'good', state });
}

let user: TestUser;
beforeAll(async () => {
  user = await registerUser();
  await api().post('/api/applications').set(user.auth).send({ company: 'ACME GmbH', position: 'Frontend Engineer', status: 'applied' });
  await api().post('/api/applications').set(user.auth).send({ company: 'Beta', status: 'interviewing' });
});

describe('Gmail connection', () => {
  it('reports status and refuses to connect when not configured', async () => {
    expect((await api().get('/api/gmail/status').set(user.auth)).body).toMatchObject({ configured: true, connected: false, aiConfigured: true });
    const id = config.google.clientId;
    config.google.clientId = '';
    try {
      expect((await api().get('/api/gmail/connect').set(user.auth)).status).toBe(503);
    } finally {
      config.google.clientId = id;
    }
  });

  it('handles cancelled, forged and failed callbacks', async () => {
    fakeGoogle();
    const loc = async (query: Record<string, string>) => decodeURIComponent((await api().get('/api/gmail/callback').query(query)).headers.location).replace(/\+/g, ' ');
    expect(await loc({ error: 'access_denied' })).toMatch(/gmail=error.*cancelled/);
    expect(await loc({ error: 'other' })).toMatch(/gmail=error&reason=other$/);
    expect(await loc({ code: 'good', state: 'forged' })).toMatch(/gmail=error/);
    const { body } = await api().get('/api/gmail/connect').set(user.auth);
    const state = new URL(body.url).searchParams.get('state') ?? '';
    expect(await loc({ code: 'bad', state })).toMatch(/expired or was revoked/);
  });

  it('connects and stores the refresh token encrypted', async () => {
    fakeGoogle();
    const res = await connect(user);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('http://localhost:5173/#/applications?gmail=connected');
    const stored = await db().collection('gmailconnections').findOne({});
    expect(stored?.email).toBe('me@gmail.com');
    expect(JSON.stringify(stored)).not.toContain('rt-secret');
    expect((await api().get('/api/gmail/status').set(user.auth)).body).toMatchObject({ connected: true, email: 'me@gmail.com' });
  });
});

describe('Gmail sync and suggestions', () => {
  it('classifies new mail, keeps only job emails and does not re-analyze', async () => {
    const calls = fakeGoogle();
    classifyEmails.mockImplementation(async (emails: ParsedEmail[]) => ({
      byId: classified(emails),
      usage: { inputTokens: 10, outputTokens: 2 },
    }));
    const res = await api().post('/api/gmail/sync').set(user.auth);
    expect(res.body).toMatchObject({ scanned: 5, relevant: 4, discarded: 1, remaining: 0 });
    const query = calls.find((c) => c.url.pathname.endsWith('/messages'))?.url.searchParams.get('q');
    expect(query).toMatch(/^after:\d+ -in:chats -in:sent -in:drafts -category:promotions -category:social -category:forums$/);

    const irrelevant = await db().collection('emailmessages').findOne({ gmailId: 'm3' });
    expect(irrelevant).not.toHaveProperty('subject');

    classifyEmails.mockClear();
    expect((await api().post('/api/gmail/sync').set(user.auth)).body.scanned).toBe(0);
    expect(classifyEmails).not.toHaveBeenCalled();
    expect((await api().get('/api/gmail/status').set(user.auth)).body.pending).toBe(4);
  });

  it('suggests and applies updates, creating applications and notes', async () => {
    const events = (await api().get('/api/gmail/events').set(user.auth)).body;
    expect(events.map((e: { company: string; suggestion: { type: string } }) => [e.company, e.suggestion.type])).toEqual([
      ['Acme GmbH', 'update'], ['Beta Inc.', 'update'], ['Gamma AG', 'create'], ['Acme', 'update'],
    ]);
    expect(events[1].eventDate).toBe(''); // invalid date dropped
    expect(events[0].gmailUrl).toBe('https://mail.google.com/mail/u/0/#all/m1');

    for (const e of events) expect((await api().post(`/api/gmail/events/${e.id}/apply`).set(user.auth)).status).toBe(200);
    const apps = (await api().get('/api/applications').set(user.auth)).body;
    const byCompany = Object.fromEntries(apps.map((a: { company: string }) => [a.company, a]));
    expect(byCompany['ACME GmbH'].status).toBe('interviewing');
    expect(byCompany['ACME GmbH'].notes).toMatch(/Interview invitation: Second round\. \(date: 2026-12-10\)\n.*Assessment/);
    expect(byCompany.Beta.status).toBe('rejected');
    expect(byCompany['Gamma AG']).toMatchObject({ status: 'applied', appliedDate: '2026-12-03', position: 'Data Engineer' });

    expect((await api().post(`/api/gmail/events/${events[0].id}/apply`).set(user.auth)).status).toBe(409);
    expect((await api().get('/api/gmail/events?status=applied').set(user.auth)).body).toHaveLength(4);
    expect((await api().post('/api/gmail/events/nope/apply').set(user.auth)).status).toBe(404);
  });

  it('dismisses an email and keeps events private', async () => {
    await db().collection('emailmessages').updateOne({ gmailId: 'm2' }, { $set: { status: 'pending' } });
    const [event] = (await api().get('/api/gmail/events').set(user.auth)).body;
    const other = await registerUser();
    expect((await api().post(`/api/gmail/events/${event.id}/dismiss`).set(other.auth)).status).toBe(404);
    expect((await api().post(`/api/gmail/events/${event.id}/dismiss`).set(user.auth)).body.ok).toBe(true);
    expect((await api().get('/api/gmail/events?status=dismissed').set(user.auth)).body).toHaveLength(1);
    expect((await api().post('/api/gmail/sync').set(other.auth)).status).toBe(400); // not connected
  });

  it('asks to reconnect when Google revoked access', async () => {
    fakeGoogle({ refreshOk: false });
    const res = await api().post('/api/gmail/sync').set(user.auth);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('reconnect');
    expect((await api().get('/api/gmail/status').set(user.auth)).body.connected).toBe(false);
  });

  it('requires AI to sync and disconnects with optional data deletion', async () => {
    fakeGoogle();
    await connect(user);
    const key = config.anthropicApiKey;
    config.anthropicApiKey = '';
    try {
      expect((await api().post('/api/gmail/sync').set(user.auth)).status).toBe(503);
    } finally {
      config.anthropicApiKey = key;
    }

    const calls = fakeGoogle();
    expect((await api().post('/api/gmail/disconnect').set(user.auth).send({ deleteData: true })).body.ok).toBe(true);
    expect(calls.some((c) => c.url.href.startsWith(config.google.revokeUrl) && c.url.searchParams.get('token') === 'rt-secret')).toBe(true);
    expect(await db().collection('emailmessages').countDocuments()).toBe(0);
    expect((await api().post('/api/gmail/disconnect').set(user.auth).send({})).body.ok).toBe(true); // idempotent
  });

  it('processes large mailboxes in chunks without moving the sync window', async () => {
    fakeGoogle();
    await connect(user);
    config.gmailMaxPerSync = 2;
    try {
      classifyEmails.mockImplementation(async (emails: ParsedEmail[]) => ({ byId: classified(emails), usage: null }));
      const first = await api().post('/api/gmail/sync').set(user.auth);
      expect(first.body).toMatchObject({ scanned: 2, remaining: 3 });
      expect((await api().get('/api/gmail/status').set(user.auth)).body.lastSyncAt).toBeNull();
    } finally {
      config.gmailMaxPerSync = 200;
    }
    // An encrypted token that no longer decrypts (e.g. JWT_SECRET changed) is a server error, not a crash
    const [iv, , data] = encrypt('x').split('.');
    await db().collection('gmailconnections').updateOne({}, { $set: { refreshTokenEnc: [iv, Buffer.alloc(16).toString('base64'), data].join('.') } });
    expect((await api().post('/api/gmail/sync').set(user.auth)).status).toBe(500);
  });
});
