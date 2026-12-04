// UI configuration for each profile section. Keys match the API.
import type { FieldConfig } from './fields.ts';
import type { AnyEntry, SectionEntries, SectionKey } from './types.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonth(value: string | null | undefined): string {
  if (!value) return '';
  const [y, m] = value.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export function formatRange(start: string | null | undefined, end: string | null | undefined, ongoingLabel = 'Present'): string {
  if (!start && !end) return '';
  if (!start) return formatMonth(end);
  return `${formatMonth(start)} – ${end ? formatMonth(end) : ongoingLabel}`;
}

/** How an entry is shown on its card. */
export interface Card {
  title: string;
  subtitle?: string;
  meta?: string;
  body?: string;
  tags?: string[];
  link?: string;
}

export interface SectionConfig {
  key: SectionKey;
  title: string;
  singular: string;
  empty: string;
  fields: FieldConfig[];
  card: (entry: AnyEntry) => Card;
}

/** Lets each section's card function take its own entry type. */
function defineSection<K extends SectionKey>(
  config: Omit<SectionConfig, 'key' | 'card'> & { key: K; card: (entry: SectionEntries[K]) => Card }
): SectionConfig {
  return { ...config, card: (entry) => config.card(entry as SectionEntries[K]) };
}

const joined = (parts: (string | false | null | undefined)[], sep: string) => parts.filter(Boolean).join(sep);

export const SECTIONS: SectionConfig[] = [
  defineSection({
    key: 'experiences',
    title: 'Work experience',
    singular: 'experience',
    empty: 'No work experience added yet.',
    fields: [
      { key: 'title', label: 'Job title', required: true, placeholder: 'Software Engineer' },
      { key: 'company', label: 'Company', required: true },
      { key: 'location', label: 'Location', placeholder: 'Berlin, Germany / Remote' },
      {
        key: 'employmentType', label: 'Employment type', type: 'select',
        options: ['', 'Full-time', 'Part-time', 'Contract', 'Freelance', 'Internship', 'Working student'],
      },
      { key: 'startDate', label: 'Start', type: 'month', required: true, half: true },
      { key: 'endDate', label: 'End', type: 'month', half: true, ongoing: 'I currently work here' },
      { key: 'description', label: 'Responsibilities & achievements', type: 'textarea' },
    ],
    card: (e) => ({
      title: e.title,
      subtitle: joined([e.company, e.employmentType], ' · '),
      meta: joined([formatRange(e.startDate, e.endDate), e.location], ' · '),
      body: e.description,
    }),
  }),
  defineSection({
    key: 'education',
    title: 'Education',
    singular: 'education',
    empty: 'No education added yet.',
    fields: [
      { key: 'school', label: 'School / University', required: true },
      { key: 'degree', label: 'Degree / Diploma', required: true, placeholder: 'B.Sc., High school diploma…' },
      { key: 'field', label: 'Field of study', placeholder: 'Computer Science' },
      { key: 'location', label: 'Location' },
      { key: 'startDate', label: 'Start', type: 'month', half: true },
      { key: 'endDate', label: 'End (or expected)', type: 'month', half: true },
      { key: 'grade', label: 'Grade / GPA' },
      { key: 'description', label: 'Notes (thesis, honours, activities)', type: 'textarea' },
    ],
    card: (e) => ({
      title: e.school,
      subtitle: joined([e.degree, e.field], ', '),
      meta: joined([formatRange(e.startDate, e.endDate), e.location, e.grade && `Grade: ${e.grade}`], ' · '),
      body: e.description,
    }),
  }),
  defineSection({
    key: 'projects',
    title: 'Projects',
    singular: 'project',
    empty: 'No projects added yet.',
    fields: [
      { key: 'name', label: 'Project name', required: true },
      { key: 'role', label: 'Your role', placeholder: 'Solo developer, Team lead…' },
      { key: 'url', label: 'Link', type: 'url', placeholder: 'https://github.com/…' },
      { key: 'technologies', label: 'Technologies', type: 'tags', placeholder: 'Vue, Node.js, MongoDB' },
      { key: 'startDate', label: 'Start', type: 'month', half: true },
      { key: 'endDate', label: 'End', type: 'month', half: true, ongoing: 'Ongoing' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    card: (e) => ({
      title: e.name,
      subtitle: e.role,
      meta: formatRange(e.startDate, e.endDate, 'Ongoing'),
      body: e.description,
      tags: e.technologies,
      link: e.url,
    }),
  }),
];
