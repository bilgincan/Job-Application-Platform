// Matches analyzed emails to the user's applications and suggests what to change.
import { normalizeCompany, sameCompany } from './companyNames.js';

// Status an email category points to (null = no status change)
const STATUS_FOR = {
  application_received: 'applied',
  interview_invitation: 'interviewing',
  assessment: 'interviewing',
  offer: 'offer',
  rejection: 'rejected',
  recruiter_outreach: 'to_apply',
  other_update: null,
};
const RANK = { to_apply: 0, applied: 1, interviewing: 2, offer: 3 };
const FINAL = ['accepted', 'rejected', 'withdrawn'];

/** Best matching application for an email, or null. */
export function findApplication(email, applications) {
  if (normalizeCompany(email.company).length < 2) return null;
  const candidates = applications.filter((a) => sameCompany(a.company, email.company));
  if (candidates.length <= 1) return candidates[0] || null;
  // Several applications at the same company: prefer the one whose position shares the most words
  const words = new Set(String(email.position || '').toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const score = (a) => String(a.position || '').toLowerCase().split(/\W+/).filter((w) => words.has(w)).length;
  return candidates.sort((a, b) => score(b) - score(a) || b.updatedAt - a.updatedAt)[0];
}

/**
 * What applying this email would do:
 * - { type: 'update', applicationId, company, from, to }   change an application's status
 * - { type: 'note', applicationId, company }               no status change, attach as note
 * - { type: 'create', company, position, status }          add a new application
 * - { type: 'none' }                                        nothing to do but dismiss
 */
export function suggest(email, applications) {
  const to = STATUS_FOR[email.category];
  const app = findApplication(email, applications);
  if (app) {
    const from = app.status;
    const isUpgrade =
      to && !FINAL.includes(from) && (to === 'rejected' || (RANK[to] ?? -1) > (RANK[from] ?? -1));
    return isUpgrade
      ? { type: 'update', applicationId: app.id, company: app.company, position: app.position, from, to }
      : { type: 'note', applicationId: app.id, company: app.company, position: app.position };
  }
  if (to && email.company) return { type: 'create', company: email.company, position: email.position || '', status: to };
  return { type: 'none' };
}
