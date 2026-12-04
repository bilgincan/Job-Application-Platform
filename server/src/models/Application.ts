import mongoose, { type HydratedDocument, type InferSchemaType } from 'mongoose';
import type { FieldDefs } from './sections.ts';

export const STATUSES = ['to_apply', 'applied', 'interviewing', 'offer', 'accepted', 'rejected', 'withdrawn'] as const;
export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'TRY', 'SEK', 'NOK', 'DKK', 'PLN', 'CAD', 'AUD'] as const;
export type ApplicationStatus = (typeof STATUSES)[number];

// Field rules used by the API to validate input (see cleanFields in sections.ts)
export const APPLICATION_FIELDS = {
  company: { type: 'string', required: true, max: 200 },
  position: { type: 'string', max: 200 },
  status: { type: 'string', enum: STATUSES, default: 'to_apply' },
  location: { type: 'string', max: 200 },
  jobUrl: { type: 'url', max: 1000 },
  appliedDate: { type: 'date' },
  expectedStartDate: { type: 'date' },
  currency: { type: 'string', enum: CURRENCIES, default: 'EUR' },
  salaryExpectation: { type: 'number', maxValue: 1e9 }, // what I ask for (yearly, gross)
  salaryOffered: { type: 'number', maxValue: 1e9 }, // what the company offers/states
  jobDescription: { type: 'string', max: 20000 },
  notes: { type: 'string', max: 5000 },
} as const satisfies FieldDefs;

const applicationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    company: { type: String, required: true },
    position: { type: String, default: '' },
    status: { type: String, enum: STATUSES, default: 'to_apply' },
    location: { type: String, default: '' },
    jobUrl: { type: String, default: '' },
    appliedDate: { type: String, default: '' }, // YYYY-MM-DD
    expectedStartDate: { type: String, default: '' }, // YYYY-MM-DD
    currency: { type: String, enum: CURRENCIES, default: 'EUR' },
    salaryExpectation: { type: Number, default: null },
    salaryOffered: { type: Number, default: null },
    jobDescription: { type: String, default: '' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

applicationSchema.set('toJSON', {
  transform: (doc, ret: Record<string, unknown>) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    delete ret.user;
    return ret;
  },
});

export type ApplicationData = InferSchemaType<typeof applicationSchema>;
export type ApplicationDoc = HydratedDocument<ApplicationData>;

export default mongoose.model('Application', applicationSchema);
