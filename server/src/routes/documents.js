import { Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import Document, { DOCUMENT_TYPES } from '../models/Document.js';
import { requireAuth } from '../middleware/auth.js';
import { config } from '../config.js';
import { analyzeCv } from '../llm/cvAnalyzer.js';
import { generateDocumentContent, resolveCv } from '../llm/documentGenerator.js';
import { renderCvPdf, renderCoverLetterPdf } from '../services/pdf.js';
import Profile from '../models/Profile.js';
import User from '../models/User.js';
import Application from '../models/Application.js';
import { toLlmError } from '../llm/client.js';
import { SECTIONS, MONTH_RE, cleanEntry } from '../models/sections.js';

const router = Router();
router.use(requireAuth);

const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);

const ALLOWED = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'text/plain': '.txt',
};
const MAX_SIZE = 10 * 1024 * 1024; // 10 MB

const userDir = (userId) => path.join(config.uploadDir, String(userId));

const upload = multer({
  storage: multer.diskStorage({
    destination: async (req, file, cb) => {
      const dir = userDir(req.userId);
      await fs.mkdir(dir, { recursive: true }).then(() => cb(null, dir), cb);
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

function handleUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File is larger than 10 MB' });
    res.status(err.status || 400).json({ error: err.message });
  });
}

async function findOwned(req) {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  return Document.findOne({ _id: req.params.id, user: req.userId });
}

router.get('/', h(async (req, res) => {
  res.json(await Document.find({ user: req.userId }).sort({ createdAt: -1 }));
}));

// Generate a tailored CV or cover letter (PDF) from the job description and the
// user's "About me" data, and save it like an uploaded document.
router.post('/generate', async (req, res, next) => {
  try {
    const type = req.body?.type;
    if (!DOCUMENT_TYPES.includes(type)) return res.status(400).json({ error: `type must be one of: ${DOCUMENT_TYPES.join(', ')}` });
    const jobDescription = String(req.body?.jobDescription ?? '').trim().slice(0, 20000);
    if (jobDescription.length < 50) return res.status(400).json({ error: 'Paste the job description first (at least a few sentences).' });
    const company = String(req.body?.company ?? '').trim().slice(0, 200);
    const position = String(req.body?.position ?? '').trim().slice(0, 200);
    const appId = req.body?.applicationId;
    const application = mongoose.isValidObjectId(appId) ? await Application.findOne({ _id: appId, user: req.userId }) : null;

    const [user, profile] = await Promise.all([User.findById(req.userId), Profile.findOne({ user: req.userId })]);
    const safeProfile = profile ?? { headline: '', summary: '', experiences: [], education: [], projects: [], githubUsername: '' };
    const job = { jobDescription, company: company || 'the company', position };
    const { content } = await generateDocumentContent(type, job, safeProfile, user);

    const pdf = type === 'cv'
      ? await renderCvPdf(resolveCv(content, safeProfile), user, { githubUsername: safeProfile.githubUsername })
      : await renderCoverLetterPdf(content, user, job);

    const dir = userDir(req.userId);
    await fs.mkdir(dir, { recursive: true });
    const storedName = `${crypto.randomUUID()}.pdf`;
    await fs.writeFile(path.join(dir, storedName), pdf);

    const kind = type === 'cv' ? 'CV' : 'Cover letter';
    const slug = (s) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').slice(0, 40);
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
  } catch (err) {
    const llmErr = toLlmError(err);
    if (llmErr) return res.status(llmErr.status).json({ error: llmErr.message });
    next(err);
  }
});

router.post('/', handleUpload, h(async (req, res) => {
  const discard = () => req.file && fs.unlink(req.file.path).catch(() => {});
  if (!req.file) return res.status(400).json({ error: 'file is required' });
  const type = req.body?.type;
  if (!DOCUMENT_TYPES.includes(type)) {
    await discard();
    return res.status(400).json({ error: `type must be one of: ${DOCUMENT_TYPES.join(', ')}` });
  }
  try {
    const doc = await Document.create({
      user: req.userId,
      type,
      label: String(req.body?.label ?? '').trim().slice(0, 200),
      // multer decodes names as latin1; restore UTF-8 (e.g. "Lebenslauf_Müller.pdf")
      originalName: Buffer.from(req.file.originalname, 'latin1').toString('utf8'),
      storedName: req.file.filename,
      mimeType: req.file.mimetype,
      size: req.file.size,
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
  if (DOCUMENT_TYPES.includes(req.body?.type)) doc.type = req.body.type;
  await doc.save();
  res.json(doc);
}));

router.get('/:id/file', h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  const inline = req.query.download === undefined;
  res.type(doc.mimeType);
  res.attachment(doc.originalName);
  if (inline) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
  res.sendFile(path.join(userDir(req.userId), doc.storedName));
}));

// Fix small mistakes in AI output field by field, so one bad value doesn't drop a whole entry:
// "2018-13" -> "2018-01", "2018" -> "2018-01", unparseable dates and non-http links -> "".
function repairAiEntry(raw) {
  const entry = { ...raw };
  for (const key of ['startDate', 'endDate']) {
    const value = String(entry[key] ?? '').trim();
    if (MONTH_RE.test(value)) continue;
    const year = value.match(/^(19|20)\d{2}/)?.[0];
    entry[key] = year ? `${year}-01` : '';
  }
  if (entry.startDate && entry.endDate && entry.endDate < entry.startDate) entry.endDate = '';
  if ('url' in entry && !/^https?:\/\/\S+$/i.test(String(entry.url ?? '').trim())) entry.url = '';
  return entry;
}

// Ask the LLM to read a stored CV and propose profile data. Nothing is saved;
// the client shows the result for review and then calls POST /api/profile/import.
router.post('/:id/analyze', async (req, res, next) => {
  try {
    const doc = await findOwned(req);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const { profile, model, usage } = await analyzeCv(path.join(userDir(req.userId), doc.storedName), doc.mimeType);

    // Keep only entries that pass the same validation as manual input; fix what we can
    const proposal = { headline: profile.headline.trim().slice(0, 200), summary: profile.summary.trim().slice(0, 5000) };
    let skipped = 0;
    for (const section of Object.keys(SECTIONS)) {
      proposal[section] = [];
      for (const raw of profile[section] || []) {
        const result = cleanEntry(section, repairAiEntry(raw));
        if (result.error) skipped++;
        else proposal[section].push(result.data);
      }
    }
    res.json({ proposal, skipped, model, usage, document: { id: doc.id, name: doc.label || doc.originalName } });
  } catch (err) {
    const llmErr = toLlmError(err);
    if (llmErr) return res.status(llmErr.status).json({ error: llmErr.message });
    next(err);
  }
});

router.delete('/:id', h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  await doc.deleteOne();
  await fs.unlink(path.join(userDir(req.userId), doc.storedName)).catch(() => {});
  res.status(204).end();
}));

export default router;
