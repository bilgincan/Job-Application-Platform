import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { asMock } from '../mocks.ts';
import { useTestDb, api, registerUser, db, type TestUser } from '../helpers.ts';

vi.mock('../../src/llm/documentGenerator.ts', async (importOriginal) => ({ ...(await importOriginal()), generateDocumentContent: vi.fn() }));
const generateDocumentContent = asMock((await import('../../src/llm/documentGenerator.ts')).generateDocumentContent);
const { config } = await import('../../src/config.ts');
const { ensureDefaultAdmin } = await import('../../src/services/adminSeed.ts');
const { activeRequests } = await import('../../src/middleware/auth.ts');
const { purgeDeletedUsers, settlePurges } = await import('../../src/services/userData.ts');
const User = (await import('../../src/models/User.ts')).default;

useTestDb();

const JD = 'We are hiring a Frontend Engineer to build Vue 3 applications with TypeScript and testing.';
let admin: { Authorization: string };
beforeAll(async () => {
  await ensureDefaultAdmin(() => {});
  admin = { Authorization: `Bearer ${(await api().post('/api/auth/login').send({ login: 'admin', password: '$adm23in67' })).body.token}` };
});

async function userWithProfile(name: string): Promise<TestUser> {
  const u = await registerUser({ name });
  await api().post('/api/profile/education').set(u.auth).send({ school: 'TU', degree: 'BSc' });
  return u;
}
const count = async (collection: string, userId: string) => db().collection(collection).countDocuments({ user: new mongoose.Types.ObjectId(userId) });

describe('deleting an account while its requests are still running', () => {
  it('waits for them and removes what they wrote', async () => {
    const zoe = await userWithProfile('Zoe');
    let release!: () => void;
    generateDocumentContent.mockImplementation(() => new Promise((resolve) => {
      release = () => resolve({ content: { language: 'English', subject: 'S', greeting: 'Hi', paragraphs: ['P'], closing: 'Bye' } });
    }));
    // A slow AI request is in flight...
    const slow = api().post('/api/documents/generate').set(zoe.auth).send({ type: 'cover_letter', jobDescription: JD }).then((r) => r);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(activeRequests(zoe.user.id)).toBe(1);

    // ...when the admin deletes the account
    expect((await api().delete(`/api/admin/users/${zoe.user.id}`).set(admin)).status).toBe(204);
    expect((await api().get('/api/auth/me').set(zoe.auth)).status).toBe(401); // no new requests
    expect((await api().get('/api/admin/users').set(admin)).body.map((u: { name: string }) => u.name)).not.toContain('Zoe');
    expect(await User.exists({ _id: zoe.user.id })).toBeTruthy(); // kept until the running request ends

    // The running request finishes and writes a document and a file
    release();
    expect((await slow).status).toBe(201);
    await settlePurges();
    expect(await User.exists({ _id: zoe.user.id })).toBeNull();
    for (const c of ['documents', 'profiles', 'applications']) expect(await count(c, zoe.user.id)).toBe(0);
    expect(fs.existsSync(path.join(config.uploadDir, zoe.user.id))).toBe(false);
    expect(activeRequests(zoe.user.id)).toBe(0);
  });

  it('finishes deletions interrupted by a restart', async () => {
    const yan = await userWithProfile('Yan');
    await User.updateOne({ _id: yan.user.id }, { deletedAt: new Date() });
    expect(await purgeDeletedUsers()).toBe(1);
    expect(await User.exists({ _id: yan.user.id })).toBeNull();
    expect(await count('profiles', yan.user.id)).toBe(0);
  });

  it('does not let deleted accounts log in or be edited', async () => {
    const xia = await registerUser({ name: 'Xia' });
    await User.updateOne({ _id: xia.user.id }, { deletedAt: new Date() });
    expect((await api().post('/api/auth/login').send({ login: xia.user.email, password: xia.password })).status).toBe(401);
    expect((await api().patch(`/api/admin/users/${xia.user.id}`).set(admin).send({ name: 'x' })).status).toBe(404);
  });
});
