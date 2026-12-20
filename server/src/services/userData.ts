// Everything stored for one user, for deleting an account completely.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Types } from 'mongoose';
import { config } from '../config.ts';
import Application from '../models/Application.ts';
import CompanyProfile from '../models/CompanyProfile.ts';
import Document from '../models/Document.ts';
import EmailMessage from '../models/EmailMessage.ts';
import GmailConnection from '../models/GmailConnection.ts';
import Profile from '../models/Profile.ts';
import { decrypt } from './crypto.ts';
import { revokeToken } from './gmail.ts';
import User from '../models/User.ts';
import { activeRequests } from '../middleware/auth.ts';

export interface DeletedCounts {
  applications: number;
  documents: number;
  emails: number;
  companyProfiles: number;
}

/** Deletes a user's data and files (not the user document itself). Gmail access is revoked best-effort. */
export async function deleteUserData(userId: string | Types.ObjectId): Promise<DeletedCounts> {
  const user = String(userId);
  const conn = await GmailConnection.findOne({ user });
  if (conn) {
    try {
      await revokeToken(decrypt(conn.refreshTokenEnc));
    } catch {
      // token can't be decrypted (JWT_SECRET changed): nothing to revoke from here
    }
  }
  const [applications, documents, emails, companyProfiles] = await Promise.all([
    Application.deleteMany({ user }),
    Document.deleteMany({ user }),
    EmailMessage.deleteMany({ user }),
    CompanyProfile.deleteMany({ user }),
    Profile.deleteOne({ user }),
    GmailConnection.deleteOne({ user }),
  ]);
  await fs.rm(path.join(config.uploadDir, user), { recursive: true, force: true });
  return {
    applications: applications.deletedCount,
    documents: documents.deletedCount,
    emails: emails.deletedCount,
    companyProfiles: companyProfiles.deletedCount,
  };
}

// ---- Account deletion -----------------------------------------------------------
//
// Deleting runs in two passes. The route marks the user deleted (requireAuth then rejects their sessions, so no
// new requests start), runs a first pass right away and schedules purgeUser. That waits until the user's
// requests that were already running have finished (a Gmail sync or AI request can take minutes), deletes
// whatever they wrote in the meantime, and removes the user document. Users still marked deleted after a
// restart are purged on startup.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pending = new Set<Promise<void>>();

async function purgeUser(userId: string, maxWaitMs: number): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  while (activeRequests(userId) > 0 && Date.now() < deadline) await sleep(100);
  if (activeRequests(userId) > 0) console.error(`Purging user ${userId} while ${activeRequests(userId)} request(s) are still running`);
  await deleteUserData(userId);
  await User.deleteOne({ _id: userId, deletedAt: { $ne: null } });
}

/** Finishes deleting a user in the background (after their running requests end, at most `maxWaitMs`). */
export function scheduleUserPurge(userId: string, maxWaitMs = 10 * 60 * 1000): Promise<void> {
  const job = purgeUser(userId, maxWaitMs)
    .catch((err) => console.error(`Purging user ${userId} failed:`, err instanceof Error ? err.message : err))
    .finally(() => pending.delete(job));
  pending.add(job);
  return job;
}

/** Waits for background purges (tests and shutdown). */
export const settlePurges = () => Promise.allSettled([...pending]);

/** On startup: finish deletions that a restart interrupted. */
export async function purgeDeletedUsers(): Promise<number> {
  const users = await User.find({ deletedAt: { $ne: null } }, '_id');
  for (const u of users) await purgeUser(u.id, 0);
  return users.length;
}
