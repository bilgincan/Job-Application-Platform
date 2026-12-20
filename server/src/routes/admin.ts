import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../config.ts';
import { requireAdmin, requireAuth } from '../middleware/auth.ts';
import { asyncHandler as h } from '../middleware/asyncHandler.ts';
import Application from '../models/Application.ts';
import AuditLog, { type AuditAction } from '../models/AuditLog.ts';
import Document from '../models/Document.ts';
import GmailConnection from '../models/GmailConnection.ts';
import User, { LLM_LIMIT_MODES, ROLES, USERNAME_RE, type LlmLimitMode, type Role, type UserDoc } from '../models/User.ts';
import { LLM_FEATURES } from '../models/LlmUsage.ts';
import { effectiveLimit, getLlmSettings, monthKey, monthStart, nextMonthStart, parseMonth, saveLlmSettings, sumUsage } from '../llm/usage.ts';
import { deleteUserData, scheduleUserPurge } from '../services/userData.ts';
import { usesDefaultPassword } from '../services/adminSeed.ts';
import { LockTimeoutError, withLock } from '../services/locks.ts';

const router = Router();
router.use(requireAuth, requireAdmin);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Random password without look-alike characters (for "generate" in add/reset). */
export function generatePassword(length = 14): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#%+=?';
  return Array.from(crypto.randomBytes(length), (b) => alphabet[b % alphabet.length]).join('');
}

async function audit(req: Request, action: AuditAction, target: UserDoc | null, details = '') {
  const actor = await User.findById(req.userId);
  await AuditLog.create({ actor: req.userId, actorName: actor?.name || '', action, target: target?._id ?? null, targetName: target ? `${target.name} <${target.email}>` : '', details });
}

async function findUser(req: Request, res: Response): Promise<UserDoc | null> {
  const user = mongoose.isValidObjectId(req.params.id) ? await User.findOne({ _id: req.params.id, deletedAt: null }) : null;
  if (!user) res.status(404).json({ error: 'User not found' });
  return user;
}

const adminCount = () => User.countDocuments({ role: 'admin', deletedAt: null });

// Changes that can remove admins (role changes, deletions) run one at a time, so two admins can't demote or
// delete each other at the same moment and leave no admin. Inside the lock the acting admin is checked again,
// because they may have lost the role while waiting.
async function asAdminChange(req: Request, res: Response, fn: () => Promise<unknown>): Promise<void> {
  try {
    await withLock('admin-membership', async () => {
      if (!(await User.exists({ _id: req.userId, role: 'admin', deletedAt: null }))) {
        res.status(403).json({ error: 'Administrator access required' });
        return;
      }
      await fn();
    });
  } catch (err) {
    if (err instanceof LockTimeoutError) {
      res.status(503).json({ error: 'Another admin change is in progress. Please try again.' });
      return;
    }
    throw err;
  }
}

/** Validates name/email/username/role from the body. Only fields present are checked (for updates). */
function readFields(body: Record<string, unknown> = {}, { partial }: { partial: boolean }) {
  const out: { name?: string; email?: string; username?: string; role?: Role } = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) return { error: 'Name is required' };
    if (name.length > 100) return { error: 'Name is too long' };
    out.name = name;
  }
  if (!partial || body.email !== undefined) {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return { error: 'A valid email is required' };
    out.email = email;
  }
  if (body.username !== undefined) {
    const username = String(body.username ?? '').trim().toLowerCase();
    if (username && !USERNAME_RE.test(username)) return { error: 'Username must be 3-30 characters: letters, digits, ".", "_" or "-"' };
    out.username = username;
  }
  if (!partial || body.role !== undefined) {
    const role = body.role ?? 'user';
    if (!ROLES.includes(role as Role)) return { error: `role must be one of: ${ROLES.join(', ')}` };
    out.role = role as Role;
  }
  return { data: out };
}

async function conflict(email: string | undefined, username: string | undefined, exceptId?: unknown): Promise<string | null> {
  const not = exceptId ? { _id: { $ne: exceptId } } : {};
  if (email && (await User.exists({ email, ...not }))) return 'An account with this email already exists';
  if (username && (await User.exists({ username, ...not }))) return 'This username is already taken';
  return null;
}

function readPassword(body: Record<string, unknown> = {}): { password: string; generated: boolean } | { error: string } {
  const given = String(body.password ?? '');
  if (!given) return { password: generatePassword(), generated: true };
  if (given.length < 8) return { error: 'Password must be at least 8 characters' };
  return { password: given, generated: false };
}

// ---- Overview ----------------------------------------------------------------

router.get('/status', h(async (req, res) => {
  const me = await User.findById(req.userId).select('+password');
  res.json({ usingDefaultPassword: await usesDefaultPassword(me), users: await User.countDocuments({ deletedAt: null }), admins: await adminCount() });
}));

router.get('/users', h(async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 100);
  const search = q ? { $or: ['name', 'email', 'username'].map((f) => ({ [f]: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } })) } : {};
  const users = await User.find({ deletedAt: null, ...search }).sort({ createdAt: -1 }).limit(500);
  const ids = users.map((u) => u._id);
  const countBy = async (model: typeof Application | typeof Document) => new Map(
    (await model.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([{ $match: { user: { $in: ids } } }, { $group: { _id: '$user', n: { $sum: 1 } } }]))
      .map((r) => [String(r._id), r.n])
  );
  const [apps, docs, gmail] = await Promise.all([
    countBy(Application),
    countBy(Document),
    GmailConnection.find({ user: { $in: ids } }, 'user').then((list) => new Set(list.map((c) => String(c.user)))),
  ]);
  res.json(users.map((u) => ({
    ...u.toPublic(),
    lastLoginAt: u.lastLoginAt ?? null,
    applications: apps.get(u.id) ?? 0,
    documents: docs.get(u.id) ?? 0,
    gmailConnected: gmail.has(u.id),
    isSelf: u.id === req.userId,
  })));
}));

router.get('/audit', h(async (req, res) => {
  res.json(await AuditLog.find().sort({ createdAt: -1 }).limit(100));
}));

// ---- User management ---------------------------------------------------------

router.post('/users', h(async (req, res) => {
  const fields = readFields(req.body, { partial: false });
  if (fields.error !== undefined) return res.status(400).json({ error: fields.error });
  const pw = readPassword(req.body);
  if ('error' in pw) return res.status(400).json({ error: pw.error });
  const { username, ...rest } = fields.data;
  const clash = await conflict(rest.email, username);
  if (clash) return res.status(409).json({ error: clash });

  const user = await User.create({ ...rest, ...(username ? { username } : {}), password: pw.password });
  await audit(req, 'user.create', user, `role: ${user.role}`);
  res.status(201).json({ user: user.toPublic(), generatedPassword: pw.generated ? pw.password : undefined });
}));

router.patch('/users/:id', h((req, res) => asAdminChange(req, res, async () => {
  const user = await findUser(req, res);
  if (!user) return;
  const fields = readFields(req.body, { partial: true });
  if (fields.error !== undefined) return res.status(400).json({ error: fields.error });
  const { name, email, username, role } = fields.data;

  if (role && role !== user.role && user.role === 'admin') {
    if (user.id === req.userId) return res.status(400).json({ error: 'You cannot remove your own admin role.' });
    if ((await adminCount()) <= 1) return res.status(400).json({ error: 'There must be at least one admin.' });
  }
  const clash = await conflict(email !== user.email ? email : undefined, username && username !== user.username ? username : undefined, user._id);
  if (clash) return res.status(409).json({ error: clash });

  const changes: string[] = [];
  if (name !== undefined && name !== user.name) { changes.push('name'); user.name = name; }
  if (email !== undefined && email !== user.email) { changes.push('email'); user.email = email; }
  if (username !== undefined && username !== (user.username || '')) {
    changes.push('username');
    user.username = username || undefined;
  }
  if (role !== undefined && role !== user.role) {
    changes.push(`role → ${role}`);
    user.role = role;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1; // sign out existing sessions with the old role
  }
  if (changes.length) {
    await user.save();
    await audit(req, 'user.update', user, changes.join(', '));
  }
  res.json({ user: user.toPublic() });
})));

router.post('/users/:id/reset-password', h(async (req, res) => {
  const user = await findUser(req, res);
  if (!user) return;
  const pw = readPassword(req.body);
  if ('error' in pw) return res.status(400).json({ error: pw.error });
  user.password = pw.password;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1; // signs the user out everywhere
  await user.save();
  await audit(req, 'user.reset_password', user, pw.generated ? 'generated password' : 'password set by admin');
  // An admin resetting their own password stays signed in with a fresh token
  const token = user.id === req.userId
    ? jwt.sign({ sub: user.id, ver: user.tokenVersion }, config.jwtSecret, { expiresIn: config.jwtExpiresIn })
    : undefined;
  res.json({ ok: true, generatedPassword: pw.generated ? pw.password : undefined, token });
}));

router.delete('/users/:id', h((req, res) => asAdminChange(req, res, async () => {
  const user = await findUser(req, res);
  if (!user) return;
  if (user.id === req.userId) return res.status(400).json({ error: 'You cannot delete your own account.' });
  if (user.role === 'admin' && (await adminCount()) <= 1) return res.status(400).json({ error: 'There must be at least one admin.' });
  // Mark first: their sessions stop working, so no new requests can write data for them
  user.deletedAt = new Date();
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  const deleted = await deleteUserData(user._id);
  await audit(req, 'user.delete', user, `${deleted.applications} applications, ${deleted.documents} documents, ${deleted.emails} emails deleted`);
  void scheduleUserPurge(user.id); // removes what still-running requests write, then the account itself
  res.status(204).end();
})));

// Sign in as another user to see the app as they do. The token is short-lived, names the admin
// (`imp`), and can't be used for admin routes.
router.post('/users/:id/impersonate', h(async (req, res) => {
  const user = await findUser(req, res);
  if (!user) return;
  if (user.id === req.userId) return res.status(400).json({ error: 'You are already signed in as yourself.' });
  if (user.role === 'admin') return res.status(400).json({ error: 'Admins cannot be impersonated.' });
  const admin = await User.findById(req.userId).select('tokenVersion');
  const token = jwt.sign(
    { sub: user.id, ver: user.tokenVersion ?? 0, imp: req.userId, impVer: admin?.tokenVersion ?? 0 },
    config.jwtSecret,
    { expiresIn: config.impersonationExpiresIn }
  );
  await audit(req, 'user.impersonate', user, `session valid for ${config.impersonationExpiresIn}`);
  res.json({ token, user: user.toPublic() });
}));

// ---- AI usage and limits -----------------------------------------------------

const MAX_TOKENS_LIMIT = 1e12;

/** null/"" = no limit; otherwise a whole number of tokens (0 = AI disabled). */
function readLimit(value: unknown, name: string): { value: number | null } | { error: string } {
  if (value === null || value === undefined || value === '') return { value: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_TOKENS_LIMIT) return { error: `${name} must be a whole number of tokens (0 or more), or empty for no limit` };
  return { value: n };
}

router.get('/llm/settings', h(async (req, res) => {
  res.json(await getLlmSettings());
}));

router.put('/llm/settings', h(async (req, res) => {
  const perUser = readLimit(req.body?.defaultUserMonthlyLimit, 'The default limit per user');
  if ('error' in perUser) return res.status(400).json({ error: perUser.error });
  const total = readLimit(req.body?.totalMonthlyLimit, 'The total limit');
  if ('error' in total) return res.status(400).json({ error: total.error });
  const settings = await saveLlmSettings({ defaultUserMonthlyLimit: perUser.value, totalMonthlyLimit: total.value });
  const show = (v: number | null) => (v == null ? 'none' : v.toLocaleString('en-US'));
  await audit(req, 'llm.settings', null, `default per user: ${show(settings.defaultUserMonthlyLimit)}, total: ${show(settings.totalMonthlyLimit)}`);
  res.json(settings);
}));

// Usage for a month (default: the current one): totals, per feature and per user with their limits
router.get('/llm/usage', h(async (req, res) => {
  const start = req.query.month === undefined ? monthStart() : parseMonth(req.query.month);
  if (!start) return res.status(400).json({ error: 'month must be YYYY-MM' });
  const range = { createdAt: { $gte: start, $lt: nextMonthStart(start) } };
  const [settings, total, byFeature, byUser, users] = await Promise.all([
    getLlmSettings(),
    sumUsage(range),
    sumUsage(range, 'feature'),
    sumUsage(range, 'user'),
    User.find({ deletedAt: null }).select('name email username role llmLimitMode llmMonthlyLimit'),
  ]);
  const empty = { tokens: 0, inputTokens: 0, outputTokens: 0, webSearches: 0, calls: 0 };
  const rows = users.map((u) => {
    const usage = byUser.get(u.id) ?? empty;
    const { limit, source } = effectiveLimit(u, settings);
    return {
      id: u.id, name: u.name, email: u.email, username: u.username || '', role: u.role,
      ...usage, limit, limitSource: source, limitMode: u.llmLimitMode || 'default', customLimit: u.llmMonthlyLimit ?? null,
    };
  }).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  res.json({
    month: monthKey(start),
    isCurrentMonth: monthKey(start) === monthKey(),
    resetsAt: nextMonthStart(start),
    settings,
    total: total.get('null') ?? empty,
    byFeature: LLM_FEATURES.map((f) => ({ feature: f, ...(byFeature.get(f) ?? empty) })),
    users: rows,
  });
}));

// Per-user limit: "default" (use the app-wide default), "custom" (tokens) or "unlimited"
router.put('/users/:id/llm-limit', h(async (req, res) => {
  const user = await findUser(req, res);
  if (!user) return;
  const mode = req.body?.mode as LlmLimitMode;
  if (!LLM_LIMIT_MODES.includes(mode)) return res.status(400).json({ error: `mode must be one of: ${LLM_LIMIT_MODES.join(', ')}` });
  let tokens: number | null = null;
  if (mode === 'custom') {
    const limit = readLimit(req.body?.tokens, 'The limit');
    if ('error' in limit) return res.status(400).json({ error: limit.error });
    if (limit.value === null) return res.status(400).json({ error: 'Enter a token limit for a custom limit.' });
    tokens = limit.value;
  }
  user.llmLimitMode = mode;
  user.llmMonthlyLimit = tokens;
  await user.save();
  await audit(req, 'user.llm_limit', user, mode === 'custom' ? `${tokens!.toLocaleString('en-US')} tokens per month` : mode);
  res.json({ limitMode: user.llmLimitMode, customLimit: user.llmMonthlyLimit ?? null });
}));

export default router;
