import path from 'node:path';
import type { SignOptions } from 'jsonwebtoken';
import { LLM_PROVIDERS, type Effort, type LlmProvider } from './llm/types.ts';

const serverRoot = path.resolve(import.meta.dirname, '..');

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  console.error('JWT_SECRET is not set. Copy server/.env.example to server/.env and set it.');
  process.exit(1);
}

const llmProvider = (process.env.LLM_PROVIDER || 'anthropic').trim().toLowerCase() as LlmProvider;
if (!LLM_PROVIDERS.includes(llmProvider)) {
  console.error(`LLM_PROVIDER must be one of: ${LLM_PROVIDERS.join(', ')} (got "${process.env.LLM_PROVIDER}").`);
  process.exit(1);
}

/** Model used when LLM_MODEL is not set. */
export const DEFAULT_MODELS: Record<LlmProvider, string> = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-5',
  gemini: 'gemini-2.5-pro',
  ollama: 'llama3.1',
};

export const config = {
  port: Number(process.env.PORT) || 3000,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/vue-node-app',
  jwtSecret,
  jwtExpiresIn: (process.env.JWT_EXPIRES_IN || '7d') as NonNullable<SignOptions['expiresIn']>,
  // LLM. AI features are disabled when the selected provider has no key (Ollama needs none).
  llmProvider,
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1', // or another server with the same API
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  ollamaUrl: process.env.OLLAMA_URL || 'http://127.0.0.1:11434',
  llmModel: process.env.LLM_MODEL || DEFAULT_MODELS[llmProvider],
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
  uploadDir: path.resolve(serverRoot, process.env.UPLOAD_DIR || 'uploads'),
};
