// Field definitions for each profile section. Used to build the Mongoose
// schemas and to whitelist/validate incoming data in the API.
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/; // "YYYY-MM"
export const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/; // "YYYY-MM-DD"

export type FieldType = 'string' | 'month' | 'date' | 'url' | 'tags' | 'number';

export interface FieldDef {
  type: FieldType;
  required?: boolean;
  /** Maximum string length */
  max?: number;
  /** Maximum value for numbers */
  maxValue?: number;
  enum?: readonly string[];
  default?: string;
}

export type FieldDefs = Readonly<Record<string, FieldDef>>;

/** The cleaned value type of one field. */
type FieldValue<F extends FieldDef> =
  F['type'] extends 'tags' ? string[]
  : F['type'] extends 'number' ? number | null
  : F extends { enum: readonly (infer E)[] } ? E
  : string;

/** The cleaned data type for a set of field definitions. */
export type EntryOf<D extends FieldDefs> = { -readonly [K in keyof D]: FieldValue<D[K]> };

export const SECTIONS = {
  experiences: {
    company: { type: 'string', required: true, max: 200 },
    title: { type: 'string', required: true, max: 200 },
    location: { type: 'string', max: 200 },
    employmentType: { type: 'string', max: 50 },
    startDate: { type: 'month', required: true },
    endDate: { type: 'month' }, // empty = current position
    description: { type: 'string', max: 5000 },
  },
  education: {
    school: { type: 'string', required: true, max: 200 },
    degree: { type: 'string', required: true, max: 200 },
    field: { type: 'string', max: 200 },
    location: { type: 'string', max: 200 },
    startDate: { type: 'month' },
    endDate: { type: 'month' },
    grade: { type: 'string', max: 50 },
    description: { type: 'string', max: 5000 },
  },
  projects: {
    name: { type: 'string', required: true, max: 200 },
    role: { type: 'string', max: 200 },
    url: { type: 'url', max: 500 },
    technologies: { type: 'tags' },
    startDate: { type: 'month' },
    endDate: { type: 'month' },
    description: { type: 'string', max: 5000 },
  },
} as const satisfies Record<string, FieldDefs>;

export type SectionName = keyof typeof SECTIONS;
export type SectionEntry<S extends SectionName> = EntryOf<(typeof SECTIONS)[S]>;
export type ExperienceEntry = SectionEntry<'experiences'>;
export type EducationEntry = SectionEntry<'education'>;
export type ProjectEntry = SectionEntry<'projects'>;
export type AnyEntry = ExperienceEntry | EducationEntry | ProjectEntry;

export const SECTION_NAMES = Object.keys(SECTIONS) as SectionName[];

export const isSection = (value: unknown): value is SectionName =>
  typeof value === 'string' && Object.hasOwn(SECTIONS, value);

export type CleanResult<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

/** Cleans a profile section entry. Returns { data } or { error }. */
export function cleanEntry<S extends SectionName>(section: S, body: Record<string, unknown> = {}): CleanResult<SectionEntry<S>> {
  return cleanFields(SECTIONS[section], body) as CleanResult<SectionEntry<S>>;
}

/** Returns { data } with only the given fields, cleaned and validated, or { error }. */
export function cleanFields<D extends FieldDefs>(fields: D, body: Record<string, unknown> = {}): CleanResult<EntryOf<D>> {
  const data: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(fields)) {
    const raw = body[key];
    if (def.type === 'tags') {
      const list: unknown[] = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
      data[key] = [...new Set(list.map((t) => String(t).trim()).filter(Boolean))].slice(0, 50);
      continue;
    }
    const value = String(raw ?? '').trim();
    if (!value) {
      if (def.required) return { error: `${key} is required` };
      data[key] = def.type === 'number' ? null : def.default ?? '';
      continue;
    }
    if (def.type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0 || (def.maxValue && n > def.maxValue)) return { error: `${key} must be a valid amount` };
      data[key] = n;
      continue;
    }
    if (def.enum && !def.enum.includes(value)) return { error: `${key} must be one of: ${def.enum.join(', ')}` };
    if (def.max && value.length > def.max) return { error: `${key} is too long` };
    if (def.type === 'month' && !MONTH_RE.test(value)) return { error: `${key} must be YYYY-MM` };
    if (def.type === 'date' && !DATE_RE.test(value)) return { error: `${key} must be YYYY-MM-DD` };
    if (def.type === 'url' && !/^https?:\/\/\S+$/i.test(value)) return { error: `${key} must be an http(s) URL` };
    data[key] = value;
  }
  if (typeof data.startDate === 'string' && typeof data.endDate === 'string' && data.startDate && data.endDate && data.endDate < data.startDate) {
    return { error: 'endDate cannot be before startDate' };
  }
  return { data: data as EntryOf<D> };
}
