// Creates the default administrator when the database has no admin yet.
import { config } from '../config.ts';
import AuditLog from '../models/AuditLog.ts';
import User from '../models/User.ts';

/** The built-in default password, plus the configured initial one when ADMIN_PASSWORD overrides it. */
export const BUILTIN_ADMIN_PASSWORD = '$adm23in67';
const defaultPasswords = () => [...new Set([BUILTIN_ADMIN_PASSWORD, config.admin.password])];

/** True if the user (loaded with +password) still uses a default admin password, whatever their username. */
export async function usesDefaultPassword(user: { comparePassword(p: string): Promise<boolean> } | null): Promise<boolean> {
  if (!user) return false;
  for (const p of defaultPasswords()) if (await user.comparePassword(p)) return true;
  return false;
}

export type SeedResult = 'created' | 'exists' | 'conflict';

export async function ensureDefaultAdmin(log: (msg: string) => void = console.log): Promise<SeedResult> {
  const { username, password, email, name } = config.admin;
  const admins = await User.find({ role: 'admin', deletedAt: null }).select('+password');
  if (admins.length) {
    // Check every admin, not only the one named ADMIN_USERNAME: the username may have been changed
    for (const admin of admins) {
      if (await usesDefaultPassword(admin)) {
        log(`WARNING: the admin account "${admin.username || admin.email}" still uses the default password. Change it in the admin dashboard.`);
      }
    }
    return 'exists';
  }
  // Don't take over an existing account that happens to use the admin's username or email
  if (await User.exists({ $or: [{ username }, { email }] })) {
    log(`Could not create the default admin: the username "${username}" or email "${email}" is already used by another account.`);
    return 'conflict';
  }
  const admin = await User.create({ name, email, username, password, role: 'admin' });
  await AuditLog.create({ action: 'admin.seed', actorName: 'system', target: admin._id, targetName: admin.name, details: `Default admin "${username}" created` });
  log(`Created the default admin account "${username}". Log in with it and change the password.`);
  return 'created';
}
