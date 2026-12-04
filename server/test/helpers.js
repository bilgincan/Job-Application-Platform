import { beforeAll, afterAll, inject } from 'vitest';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';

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

let counter = 0;
/** Registers a new user and returns { token, auth (headers), user }. */
export async function registerUser(overrides = {}) {
  const body = { name: 'Test User', email: `user${++counter}-${Date.now()}@example.com`, password: 'password123', ...overrides };
  const res = await api().post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.token, auth: { Authorization: `Bearer ${res.body.token}` }, user: res.body.user, password: body.password };
}

/** A Response-like object for stubbing global fetch. */
export function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
