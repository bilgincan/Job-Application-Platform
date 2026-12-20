import { describe, it, expect } from 'vitest';
import { useTestDb, db } from '../helpers.ts';
import { LockTimeoutError, withLock } from '../../src/services/locks.ts';

useTestDb();

describe('withLock', () => {
  it('runs critical sections one at a time', async () => {
    const order: string[] = [];
    const section = (name: string) => withLock('k', async () => {
      order.push(`${name}:start`);
      await new Promise((r) => setTimeout(r, 40));
      order.push(`${name}:end`);
      return name;
    });
    expect(await Promise.all([section('a'), section('b'), section('c')])).toEqual(['a', 'b', 'c']);
    for (let i = 0; i < order.length; i += 2) expect(order[i].split(':')[0]).toBe(order[i + 1].split(':')[0]); // never interleaved
    expect(await db().collection('locks').countDocuments()).toBe(0); // released
  });

  it('releases on errors, times out while held, and takes over expired locks', async () => {
    await expect(withLock('k', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await withLock('k', async () => 'free again')).toBe('free again');

    let release!: () => void;
    const holder = withLock('held', () => new Promise<void>((r) => { release = r; }));
    await new Promise((r) => setTimeout(r, 20));
    await expect(withLock('held', async () => 'x', { waitMs: 100 })).rejects.toBeInstanceOf(LockTimeoutError);
    release();
    await holder;

    await db().collection('locks').insertOne({ key: 'stale', owner: 'crashed', lockedUntil: new Date(Date.now() - 1000) });
    expect(await withLock('stale', async () => 'took over')).toBe('took over');
  });
});
