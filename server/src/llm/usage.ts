// Token usage tracking and monthly limits for Claude calls.
//
// Routes that use AI run behind llmBudget(feature): it refuses the request when the user (or the whole app)
// is over its monthly limit, and otherwise runs the rest of the request in an AsyncLocalStorage context.
// The LLM modules call recordUsage(response) after every API call, which charges the tokens to that
// context's user. Limits are checked before a request (and between email batches), so one request can go
// a little over the limit; the next one is refused.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import AppSettings from '../models/AppSettings.ts';
import LlmUsage, { type LlmFeature } from '../models/LlmUsage.ts';
import User, { type LlmLimitMode } from '../models/User.ts';
import { LlmError, respondLlmError } from './client.ts';

interface LlmContext {
  userId: string;
  impersonatorId?: string;
  feature: LlmFeature;
}

const context = new AsyncLocalStorage<LlmContext>();

/** Runs fn with usage charged to this user and feature (used by llmBudget and in tests). */
export const runWithLlmContext = <T>(ctx: LlmContext, fn: () => T): T => context.run(ctx, fn);

// ---- Periods --------------------------------------------------------------------

/** Limits are per calendar month (UTC). */
export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export const nextMonthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

/** "2026-12" -> its first day (UTC), or null if invalid. */
export function parseMonth(value: unknown): Date | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(value ?? ''));
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)) : null;
}

// ---- Settings and limits --------------------------------------------------------

export interface LlmSettings {
  defaultUserMonthlyLimit: number | null;
  totalMonthlyLimit: number | null;
}

export async function getLlmSettings(): Promise<LlmSettings> {
  const doc = await AppSettings.findOne({ key: 'llm' });
  return { defaultUserMonthlyLimit: doc?.defaultUserMonthlyLimit ?? null, totalMonthlyLimit: doc?.totalMonthlyLimit ?? null };
}

export async function saveLlmSettings(settings: LlmSettings): Promise<LlmSettings> {
  await AppSettings.findOneAndUpdate({ key: 'llm' }, { key: 'llm', ...settings }, { upsert: true });
  return getLlmSettings();
}

export interface LimitInfo {
  limit: number | null; // null = no per-user limit
  source: 'custom' | 'unlimited' | 'default';
}

/** The monthly token limit that applies to a user. */
export function effectiveLimit(user: { llmLimitMode?: LlmLimitMode | null; llmMonthlyLimit?: number | null }, settings: LlmSettings): LimitInfo {
  if (user.llmLimitMode === 'unlimited') return { limit: null, source: 'unlimited' };
  if (user.llmLimitMode === 'custom' && user.llmMonthlyLimit != null) return { limit: user.llmMonthlyLimit, source: 'custom' };
  return { limit: settings.defaultUserMonthlyLimit, source: 'default' };
}

// ---- Usage sums -----------------------------------------------------------------

export interface UsageTotals {
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  calls: number;
}

const EMPTY: UsageTotals = { tokens: 0, inputTokens: 0, outputTokens: 0, webSearches: 0, calls: 0 };

/** Usage totals grouped by `by` (a field name, or null for one overall total). */
export async function sumUsage(match: Record<string, unknown>, by: string | null = null): Promise<Map<string, UsageTotals>> {
  const rows = await LlmUsage.aggregate<{ _id: unknown } & UsageTotals>([
    { $match: match },
    { $group: {
      _id: by ? `$${by}` : null,
      tokens: { $sum: '$totalTokens' }, inputTokens: { $sum: '$inputTokens' }, outputTokens: { $sum: '$outputTokens' },
      webSearches: { $sum: '$webSearches' }, calls: { $sum: 1 },
    } },
  ]);
  return new Map(rows.map(({ _id, ...totals }) => [String(_id), totals]));
}

const inMonth = (start: Date) => ({ createdAt: { $gte: start, $lt: nextMonthStart(start) } });

export interface Budget {
  month: string;
  resetsAt: Date;
  used: number; // this user's tokens this month
  limit: number | null;
  limitSource: LimitInfo['source'];
  remaining: number | null;
  totalUsed: number; // all users this month
  totalLimit: number | null;
  blockedBy: 'user' | 'total' | null;
}

/** This month's usage and limits for one user. */
export async function getBudget(userId: string): Promise<Budget> {
  const start = monthStart();
  const [user, settings, mine, all] = await Promise.all([
    User.findById(userId).select('llmLimitMode llmMonthlyLimit'),
    getLlmSettings(),
    sumUsage({ user: new mongoose.Types.ObjectId(userId), ...inMonth(start) }),
    sumUsage(inMonth(start)),
  ]);
  const { limit, source } = effectiveLimit(user ?? {}, settings);
  const used = mine.get('null')?.tokens ?? 0;
  const totalUsed = all.get('null')?.tokens ?? 0;
  const blockedBy = limit != null && used >= limit ? 'user'
    : settings.totalMonthlyLimit != null && totalUsed >= settings.totalMonthlyLimit ? 'total'
    : null;
  return {
    month: monthKey(start), resetsAt: nextMonthStart(start), used, limit, limitSource: source,
    remaining: limit == null ? null : Math.max(0, limit - used), totalUsed, totalLimit: settings.totalMonthlyLimit, blockedBy,
  };
}

const fmt = (n: number) => n.toLocaleString('en-US');
const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Throws a 429 LlmError (code "llm_limit") when the user may not use AI right now. */
export async function assertBudget(userId: string): Promise<Budget> {
  const budget = await getBudget(userId);
  if (budget.blockedBy === 'user') {
    const message = budget.limit === 0
      ? 'AI features are turned off for your account. Ask an administrator to enable them.'
      : `You've used your AI allowance for this month (${fmt(budget.limit!)} tokens). It resets on ${day(budget.resetsAt)}. Ask an administrator for a higher limit.`;
    throw new LlmError(message, 429, 'llm_limit');
  }
  if (budget.blockedBy === 'total') {
    throw new LlmError(`The AI usage limit for this app has been reached for this month. It resets on ${day(budget.resetsAt)}.`, 429, 'llm_limit');
  }
  return budget;
}

/** For long jobs (e.g. email batches): true when the current context's user is now over a limit. */
export async function budgetExceeded(): Promise<boolean> {
  const ctx = context.getStore();
  if (!ctx) return false;
  return (await getBudget(ctx.userId)).blockedBy !== null;
}

/** Route middleware: checks the budget, then charges all Claude calls in this request to the user and feature. */
export function llmBudget(feature: LlmFeature): RequestHandler {
  return (req, res, next) => {
    assertBudget(req.userId).then(
      () => context.run({ userId: req.userId, impersonatorId: req.impersonatorId, feature }, () => next()),
      (err: unknown) => { if (!respondLlmError(err, res)) next(err); }
    );
  };
}

/** The usage block of a Messages API response (only the fields read here). */
interface ResponseUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
}

/** Charges one API response to the current context. Never throws: tracking must not break the feature. */
export async function recordUsage(response: { model?: string; usage?: ResponseUsage | null } | null | undefined): Promise<void> {
  const ctx = context.getStore();
  const u = response?.usage;
  if (!ctx || !u) return;
  const inputTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  const outputTokens = u.output_tokens ?? 0;
  try {
    await LlmUsage.create({
      user: ctx.userId, impersonator: ctx.impersonatorId ?? null, feature: ctx.feature, model: response?.model ?? '',
      inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, webSearches: u.server_tool_use?.web_search_requests ?? 0,
    });
  } catch (err) {
    console.error('Could not record LLM usage:', err instanceof Error ? err.message : err);
  }
}
