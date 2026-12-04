import { Router, type NextFunction, type Request, type Response } from 'express';
import mongoose, { type Types } from 'mongoose';
import Profile, { type ProfileDoc } from '../models/Profile.ts';
import { SECTION_NAMES, cleanEntry, isSection, type AnyEntry, type SectionName } from '../models/sections.ts';
import { requireAuth } from '../middleware/auth.ts';
import { asyncHandler as h } from '../middleware/asyncHandler.ts';
import { parseGithubUsername, fetchGithubRepos, GithubError } from '../services/github.ts';

const router = Router();
router.use(requireAuth);

// Every user has exactly one profile; create it on first access.
async function getProfile(userId: string): Promise<ProfileDoc> {
  const profile = await Profile.findOneAndUpdate(
    { user: userId },
    { $setOnInsert: { user: userId } },
    { upsert: true, returnDocument: 'after' }
  );
  return profile!; // upsert always returns a document
}

/** A section's entries as one array type (the three sections hold different entry shapes). */
const entriesOf = (profile: ProfileDoc, section: SectionName) =>
  profile[section] as unknown as Types.DocumentArray<AnyEntry>;

type Dated = { startDate?: string; endDate?: string };

// Newest first; entries without an end date (ongoing) come first.
const byDateDesc = (a: Dated, b: Dated) =>
  (b.endDate || '9999-99').localeCompare(a.endDate || '9999-99') ||
  (b.startDate || '').localeCompare(a.startDate || '');

function present(profile: ProfileDoc) {
  const json = profile.toJSON() as unknown as Record<SectionName, Dated[]>;
  for (const s of SECTION_NAMES) json[s].sort(byDateDesc);
  return json;
}

/** Section from the URL (only use after checkSection has validated it). */
const readSection = (req: Request) => req.params.section as SectionName;

function checkSection(req: Request, res: Response, next: NextFunction) {
  if (!isSection(req.params.section)) return res.status(404).json({ error: 'Unknown section' });
  next();
}

router.get('/', h(async (req, res) => {
  res.json(present(await getProfile(req.userId)));
}));

// Update the free-text header fields
router.put('/', h(async (req, res) => {
  const headline = String(req.body?.headline ?? '').trim().slice(0, 200);
  const summary = String(req.body?.summary ?? '').trim().slice(0, 5000);
  const profile = await getProfile(req.userId);
  profile.set({ headline, summary });
  await profile.save();
  res.json(present(profile));
}));

// Fetch public GitHub repos as project proposals (nothing is saved except the
// username). Repos already in the profile (same URL) are flagged.
router.post('/github/preview', h(async (req, res) => {
  try {
    const username = parseGithubUsername(req.body?.github);
    const result = await fetchGithubRepos(username);
    const profile = await getProfile(req.userId);
    profile.githubUsername = result.user.login;
    await profile.save();

    const existing = new Set(profile.projects.map((p) => p.url.toLowerCase().replace(/\/$/, '')));
    const repos = result.repos.map((r) => ({
      ...r,
      meta: { ...r.meta, alreadyAdded: existing.has(r.project.url.toLowerCase()) },
    }));
    res.json({ user: result.user, repos });
  } catch (err) {
    if (err instanceof GithubError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}));

// Bulk import (used after CV analysis). mode "append" adds entries, "replace"
// overwrites the sections that are included. Invalid entries are skipped.
router.post('/import', h(async (req, res) => {
  const mode = req.body?.mode === 'replace' ? 'replace' : 'append';
  const profile = await getProfile(req.userId);
  const imported: Partial<Record<SectionName, number>> = {};
  let skipped = 0;

  if (typeof req.body?.headline === 'string' && req.body.headline.trim()) profile.headline = req.body.headline.trim().slice(0, 200);
  if (typeof req.body?.summary === 'string' && req.body.summary.trim()) profile.summary = req.body.summary.trim().slice(0, 5000);

  for (const section of SECTION_NAMES) {
    const entries: unknown = req.body?.[section];
    if (!Array.isArray(entries)) continue;
    const clean: AnyEntry[] = [];
    for (const raw of entries.slice(0, 100)) {
      const { data, error } = cleanEntry(section, raw);
      if (error === undefined) clean.push(data);
      else skipped++;
    }
    if (mode === 'replace') profile.set(section, clean);
    else entriesOf(profile, section).push(...clean);
    imported[section] = clean.length;
  }
  await profile.save();
  res.json({ profile: present(profile), imported, skipped });
}));

router.post('/:section', checkSection, h(async (req, res) => {
  const section = readSection(req);
  const { data, error } = cleanEntry(section, req.body);
  if (error !== undefined) return res.status(400).json({ error });
  const profile = await getProfile(req.userId);
  const entries = entriesOf(profile, section);
  entries.push(data);
  await profile.save();
  res.status(201).json(entries.at(-1));
}));

router.put('/:section/:entryId', checkSection, h(async (req, res) => {
  const section = readSection(req);
  const entryId = String(req.params.entryId);
  if (!mongoose.isValidObjectId(entryId)) return res.status(404).json({ error: 'Entry not found' });
  const { data, error } = cleanEntry(section, req.body);
  if (error !== undefined) return res.status(400).json({ error });
  const profile = await getProfile(req.userId);
  const entry = entriesOf(profile, section).id(entryId);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  entry.set(data);
  await profile.save();
  res.json(entry);
}));

router.delete('/:section/:entryId', checkSection, h(async (req, res) => {
  const section = readSection(req);
  const entryId = String(req.params.entryId);
  if (!mongoose.isValidObjectId(entryId)) return res.status(404).json({ error: 'Entry not found' });
  const profile = await getProfile(req.userId);
  const entry = entriesOf(profile, section).id(entryId);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  entry.deleteOne();
  await profile.save();
  res.status(204).end();
}));

export default router;
