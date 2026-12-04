import { config } from './config.js';
import { connectDB } from './db.js';
import app from './app.js';

try {
  await connectDB();
  app.listen(config.port, () => console.log(`Server listening on http://localhost:${config.port}`));
} catch (err) {
  console.error('Failed to connect to MongoDB:', err.message);
  process.exit(1);
}
