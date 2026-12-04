import { describe, it, expect } from 'vitest';
import { normalizeCompany, sameCompany } from '../../src/services/companyNames.ts';

describe('normalizeCompany', () => {
  it('lowercases and strips legal suffixes, punctuation and accents', () => {
    expect(normalizeCompany('ACME GmbH')).toBe('acme');
    expect(normalizeCompany('acme gmbh.')).toBe('acme');
    expect(normalizeCompany('Société Générale S.A.')).toBe('societe generale');
    expect(normalizeCompany('Procter & Gamble Co.')).toBe('procter and gamble');
    expect(normalizeCompany('Shell B.V.')).toBe('shell');
    expect(normalizeCompany('Ferrari S.p.A.')).toBe('ferrari');
    expect(normalizeCompany(null)).toBe('');
  });
});

describe('sameCompany', () => {
  it('matches spelling variants of the same company', () => {
    expect(sameCompany('ACME GmbH', 'Acme')).toBe(true);
    expect(sameCompany('Beta Inc.', 'beta')).toBe(true);
    expect(sameCompany('Gamma', 'Gamma Logistics')).toBe(true); // whole-word containment
  });

  it('does not match different companies', () => {
    expect(sameCompany('Acme', 'Acmeco')).toBe(false);
    expect(sameCompany('AB', 'AB Testing Ltd')).toBe(false); // too short for containment
    expect(sameCompany('', 'Acme')).toBe(false);
  });
});
