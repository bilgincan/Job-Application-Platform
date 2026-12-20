import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.ts';
import { asyncHandler, type AsyncHandler } from '../middleware/asyncHandler.ts';
import { config } from '../config.ts';
import GmailConnection from '../models/GmailConnection.ts';
import EmailMessage, { EMAIL_STATUSES, type EmailMessageDoc, type EmailStatus } from '../models/EmailMessage.ts';
import Application, { type ApplicationDoc } from '../models/Application.ts';
import User from '../models/User.ts';
import { encrypt, decrypt } from '../services/crypto.ts';
import {
  gmailConfigured, buildAuthUrl, exchangeCode, refreshAccessToken, revokeToken, gmailApi, parseMessage, GmailError,
} from '../services/gmail.ts';
import { classifyEmails, type EmailClassification } from '../llm/emailClassifier.ts';
import { llmConfigured, respondLlmError } from '../llm/client.ts';
import { suggest } from '../services/emailSuggestions.ts';
import { llmBudget } from '../llm/usage.ts';

const router = Router();

function respondError(err: unknown, res: Response): boolean {
  if (err instanceof GmailError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return true;
  }
  return respondLlmError(err, res);
}
const h = (fn: AsyncHandler) => asyncHandler(fn, respondError);

const CATEGORY_LABEL: Record<string, string> = {
  application_received: 'Application received',
  interview_invitation: 'Interview invitation',
  assessment: 'Assessment',
  offer: 'Offer',
  rejection: 'Rejection',
  recruiter_outreach: 'Recruiter outreach',
  other_update: 'Update',
};

// ---- OAuth -----------------------------------------------------------------

// Google redirects the browser here (no Authorization header), so the user is
// identified by the signed, short-lived `state` created in /connect.
router.get('/callback', async (req, res) => {
  const back = (params: Record<string, string>) => res.redirect(`${config.clientUrl}/#/applications?${new URLSearchParams(params)}`);
  try {
    if (req.query.error) return back({ gmail: 'error', reason: req.query.error === 'access_denied' ? 'You cancelled the Google sign-in.' : String(req.query.error) });
    const { sub, purpose } = jwt.verify(String(req.query.state || ''), config.jwtSecret) as jwt.JwtPayload;
    if (purpose !== 'gmail-connect') throw new Error('bad state');
    if (!(await User.exists({ _id: sub, deletedAt: null }))) throw new Error('account no longer exists');

    const tokens = await exchangeCode(String(req.query.code || ''));
    const { emailAddress } = await gmailApi(tokens.access_token).profile();
    await GmailConnection.findOneAndUpdate(
      { user: sub },
      { user: sub, email: emailAddress, refreshTokenEnc: encrypt(tokens.refresh_token) },
      { upsert: true }
    );
    back({ gmail: 'connected' });
  } catch (err) {
    console.error('Gmail connect failed:', err instanceof Error ? err.message : err);
    back({ gmail: 'error', reason: err instanceof GmailError ? err.message : 'Connecting Gmail failed. Please try again.' });
  }
});

router.use(requireAuth);

router.get('/status', h(async (req, res) => {
  const conn = await GmailConnection.findOne({ user: req.userId });
  const pending = conn ? await EmailMessage.countDocuments({ user: req.userId, relevant: true, status: 'pending' }) : 0;
  res.json({
    configured: gmailConfigured(),
    aiConfigured: llmConfigured(),
    connected: Boolean(conn),
    email: conn?.email || '',
    lastSyncAt: conn?.lastSyncAt || null,
    pending,
  });
}));

router.get('/connect', h(async (req, res) => {
  if (!gmailConfigured()) return res.status(503).json({ error: 'Gmail is not configured on the server. See README → Gmail integration.' });
  const state = jwt.sign({ sub: req.userId, purpose: 'gmail-connect' }, config.jwtSecret, { expiresIn: '10m' });
  res.json({ url: buildAuthUrl(state) });
}));

router.post('/disconnect', h(async (req, res) => {
  const conn = await GmailConnection.findOne({ user: req.userId });
  if (conn) {
    await revokeToken(decrypt(conn.refreshTokenEnc)); // also removes access on Google's side
    await conn.deleteOne();
  }
  if (req.body?.deleteData) await EmailMessage.deleteMany({ user: req.userId });
  res.json({ ok: true });
}));

// ---- Sync ------------------------------------------------------------------

const syncing = new Set<string>(); // one sync per user at a time

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

router.post('/sync', llmBudget('email_classification'), h(async (req, res) => {
  const conn = await GmailConnection.findOne({ user: req.userId });
  if (!conn) return res.status(400).json({ error: 'Connect Gmail first.' });
  if (!llmConfigured()) return res.status(503).json({ error: 'AI is not configured. Set ANTHROPIC_API_KEY in server/.env to analyze emails.' });
  if (syncing.has(req.userId)) return res.status(409).json({ error: 'A sync is already running.' });
  syncing.add(req.userId);
  try {
    const startedAt = new Date();
    let accessToken: string;
    try {
      accessToken = await refreshAccessToken(decrypt(conn.refreshTokenEnc));
    } catch (err) {
      if (err instanceof GmailError && err.code === 'reconnect') await conn.deleteOne();
      throw err;
    }
    const gmail = gmailApi(accessToken);

    // Look back to a bit before the last sync (or GMAIL_SYNC_DAYS on the first run).
    // Promotions/social/forums tabs, chats, sent mail and drafts are skipped up front.
    const since = conn.lastSyncAt
      ? new Date(conn.lastSyncAt.getTime() - 2 * 86400000)
      : new Date(Date.now() - config.gmailSyncDays * 86400000);
    const query = `after:${Math.floor(since.getTime() / 1000)} -in:chats -in:sent -in:drafts -category:promotions -category:social -category:forums`;
    const ids = await gmail.listMessageIds(query, 1000);

    const done = new Set((await EmailMessage.find({ user: req.userId, gmailId: { $in: ids } }, 'gmailId')).map((m) => m.gmailId));
    const todo = ids.filter((id) => !done.has(id));
    const batch = todo.slice(0, config.gmailMaxPerSync);
    const remaining = todo.length - batch.length;

    const emails = (await mapLimit(batch, 5, (id) => gmail.getMessage(id))).map(parseMessage);
    const { byId, usage, limitReached } = emails.length
      ? await classifyEmails(emails)
      : { byId: new Map<string, EmailClassification>(), usage: null, limitReached: false };

    const docs = [];
    for (const e of emails) {
      const r = byId.get(e.id);
      if (!r) continue; // no result: try again next sync
      if (r.category === 'not_job_related') {
        docs.push({ user: req.userId, gmailId: e.id, relevant: false });
      } else {
        docs.push({
          user: req.userId, gmailId: e.id, relevant: true, threadId: e.threadId,
          from: e.from.slice(0, 300), subject: e.subject.slice(0, 500), receivedAt: e.date,
          category: r.category, company: r.company.slice(0, 200), position: r.position.slice(0, 200),
          summary: r.summary.slice(0, 1000), eventDate: /^\d{4}-\d{2}-\d{2}$/.test(r.eventDate) ? r.eventDate : '',
        });
      }
    }
    if (docs.length) {
      await EmailMessage.insertMany(docs, { ordered: false }).catch((err: { code?: number }) => { if (err.code !== 11000) throw err; });
    }

    // Only move the window forward once everything in it has been processed
    if (remaining === 0 && byId.size === emails.length) conn.lastSyncAt = startedAt;
    await conn.save();

    res.json({
      scanned: emails.length,
      relevant: docs.filter((d) => d.relevant).length,
      discarded: docs.filter((d) => !d.relevant).length,
      remaining: remaining + (emails.length - byId.size),
      usage,
      limitReached, // stopped early because the monthly AI limit was reached
    });
  } finally {
    syncing.delete(req.userId);
  }
}));

// ---- Suggestions -----------------------------------------------------------

function present(email: EmailMessageDoc, applications: ApplicationDoc[]) {
  return {
    id: email.id,
    from: email.from,
    subject: email.subject,
    receivedAt: email.receivedAt,
    category: email.category,
    categoryLabel: CATEGORY_LABEL[email.category ?? ''],
    company: email.company,
    position: email.position,
    summary: email.summary,
    eventDate: email.eventDate,
    status: email.status,
    gmailUrl: `https://mail.google.com/mail/u/0/#all/${email.gmailId}`,
    suggestion: email.status === 'pending' ? suggest(email, applications) : null,
  };
}

const isEmailStatus = (value: unknown): value is EmailStatus =>
  typeof value === 'string' && (EMAIL_STATUSES as readonly string[]).includes(value);

router.get('/events', h(async (req, res) => {
  const status = isEmailStatus(req.query.status) ? req.query.status : 'pending';
  const [emails, applications] = await Promise.all([
    EmailMessage.find({ user: req.userId, relevant: true, status }).sort({ receivedAt: 1 }).limit(200),
    Application.find({ user: req.userId }),
  ]);
  res.json(emails.map((e) => present(e, applications)));
}));

const isoDay = (date: Date | null | undefined) => (date ?? new Date()).toISOString().slice(0, 10);

const note = (email: EmailMessageDoc) =>
  `[${isoDay(email.receivedAt)}] Email – ${CATEGORY_LABEL[email.category ?? '']}: ${email.summary || email.subject}` +
  (email.eventDate ? ` (date: ${email.eventDate})` : '');

async function findEvent(req: Request) {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  return EmailMessage.findOne({ _id: req.params.id, user: req.userId, relevant: true });
}

router.post('/events/:id/apply', h(async (req, res) => {
  const email = await findEvent(req);
  if (!email) return res.status(404).json({ error: 'Email not found' });
  if (email.status !== 'pending') return res.status(409).json({ error: 'This email was already handled.' });

  const applications = await Application.find({ user: req.userId });
  const s = suggest(email, applications);
  let app: ApplicationDoc | undefined;
  if (s.type === 'create') {
    app = await Application.create({
      user: req.userId,
      company: s.company.slice(0, 200),
      position: s.position.slice(0, 200),
      status: s.status,
      appliedDate: email.category === 'application_received' ? isoDay(email.receivedAt) : '',
      notes: note(email),
    });
  } else if (s.type === 'update' || s.type === 'note') {
    app = applications.find((a) => a.id === s.applicationId);
    if (!app) return res.status(404).json({ error: 'Application not found' });
    if (s.type === 'update') app.status = s.to;
    if (s.type === 'update' && s.to === 'applied' && !app.appliedDate) app.appliedDate = isoDay(email.receivedAt);
    app.notes = [app.notes, note(email)].filter(Boolean).join('\n').slice(-5000);
    await app.save();
  }
  email.status = 'applied';
  email.application = app?._id ?? null;
  await email.save();
  res.json({ ok: true, action: s.type, application: app ?? null });
}));

router.post('/events/:id/dismiss', h(async (req, res) => {
  const email = await findEvent(req);
  if (!email) return res.status(404).json({ error: 'Email not found' });
  email.status = 'dismissed';
  await email.save();
  res.json({ ok: true });
}));

export default router;
