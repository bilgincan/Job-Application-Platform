import mongoose from 'mongoose';

// Short-lived named locks (see services/locks.ts). The unique key makes acquiring atomic across processes.
const lockSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  owner: { type: String, required: true },
  lockedUntil: { type: Date, required: true },
});

export default mongoose.model('Lock', lockSchema);
