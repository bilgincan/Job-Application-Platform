import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: process.env.PORT || 3000,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/vue-node-app',
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  // LLM (Anthropic Claude). AI features are disabled when no key is set.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  llmModel: process.env.LLM_MODEL || 'claude-opus-5-5',
  llmEffort: process.env.LLM_EFFORT || 'medium', // low | medium | high | xhigh | max
  // Optional GitHub token for the repo import (raises the rate limit; no scopes needed)
  githubToken: process.env.GITHUB_TOKEN || '',
  uploadDir: path.resolve(serverRoot, process.env.UPLOAD_DIR || 'uploads'),
};

if (!config.jwtSecret) {
  console.error('JWT_SECRET is not set. Copy server/.env.example to server/.env and set it.');
  process.exit(1);
}
