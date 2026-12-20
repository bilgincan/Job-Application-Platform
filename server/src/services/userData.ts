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
