// Runs before every test file, before the app modules are imported (config reads env at import time).
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.ANTHROPIC_API_KEY = 'sk-ant-test'; // never used for real calls: the Claude client is mocked in tests
process.env.GOOGLE_CLIENT_ID = 'test-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/api/gmail/callback';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.GITHUB_TOKEN = '';
process.env.UPLOAD_DIR = path.join(os.tmpdir(), `job-app-test-uploads-${process.pid}`);
