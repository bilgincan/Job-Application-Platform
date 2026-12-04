import { Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import Document, { DOCUMENT_TYPES } from '../models/Document.js';
import { requireAuth } from '../middleware/auth.js';
import { config } from '../config.js';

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

router.delete('/:id', h(async (req, res) => {
  const doc = await findOwned(req);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  await doc.deleteOne();
  await fs.unlink(path.join(userDir(req.userId), doc.storedName)).catch(() => {});
  res.status(204).end();
}));

export default router;
