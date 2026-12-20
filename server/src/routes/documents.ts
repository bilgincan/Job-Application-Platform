import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import Document, { DOCUMENT_TYPES, isDocumentType } from '../models/Document.ts';
import { requireAuth } from '../middleware/auth.ts';
import { asyncHandler as h } from '../middleware/asyncHandler.ts';
import { config } from '../config.ts';
import { analyzeCv } from '../llm/cvAnalyzer.ts';
import { generateDocumentContent, resolveCv, type ProfileInput } from '../llm/documentGenerator.ts';
import { renderCvPdf, renderCoverLetterPdf } from '../services/pdf.ts';
import Profile from '../models/Profile.ts';
import User from '../models/User.ts';
import Application from '../models/Application.ts';
import { respondLlmError } from '../llm/client.ts';
import { llmBudget } from '../llm/usage.ts';
import { SECTION_NAMES, MONTH_RE, cleanEntry, type AnyEntry, type SectionName } from '../models/sections.ts';

const router = Router();
router.use(requireAuth);

const ALLOWED: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'text/plain': '.txt',
};
const MAX_SIZE = 10 * 1024 * 1024; // 10 MB

const userDir = (userId: string) => path.join(config.uploadDir, String(userId));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = userDir(req.userId);
      fs.mkdir(dir, { recursive: true }).then(() => cb(null, dir), (err: Error) => cb(err, dir));
    },
    // Random name on disk; the original name is kept in the database only.
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + ALLOWED[file.mimetype]),
  }),
  limits: { fileSize: MAX_SIZE, files: 1 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED[file.mimetype]) cb(null, true);
    else cb(Object.assign(new Error('Only PDF, Word, ODT or TXT files are allowed'), { status: 400 }));
  },
});

function handleUpload(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err?: unknown) => {
    if (!err) return next();
    const e = err as { code?: string; status?: number; message?: string };
    if (e.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File is larger than 10 MB' });
    res.status(e.status || 400).json({ error: e.message });
  });
}

async function findOwned(req: Request) {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  return Document.findOne({ _id: req.params.id, user: req.userId });
}

router.get('/', h(async (req, res) => {
  res.json(await Document.find({ user: req.userId }).sort({ createdAt: -1 }));
}));

const EMPTY_PROFILE: ProfileInput & { githubUsername: string } = { headline: '', summary: '', experiences: [], education: [], projects: [], githubUsername: '' };

// Generate a tailored CV or cover letter (PDF) from the job description and the
// user's "About me" data, and save it like an uploaded document.
router.post('/generate', llmBudget('document_generation'), h(async (req, res) => {
  const type = req.body?.type;
  if (!isDocumentType(type)) return res.status(400).json({ error: `type must be one of: ${DOCUMENT_TYPES.join(', ')}` });
  const jobDescription = String(req.body?.jobDescription ?? '').trim().slice(0, 20000);
  if (jobDescription.length < 50) return res.status(400).json({ error: 'Paste the job description first (at least a few sentences).' });
  const company = String(req.body?.company ?? '').trim().slice(0, 200);
  const position = String(req.body?.position ?? '').trim().slice(0, 200);
  const appId = req.body?.applicationId;
  const application = mongoose.isValidObjectId(appId) ? await Application.findOne({ _id: appId, user: req.userId }) : null;

  const [user, profile] = await Promise.all([User.findById(req.userId), Profile.findOne({ user: req.userId })]);
  if (!user) return res.status(401).json({ error: 'User no longer exists' });
  const safeProfile = profile ?? EMPTY_PROFILE;
  const job = { jobDescription, company: company || 'the company', position };

  const pdf = type === 'cv'
    ? await renderCvPdf(
      resolveCv((await generateDocumentContent('cv', job, safeProfile, user)).content, safeProfile),
      user,
      { githubUsername: safeProfile.githubUsername }
    )
    : await renderCoverLetterPdf((await generateDocumentContent('cover_letter', job, safeProfile, user)).content, user, job);

  const dir = userDir(req.userId);
  await fs.mkdir(dir, { recursive: true });
  const storedName = `${crypto.randomUUID()}.pdf`;
  await fs.writeFile(path.join(dir, storedName), pdf);

  const kind = type === 'cv' ? 'CV' : 'Cover letter';
  const slug = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').slice(0, 40);
  const doc = await Document.create({
    user: req.userId,
    type,
    label: [kind, company, position].filter(Boolean).join(' – ').slice(0, 200),
    originalName: `${[type === 'cv' ? 'CV' : 'Cover_Letter', slug(user.name), slug(company)].filter(Boolean).join('_')}.pdf`,
    storedName,
    mimeType: 'application/pdf',
    size: pdf.length,
    generated: true,
    application: application?._id ?? null,
    company,
  });
  res.status(201).json(doc);
}, respondLlmError));

router.post('/', handleUpload, h(async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'file is required' });
  const discard = () => fs.unlink(file.path).catch(() => {});
  const type = req.body?.type;
  if (!isDocumentType(type)) {
    await discard();
    return res.status(400).json({ error: `type must be one of: ${DOCUMENT_TYPES.join(', ')}` });
  }
  try {
    const doc = await Document.create({
      user: req.userId,
      type,
      label: String(req.body?.label ?? '').trim().slice(0, 200),
      // multer decodes names as latin1; restore UTF-8 (e.g. "Lebenslauf_Müller.pdf")
      originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
      storedName: file.filename,
      mimeType: file.mimetype,
      size: file.size,
    });
    res.status(201).json(doc);
  } catch (err) {
    await discard();
    throw err;
  }
}));

router.patch('/:id', h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  if (typeof req.body?.label === 'string') doc.label = req.body.label.trim().slice(0, 200);
  if (isDocumentType(req.body?.type)) doc.type = req.body.type;
  await doc.save();
  res.json(doc);
}));

router.get('/:id/file', h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  const inline = req.query.download === undefined;
  res.type(doc.mimeType);
  res.attachment(doc.originalName);
  if (inline) res.set('Content-Disposition', String(res.get('Content-Disposition')).replace(/^attachment/, 'inline'));
  res.sendFile(path.join(userDir(req.userId), doc.storedName));
}));

// Fix small mistakes in AI output field by field, so one bad value doesn't drop a whole entry:
// "2018-13" -> "2018-01", "2018" -> "2018-01", unparseable dates and non-http links -> "".
function repairAiEntry(raw: object): Record<string, unknown> {
  const entry: Record<string, unknown> = { ...raw };
  for (const key of ['startDate', 'endDate']) {
    const value = String(entry[key] ?? '').trim();
    if (MONTH_RE.test(value)) continue;
    const year = value.match(/^(19|20)\d{2}/)?.[0];
    entry[key] = year ? `${year}-01` : '';
  }
  if (entry.startDate && entry.endDate && String(entry.endDate) < String(entry.startDate)) entry.endDate = '';
  if ('url' in entry && !/^https?:\/\/\S+$/i.test(String(entry.url ?? '').trim())) entry.url = '';
  return entry;
}

// Ask the LLM to read a stored CV and propose profile data. Nothing is saved;
// the client shows the result for review and then calls POST /api/profile/import.
router.post('/:id/analyze', llmBudget('cv_analysis'), h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  const { profile, model, usage } = await analyzeCv(path.join(userDir(req.userId), doc.storedName), doc.mimeType);

  // Keep only entries that pass the same validation as manual input; fix what we can
  const sections = {} as Record<SectionName, AnyEntry[]>;
  let skipped = 0;
  for (const section of SECTION_NAMES) {
    sections[section] = [];
    for (const raw of profile[section] || []) {
      const result = cleanEntry(section, repairAiEntry(raw));
      if (result.error !== undefined) skipped++;
      else sections[section].push(result.data);
    }
  }
  const proposal = { headline: profile.headline.trim().slice(0, 200), summary: profile.summary.trim().slice(0, 5000), ...sections };
  res.json({ proposal, skipped, model, usage, document: { id: doc.id, name: doc.label || doc.originalName } });
}, respondLlmError));

router.delete('/:id', h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  await doc.deleteOne();
  await fs.unlink(path.join(userDir(req.userId), doc.storedName)).catch(() => {});
  res.status(204).end();
}));

export default router;
