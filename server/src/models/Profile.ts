import mongoose, { type HydratedDocument, type Model, type Types } from 'mongoose';
import { SECTIONS, type EducationEntry, type ExperienceEntry, type FieldDefs, type ProjectEntry } from './sections.ts';

/** Profile data in plain form (also what the document generator reads). */
export interface ProfileData {
  headline: string;
  summary: string;
  githubUsername: string;
  experiences: ExperienceEntry[];
  education: EducationEntry[];
  projects: ProjectEntry[];
}

interface ProfileFields extends ProfileData {
  user: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Section entries are subdocuments: arrays get .id(), .push() casting, and entries get _id/id.
type ProfileOverrides = {
  experiences: Types.DocumentArray<ExperienceEntry>;
  education: Types.DocumentArray<EducationEntry>;
  projects: Types.DocumentArray<ProjectEntry>;
};
export type ProfileDoc = HydratedDocument<ProfileFields, ProfileOverrides>;
type ProfileModel = Model<ProfileFields, {}, {}, {}, ProfileDoc>;

function schemaFor(fields: FieldDefs) {
  const def: Record<string, mongoose.SchemaDefinitionProperty> = {};
  for (const [key, f] of Object.entries(fields)) {
    def[key] = f.type === 'tags' ? { type: [String], default: [] } : { type: String, default: '' };
  }
  const schema = new mongoose.Schema(def, { timestamps: true });
  schema.set('toJSON', {
    transform: (doc, ret: Record<string, unknown>) => {
      ret.id = ret._id;
      delete ret._id;
      return ret;
    },
  });
  return schema;
}

const profileSchema = new mongoose.Schema<ProfileFields, ProfileModel>(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    headline: { type: String, default: '', maxlength: 200 },
    summary: { type: String, default: '', maxlength: 5000 },
    githubUsername: { type: String, default: '', maxlength: 39 },
    experiences: [schemaFor(SECTIONS.experiences)],
    education: [schemaFor(SECTIONS.education)],
    projects: [schemaFor(SECTIONS.projects)],
  },
  { timestamps: true }
);

profileSchema.set('toJSON', {
  transform: (doc, { _id, __v, user, ...rest }) => rest,
});

export default mongoose.model<ProfileFields, ProfileModel>('Profile', profileSchema);
