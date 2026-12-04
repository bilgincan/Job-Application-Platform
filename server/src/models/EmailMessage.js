import mongoose from 'mongoose';
import { EMAIL_CATEGORIES } from '../llm/emailClassifier.js';

// One document per analyzed Gmail message. For irrelevant emails only the
// message id is kept (so they are not analyzed again); no content is stored.
const emailMessageSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    gmailId: { type: String, required: true },
    relevant: { type: Boolean, required: true },
    // Only set for relevant emails:
    threadId: String,
    from: String,
    subject: String,
    receivedAt: Date,
    category: { type: String, enum: EMAIL_CATEGORIES },
    company: String,
    position: String,
    summary: String,
    eventDate: String, // YYYY-MM-DD
    status: { type: String, enum: ['pending', 'applied', 'dismissed'], default: 'pending' },
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', default: null },
  },
  { timestamps: true }
);
emailMessageSchema.index({ user: 1, gmailId: 1 }, { unique: true });
emailMessageSchema.index({ user: 1, relevant: 1, status: 1, receivedAt: -1 });

export default mongoose.model('EmailMessage', emailMessageSchema);
