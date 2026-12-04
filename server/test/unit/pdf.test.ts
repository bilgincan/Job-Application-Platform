import { describe, it, expect } from 'vitest';
import { renderCvPdf, renderCoverLetterPdf, formatPeriod, localeFor } from '../../src/services/pdf.ts';
import type { ResolvedCv } from '../../src/llm/documentGenerator.ts';

const pages = (buf: Buffer) => (buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
const headings = { summary: 'Profile', experience: 'Experience', education: 'Education', projects: 'Projects', skills: 'Skills', present: 'Present' };

describe('formatPeriod and localeFor', () => {
  it('formats month ranges in the document language', () => {
    expect(formatPeriod('2021-04', '', 'Present', 'en-GB')).toBe('Apr 2021 – Present');
    expect(formatPeriod('2018-01', '2021-03', 'heute', 'de-DE')).toBe('Jan. 2018 – März 2021');
    expect(formatPeriod('', '2020-06', 'x', 'en-GB')).toBe('Jun 2020');
    expect(formatPeriod('', '', 'x')).toBe('');
    expect(formatPeriod('bad', '', 'x')).toBe('');
  });

  it('maps languages to locales with an English fallback', () => {
    expect(localeFor('German')).toBe('de-DE');
    expect(localeFor(' turkish ')).toBe('tr-TR');
    expect(localeFor('Klingon')).toBe('en-GB');
    expect(localeFor(undefined)).toBe('en-GB');
  });
});

describe('PDF rendering', () => {
  const user = { name: 'Can Yılmaz-Öztürk', email: 'can@example.com' };

  it('renders a CV with all sections, spilling onto a second page when long', async () => {
    const exp = (i: number) => ({ entry: { title: `Role ${i}`, company: 'Şirket A.Ş.', location: 'İstanbul', startDate: '2018-01', endDate: i ? '2020-01' : '' }, bullets: Array(5).fill('A long achievement bullet that wraps onto a second line because it keeps going and going.') });
    const cv = {
      language: 'English', headline: 'Frontend Engineer', summary: 'Summary text.', headings,
      experiences: Array.from({ length: 8 }, (_, i) => exp(i)),
      education: [{ entry: { degree: 'BSc', field: 'CS', school: 'TU', startDate: '2014-10', endDate: '2018-03', grade: '1.7' }, highlight: 'Thesis' }, { entry: { degree: 'Abitur', school: 'School' }, highlight: '' }],
      projects: [{ entry: { name: 'Tracker', role: 'Solo', technologies: ['Vue'], url: 'https://x.example' }, bullets: ['Built it'] }],
      skills: [{ category: 'Frontend', items: ['Vue', 'CSS'] }],
    };
    const buf = await renderCvPdf(cv as unknown as ResolvedCv, user, { githubUsername: 'can' }); // partial entries
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(buf)).toBeGreaterThanOrEqual(2);
    expect(buf.toString('latin1')).toContain('DejaVu'); // Unicode font embedded
  });

  it('renders a minimal CV and a cover letter on one page', async () => {
    const minimal = await renderCvPdf({ language: 'German', headline: '', summary: '', headings, experiences: [], education: [], projects: [], skills: [] }, user);
    expect(pages(minimal)).toBe(1);
    const letter = await renderCoverLetterPdf({ language: 'Turkish', subject: 'Başvuru', greeting: 'Merhaba,', paragraphs: ['Birinci paragraf.', 'İkinci paragraf.'], closing: 'Saygılarımla' }, user, { company: 'Beta' });
    expect(letter.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(letter)).toBe(1);
  });
});
