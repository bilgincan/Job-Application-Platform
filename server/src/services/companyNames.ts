// Company name normalization so "ACME GmbH", "Acme" and "acme gmbh." count as the same company.
const LEGAL = /\b(gmbh|ag|se|kg|ohg|ug|inc|llc|ltd|limited|plc|corp|corporation|co|company|group|holding|bv|nv|sa|sas|srl|spa|ab|as|oy)\b/g;

export function normalizeCompany(name: string | null | undefined): string {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1') // dotted abbreviations: "s.a." -> "sa.", "b.v." -> "bv."
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(LEGAL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True if both names refer to the same company (exact or whole-word containment). */
export function sameCompany(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeCompany(a);
  const y = normalizeCompany(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 3 && new RegExp(`\\b${short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(long);
}
