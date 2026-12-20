import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.ts';
import User from '../models/User.ts';

/** Claims in our session tokens. `imp` is set when an admin impersonates the user `sub`. */
export interface SessionClaims extends jwt.JwtPayload {
  sub: string;
  ver?: number;
  imp?: string;
}

/** Verifies a session token's signature and shape; null if invalid. */
export function readToken(token: string): SessionClaims | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    if (typeof payload === 'string' || !payload.sub || payload.purpose) return null; // purpose = OAuth state, not a session
    return payload as SessionClaims;
  } catch {
    return null;
  }
}

// Checks the token and that the account still exists with the same token version, so deleting a
// user, resetting a password or changing a role ends existing sessions right away.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const claims = header.startsWith('Bearer ') ? readToken(header.slice(7)) : null;
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
  if (!claims) return res.status(401).json({ error: 'Invalid or expired token' });
  try {
    const user = await User.findById(claims.sub).select('role tokenVersion');
    if (!user || (claims.ver ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ error: 'Your session has ended. Please log in again.' });
    }
    if (claims.imp) {
      const admin = await User.findById(claims.imp).select('role');
      if (admin?.role !== 'admin') return res.status(401).json({ error: 'This impersonation session is no longer valid.' });
    }
    req.userId = claims.sub;
    req.userRole = user.role || 'user';
    req.impersonatorId = claims.imp;
    next();
  } catch (err) {
    next(err);
  }
}

/** Admin-only routes. Impersonation sessions never count as admin, even when acting as an admin. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.userRole !== 'admin' || req.impersonatorId) return res.status(403).json({ error: 'Administrator access required' });
  next();
}
