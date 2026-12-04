import { Router } from 'express';
import mongoose from 'mongoose';
import Application, { APPLICATION_FIELDS } from '../models/Application.js';
import { cleanFields } from '../models/sections.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const notFound = (res) => res.status(404).json({ error: 'Application not found' });

router.get('/', h(async (req, res) => {
  res.json(await Application.find({ user: req.userId }).sort({ updatedAt: -1 }));
}));

router.get('/:id', h(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
  const app = await Application.findOne({ _id: req.params.id, user: req.userId });
  app ? res.json(app) : notFound(res);
}));

router.post('/', h(async (req, res) => {
  const { data, error } = cleanFields(APPLICATION_FIELDS, req.body);
  if (error) return res.status(400).json({ error });
  res.status(201).json(await Application.create({ ...data, user: req.userId }));
}));

router.put('/:id', h(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
  const { data, error } = cleanFields(APPLICATION_FIELDS, req.body);
  if (error) return res.status(400).json({ error });
  const app = await Application.findOneAndUpdate({ _id: req.params.id, user: req.userId }, data, {
    returnDocument: 'after',
    runValidators: true,
  });
  app ? res.json(app) : notFound(res);
}));

// Quick status change from the list
router.patch('/:id/status', h(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
  const { data, error } = cleanFields({ status: APPLICATION_FIELDS.status }, req.body);
  if (error) return res.status(400).json({ error });
  const app = await Application.findOneAndUpdate({ _id: req.params.id, user: req.userId }, data, {
    returnDocument: 'after',
  });
  app ? res.json(app) : notFound(res);
}));

router.delete('/:id', h(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
  const result = await Application.deleteOne({ _id: req.params.id, user: req.userId });
  result.deletedCount ? res.status(204).end() : notFound(res);
}));

export default router;
