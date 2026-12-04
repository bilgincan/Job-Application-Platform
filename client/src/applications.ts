// UI configuration for job applications. Keys match the API.
import type { FieldConfig } from './fields.ts';
import type { ApplicationStatus } from './types.ts';

export type StatusColor = 'gray' | 'blue' | 'purple' | 'amber' | 'green' | 'red';

export interface StatusInfo {
  value: ApplicationStatus;
  label: string;
  color: StatusColor;
}

export const STATUSES: StatusInfo[] = [
  { value: 'to_apply', label: 'To apply', color: 'gray' },
  { value: 'applied', label: 'Applied', color: 'blue' },
  { value: 'interviewing', label: 'Interviewing', color: 'purple' },
  { value: 'offer', label: 'Offer', color: 'amber' },
  { value: 'accepted', label: 'Accepted', color: 'green' },
  { value: 'rejected', label: 'Rejected', color: 'red' },
  { value: 'withdrawn', label: 'Withdrawn', color: 'gray' },
];
export const statusInfo = (value: string): StatusInfo => STATUSES.find((s) => s.value === value) || STATUSES[0];

export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'TRY', 'SEK', 'NOK', 'DKK', 'PLN', 'CAD', 'AUD'];

export const APPLICATION_FIELDS: FieldConfig[] = [
  { key: 'company', label: 'Company', required: true },
  { key: 'position', label: 'Position', placeholder: 'Senior Frontend Engineer' },
  { key: 'status', label: 'Status', type: 'select', options: STATUSES, default: 'to_apply', half: true },
  { key: 'location', label: 'Location', placeholder: 'Munich / Remote', half: true },
  { key: 'jobUrl', label: 'Job posting link', type: 'url', placeholder: 'https://…' },
  { key: 'appliedDate', label: 'Applied on', type: 'date', half: true },
  { key: 'expectedStartDate', label: 'My expected start date', type: 'date', half: true },
  { key: 'currency', label: 'Currency', type: 'select', options: CURRENCIES, default: 'EUR' },
  { key: 'salaryExpectation', label: 'My salary expectation', type: 'number', half: true, hint: 'Yearly gross' },
  { key: 'salaryOffered', label: 'Salary given by the company', type: 'number', half: true, hint: 'Yearly gross (stated range or offer)' },
  { key: 'jobDescription', label: 'Job description', type: 'textarea', rows: 8, placeholder: 'Paste the job description here' },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 3, placeholder: 'Contacts, interview dates, impressions…' },
];

export function formatMoney(amount: number | null | undefined, currency = 'EUR'): string {
  if (amount == null) return '';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** How the company's number compares to mine, e.g. { pct: -8, text: '8% below your expectation' } */
export function salaryGap(expected: number | null | undefined, offered: number | null | undefined): { pct: number; text: string } | null {
  if (!expected || offered == null) return null;
  const pct = Math.round(((offered - expected) / expected) * 100);
  if (pct === 0) return { pct, text: 'matches your expectation' };
  return { pct, text: `${Math.abs(pct)}% ${pct > 0 ? 'above' : 'below'} your expectation` };
}
