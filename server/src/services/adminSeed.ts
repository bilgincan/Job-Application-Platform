// Creates the default administrator when the database has no admin yet.
import { config } from '../config.ts';
import AuditLog from '../models/AuditLog.ts';
import User from '../models/User.ts';

export type SeedResult = 'created' | 'exists' | 'conflict';

export async function ensureDefaultAdmin(log: (msg: string) => void = console.log): Promise<SeedResult> {
  const { username, password, email, name } = config.admin;
  if (await User.exists({ role: 'admin' })) {
    const admin = await User.findOne({ username, role: 'admin' }).select('+password');
    if (admin && (await admin.comparePassword(password)) && password === '$adm23in67') {
      log(`WARNING: the admin account "${username}" still uses the default password. Change it in the admin dashboard.`);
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
