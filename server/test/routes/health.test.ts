import { describe, it, expect } from 'vitest';
import { useTestDb, api } from '../helpers.ts';

useTestDb();

describe('health and status endpoints', () => {
  it('reports the API and database as up', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'connected' });
  });

  it('reports whether AI is configured without exposing the key', async () => {
    const res = await api().get('/api/llm/status');
    expect(res.body).toEqual({ configured: true, provider: 'anthropic', model: 'claude-opus-5-5' });
    expect(JSON.stringify(res.body)).not.toContain('sk-ant');
  });
});
