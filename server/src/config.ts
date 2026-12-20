import path from 'node:path';
import type { SignOptions } from 'jsonwebtoken';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const serverRoot = path.resolve(import.meta.dirname, '..');

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  console.error('JWT_SECRET is not set. Copy server/.env.example to server/.env and set it.');
  process.exit(1);
}

export const config = {
  port: Number(process.env.PORT) || 3000,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/vue-node-app',
  jwtSecret,
  jwtExpiresIn: (process.env.JWT_EXPIRES_IN || '7d') as NonNullable<SignOptions['expiresIn']>,
  // LLM (Anthropic Claude). AI features are disabled when no key is set.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  llmModel: process.env.LLM_MODEL || 'claude-opus-5-5',
  llmEffort: (process.env.LLM_EFFORT || 'medium') as Effort,
  // Optional GitHub token for the repo import (raises the rate limit; no scopes needed)
  githubToken: process.env.GITHUB_TOKEN || '',
  // Effort for classifying emails (a simpler task than CV analysis, so "low" by default)
  llmEmailEffort: (process.env.LLM_EMAIL_EFFORT || 'low') as Effort,
  // Gmail integration (Google OAuth). Disabled when client id/secret are not set.
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || `http://localhost:${process.env.PORT || 3000}/api/gmail/callback`,
    // Endpoints are overridable only so tests can point at a mock server
    authUrl: process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    revokeUrl: process.env.GOOGLE_REVOKE_URL || 'https://oauth2.googleapis.com/revoke',
    gmailApiUrl: process.env.GMAIL_API_URL || 'https://gmail.googleapis.com/gmail/v1',
  },
  gmailSyncDays: Number(process.env.GMAIL_SYNC_DAYS) || 30, // how far back the first sync looks
  gmailMaxPerSync: Number(process.env.GMAIL_MAX_PER_SYNC) || 200,
  // Where the browser is sent after connecting Gmail (the Vue app)
  clientUrl: process.env.CLIENT_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173'),
  // Default administrator, created on startup when no admin exists (see services/adminSeed.ts).
  // Override in server/.env, and change the password after the first login.
  admin: {
    username: (process.env.ADMIN_USERNAME || 'admin').toLowerCase(),
    password: process.env.ADMIN_PASSWORD || '$adm23in67',
    email: (process.env.ADMIN_EMAIL || 'admin@job-applications.local').toLowerCase(),
    name: process.env.ADMIN_NAME || 'Administrator',
  },
  // Lifetime of a session started by an admin impersonating a user
  impersonationExpiresIn: '1h' as const,
  uploadDir: path.resolve(serverRoot, process.env.UPLOAD_DIR || 'uploads'),
};
