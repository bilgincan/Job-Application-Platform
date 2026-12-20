import { Router } from 'express';
import jwt from 'jsonwebtoken';
import User, { type UserDoc } from '../models/User.ts';
import { config } from '../config.ts';
import { requireAuth } from '../middleware/auth.ts';

const router = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function signToken(user: UserDoc): string {
  return jwt.sign({ sub: user._id.toString(), ver: user.tokenVersion ?? 0 }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

router.post('/register', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!name) return res.status(400).json({ error: 'Name is required' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'A valid email is required' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

    if (await User.exists({ email })) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const user = await User.create({ name, email, password });
    res.status(201).json({ token: signToken(user), user: user.toPublic() });
  } catch (err) {
    if ((err as { code?: unknown }).code === 11000) return res.status(409).json({ error: 'An account with this email already exists' });
    next(err);
  }
});

// Log in with an email address or a username (e.g. the default "admin" account)
router.post('/login', async (req, res, next) => {
  try {
    const login = String(req.body?.login ?? req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    if (!login || !password) return res.status(400).json({ error: 'Email (or username) and password are required' });

    const user = await User.findOne({ ...(login.includes('@') ? { email: login } : { username: login }), deletedAt: null }).select('+password');
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ error: 'Invalid login or password' });
    }
    user.lastLoginAt = new Date();
    await user.save();
    res.json({ token: signToken(user), user: user.toPublic() });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(401).json({ error: 'User no longer exists' });
    // During impersonation, tell the client who is really signed in
    const admin = req.impersonatorId ? await User.findById(req.impersonatorId) : null;
    res.json({ user: user.toPublic(), impersonator: admin ? { id: admin.id, name: admin.name } : null });
  } catch (err) {
    next(err);
  }
});

export default router;
