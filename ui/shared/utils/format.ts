import type { OffsetPage, PaperOutput } from "../../../server/output-types";

export function formatNumber(n: number | null | undefined): string {
  return (n ?? 0).toLocaleString("en-US");
}

/** The authors line of a paper: the first few names, then "et al." */
export function formatAuthors(paper: Pick<PaperOutput, "authors">, max: number = 3): string {
  if (paper.authors.length === 0) return "No author listed";
  const names = paper.authors.slice(0, max).map((a) => a.name);
  return paper.authors.length > names.length ? `${names.join(", ")}, et al.` : names.join(", ");
}

export function doiUrl(doi: string): string {
  return doi.startsWith("http") ? doi : `https://doi.org/${doi}`;
}

/** "11–20 of 1,234", or "11–20" when Semantic Scholar does not say how many there are. */
export function pageRange(page: OffsetPage): string {
  const range = `${formatNumber(page.offset + 1)}–${formatNumber(page.offset + page.count)}`;
  return page.total != null ? `${range} of ${formatNumber(page.total)}` : range;
}

/** Semantic Scholar's publication types run words together: "JournalArticle" is shown as "Journal article". */
export function typeLabel(type: string): string {
  const words = type.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "not", "but", "how", "what", "which", "into", "their", "its", "can", "has", "have", "does", "did", "using", "use", "used"]);

/** The words of a query worth marking in a passage: three letters or more, common words left out. */
export function queryTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words.filter((w) => !STOP_WORDS.has(w)))];
}

/**
 * Splits text into runs that do and do not match the query's words, so the
 * matches can be marked. A word matches at its start, so "classif" in the
 * query marks "classification".
 */
export function markTerms(text: string, terms: string[]): { text: string; hit: boolean }[] {
  if (terms.length === 0) return [{ text, hit: false }];
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join("|")})[\\p{L}\\p{N}]*`, "giu");
  const runs: { text: string; hit: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) runs.push({ text: text.slice(last, start), hit: false });
    runs.push({ text: match[0], hit: true });
    last = start + match[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), hit: false });
  return runs;
}
