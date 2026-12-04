import mongoose from 'mongoose';

// Web research results about a company, cached per user and normalized name.
const companyProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    key: { type: String, required: true }, // normalizeCompany(name)
    name: { type: String, required: true },
    info: { type: mongoose.Schema.Types.Mixed, required: true },
    sources: [{ _id: false, url: String, title: String }],
    model: String,
    researchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
companyProfileSchema.index({ user: 1, key: 1 }, { unique: true });

export default mongoose.model('CompanyProfile', companyProfileSchema);
