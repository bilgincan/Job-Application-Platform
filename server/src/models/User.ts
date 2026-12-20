import mongoose, { type HydratedDocument, type Model, type Types } from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = ['user', 'admin'] as const;
export type Role = (typeof ROLES)[number];
export const LLM_LIMIT_MODES = ['default', 'custom', 'unlimited'] as const;
export type LlmLimitMode = (typeof LLM_LIMIT_MODES)[number];
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/; // 3-30 chars, lowercase

interface UserFields {
  name: string;
  email: string;
  username?: string | null;
  password: string;
  role: Role;
  /** Bumped to sign out all sessions (password reset, role change). Tokens carry it as `ver`. */
  tokenVersion: number;
  lastLoginAt?: Date | null;
  /** Set when an admin deletes the account; the data is purged in the background (services/userData.ts) */
  deletedAt?: Date | null;
  /** "default" = the app-wide default limit, "custom" = llmMonthlyLimit, "unlimited" = no per-user limit */
  llmLimitMode: LlmLimitMode;
  llmMonthlyLimit?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicUser {
  id: Types.ObjectId;
  name: string;
  email: string;
  username: string;
  role: Role;
  createdAt: Date;
}

interface UserMethods {
  comparePassword(candidate: string): Promise<boolean>;
  toPublic(): PublicUser;
}

type UserModel = Model<UserFields, {}, UserMethods>;
export type UserDoc = HydratedDocument<UserFields, UserMethods>;

const userSchema = new mongoose.Schema<UserFields, UserModel, UserMethods>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Optional login name (the default admin logs in as "admin"); unique when set
    username: { type: String, lowercase: true, trim: true, unique: true, sparse: true },
    password: { type: String, required: true, minlength: 8, select: false },
    role: { type: String, enum: ROLES, default: 'user' },
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    llmLimitMode: { type: String, enum: LLM_LIMIT_MODES, default: 'default' },
    llmMonthlyLimit: { type: Number, default: null },
  },
  { timestamps: true }
);

userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

userSchema.methods.comparePassword = function (candidate: string) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.toPublic = function (): PublicUser {
  return { id: this._id, name: this.name, email: this.email, username: this.username || '', role: this.role || 'user', createdAt: this.createdAt };
};

export default mongoose.model<UserFields, UserModel>('User', userSchema);
