import { describe, it, expect, vi } from 'vitest';
import { useTestDb, db } from '../helpers.ts';
import { config } from '../../src/config.ts';
import { ensureDefaultAdmin } from '../../src/services/adminSeed.ts';
import User from '../../src/models/User.ts';

useTestDb();

describe('ensureDefaultAdmin', () => {
  it('creates the default admin once, with the documented credentials', async () => {
    expect(config.admin).toMatchObject({ username: 'admin', password: '$adm23in67' });
    const log = vi.fn();
    expect(await ensureDefaultAdmin(log)).toBe('created');
    const admin = await User.findOne({ username: 'admin' }).select('+password');
    expect(admin).toMatchObject({ role: 'admin', email: 'admin@job-applications.local', name: 'Administrator' });
    expect(await admin!.comparePassword('$adm23in67')).toBe(true);
    expect(admin!.password).not.toContain('adm23in67'); // stored hashed
    expect(await db().collection('auditlogs').countDocuments({ action: 'admin.seed' })).toBe(1);

    // Second start: nothing new, but a warning while the default password is still in use
    expect(await ensureDefaultAdmin(log)).toBe('exists');
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/still uses the default password/));

    admin!.password = 'a-much-better-password';
    await admin!.save();
    log.mockClear();
    expect(await ensureDefaultAdmin(log)).toBe('exists');
    expect(log).not.toHaveBeenCalled();
  });

  it('does not take over an existing account with the same username or email', async () => {
    await db().collection('users').deleteMany({});
    await User.create({ name: 'Someone', email: 'admin@job-applications.local', password: 'password123' });
    const log = vi.fn();
    expect(await ensureDefaultAdmin(log)).toBe('conflict');
    expect(await User.countDocuments({ role: 'admin' })).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/already used by another account/));
  });
});

describe('default password detection', () => {
  it('also treats a configured ADMIN_PASSWORD as a default password', async () => {
    const { usesDefaultPassword } = await import('../../src/services/adminSeed.ts');
    await db().collection('users').deleteMany({});
    const original = config.admin.password;
    config.admin.password = 'my-initial-secret';
    try {
      const log = vi.fn();
      expect(await ensureDefaultAdmin(log)).toBe('created');
      expect(await ensureDefaultAdmin(log)).toBe('exists');
      expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/still uses the default password/));
      const admin = await User.findOne({ username: 'admin' }).select('+password');
      expect(await usesDefaultPassword(admin)).toBe(true);
      expect(await usesDefaultPassword(null)).toBe(false);
    } finally {
      config.admin.password = original;
    }
  });
});
