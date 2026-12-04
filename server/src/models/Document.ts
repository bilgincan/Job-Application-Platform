import mongoose from 'mongoose';

export const DOCUMENT_TYPES = ['cv', 'cover_letter'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const isDocumentType = (value: unknown): value is DocumentType =>
  typeof value === 'string' && (DOCUMENT_TYPES as readonly string[]).includes(value);

const documentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: DOCUMENT_TYPES, required: true },
    label: { type: String, trim: true, maxlength: 200, default: '' },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true }, // file name on disk
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    generated: { type: Boolean, default: false }, // created by the AI generator
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', default: null },
    company: { type: String, default: '' }, // for generated documents
  },
  { timestamps: true }
);

documentSchema.set('toJSON', {
  transform: (doc, ret: Record<string, unknown>) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    delete ret.user;
    delete ret.storedName;
    return ret;
  },
});

export default mongoose.model('Document', documentSchema);
