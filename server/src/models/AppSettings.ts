import mongoose from 'mongoose';

// App-wide settings changed by admins. One document per key; currently only "llm".
const appSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    // Monthly token limit for every user without their own limit; null = no limit
    defaultUserMonthlyLimit: { type: Number, default: null },
    // Monthly token cap for all users together; null = no cap
    totalMonthlyLimit: { type: Number, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('AppSettings', appSettingsSchema);
