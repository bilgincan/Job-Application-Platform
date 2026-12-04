// Express app (routes and middleware). Kept separate from startup so tests can import it.
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { config } from './config.js';
import { llmConfigured } from './llm/client.js';
import authRouter from './routes/auth.js';
import profileRouter from './routes/profile.js';
import documentsRouter from './routes/documents.js';
import applicationsRouter from './routes/applications.js';
import gmailRouter from './routes/gmail.js';
import companiesRouter from './routes/companies.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const app = express();

app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    time: new Date().toISOString(),
  });
});

// Tells the client whether AI features can be used (never exposes the key)
app.get('/api/llm/status', (req, res) => {
  res.json({ configured: llmConfigured(), model: config.llmModel });
});

app.use('/api/auth', authRouter);
app.use('/api/profile', profileRouter);
app.use('/api/documents', documentsRouter);
app.use('/api/applications', applicationsRouter);
app.use('/api/gmail', gmailRouter);
app.use('/api/companies', companiesRouter);

// In production, serve the built Vue app
if (process.env.NODE_ENV === 'production') {
  const clientDist = path.resolve(__dirname, '../../client/dist');
  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
