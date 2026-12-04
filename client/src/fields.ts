// Form field configuration used by EntryForm.vue.

export interface SelectOption {
  value: string;
  label: string;
}

export type FieldType = 'text' | 'textarea' | 'select' | 'month' | 'date' | 'url' | 'number' | 'tags';

export interface FieldConfig {
  key: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  placeholder?: string;
  /** Takes half the row on wide screens */
  half?: boolean;
  hint?: string;
  rows?: number;
  options?: readonly (string | SelectOption)[];
  default?: string;
  /** Label of an "ongoing" checkbox that clears the field (e.g. "I currently work here") */
  ongoing?: string;
}

/** Values while editing (tags as a comma-separated string; number inputs may hold numbers). */
export type FormValues = Record<string, string | number>;
/** Values on submit: tags become string arrays. */
export type SubmittedValues = Record<string, string | number | string[]>;

/** Lets the parent tell the form when saving finished or failed. */
export interface SubmitControl {
  resolve: () => void;
  reject: (error: unknown) => void;
}

export const optionValue = (o: string | SelectOption) => (typeof o === 'string' ? o : o.value);
export const optionLabel = (o: string | SelectOption) => (typeof o === 'string' ? o || '—' : o.label);

/** Message of an unknown thrown value. */
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
