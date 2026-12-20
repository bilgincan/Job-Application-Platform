import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.ts';
import User from '../models/User.ts';

/**
 * Claims in our session tokens. During impersonation `imp` is the admin's id and `impVer` the admin's token
 * version, so resetting the admin's password (or changing their role) also ends their impersonation sessions.
 */
export interface SessionClaims extends jwt.JwtPayload {
  sub: string;
  ver?: number;
  imp?: string;
  impVer?: number;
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

// ---- Requests in flight per user (so account deletion can wait for them, see services/userData.ts) ----

const inFlight = new Map<string, number>();

/** Number of authenticated requests currently running for a user (in this process). */
export const activeRequests = (userId: string): number => inFlight.get(userId) ?? 0;

function track(userId: string, res: Response) {
  inFlight.set(userId, activeRequests(userId) + 1);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    const n = activeRequests(userId) - 1;
    if (n > 0) inFlight.set(userId, n);
    else inFlight.delete(userId);
  };
  res.on('finish', finish);
  res.on('close', finish);
}

// Checks the token and that the account still exists (and isn't being deleted) with the same token version,
// so deleting a user, resetting a password or changing a role ends existing sessions right away.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
  const claims = readToken(header.slice(7));
  if (!claims) return res.status(401).json({ error: 'Invalid or expired token' });
  try {
    const user = await User.findById(claims.sub).select('role tokenVersion deletedAt');
    if (!user || user.deletedAt || (claims.ver ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ error: 'Your session has ended. Please log in again.' });
    }
    if (claims.imp) {
      const admin = await User.findById(claims.imp).select('role tokenVersion deletedAt');
      if (admin?.role !== 'admin' || admin.deletedAt || (claims.impVer ?? 0) !== (admin.tokenVersion ?? 0)) {
        return res.status(401).json({ error: 'This impersonation session is no longer valid.' });
      }
    }
    req.userId = claims.sub;
    req.userRole = user.role || 'user';
    req.impersonatorId = claims.imp;
    track(claims.sub, res);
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
