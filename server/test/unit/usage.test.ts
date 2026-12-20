import { describe, it, expect, beforeAll, vi } from 'vitest';
import mongoose from 'mongoose';
import { useTestDb, db } from '../helpers.ts';
import User from '../../src/models/User.ts';
import LlmUsage, { type LlmFeature } from '../../src/models/LlmUsage.ts';
import {
  assertBudget, budgetExceeded, effectiveLimit, getBudget, monthKey, monthStart, nextMonthStart, parseMonth,
  recordUsage, runWithLlmContext, saveLlmSettings,
} from '../../src/llm/usage.ts';

useTestDb();

let userId: string;
beforeAll(async () => {
  userId = (await User.create({ name: 'Ann', email: 'ann@example.com', password: 'password123' })).id;
});

const ctx = (feature: LlmFeature = 'cv_analysis', impersonatorId?: string) => ({ userId, feature, impersonatorId });

describe('periods', () => {
  it('uses calendar months in UTC', () => {
    const d = new Date('2026-12-31T23:30:00Z');
    expect(monthStart(d).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(nextMonthStart(d).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(monthKey(monthStart(d))).toBe('2026-12');
    expect(parseMonth('2026-02')?.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(parseMonth('2026-13')).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
  });
});

describe('effectiveLimit', () => {
  const settings = { defaultUserMonthlyLimit: 1000, totalMonthlyLimit: null };
  it('uses the custom limit, unlimited, or the default', () => {
    expect(effectiveLimit({ llmLimitMode: 'custom', llmMonthlyLimit: 50 }, settings)).toEqual({ limit: 50, source: 'custom' });
    expect(effectiveLimit({ llmLimitMode: 'custom', llmMonthlyLimit: 0 }, settings)).toEqual({ limit: 0, source: 'custom' });
    expect(effectiveLimit({ llmLimitMode: 'unlimited' }, settings)).toEqual({ limit: null, source: 'unlimited' });
    expect(effectiveLimit({ llmLimitMode: 'default' }, settings)).toEqual({ limit: 1000, source: 'default' });
    expect(effectiveLimit({ llmLimitMode: 'custom', llmMonthlyLimit: null }, settings)).toEqual({ limit: 1000, source: 'default' });
    expect(effectiveLimit({}, { defaultUserMonthlyLimit: null, totalMonthlyLimit: null }).limit).toBeNull();
  });
});

describe('recordUsage', () => {
  it('charges a response to the current user and feature, including cache tokens and web searches', async () => {
    const admin = new mongoose.Types.ObjectId().toString();
    await runWithLlmContext(ctx('company_research', admin), () => recordUsage({
      model: 'claude-opus-5-5',
      usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 5, cache_read_input_tokens: 7, server_tool_use: { web_search_requests: 3 } },
    }));
    const doc = await LlmUsage.findOne({ feature: 'company_research' });
    expect(doc).toMatchObject({ inputTokens: 112, outputTokens: 20, totalTokens: 132, webSearches: 3, model: 'claude-opus-5-5' });
    expect(String(doc!.user)).toBe(userId);
    expect(String(doc!.impersonator)).toBe(admin);
  });

  it('ignores calls outside a request context or without usage, and never throws', async () => {
    const before = await LlmUsage.countDocuments();
    await recordUsage({ usage: { input_tokens: 1, output_tokens: 1 } });
    await runWithLlmContext(ctx(), () => recordUsage({ model: 'm' }));
    await runWithLlmContext(ctx(), () => recordUsage(null));
    expect(await LlmUsage.countDocuments()).toBe(before);

    vi.spyOn(LlmUsage, 'create').mockRejectedValueOnce(new Error('db down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(runWithLlmContext(ctx(), () => recordUsage({ usage: { input_tokens: 1, output_tokens: 1 } }))).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('Could not record LLM usage:', 'db down');
  });
});

describe('budgets', () => {
  it('reports usage this month and blocks at the user or total limit', async () => {
    await db().collection('llmusages').deleteMany({});
    await LlmUsage.create([
      { user: userId, feature: 'cv_analysis', inputTokens: 600, outputTokens: 0, totalTokens: 600 },
      { user: userId, feature: 'cv_analysis', inputTokens: 999, outputTokens: 0, totalTokens: 999, createdAt: new Date('2020-01-15') }, // old month
      { user: new mongoose.Types.ObjectId(), feature: 'cv_analysis', inputTokens: 300, outputTokens: 0, totalTokens: 300 },
    ]);
    await saveLlmSettings({ defaultUserMonthlyLimit: null, totalMonthlyLimit: null });
    expect(await getBudget(userId)).toMatchObject({ used: 600, limit: null, remaining: null, totalUsed: 900, blockedBy: null });
    await expect(runWithLlmContext(ctx(), budgetExceeded)).resolves.toBe(false);
    expect(await budgetExceeded()).toBe(false); // no context

    await saveLlmSettings({ defaultUserMonthlyLimit: 1000, totalMonthlyLimit: null });
    expect(await getBudget(userId)).toMatchObject({ limit: 1000, remaining: 400, limitSource: 'default', blockedBy: null });

    await saveLlmSettings({ defaultUserMonthlyLimit: 500, totalMonthlyLimit: null });
    expect((await getBudget(userId)).blockedBy).toBe('user');
    await expect(assertBudget(userId)).rejects.toMatchObject({ status: 429, code: 'llm_limit', message: /allowance for this month \(500 tokens\)/ });
    await expect(runWithLlmContext(ctx(), budgetExceeded)).resolves.toBe(true);

    await User.updateOne({ _id: userId }, { llmLimitMode: 'unlimited' });
    await saveLlmSettings({ defaultUserMonthlyLimit: 500, totalMonthlyLimit: 900 });
    expect((await getBudget(userId)).blockedBy).toBe('total');
    await expect(assertBudget(userId)).rejects.toThrow(/limit for this app has been reached/);

    await User.updateOne({ _id: userId }, { llmLimitMode: 'custom', llmMonthlyLimit: 0 });
    await expect(assertBudget(userId)).rejects.toThrow(/turned off for your account/);
  });
});
