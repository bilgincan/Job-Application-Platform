import { Router } from 'express';
import mongoose from 'mongoose';
import Profile from '../models/Profile.js';
import { SECTIONS, cleanEntry } from '../models/sections.js';
import { requireAuth } from '../middleware/auth.js';
import { parseGithubUsername, fetchGithubRepos, GithubError } from '../services/github.js';

const router = Router();
router.use(requireAuth);

const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// Every user has exactly one profile; create it on first access.
const getProfile = (userId) =>
  Profile.findOneAndUpdate(
    { user: userId },
    { $setOnInsert: { user: userId } },
    { upsert: true, returnDocument: 'after' }
  );

// Newest first; entries without an end date (ongoing) come first.
const byDateDesc = (a, b) =>
  (b.endDate || '9999-99').localeCompare(a.endDate || '9999-99') ||
  (b.startDate || '').localeCompare(a.startDate || '');

function present(profile) {
  const json = profile.toJSON();
  for (const s of Object.keys(SECTIONS)) json[s].sort(byDateDesc);
  return json;
}

function checkSection(req, res, next) {
  if (!SECTIONS[req.params.section]) return res.status(404).json({ error: 'Unknown section' });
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
  let username;
  try {
    username = parseGithubUsername(req.body?.github);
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
  const imported = {};
  let skipped = 0;

  if (typeof req.body?.headline === 'string' && req.body.headline.trim()) profile.headline = req.body.headline.trim().slice(0, 200);
  if (typeof req.body?.summary === 'string' && req.body.summary.trim()) profile.summary = req.body.summary.trim().slice(0, 5000);

  for (const section of Object.keys(SECTIONS)) {
    const entries = req.body?.[section];
    if (!Array.isArray(entries)) continue;
    const clean = [];
    for (const raw of entries.slice(0, 100)) {
      const { data, error } = cleanEntry(section, raw);
      error ? skipped++ : clean.push(data);
    }
    if (mode === 'replace') profile[section] = clean;
    else profile[section].push(...clean);
    imported[section] = clean.length;
  }
  await profile.save();
  res.json({ profile: present(profile), imported, skipped });
}));

router.post('/:section', checkSection, h(async (req, res) => {
  const { section } = req.params;
  const { data, error } = cleanEntry(section, req.body);
  if (error) return res.status(400).json({ error });
  const profile = await getProfile(req.userId);
  profile[section].push(data);
  await profile.save();
  res.status(201).json(profile[section].at(-1));
}));

router.put('/:section/:entryId', checkSection, h(async (req, res) => {
  const { section, entryId } = req.params;
  if (!mongoose.isValidObjectId(entryId)) return res.status(404).json({ error: 'Entry not found' });
  const { data, error } = cleanEntry(section, req.body);
  if (error) return res.status(400).json({ error });
  const profile = await getProfile(req.userId);
  const entry = profile[section].id(entryId);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  entry.set(data);
  await profile.save();
  res.json(entry);
}));

router.delete('/:section/:entryId', checkSection, h(async (req, res) => {
  const { section, entryId } = req.params;
  if (!mongoose.isValidObjectId(entryId)) return res.status(404).json({ error: 'Entry not found' });
  const profile = await getProfile(req.userId);
  const entry = profile[section].id(entryId);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  entry.deleteOne();
  await profile.save();
  res.status(204).end();
}));

export default router;
