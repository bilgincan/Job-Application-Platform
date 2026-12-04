// Renders generated CVs and cover letters to PDF with pdfkit.
// DejaVu Sans is embedded so all Latin-based languages render (é, ü, ğ, ş, İ, ł…).
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { CoverLetterContent, JobInput, ResolvedCv } from '../llm/documentGenerator.ts';

const require = createRequire(import.meta.url);
const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const FONTS = { regular: path.join(FONT_DIR, 'DejaVuSans.ttf'), bold: path.join(FONT_DIR, 'DejaVuSans-Bold.ttf'), italic: path.join(FONT_DIR, 'DejaVuSans-Oblique.ttf') };

const COLOR = { text: '#1f2937', muted: '#6b7280', accent: '#2f855a', rule: '#d1d5db' };
const MARGIN = 54;

type Doc = PDFKit.PDFDocument;

/** The user fields printed on documents. */
export interface DocumentAuthor {
  name: string;
  email: string;
}

function newDoc(title: string, author: string): Doc {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: title, Author: author, Creator: 'Job Applications' } });
  doc.registerFont('regular', FONTS.regular);
  doc.registerFont('bold', FONTS.bold);
  doc.registerFont('italic', FONTS.italic);
  doc.font('regular').fillColor(COLOR.text);
  return doc;
}

function toBuffer(doc: Doc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

const contentWidth = (doc: Doc) => doc.page.width - MARGIN * 2;

/** "Apr 2021 – Present" style period from YYYY-MM values. */
export function formatPeriod(start: string | undefined, end: string | undefined, presentWord = 'Present', locale = 'en'): string {
  const fmt = (v: string | undefined) => {
    if (!v || !/^\d{4}-\d{2}$/.test(v)) return '';
    const [y, m] = v.split('-').map(Number);
    try {
      return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
    } catch {
      return v;
    }
  };
  const s = fmt(start);
  const e = end ? fmt(end) : '';
  if (!s && !e) return '';
  if (!s) return e;
  return `${s} – ${e || presentWord}`;
}

const LOCALES: Record<string, string> = { english: 'en-GB', german: 'de-DE', deutsch: 'de-DE', french: 'fr-FR', spanish: 'es-ES', italian: 'it-IT', dutch: 'nl-NL', turkish: 'tr-TR', türkçe: 'tr-TR', portuguese: 'pt-PT', polish: 'pl-PL' };
export const localeFor = (language: string | null | undefined): string => LOCALES[String(language || '').toLowerCase().trim()] || 'en-GB';

function sectionHeading(doc: Doc, text: string) {
  doc.moveDown(0.8);
  doc.font('bold').fontSize(11).fillColor(COLOR.accent).text(text.toUpperCase(), { characterSpacing: 0.8 });
  const y = doc.y + 2;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + contentWidth(doc), y).lineWidth(0.6).strokeColor(COLOR.rule).stroke();
  doc.moveDown(0.5);
  doc.fillColor(COLOR.text);
}

/** Title on the left, period on the right, on one line. */
function entryHeader(doc: Doc, title: string, right: string) {
  const width = contentWidth(doc);
  const rightWidth = right ? doc.font('regular').fontSize(9.5).widthOfString(right) + 4 : 0;
  const y = doc.y;
  doc.font('bold').fontSize(10.5).fillColor(COLOR.text).text(title, MARGIN, y, { width: width - rightWidth - 8 });
  const afterTitle = doc.y;
  if (right) doc.font('regular').fontSize(9.5).fillColor(COLOR.muted).text(right, MARGIN + width - rightWidth, y, { width: rightWidth, align: 'right' });
  doc.x = MARGIN;
  doc.y = Math.max(afterTitle, doc.y);
}

function subline(doc: Doc, text: string) {
  if (!text) return;
  doc.font('italic').fontSize(9.5).fillColor(COLOR.muted).text(text, MARGIN, doc.y, { width: contentWidth(doc) });
}

function bullets(doc: Doc, items: string[]) {
  doc.font('regular').fontSize(10).fillColor(COLOR.text);
  const indent = 16; // wrapped lines align with the text, not the bullet
  for (const item of items) {
    const y = doc.y + 1;
    doc.text('•', MARGIN + 5, y, { lineBreak: false });
    doc.text(item, MARGIN + indent, y, { width: contentWidth(doc) - indent, paragraphGap: 1, lineGap: 1 });
  }
  doc.x = MARGIN;
}

/** Keep an entry's header together with at least its first lines. */
function ensureSpace(doc: Doc, height: number) {
  if (doc.y + height > doc.page.height - MARGIN) doc.addPage();
}

const joinParts = (parts: unknown[], sep: string) => parts.filter(Boolean).join(sep);

export async function renderCvPdf(cv: ResolvedCv, user: DocumentAuthor, extras: { githubUsername?: string } = {}): Promise<Buffer> {
  const locale = localeFor(cv.language);
  const doc = newDoc(`CV – ${user.name}`, user.name);
  const width = contentWidth(doc);
  const present = cv.headings.present || 'Present';

  // Header
  doc.font('bold').fontSize(22).fillColor(COLOR.text).text(user.name, { width });
  if (cv.headline) doc.font('regular').fontSize(11.5).fillColor(COLOR.accent).text(cv.headline, { width });
  const contact = joinParts([user.email, extras.githubUsername && `github.com/${extras.githubUsername}`], '  ·  ');
  if (contact) doc.moveDown(0.2).font('regular').fontSize(9.5).fillColor(COLOR.muted).text(contact, { width });

  if (cv.summary) {
    sectionHeading(doc, cv.headings.summary);
    doc.font('regular').fontSize(10).fillColor(COLOR.text).text(cv.summary, { width, lineGap: 1.5 });
  }

  if (cv.experiences.length) {
    sectionHeading(doc, cv.headings.experience);
    for (const { entry, bullets: items } of cv.experiences) {
      ensureSpace(doc, 60);
      entryHeader(doc, entry.title, formatPeriod(entry.startDate, entry.endDate, present, locale));
      subline(doc, joinParts([entry.company, entry.location, entry.employmentType], ' · '));
      bullets(doc, items);
      doc.moveDown(0.5);
    }
  }

  if (cv.education.length) {
    sectionHeading(doc, cv.headings.education);
    for (const { entry, highlight } of cv.education) {
      ensureSpace(doc, 40);
      entryHeader(doc, joinParts([entry.degree, entry.field], ', '), formatPeriod(entry.startDate, entry.endDate, present, locale));
      subline(doc, joinParts([entry.school, entry.location, entry.grade && `${entry.grade}`], ' · '));
      if (highlight) bullets(doc, [highlight]);
      doc.moveDown(0.5);
    }
  }

  if (cv.projects.length) {
    sectionHeading(doc, cv.headings.projects);
    for (const { entry, bullets: items } of cv.projects) {
      ensureSpace(doc, 50);
      entryHeader(doc, entry.name, formatPeriod(entry.startDate, entry.endDate, present, locale));
      subline(doc, joinParts([entry.role, entry.technologies?.length && entry.technologies.join(', '), entry.url], ' · '));
      bullets(doc, items);
      doc.moveDown(0.5);
    }
  }

  if (cv.skills.length) {
    sectionHeading(doc, cv.headings.skills);
    for (const group of cv.skills) {
      ensureSpace(doc, 20);
      doc.font('bold').fontSize(10).fillColor(COLOR.text).text(`${group.category}: `, { continued: true, width })
        .font('regular').text(group.items.join(', '));
      doc.moveDown(0.25);
    }
  }

  return toBuffer(doc);
}

export async function renderCoverLetterPdf(letter: CoverLetterContent, user: DocumentAuthor, job: Pick<JobInput, 'company'>): Promise<Buffer> {
  const locale = localeFor(letter.language);
  const doc = newDoc(`Cover letter – ${user.name} – ${job.company}`, user.name);
  const width = contentWidth(doc);

  // Sender
  doc.font('bold').fontSize(16).fillColor(COLOR.text).text(user.name, { width });
  doc.font('regular').fontSize(9.5).fillColor(COLOR.muted).text(user.email, { width });
  doc.moveDown(1.5);

  // Recipient and date
  doc.font('regular').fontSize(10.5).fillColor(COLOR.text).text(job.company, { width });
  doc.moveDown(0.8);
  doc.fillColor(COLOR.muted).text(new Date().toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }), { width, align: 'right' });
  doc.moveDown(1.2);

  doc.font('bold').fontSize(11).fillColor(COLOR.text).text(letter.subject, { width });
  doc.moveDown(1);
  doc.font('regular').fontSize(10.5).text(letter.greeting, { width });
  doc.moveDown(0.8);
  for (const p of letter.paragraphs) {
    doc.text(p.trim(), { width, align: 'left', lineGap: 2 });
    doc.moveDown(0.8);
  }
  doc.moveDown(0.4).text(letter.closing, { width });
  doc.moveDown(1.6).font('bold').text(user.name, { width });

  return toBuffer(doc);
}
