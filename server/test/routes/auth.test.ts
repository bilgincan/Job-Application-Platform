import { describe, it, expect } from 'vitest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { useTestDb, api, registerUser, db } from '../helpers.ts';

useTestDb();

describe('POST /api/auth/register', () => {
  it('creates a user, hashes the password and returns a token', async () => {
    const res = await api().post('/api/auth/register').send({ name: 'Alice', email: 'Alice@Example.com', password: 'password123' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'Alice', email: 'alice@example.com' });
    expect(res.body.user).not.toHaveProperty('password');
    expect((jwt.verify(res.body.token, 'test-jwt-secret') as jwt.JwtPayload).sub).toBe(String(res.body.user.id));
    const stored = await db().collection('users').findOne({ email: 'alice@example.com' });
    expect(stored?.password).toMatch(/^\$2[aby]\$12\$/);
  });

  it.each([
    [{ email: 'a@b.co', password: 'password123' }, /Name is required/],
    [{ name: 'A', email: 'not-an-email', password: 'password123' }, /valid email/],
    [{ name: 'A', email: 'a@b.co', password: 'short' }, /at least 8/],
  ])('validates input %#', async (body, message) => {
    const res = await api().post('/api/auth/register').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
  });

  it('rejects a duplicate email', async () => {
    await api().post('/api/auth/register').send({ name: 'B', email: 'dup@example.com', password: 'password123' });
    const res = await api().post('/api/auth/register').send({ name: 'B', email: 'DUP@example.com', password: 'password123' });
    expect(res.status).toBe(409);
  });
});

describe('POST /api/auth/login and GET /api/auth/me', () => {
  it('logs in with the right password only', async () => {
    const { user, password } = await registerUser({ email: 'login@example.com' });
    const ok = await api().post('/api/auth/login').send({ email: 'LOGIN@example.com', password });
    expect(ok.status).toBe(200);
    expect(ok.body.user.id).toBe(user.id);

    const wrong = await api().post('/api/auth/login').send({ email: 'login@example.com', password: 'wrong-password' });
    expect(wrong.status).toBe(401);
    const unknown = await api().post('/api/auth/login').send({ email: 'nobody@example.com', password: 'whatever1' });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error).toBe(wrong.body.error); // no hint whether the email exists
    expect((await api().post('/api/auth/login').send({})).status).toBe(400);
  });

  it('returns the current user for a valid token', async () => {
    const { auth, user } = await registerUser();
    const res = await api().get('/api/auth/me').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(user.email);
  });

  it('rejects missing, invalid and orphaned tokens', async () => {
    expect((await api().get('/api/auth/me')).status).toBe(401);
    expect((await api().get('/api/auth/me').set({ Authorization: 'Bearer junk' })).status).toBe(401);
    const orphan = jwt.sign({ sub: new mongoose.Types.ObjectId().toString() }, 'test-jwt-secret');
    expect((await api().get('/api/auth/me').set({ Authorization: `Bearer ${orphan}` })).status).toBe(401);
  });
});
