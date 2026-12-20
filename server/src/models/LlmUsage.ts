import mongoose from 'mongoose';

export const LLM_FEATURES = ['cv_analysis', 'document_generation', 'email_classification', 'company_research'] as const;
export type LlmFeature = (typeof LLM_FEATURES)[number];

// One document per Claude API call, charged to the user whose request made it.
const llmUsageSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    impersonator: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // admin acting as the user
    feature: { type: String, enum: LLM_FEATURES, required: true },
    model: { type: String, default: '' },
    inputTokens: { type: Number, required: true }, // incl. cache reads/writes
    outputTokens: { type: Number, required: true },
    totalTokens: { type: Number, required: true },
    webSearches: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
llmUsageSchema.index({ user: 1, createdAt: -1 });
llmUsageSchema.index({ createdAt: -1 });

export default mongoose.model('LlmUsage', llmUsageSchema);
