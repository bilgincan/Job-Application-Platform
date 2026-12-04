import mongoose from 'mongoose';
import { SECTIONS } from './sections.js';

function schemaFor(fields) {
  const def = {};
  for (const [key, f] of Object.entries(fields)) {
    def[key] = f.type === 'tags' ? { type: [String], default: [] } : { type: String, default: '' };
  }
  const schema = new mongoose.Schema(def, { timestamps: true });
  schema.set('toJSON', {
    transform: (doc, ret) => {
      ret.id = ret._id;
      delete ret._id;
      return ret;
    },
  });
  return schema;
}

const profileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    headline: { type: String, default: '', maxlength: 200 },
    summary: { type: String, default: '', maxlength: 5000 },
    githubUsername: { type: String, default: '', maxlength: 39 },
    ...Object.fromEntries(Object.entries(SECTIONS).map(([name, fields]) => [name, [schemaFor(fields)]])),
  },
  { timestamps: true }
);

profileSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret._id;
    delete ret.__v;
    delete ret.user;
    return ret;
  },
});

export default mongoose.model('Profile', profileSchema);
