import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { useTestDb, api, registerUser, db, type TestUser } from '../helpers.ts';
import { config } from '../../src/config.ts';
import { ensureDefaultAdmin } from '../../src/services/adminSeed.ts';
import { generatePassword } from '../../src/routes/admin.ts';

useTestDb();

let admin: { auth: { Authorization: string }; id: string };
let alice: TestUser;

const login = (loginName: string, password: string) => api().post('/api/auth/login').send({ login: loginName, password });

beforeAll(async () => {
  await ensureDefaultAdmin(() => {});
  const res = await login('admin', '$adm23in67');
  admin = { auth: { Authorization: `Bearer ${res.body.token}` }, id: res.body.user.id };
  alice = await registerUser({ name: 'Alice' });
});

describe('access control', () => {
  it('logs the default admin in by username and exposes the role', async () => {
    const res = await login('ADMIN', '$adm23in67');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ username: 'admin', role: 'admin' });
    expect((await login('admin', 'wrong-password')).status).toBe(401);
    expect((await api().get('/api/admin/status').set(admin.auth)).body).toMatchObject({ usingDefaultPassword: true, admins: 1 });
  });

  it('rejects non-admins and anonymous requests', async () => {
    expect((await api().get('/api/admin/users').set(alice.auth)).status).toBe(403);
    expect((await api().get('/api/admin/users')).status).toBe(401);
    // A user can't make themselves admin through registration
    const res = await api().post('/api/auth/register').send({ name: 'Eve', email: 'eve@example.com', password: 'password123', role: 'admin' });
    expect(res.body.user.role).toBe('user');
  });

  it('does not accept the Gmail OAuth state token as a session', async () => {
    const state = jwt.sign({ sub: alice.user.id, purpose: 'gmail-connect' }, config.jwtSecret);
    expect((await api().get('/api/auth/me').set({ Authorization: `Bearer ${state}` })).status).toBe(401);
  });
});

describe('user management', () => {
  it('lists users with activity counts and searches', async () => {
    await api().post('/api/applications').set(alice.auth).send({ company: 'Acme' });
    const list = (await api().get('/api/admin/users').set(admin.auth)).body;
    const a = list.find((u: { email: string }) => u.email === alice.user.email);
    expect(a).toMatchObject({ name: 'Alice', role: 'user', applications: 1, documents: 0, gmailConnected: false, isSelf: false });
    expect(list.find((u: { username: string }) => u.username === 'admin').isSelf).toBe(true);
    const found = (await api().get('/api/admin/users').query({ q: 'ALIC' }).set(admin.auth)).body;
    expect(found.map((u: { name: string }) => u.name)).toEqual(['Alice']);
    expect((await api().get('/api/admin/users').query({ q: '(' }).set(admin.auth)).status).toBe(200); // regex-safe
  });

  it('adds users with a given or generated password', async () => {
    const res = await api().post('/api/admin/users').set(admin.auth).send({ name: 'Bob', email: 'BOB@example.com', username: 'Bob.B', password: 'bob-password' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'bob@example.com', username: 'bob.b', role: 'user' });
    expect(res.body.generatedPassword).toBeUndefined();
    expect((await login('bob.b', 'bob-password')).status).toBe(200);

    const gen = await api().post('/api/admin/users').set(admin.auth).send({ name: 'Carol', email: 'carol@example.com', role: 'admin' });
    expect(gen.body.generatedPassword).toHaveLength(14);
    expect((await login('carol@example.com', gen.body.generatedPassword)).body.user.role).toBe('admin');
    expect(generatePassword()).not.toBe(generatePassword());
  });

  it('validates new users', async () => {
    const post = (body: object) => api().post('/api/admin/users').set(admin.auth).send(body);
    expect((await post({ email: 'x@example.com' })).body.error).toMatch(/Name is required/);
    expect((await post({ name: 'X', email: 'nope' })).body.error).toMatch(/valid email/);
    expect((await post({ name: 'X', email: 'x@example.com', username: 'no spaces' })).body.error).toMatch(/Username/);
    expect((await post({ name: 'X', email: 'x@example.com', role: 'root' })).body.error).toMatch(/role/);
    expect((await post({ name: 'X', email: 'x@example.com', password: 'short' })).body.error).toMatch(/8 characters/);
    expect((await post({ name: 'X', email: alice.user.email })).status).toBe(409);
    expect((await post({ name: 'X', email: 'x2@example.com', username: 'admin' })).status).toBe(409);
    expect((await post({ name: 'X'.repeat(101), email: 'x3@example.com' })).body.error).toMatch(/too long/);
  });

  it('updates users and signs them out when the role changes', async () => {
    const bob = await registerUser({ name: 'Bobby' });
    const patch = (body: object) => api().patch(`/api/admin/users/${bob.user.id}`).set(admin.auth).send(body);

    expect((await patch({ name: 'Robert', username: 'robert' })).body.user).toMatchObject({ name: 'Robert', username: 'robert' });
    expect((await api().get('/api/auth/me').set(bob.auth)).status).toBe(200); // still signed in
    expect((await patch({ username: '' })).body.user.username).toBe('');
    expect((await patch({ email: alice.user.email })).status).toBe(409);
    expect((await patch({ email: 'bad' })).status).toBe(400);

    expect((await patch({ role: 'admin' })).body.user.role).toBe('admin');
    expect((await api().get('/api/auth/me').set(bob.auth)).status).toBe(401); // old session ended
    expect((await patch({ role: 'user' })).body.user.role).toBe('user');
    expect((await api().patch('/api/admin/users/nope').set(admin.auth).send({ name: 'x' })).status).toBe(404);
  });

  it('protects the last admin and the admin\'s own account', async () => {
    expect((await api().patch(`/api/admin/users/${admin.id}`).set(admin.auth).send({ role: 'user' })).body.error).toMatch(/own admin role/);
    expect((await api().delete(`/api/admin/users/${admin.id}`).set(admin.auth)).body.error).toMatch(/own account/);
    expect((await api().post(`/api/admin/users/${admin.id}/impersonate`).set(admin.auth)).status).toBe(400);
  });

  it('resets passwords and ends the user\'s sessions', async () => {
    const dave = await registerUser({ name: 'Dave' });
    const res = await api().post(`/api/admin/users/${dave.user.id}/reset-password`).set(admin.auth).send({});
    expect(res.body.generatedPassword).toHaveLength(14);
    expect(res.body.token).toBeUndefined();
    expect((await api().get('/api/auth/me').set(dave.auth)).status).toBe(401);
    expect((await login(dave.user.email, dave.password)).status).toBe(401);
    expect((await login(dave.user.email, res.body.generatedPassword)).status).toBe(200);

    await api().post(`/api/admin/users/${dave.user.id}/reset-password`).set(admin.auth).send({ password: 'chosen-password' });
    expect((await login(dave.user.email, 'chosen-password')).status).toBe(200);
    expect((await api().post(`/api/admin/users/${dave.user.id}/reset-password`).set(admin.auth).send({ password: 'short' })).status).toBe(400);
  });

  it('lets the admin change their own password and stay signed in', async () => {
    const res = await api().post(`/api/admin/users/${admin.id}/reset-password`).set(admin.auth).send({ password: 'new-admin-password' });
    expect(res.body.token).toBeTruthy();
    expect((await api().get('/api/auth/me').set(admin.auth)).status).toBe(401); // the old token is gone
    admin.auth = { Authorization: `Bearer ${res.body.token}` };
    expect((await api().get('/api/admin/status').set(admin.auth)).body.usingDefaultPassword).toBe(false);
    expect((await login('admin', '$adm23in67')).status).toBe(401);
  });
});

describe('deleting users', () => {
  it('deletes the account and all of its data and files', async () => {
    const erin = await registerUser({ name: 'Erin' });
    await api().post('/api/applications').set(erin.auth).send({ company: 'Acme' });
    await api().post('/api/profile/experiences').set(erin.auth).send({ company: 'Acme', title: 'Dev', startDate: '2020-01' });
    await api().post('/api/documents').set(erin.auth).field('type', 'cv').attach('file', Buffer.from('%PDF-1.4'), { filename: 'cv.pdf', contentType: 'application/pdf' });
    const dir = path.join(config.uploadDir, erin.user.id);
    expect(fs.readdirSync(dir)).toHaveLength(1);

    expect((await api().delete(`/api/admin/users/${erin.user.id}`).set(admin.auth)).status).toBe(204);
    expect((await api().get('/api/auth/me').set(erin.auth)).status).toBe(401);
    for (const c of ['applications', 'profiles', 'documents']) {
      expect(await db().collection(c).countDocuments({ user: new mongoose.Types.ObjectId(erin.user.id) })).toBe(0);
    }
    expect(fs.existsSync(dir)).toBe(false);
    expect((await api().delete(`/api/admin/users/${erin.user.id}`).set(admin.auth)).status).toBe(404);
  });

  it('lets one admin delete another, and records everything in the activity log', async () => {
    const helper = (await api().post('/api/admin/users').set(admin.auth).send({ name: 'Helper', email: 'helper@example.com', role: 'admin', password: 'helper-password' })).body.user;
    const helperAuth = { Authorization: `Bearer ${(await login('helper@example.com', 'helper-password')).body.token}` };
    expect((await api().delete(`/api/admin/users/${helper.id}`).set(helperAuth)).body.error).toMatch(/own account/);
    expect((await api().delete(`/api/admin/users/${helper.id}`).set(admin.auth)).status).toBe(204);
    expect((await api().get('/api/admin/users').set(helperAuth)).status).toBe(401); // deleted admin's session ends

    const log = (await api().get('/api/admin/audit').set(admin.auth)).body;
    const actions = log.map((e: { action: string }) => e.action);
    for (const a of ['admin.seed', 'user.create', 'user.update', 'user.reset_password', 'user.delete']) expect(actions).toContain(a);
    expect(log[0]).toMatchObject({ action: 'user.delete', actorName: 'Administrator', targetName: 'Helper <helper@example.com>' });
    expect(JSON.stringify(log)).not.toMatch(/helper-password|chosen-password/); // passwords are never logged
  });
});

describe('impersonation', () => {
  it('signs the admin in as the user with a short, marked session', async () => {
    const grace = await registerUser({ name: 'Grace' });
    await api().post('/api/applications').set(grace.auth).send({ company: 'Grace Co' });
    const res = await api().post(`/api/admin/users/${grace.user.id}/impersonate`).set(admin.auth);
    expect(res.status).toBe(200);
    const claims = jwt.decode(res.body.token) as jwt.JwtPayload;
    expect(claims).toMatchObject({ sub: grace.user.id, imp: admin.id });
    expect(claims.exp! - claims.iat!).toBe(3600);

    const as = { Authorization: `Bearer ${res.body.token}` };
    expect((await api().get('/api/auth/me').set(as)).body).toMatchObject({ user: { name: 'Grace' }, impersonator: { id: admin.id, name: 'Administrator' } });
    expect((await api().get('/api/applications').set(as)).body.map((a: { company: string }) => a.company)).toEqual(['Grace Co']);
    expect((await api().get('/api/admin/users').set(as)).status).toBe(403); // no admin rights while impersonating
    expect((await api().get('/api/auth/me').set(grace.auth)).body.impersonator).toBeNull();

    const log = (await api().get('/api/admin/audit').set(admin.auth)).body;
    expect(log[0]).toMatchObject({ action: 'user.impersonate', targetName: `Grace <${grace.user.email}>` });
  });

  it('refuses to impersonate admins and ends sessions whose admin lost the role', async () => {
    const other = (await api().post('/api/admin/users').set(admin.auth).send({ name: 'Ivy', email: 'ivy@example.com', role: 'admin', password: 'ivy-password' })).body.user;
    expect((await api().post(`/api/admin/users/${other.id}/impersonate`).set(admin.auth)).body.error).toMatch(/cannot be impersonated/);

    // Ivy impersonates Hank, then Ivy is demoted: the impersonation session stops working
    const hank = await registerUser({ name: 'Hank' });
    const ivyAuth = { Authorization: `Bearer ${(await login('ivy@example.com', 'ivy-password')).body.token}` };
    const token = (await api().post(`/api/admin/users/${hank.user.id}/impersonate`).set(ivyAuth)).body.token;
    expect((await api().get('/api/auth/me').set({ Authorization: `Bearer ${token}` })).status).toBe(200);
    await api().patch(`/api/admin/users/${other.id}`).set(admin.auth).send({ role: 'user' });
    expect((await api().get('/api/auth/me').set({ Authorization: `Bearer ${token}` })).status).toBe(401);
    expect((await api().post('/api/admin/users/nope/impersonate').set(admin.auth)).status).toBe(404);
  });
});

describe('review fixes', () => {
  it('ends impersonation sessions when the admin\'s password is reset', async () => {
    const kim = await registerUser({ name: 'Kim' });
    const second = (await api().post('/api/admin/users').set(admin.auth).send({ name: 'Lea', email: 'lea@example.com', role: 'admin', password: 'lea-password' })).body.user;
    const leaAuth = { Authorization: `Bearer ${(await login('lea@example.com', 'lea-password')).body.token}` };
    const token = (await api().post(`/api/admin/users/${kim.user.id}/impersonate`).set(leaAuth)).body.token;
    const as = { Authorization: `Bearer ${token}` };
    expect((await api().get('/api/auth/me').set(as)).status).toBe(200);
    // Lea's account is compromised: the first admin resets her password
    await api().post(`/api/admin/users/${second.id}/reset-password`).set(admin.auth).send({});
    expect((await api().get('/api/auth/me').set(as)).status).toBe(401);
    expect((await api().get('/api/applications').set(as)).body.error).toMatch(/impersonation session is no longer valid/);
  });

  it('never leaves the app without an admin when admins demote or delete each other at once', async () => {
    const mk = async (name: string) => {
      const u = (await api().post('/api/admin/users').set(admin.auth).send({ name, email: `${name.toLowerCase()}@example.com`, role: 'admin', password: 'admin-pass-123' })).body.user;
      return { id: u.id, auth: { Authorization: `Bearer ${(await login(`${name.toLowerCase()}@example.com`, 'admin-pass-123')).body.token}` } };
    };
    const [a, b] = [await mk('Max'), await mk('Noa')];
    // Leave only Max and Noa as admins
    await mongoose.connection.db!.collection('users').updateMany({ role: 'admin', _id: { $nin: [a.id, b.id].map((id) => new mongoose.Types.ObjectId(id)) } }, { $set: { role: 'user' } });
    const [r1, r2] = await Promise.all([
      api().patch(`/api/admin/users/${b.id}`).set(a.auth).send({ role: 'user' }),
      api().patch(`/api/admin/users/${a.id}`).set(b.auth).send({ role: 'user' }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 403]); // the second one is no longer an admin
    expect(await mongoose.connection.db!.collection('users').countDocuments({ role: 'admin', deletedAt: null })).toBe(1);

    // Same with deletions: re-promote and let both delete each other at once
    const survivor = r1.status === 200 ? a : b;
    const other = survivor === a ? b : a;
    await mongoose.connection.db!.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(other.id) }, { $set: { role: 'admin' }, $inc: { tokenVersion: 1 } });
    const otherAuth = { Authorization: `Bearer ${(await login(other === a ? 'max@example.com' : 'noa@example.com', 'admin-pass-123')).body.token}` };
    const [d1, d2] = await Promise.all([
      api().delete(`/api/admin/users/${other.id}`).set(survivor.auth),
      api().delete(`/api/admin/users/${survivor.id}`).set(otherAuth),
    ]);
    // One deletion wins. The other admin is then refused: 401 if they were deleted first, 403 if they lost the role
    const statuses = [d1.status, d2.status];
    expect(statuses.filter((x) => x === 204)).toHaveLength(1);
    expect(statuses.find((x) => x !== 204)).toBeOneOf([401, 403]);
    expect(await mongoose.connection.db!.collection('users').countDocuments({ role: 'admin', deletedAt: null })).toBe(1);
    // restore the default admin for later tests
    await mongoose.connection.db!.collection('users').updateOne({ username: 'admin' }, { $set: { role: 'admin' } });
  });

  it('detects the default password whatever the admin\'s username is', async () => {
    const res = await api().post('/api/admin/users').set(admin.auth).send({ name: 'Old', email: 'old@example.com', username: 'renamed', role: 'admin', password: '$adm23in67' });
    const oldAuth = { Authorization: `Bearer ${(await login('renamed', '$adm23in67')).body.token}` };
    expect((await api().get('/api/admin/status').set(oldAuth)).body.usingDefaultPassword).toBe(true);
    const log = vi.fn();
    await ensureDefaultAdmin(log);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/"renamed" still uses the default password/));
    await api().delete(`/api/admin/users/${res.body.user.id}`).set(admin.auth);
  });
});
