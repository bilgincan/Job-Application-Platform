// Express app (routes and middleware). Kept separate from startup so tests can import it.
import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import path from 'node:path';
import mongoose from 'mongoose';
import { config } from './config.ts';
import { llmConfigured } from './llm/client.ts';
import authRouter from './routes/auth.ts';
import profileRouter from './routes/profile.ts';
import documentsRouter from './routes/documents.ts';
import applicationsRouter from './routes/applications.ts';
import gmailRouter from './routes/gmail.ts';
import companiesRouter from './routes/companies.ts';
import adminRouter from './routes/admin.ts';
import llmRouter from './routes/llm.ts';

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
app.use('/api/admin', adminRouter);
app.use('/api/llm', llmRouter);

// In production, serve the built Vue app
if (process.env.NODE_ENV === 'production') {
  const clientDist = path.resolve(import.meta.dirname, '../../client/dist');
  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
};
app.use(errorHandler);

export default app;
