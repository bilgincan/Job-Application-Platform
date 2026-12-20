import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.ts';
import { asyncHandler as h } from '../middleware/asyncHandler.ts';
import { getBudget, monthStart, nextMonthStart, sumUsage } from '../llm/usage.ts';

const router = Router();
router.use(requireAuth);

// The signed-in user's AI usage and limit for this month
router.get('/usage', h(async (req, res) => {
  const budget = await getBudget(req.userId);
  const start = monthStart();
  const byFeature = await sumUsage({ user: new mongoose.Types.ObjectId(req.userId), createdAt: { $gte: start, $lt: nextMonthStart(start) } }, 'feature');
  res.json({
    month: budget.month, resetsAt: budget.resetsAt, used: budget.used, limit: budget.limit, remaining: budget.remaining,
    blocked: budget.blockedBy !== null, blockedBy: budget.blockedBy,
    byFeature: Object.fromEntries([...byFeature].map(([k, v]) => [k, v.tokens])),
  });
}));

export default router;
