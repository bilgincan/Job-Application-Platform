import { beforeAll, afterAll, inject } from 'vitest';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.ts';

/** Connects mongoose to a fresh database for this test file and drops it afterwards. */
export function useTestDb() {
  beforeAll(async () => {
    await mongoose.connect(inject('mongoUri'), { dbName: `test-${crypto.randomUUID()}` });
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
}

export const api = () => request(app);

/** The test database (connected by useTestDb). */
export const db = () => {
  if (!mongoose.connection.db) throw new Error('not connected: call useTestDb() first');
  return mongoose.connection.db;
};

let counter = 0;
/** Registers a new user and returns { token, auth (headers), user }. */
export async function registerUser(overrides: Record<string, string> = {}) {
  const body = { name: 'Test User', email: `user${++counter}-${Date.now()}@example.com`, password: 'password123', ...overrides };
  const res = await api().post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const token: string = res.body.token;
  const user: { id: string; name: string; email: string } = res.body.user;
  return { token, auth: { Authorization: `Bearer ${token}` }, user, password: body.password };
}

export type TestUser = Awaited<ReturnType<typeof registerUser>>;

/** A Response-like object for stubbing global fetch. */
export function jsonResponse(body: unknown, { status = 200, headers = {} }: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
