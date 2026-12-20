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
