import { describe, it, expect } from 'vitest';
import { cleanFields, cleanEntry, MONTH_RE, DATE_RE } from '../../src/models/sections.ts';
import { APPLICATION_FIELDS } from '../../src/models/Application.ts';

describe('date patterns', () => {
  it('accepts valid months and dates only', () => {
    expect(MONTH_RE.test('2024-01')).toBe(true);
    expect(MONTH_RE.test('2024-13')).toBe(false);
    expect(DATE_RE.test('2024-02-29')).toBe(true);
    expect(DATE_RE.test('2024-02-32')).toBe(false);
  });
});

describe('cleanEntry (profile sections)', () => {
  it('keeps known fields, drops unknown ones and trims values', () => {
    const { data, error } = cleanEntry('experiences', { company: ' Acme ', title: 'Dev', startDate: '2021-03', evil: 'x' });
    expect(error).toBeUndefined();
    expect(data).toMatchObject({ company: 'Acme', title: 'Dev', startDate: '2021-03', endDate: '', location: '' });
    expect(data).not.toHaveProperty('evil');
  });

  it('requires required fields', () => {
    expect(cleanEntry('experiences', { title: 'Dev', startDate: '2021-01' }).error).toBe('company is required');
    expect(cleanEntry('education', { degree: 'BSc' }).error).toBe('school is required');
  });

  it('validates months, urls, lengths and date order', () => {
    expect(cleanEntry('experiences', { company: 'A', title: 'B', startDate: '2021-13' }).error).toMatch(/YYYY-MM/);
    expect(cleanEntry('projects', { name: 'P', url: 'javascript:alert(1)' }).error).toMatch(/http/);
    expect(cleanEntry('projects', { name: 'x'.repeat(201) }).error).toMatch(/too long/);
    expect(cleanEntry('experiences', { company: 'A', title: 'B', startDate: '2021-05', endDate: '2020-01' }).error).toMatch(/before/);
  });

  it('parses tags from strings or arrays, de-duplicated', () => {
    expect(cleanEntry('projects', { name: 'P', technologies: 'Vue, Node, Vue ,  ' }).data?.technologies).toEqual(['Vue', 'Node']);
    expect(cleanEntry('projects', { name: 'P', technologies: ['A', 'A', 'B'] }).data?.technologies).toEqual(['A', 'B']);
    expect(cleanEntry('projects', { name: 'P' }).data?.technologies).toEqual([]);
  });
});

describe('cleanFields (applications)', () => {
  it('applies defaults for empty enum fields and null for empty numbers', () => {
    const { data } = cleanFields(APPLICATION_FIELDS, { company: 'Acme' });
    expect(data?.status).toBe('to_apply');
    expect(data?.currency).toBe('EUR');
    expect(data?.salaryExpectation).toBeNull();
  });

  it('converts and validates numbers', () => {
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', salaryExpectation: '75000' }).data?.salaryExpectation).toBe(75000);
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', salaryExpectation: -1 }).error).toMatch(/valid amount/);
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', salaryOffered: 'abc' }).error).toMatch(/valid amount/);
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', salaryOffered: 2e9 }).error).toMatch(/valid amount/);
  });

  it('validates enums and dates', () => {
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', status: 'ghosted' }).error).toMatch(/status must be one of/);
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', currency: 'BTC' }).error).toMatch(/currency/);
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', expectedStartDate: '2027-02-30x' }).error).toMatch(/YYYY-MM-DD/);
    expect(cleanFields(APPLICATION_FIELDS, { company: 'A', expectedStartDate: '2027-02-01' }).data?.expectedStartDate).toBe('2027-02-01');
  });

  it('works with an empty body', () => {
    expect(cleanFields(APPLICATION_FIELDS).error).toBe('company is required');
  });
});
