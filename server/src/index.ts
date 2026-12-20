import { config } from './config.ts';
import { connectDB } from './db.ts';
import app from './app.ts';
import { ensureDefaultAdmin } from './services/adminSeed.ts';
import { purgeDeletedUsers } from './services/userData.ts';

try {
  await connectDB();
  await purgeDeletedUsers();
  await ensureDefaultAdmin();
  app.listen(config.port, () => console.log(`Server listening on http://localhost:${config.port}`));
} catch (err) {
  console.error('Failed to connect to MongoDB:', err instanceof Error ? err.message : err);
  process.exit(1);
}
