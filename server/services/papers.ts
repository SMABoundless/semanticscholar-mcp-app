// Turning Semantic Scholar's records into the shapes the views use, and into
// the text the model reads.
import type {
  AuthorOutput, CitationContext, CitationOutput, FilterNote, OffsetPage, PaperDetailOutput, PaperOutput,
} from "../output-types.js";
import { fullTextLink } from "./full-text.js";

// ---------- Records as the API gives them ----------

export interface S2Author {
  authorId?: string | null;
  externalIds?: { ORCID?: string | null; DBLP?: string[] | string | null } | null;
  url?: string | null;
  name?: string | null;
  affiliations?: string[] | null;
  homepage?: string | null;
  paperCount?: number | null;
  citationCount?: number | null;
  hIndex?: number | null;
}

export interface S2Paper {
  paperId?: string | null;
  corpusId?: number | null;
  externalIds?: Record<string, string | number | null> | null;
  url?: string | null;
  title?: string | null;
  abstract?: string | null;
  venue?: string | null;
  publicationVenue?: { name?: string | null; type?: string | null } | null;
  year?: number | null;
  publicationDate?: string | null;
  publicationTypes?: string[] | null;
  journal?: { name?: string | null; volume?: string | null; pages?: string | null } | null;
  authors?: S2Author[] | null;
  citationCount?: number | null;
  influentialCitationCount?: number | null;
  referenceCount?: number | null;
  isOpenAccess?: boolean | null;
  openAccessPdf?: { url?: string | null; status?: string | null; license?: string | null } | null;
  fieldsOfStudy?: string[] | null;
  s2FieldsOfStudy?: { category?: string; source?: string }[] | null;
  tldr?: { text?: string | null } | null;
  citationStyles?: { bibtex?: string | null } | null;
  textAvailability?: string | null;
  matchScore?: number | null;
  /** Present only when asked for by name */
  embedding?: { model?: string | null; vector?: number[] | null } | null;
}

export interface S2Edge {
  citingPaper?: S2Paper | null;
  citedPaper?: S2Paper | null;
  isInfluential?: boolean | null;
  intents?: string[] | null;
  contexts?: string[] | null;
  contextsWithIntent?: { context?: string | null; intents?: string[] | null }[] | null;
}

export interface S2Page<T> {
  total?: number;
  offset?: number;
  next?: number;
  data?: T[] | null;
  /** On a reference list: the paper whose references they are. Its disclaimer says when the publisher withholds them. */
  citingPaperInfo?: { openAccessPdf?: { disclaimer?: string | null } | null } | null;
}

/**
 * Whether a reference list came back empty because the paper's publisher does
 * not let Semantic Scholar give it out. The reply then has no data and a
 * notice that the references were "elided by the publisher".
 */
export function referencesWithheld(page: S2Page<unknown>): boolean {
  const notice = page.citingPaperInfo?.openAccessPdf?.disclaimer ?? "";
  return (page.data ?? []).length === 0 && /elided by the publisher[^.]*references/i.test(notice);
}

// ---------- Shaping ----------

const clean = (value: string | null | undefined): string | null => {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text || null;
};

const idText = (value: string | number | null | undefined): string | null => (value == null || value === "" ? null : String(value));

/**
 * The kind of publication, for citation files and library links. Semantic
 * Scholar's venue type is the better guide; its publication types often list
 * both JournalArticle and Conference for one paper.
 */
export function kindOf(p: Pick<PaperOutput, "venue" | "venue_type" | "types" | "arxiv" | "doi">): "article" | "conference" | "book" | "book-chapter" | "preprint" | "other" {
  if (p.types.includes("Book")) return "book";
  if (p.types.includes("BookSection")) return "book-chapter";
  if (/\b(arxiv|biorxiv|medrxiv|ssrn|research square|preprints?)\b/i.test(p.venue ?? "")) return "preprint";
  if (p.venue_type === "conference") return "conference";
  if (p.venue_type === "journal") return "article";
  if (p.types.includes("Conference") && !p.types.includes("JournalArticle")) return "conference";
  if (p.types.some(t => ["JournalArticle", "Review", "LettersAndComments", "Editorial", "CaseReport", "ClinicalTrial", "MetaAnalysis", "Study"].includes(t))) return "article";
  if (!p.venue && p.arxiv) return "preprint";
  return p.venue ? "article" : "other";
}

export function s2PaperUrl(id: string): string {
  return `https://www.semanticscholar.org/paper/${id}`;
}

export function toPaper(p: S2Paper): PaperOutput {
  const ids = p.externalIds ?? {};
  const pmc = idText(ids.PubMedCentral);
  const authors = (p.authors ?? []).map(a => ({ id: a.authorId ?? null, name: clean(a.name) ?? "Unnamed author" }));
  const paper: PaperOutput = {
    id: p.paperId ?? "",
    corpus_id: p.corpusId ?? (typeof ids.CorpusId === "number" ? ids.CorpusId : null),
    title: clean(p.title) ?? "Untitled",
    authors,
    year: p.year ?? null,
    publication_date: p.publicationDate ?? null,
    venue: clean(p.venue) ?? clean(p.publicationVenue?.name) ?? clean(p.journal?.name),
    venue_type: clean(p.publicationVenue?.type),
    volume: clean(p.journal?.volume),
    pages: clean(p.journal?.pages),
    types: p.publicationTypes ?? [],
    fields_of_study: p.fieldsOfStudy ?? [],
    citation_count: p.citationCount ?? 0,
    influential_citation_count: p.influentialCitationCount ?? null,
    reference_count: p.referenceCount ?? null,
    doi: idText(ids.DOI),
    arxiv: idText(ids.ArXiv),
    pmid: idText(ids.PubMed),
    pmcid: pmc ? (/^\d+$/.test(pmc) ? `PMC${pmc}` : pmc) : null,
    url: p.url || (p.paperId ? s2PaperUrl(p.paperId) : ""),
    open_access: Boolean(p.isOpenAccess),
    // An empty address comes back when the copy is known but may not be linked to
    pdf_url: p.openAccessPdf?.url || null,
    full_text: null,
    tldr: clean(p.tldr?.text),
    abstract: clean(p.abstract),
    abstract_truncated: false,
  };
  paper.full_text = fullTextLink({
    doi: paper.doi, pmid: paper.pmid, title: paper.title, journal: paper.venue, year: paper.year,
    author: authors[0]?.name, volume: paper.volume, firstPage: paper.pages?.split(/[-–]/)[0]?.trim(),
    type: kindOf(paper), id: paper.id,
  });
  return paper;
}

/** Characters of an abstract a list carries. The whole abstract stays in the server's memory for exports. */
export const LIST_ABSTRACT_CHARS = 700;

/** A paper as a list carries it: the same, with a long abstract cut at a word. */
export function forList(paper: PaperOutput): PaperOutput {
  if (!paper.abstract || paper.abstract.length <= LIST_ABSTRACT_CHARS) return paper;
  const cut = paper.abstract.slice(0, LIST_ABSTRACT_CHARS);
  return { ...paper, abstract: `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LIST_ABSTRACT_CHARS - 40)).trimEnd()}…`, abstract_truncated: true };
}

export function toPaperDetail(p: S2Paper, matchedQuery?: string): PaperDetailOutput {
  const seen = new Set<string>();
  const fields: { category: string; source: string }[] = [];
  for (const f of p.s2FieldsOfStudy ?? []) {
    if (!f.category || seen.has(f.category)) continue;
    seen.add(f.category);
    fields.push({ category: f.category, source: f.source ?? "" });
  }
  return {
    ...toPaper(p),
    external_ids: Object.entries(p.externalIds ?? {})
      .filter(([, value]) => value != null && value !== "")
      .map(([name, value]) => ({ name, value: String(value) })),
    s2_fields_of_study: fields,
    bibtex: p.citationStyles?.bibtex?.trim() || null,
    text_availability: p.textAvailability ?? null,
    license: clean(p.openAccessPdf?.license),
    matched: matchedQuery != null ? { query: matchedQuery, score: p.matchScore ?? null } : null,
  };
}

export function toAuthor(a: S2Author): AuthorOutput {
  const dblp = a.externalIds?.DBLP;
  return {
    id: a.authorId ?? "",
    name: clean(a.name) ?? "Unnamed author",
    affiliations: (a.affiliations ?? []).map(x => x.trim()).filter(Boolean),
    homepage: a.homepage || null,
    url: a.url || (a.authorId ? `https://www.semanticscholar.org/author/${a.authorId}` : ""),
    paper_count: a.paperCount ?? 0,
    citation_count: a.citationCount ?? 0,
    h_index: a.hIndex ?? 0,
    orcid: a.externalIds?.ORCID || null,
    dblp: (Array.isArray(dblp) ? dblp[0] : dblp) || null,
  };
}

/** One citation, seen from either end: `paper` is the one at the other end of the link. */
export function toCitation(edge: S2Edge, direction: "citations" | "references"): CitationOutput {
  const paper = toPaper((direction === "citations" ? edge.citingPaper : edge.citedPaper) ?? {});
  const withIntent = (edge.contextsWithIntent ?? [])
    .map((c): CitationContext | null => (clean(c.context) ? { text: clean(c.context)!, intents: c.intents ?? [] } : null))
    .filter((c): c is CitationContext => c !== null);
  // Older replies carry the passages without their intents
  const contexts = withIntent.length > 0 ? withIntent : (edge.contexts ?? []).map(clean).filter((t): t is string => Boolean(t)).map(text => ({ text, intents: [] }));
  return { paper, influential: Boolean(edge.isInfluential), intents: edge.intents ?? [], contexts: dropContained(contexts) };
}

/**
 * Semantic Scholar often gives one citing passage several times, each a
 * sentence longer than the last. Only the longest of each run is kept.
 */
export function dropContained(contexts: CitationContext[]): CitationContext[] {
  return contexts.filter((c, i) => !contexts.some((other, j) => j !== i && other.text.length > c.text.length && other.text.includes(c.text)));
}

export function offsetPage(data: S2Page<unknown>, count: number, limit: number, offset: number, knownTotal?: number | null): OffsetPage {
  const start = data.offset ?? offset;
  const total = data.total ?? knownTotal ?? null;
  const next = data.next ?? (total != null && start + count < total && count > 0 ? start + count : null);
  return { total, offset: start, count, limit, next: next != null && count > 0 ? next : null };
}

// ---------- Text for the model ----------

export const num = (n: number | null | undefined): string => (n ?? 0).toLocaleString("en-US");

export function authorsLine(p: PaperOutput, max = 3): string {
  if (p.authors.length === 0) return "No author listed";
  const names = p.authors.slice(0, max).map(a => a.name);
  return p.authors.length > max ? `${names.join(", ")} et al.` : names.join(", ");
}

function citationsText(p: PaperOutput): string {
  const influential = p.influential_citation_count ? ` (${num(p.influential_citation_count)} influential)` : "";
  return `Citations: ${num(p.citation_count)}${influential}`;
}

/** One paper in a numbered list. */
export function paperEntry(p: PaperOutput, index: number): string {
  // A paper outside the corpus has no counts: a zero would read as a fact
  const facts = p.id ? [citationsText(p)] : [];
  if (p.pdf_url) facts.push(`Open access PDF: ${p.pdf_url}`);
  else if (p.open_access) facts.push("Open access");
  const ids = [p.id ? `ID: \`${p.id}\`` : "Not in Semantic Scholar's corpus", p.doi ? `DOI: ${p.doi}` : null, p.arxiv ? `arXiv: ${p.arxiv}` : null, p.pmid ? `PMID: ${p.pmid}` : null]
    .filter(Boolean)
    .join(" | ");
  const lines = [
    `### ${index}. ${p.title}${p.year ? ` (${p.year})` : ""}`,
    `**Authors:** ${authorsLine(p)}${p.venue ? ` — *${p.venue}*` : ""}`,
  ];
  if (facts.length > 0) lines.push(facts.join(" | "));
  if (p.tldr) lines.push(`**TLDR:** ${p.tldr}`);
  lines.push(ids);
  if (p.full_text) lines.push(`Full text through a library (${p.full_text.via}): ${p.full_text.url}`);
  return lines.join("\n");
}

export function paperDetailText(p: PaperDetailOutput): string {
  const lines = [`# ${p.title}`, ""];
  if (p.matched) lines.push(`Best match for the title "${p.matched.query}"${p.matched.score != null ? ` (match score ${p.matched.score.toFixed(1)})` : ""}.`, "");
  lines.push(`**Authors:** ${p.authors.map(a => (a.id ? `${a.name} (${a.id})` : a.name)).join(", ") || "No author listed"}`);
  const published = [p.venue, p.volume ? `vol. ${p.volume}` : null, p.pages ? `pp. ${p.pages}` : null, p.publication_date ?? (p.year != null ? String(p.year) : null)].filter(Boolean).join(", ");
  if (published) lines.push(`**Published:** ${published}`);
  if (p.types.length > 0) lines.push(`**Type:** ${p.types.join(", ")}`);
  const fields = p.s2_fields_of_study.length > 0 ? p.s2_fields_of_study.map(f => f.category) : p.fields_of_study;
  if (fields.length > 0) lines.push(`**Fields of study:** ${fields.join(", ")}`);
  lines.push(`**${citationsText(p)}**${p.reference_count != null ? ` | References: ${num(p.reference_count)}` : ""}`);
  if (p.tldr) lines.push("", `**TLDR (machine summary):** ${p.tldr}`);
  lines.push("", "## Abstract", p.abstract ?? "Semantic Scholar has no abstract for this paper.");
  lines.push("", "## Identifiers and links", `- Semantic Scholar ID: \`${p.id}\` — ${p.url}`);
  for (const { name, value } of p.external_ids) lines.push(`- ${name}: ${value}`);
  if (p.pdf_url) lines.push(`- Open access PDF${p.license ? ` (${p.license})` : ""}: ${p.pdf_url}`);
  else if (p.open_access) lines.push("- Open access, but Semantic Scholar gives no PDF address");
  if (p.full_text) lines.push(`- Full text through a library (${p.full_text.via}): ${p.full_text.url}`);
  if (p.text_availability) lines.push(`- Text held by Semantic Scholar: ${p.text_availability}${p.text_availability === "fulltext" ? " (snippet_search can search inside it)" : ""}`);
  if (p.bibtex) lines.push("", "## BibTeX (from Semantic Scholar)", "```bibtex", p.bibtex, "```");
  return lines.join("\n");
}

export function authorEntry(a: AuthorOutput, index: number): string {
  const facts = [`h-index: ${a.h_index}`, `Papers: ${num(a.paper_count)}`, `Citations: ${num(a.citation_count)}`];
  const lines = [`### ${index}. ${a.name}${a.affiliations.length > 0 ? ` — ${a.affiliations.join("; ")}` : ""}`, facts.join(" | ")];
  const ids = [`ID: \`${a.id}\``, a.orcid ? `ORCID: ${a.orcid}` : null, a.homepage ? `Homepage: ${a.homepage}` : null].filter(Boolean);
  lines.push(ids.join(" | "));
  return lines.join("\n");
}

export function authorDetailText(a: AuthorOutput): string {
  const lines = [`# ${a.name}`, `**Author ID:** \`${a.id}\` — ${a.url}`];
  if (a.affiliations.length > 0) lines.push(`**Affiliations:** ${a.affiliations.join("; ")}`);
  if (a.homepage) lines.push(`**Homepage:** ${a.homepage}`);
  if (a.orcid) lines.push(`**ORCID:** ${a.orcid}`);
  if (a.dblp) lines.push(`**DBLP:** ${a.dblp}`);
  lines.push(`**h-index:** ${a.h_index} | **Papers:** ${num(a.paper_count)} | **Citations:** ${num(a.citation_count)}`);
  lines.push("", "Semantic Scholar builds author profiles automatically; one person's papers can be split across profiles, or two people's merged. Use author_papers to list this profile's papers.");
  return lines.join("\n");
}

/** "Showing 11–20 of 1,234", or without the total when it is not known. */
export function pageLine(page: OffsetPage, noun: string): string {
  if (page.count === 0) return page.total ? `No ${noun} on this page (${num(page.total)} in all).` : `No ${noun} found.`;
  const range = `${num(page.offset + 1)}–${num(page.offset + page.count)}`;
  const more = page.next != null ? ` Pass offset=${page.next} for the next page.` : "";
  return `Showing ${range}${page.total != null ? ` of ${num(page.total)}` : ""} ${noun}.${more}`;
}

export function filtersLine(filters: FilterNote[]): string {
  return filters.length > 0 ? `Filters: ${filters.map(f => `${f.label} ${f.value}`).join("; ")}\n` : "";
}

/** The filters a search was run with, for the view and the text. Unset ones are left out. */
export function filterNotes(pairs: [string, string | number | boolean | undefined | null][]): FilterNote[] {
  return pairs
    .filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== false)
    .map(([label, value]) => ({ label, value: value === true ? "yes" : String(value) }));
}

export const SEPARATOR = "\n\n---\n\n";

/** Characters of a text reply that go to entries written out in full */
export const FULL_ENTRIES_CHARS = 40_000;
/** Characters that then go to entries cut to one line each */
export const BRIEF_ENTRIES_CHARS = 12_000;

/** One paper in a line, for the part of a long list that is not written out in full. */
export function paperBrief(p: PaperOutput, index: number, extra?: string | null): string {
  const facts = [authorsLine(p, 1), p.id ? `cited ${num(p.citation_count)}` : null, extra || null, p.id ? `ID: \`${p.id}\`` : "not in Semantic Scholar's corpus"].filter(Boolean);
  return `${index}. ${p.title}${p.year ? ` (${p.year})` : ""} — ${facts.join(" — ")}`;
}

export function authorBrief(a: AuthorOutput, index: number): string {
  return `${index}. ${a.name} — h-index ${a.h_index} — ${num(a.paper_count)} papers — ID: \`${a.id}\``;
}

/**
 * A numbered list for the model, kept to a length it can read. The view gets
 * every entry whatever happens here. Entries are written out in full until
 * they have used FULL_ENTRIES_CHARS, then in one line each until those have
 * used BRIEF_ENTRIES_CHARS, and the rest are counted, not listed. A note at
 * the top says which is which, and `more` says how to read the rest.
 */
export function boundedList<T>(
  items: T[],
  options: { first?: number; full: (item: T, index: number) => string; brief: (item: T, index: number) => string; more: string },
): string {
  const first = options.first ?? 1;
  const whole: string[] = [];
  let used = 0;
  let i = 0;
  for (; i < items.length; i++) {
    const text = options.full(items[i], first + i);
    // The first entry is always given, however long it is
    if (i > 0 && used + text.length > FULL_ENTRIES_CHARS) break;
    whole.push(text);
    used += text.length;
  }
  if (i === items.length) return whole.join(SEPARATOR);
  const inFull = i;
  const lines: string[] = [];
  used = 0;
  for (; i < items.length; i++) {
    const text = options.brief(items[i], first + i);
    if (used + text.length > BRIEF_ENTRIES_CHARS) break;
    lines.push(text);
    used += text.length;
  }
  const span = (from: number, to: number): string => (from === to ? num(first + from) : `${num(first + from)}–${num(first + to)}`);
  const parts = [`${span(0, inFull - 1)} in full`];
  if (lines.length > 0) parts.push(`${span(inFull, i - 1)} in one line each`);
  const left = items.length - i;
  const note = `This list is too long to give whole: ${parts.join(", ")}${left > 0 ? `, and ${span(i, items.length - 1)} ${left === 1 ? "is" : "are"} not listed here` : ""}. ${options.more}`;
  return [note, "", whole.join(SEPARATOR), ...(lines.length > 0 ? ["", "---", "", "In one line each:", ...lines] : []), ...(left > 0 ? ["", `…and ${num(left)} more, not listed here.`] : [])].join("\n");
}

/** For the description of a tool whose list can be long. */
export const LONG_LIST_NOTE = "A long list is not written out whole in the reply: the first entries come in full, the next in one line each, and the reply says where it stops. The view shows all of them.";

/** How to read the rest of a list of papers that pages by offset. */
export const MORE_BY_OFFSET = "All of them are in the view and held for export_papers. To read more of them in full, ask for fewer at a time with limit and offset.";
/** The same for a list that has no paging. */
export const MORE_BY_ID = "All of them are in the view and held for export_papers. To read one in full, pass its ID to paper_get.";
