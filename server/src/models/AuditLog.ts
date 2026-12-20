import mongoose from 'mongoose';

export const AUDIT_ACTIONS = ['user.create', 'user.update', 'user.delete', 'user.reset_password', 'user.impersonate', 'admin.seed', 'user.llm_limit', 'llm.settings'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// Record of administrative actions. Names are copied in so entries stay readable after a user is deleted.
const auditLogSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // null = system
    actorName: { type: String, default: '' },
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    target: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    targetName: { type: String, default: '' },
    details: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
auditLogSchema.index({ createdAt: -1 });

auditLogSchema.set('toJSON', {
  transform: (doc, ret: Record<string, unknown>) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export default mongoose.model('AuditLog', auditLogSchema);
