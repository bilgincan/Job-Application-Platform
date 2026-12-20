import { Router } from 'express';
import mongoose from 'mongoose';
import Application from '../models/Application.ts';
import CompanyProfile from '../models/CompanyProfile.ts';
import { normalizeCompany, sameCompany } from '../services/companyNames.ts';
import { researchCompany } from '../llm/companyResearch.ts';
import { llmConfigured, respondLlmError } from '../llm/client.ts';
import { requireAuth } from '../middleware/auth.ts';
import { llmBudget } from '../llm/usage.ts';
import { asyncHandler, type AsyncHandler } from '../middleware/asyncHandler.ts';

const router = Router();
router.use(requireAuth);

const h = (fn: AsyncHandler) => asyncHandler(fn, respondLlmError);

function readName(value: unknown): string | null {
  const name = String(value ?? '').trim().slice(0, 200);
  return normalizeCompany(name) ? name : null;
}

type CompanyProfileLike = { name: string; info: unknown; sources: unknown; model?: string | null; researchedAt?: Date | null };
const presentProfile = (p: CompanyProfileLike | null) =>
  p && { name: p.name, info: p.info, sources: p.sources, model: p.model, researchedAt: p.researchedAt };

// Everything the app knows about a company: the user's applications there and cached research.
router.get('/', h(async (req, res) => {
  const name = readName(req.query.name);
  if (!name) return res.status(400).json({ error: 'name is required' });

  const all = await Application.find({ user: req.userId }).sort({ updatedAt: -1 });
  const applications = all
    .filter((a) => sameCompany(a.company, name))
    .map((a) => ({
      id: a.id, company: a.company, position: a.position, status: a.status,
      appliedDate: a.appliedDate, location: a.location, updatedAt: a.updatedAt,
    }));
  const byStatus: Record<string, number> = {};
  for (const a of applications) byStatus[a.status] = (byStatus[a.status] || 0) + 1;

  const profile = await CompanyProfile.findOne({ user: req.userId, key: normalizeCompany(name) });
  res.json({ name, applications, byStatus, profile: presentProfile(profile), aiConfigured: llmConfigured() });
}));

const running = new Set<string>(); // userId:key, so double clicks don't start two research runs

// Research the company on the web with Claude and cache the result.
router.post('/research', llmBudget('company_research'), h(async (req, res) => {
  const name = readName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'name is required' });
  const key = normalizeCompany(name);
  const lock = `${req.userId}:${key}`;
  if (running.has(lock)) return res.status(409).json({ error: 'Research for this company is already running.' });

  // The application's role, location and job link help tell same-named companies apart
  const appId = req.body?.applicationId;
  const app = mongoose.isValidObjectId(appId) ? await Application.findOne({ _id: appId, user: req.userId }) : null;

  running.add(lock);
  try {
    const result = await researchCompany({ name, position: app?.position, location: app?.location, jobUrl: app?.jobUrl });
    const profile = await CompanyProfile.findOneAndUpdate(
      { user: req.userId, key },
      { user: req.userId, key, name, info: result.info, sources: result.sources, model: result.model, researchedAt: new Date() },
      { upsert: true, returnDocument: 'after' }
    );
    res.json({ profile: presentProfile(profile), usage: result.usage, searches: result.searches });
  } finally {
    running.delete(lock);
  }
}));

export default router;
