// A small mutex stored in MongoDB, so a critical section runs one at a time even with several server processes.
// A lock expires after `ttlMs`, so a crashed holder can't block forever.
import crypto from 'node:crypto';
import Lock from '../models/Lock.ts';

export class LockTimeoutError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withLock<T>(key: string, fn: () => Promise<T>, { ttlMs = 15_000, waitMs = 10_000 } = {}): Promise<T> {
  // The unique index on "key" is what makes acquiring atomic: make sure it exists before relying on it
  // (Mongoose builds indexes in the background, so on a fresh database the first calls could race it)
  await Lock.init();
  const owner = crypto.randomUUID();
  const deadline = Date.now() + waitMs;
  for (;;) {
    const now = new Date();
    try {
      // Takes a free or expired lock; when it's held, the upsert hits the unique key and throws E11000
      const doc = await Lock.findOneAndUpdate(
        { key, lockedUntil: { $lte: now } },
        { $set: { owner, lockedUntil: new Date(now.getTime() + ttlMs) } },
        { upsert: true, returnDocument: 'after' }
      );
      if (doc?.owner === owner) break;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
    }
    if (Date.now() > deadline) throw new LockTimeoutError(`Timed out waiting for lock "${key}"`);
    await sleep(25 + Math.random() * 50);
  }
  try {
    return await fn();
  } finally {
    await Lock.deleteOne({ key, owner });
  }
}
