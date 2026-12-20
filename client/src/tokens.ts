// Formatting for token counts.
export function formatTokens(n: number | null | undefined): string {
  if (n == null) return '∞';
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1).replace(/\.?0+$/, '')}M`;
}

export const FEATURE_LABEL: Record<string, string> = {
  cv_analysis: 'CV analysis',
  document_generation: 'CV & cover letter generation',
  email_classification: 'Gmail email analysis',
  company_research: 'Company research',
};

/**
 * Parses a token limit typed by an admin. Empty = no limit (null). Accepts whole numbers, optionally grouped in
 * thousands with spaces, commas, apostrophes or underscores ("100000", "100,000", "1 000 000"). Anything else,
 * including decimals ("1.5") and units ("100k"), is rejected instead of being guessed.
 */
export function parseTokenLimit(input: string): { value: number | null } | { error: string } {
  const v = input.trim();
  if (!v) return { value: null };
  if (!/^\d+$/.test(v) && !/^\d{1,3}([ ,'’_\u00a0\u202f]\d{3})+$/.test(v)) {
    return { error: `"${v}" is not a whole number of tokens. Use digits only, e.g. 100000 or 100,000.` };
  }
  const n = Number(v.replace(/\D/g, ''));
  if (!Number.isSafeInteger(n) || n > 1e12) return { error: `"${v}" is too large (at most 1,000,000,000,000 tokens).` };
  return { value: n };
}
