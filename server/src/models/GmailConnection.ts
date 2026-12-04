import mongoose from 'mongoose';

const gmailConnectionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    email: { type: String, default: '' },
    refreshTokenEnc: { type: String, required: true }, // AES-GCM encrypted (services/crypto.ts)
    lastSyncAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('GmailConnection', gmailConnectionSchema);
