import { describe, it, expect } from 'vitest';
import { findApplication, suggest } from '../../src/services/emailSuggestions.ts';

const app = (id: string, company: string, status: string, position = '', updatedAt = 1) => ({ id, company, status, position, updatedAt });

describe('findApplication', () => {
  const apps = [app('1', 'ACME GmbH', 'applied', 'Frontend Engineer'), app('2', 'Beta', 'interviewing')];

  it('matches by normalized company name', () => {
    expect(findApplication({ company: 'Acme' }, apps)?.id).toBe('1');
    expect(findApplication({ company: 'Beta Inc.' }, apps)?.id).toBe('2');
  });

  it('returns null for unknown or too-short names', () => {
    expect(findApplication({ company: 'Zeta' }, apps)).toBeNull();
    expect(findApplication({ company: '' }, apps)).toBeNull();
  });

  it('prefers the application whose position matches best', () => {
    const many = [app('a', 'Acme', 'applied', 'Backend Engineer', 2), app('b', 'Acme', 'applied', 'Frontend Developer', 1)];
    expect(findApplication({ company: 'Acme', position: 'Senior Frontend Developer' }, many)?.id).toBe('b');
    expect(findApplication({ company: 'Acme', position: '' }, many)?.id).toBe('a'); // most recently updated
  });
});

describe('suggest', () => {
  const apps = [app('1', 'Acme', 'applied'), app('2', 'Beta', 'offer'), app('3', 'Gamma', 'rejected')];

  it('suggests moving a status forward', () => {
    expect(suggest({ company: 'Acme', category: 'interview_invitation' }, apps)).toMatchObject({ type: 'update', from: 'applied', to: 'interviewing' });
    expect(suggest({ company: 'Acme', category: 'rejection' }, apps)).toMatchObject({ type: 'update', to: 'rejected' });
  });

  it('never moves a status backwards or out of a final state', () => {
    expect(suggest({ company: 'Beta', category: 'application_received' }, apps).type).toBe('note');
    expect(suggest({ company: 'Gamma', category: 'interview_invitation' }, apps).type).toBe('note');
    expect(suggest({ company: 'Acme', category: 'other_update' }, apps).type).toBe('note');
  });

  it('suggests creating an application when there is no match', () => {
    expect(suggest({ company: 'Delta', position: 'PM', category: 'application_received' }, apps))
      .toEqual({ type: 'create', company: 'Delta', position: 'PM', status: 'applied' });
    expect(suggest({ company: 'Delta', category: 'recruiter_outreach' }, apps)).toMatchObject({ type: 'create', status: 'to_apply', position: '' });
  });

  it('has nothing to suggest for unmatched general updates or unknown companies', () => {
    expect(suggest({ company: 'Delta', category: 'other_update' }, apps).type).toBe('none');
    expect(suggest({ company: '', category: 'rejection' }, apps).type).toBe('none');
  });
});
