// Citation files made from papers: RIS for reference managers and screening
// tools, BibTeX for LaTeX, CSV for a spreadsheet.
import type { PaperOutput } from "../output-types.js";
import { type FullTextConfig, fullTextConfig, fullTextUrl } from "./full-text.js";
import { bibtexName, isEtAl, splitName, surnameFirst } from "./names.js";
import { kindOf } from "./papers.js";

export { surnameFirst };

export type ExportFormat = "ris" | "bibtex" | "csv";

const CRLF = "\r\n";

const oneLine = (text: string): string => text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/** "5998-6008" -> first and last page; an article number has no last page. */
export function pageRange(pages: string | null): { first: string | null; last: string | null } {
  const [first, last] = (pages ?? "").split(/\s*[-–—]+\s*/).map(s => s.trim());
  return { first: first || null, last: last || null };
}

// ---------- RIS ----------

const RIS_TYPES = { article: "JOUR", conference: "CONF", book: "BOOK", "book-chapter": "CHAP", preprint: "UNPB", other: "GEN" } as const;

const risLine = (tag: string, value: string): string => `${tag}  - ${oneLine(value)}`;

function risRecord(p: PaperOutput, abstracts: boolean): string {
  const lines = [risLine("TY", RIS_TYPES[kindOf(p)]), risLine("TI", p.title)];
  for (const author of p.authors) if (!isEtAl(author.name)) lines.push(risLine("AU", surnameFirst(author.name)));
  if (p.venue) lines.push(risLine("T2", p.venue));
  if (p.year != null) lines.push(risLine("PY", String(p.year)));
  if (p.publication_date) lines.push(risLine("DA", p.publication_date.replace(/-/g, "/")));
  if (p.volume) lines.push(risLine("VL", p.volume));
  const { first, last } = pageRange(p.pages);
  if (first) lines.push(risLine("SP", first));
  if (last && last !== first) lines.push(risLine("EP", last));
  if (abstracts && p.abstract) lines.push(risLine("AB", p.abstract));
  if (p.doi) lines.push(risLine("DO", p.doi));
  if (p.pmid) lines.push(risLine("C2", `PMID: ${p.pmid}`));
  if (p.pdf_url) lines.push(risLine("L1", p.pdf_url));
  lines.push(risLine("AN", p.id), risLine("DB", "Semantic Scholar"), risLine("UR", p.doi ? `https://doi.org/${p.doi}` : p.url), "ER  - ");
  return lines.join(CRLF);
}

export function toRis(papers: PaperOutput[], abstracts = true): string {
  if (papers.length === 0) return "";
  return papers.map(p => risRecord(p, abstracts)).join(CRLF + CRLF) + CRLF;
}

// ---------- BibTeX ----------

// A backslash must become \textbackslash{}, but that text contains braces the
// next rule would escape again. So backslashes wait on a marker with no special
// characters and are put back last.
const BACKSLASH_MARKER = "\u0000BS\u0000";
// A brace with no partner waits on a marker too, and is written as a command
const LONE_OPEN_MARKER = "\u0000LB\u0000";
const LONE_CLOSE_MARKER = "\u0000RB\u0000";

/**
 * The braces in a text that have no partner. BibTeX counts braces even after
 * a backslash, so "\{" on its own would leave the field open, and "\}"
 * would close it early: either way the rest of the file is misread.
 */
function loneBraces(chars: string[]): Set<number> {
  const lone = new Set<number>();
  const open: number[] = [];
  chars.forEach((c, i) => {
    if (c === "{") open.push(i);
    else if (c === "}" && open.pop() === undefined) lone.add(i);
  });
  for (const i of open) lone.add(i);
  return lone;
}

/** Escapes the characters TeX treats as syntax. Paired braces become \{ and \}; a lone one becomes a command. */
export function texEscape(text: string): string {
  const chars = [...text];
  const lone = loneBraces(chars);
  return chars
    .map((c, i) => (lone.has(i) ? (c === "{" ? LONE_OPEN_MARKER : LONE_CLOSE_MARKER) : c))
    .join("")
    .replace(/\\/g, BACKSLASH_MARKER)
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .split(BACKSLASH_MARKER).join("\\textbackslash{}")
    .split(LONE_OPEN_MARKER).join("\\textbraceleft{}")
    .split(LONE_CLOSE_MARKER).join("\\textbraceright{}");
}

/**
 * A DOI or an address for a BibTeX field. Zotero, biblatex and the LaTeX
 * packages that make links read these fields as they stand, so nothing in
 * them is escaped: "\_" would reach the reader as a backslash in the link.
 * BibTeX still counts their braces, though, and one with no partner would
 * leave the field open or close it early. Such a brace is written as %7B or
 * %7D, the way a web address writes a brace, so a link made from the field
 * still leads to the same place.
 */
export function bibtexVerbatim(value: string): string {
  const chars = [...value];
  const lone = loneBraces(chars);
  return chars.map((c, i) => (lone.has(i) ? (c === "{" ? "%7B" : "%7D") : c)).join("");
}

const BIBTEX_TYPES = { article: "article", conference: "inproceedings", book: "book", "book-chapter": "incollection", preprint: "unpublished", other: "misc" } as const;

/** The most letters of a name a citation key carries; a group's name can run to a line. */
const KEY_NAME_LETTERS = 24;

/** How much of a Semantic Scholar ID a citation key carries. */
const KEY_ID_LETTERS = 8;

/**
 * Citation key: first author's surname, year and the start of the Semantic
 * Scholar ID. The ID is there because surname and year collide in any sizeable
 * set, and BibTeX silently drops a reference whose key is a duplicate. Only the
 * ID's letters and digits go in: a comma, a brace or a space in a key breaks
 * the entry it heads.
 */
export function bibtexKey(p: PaperOutput): string {
  const surname = splitName(p.authors[0]?.name ?? "").family
    .normalize("NFKD").replace(/[^A-Za-z]/g, "").toLowerCase().slice(0, KEY_NAME_LETTERS) || "anon";
  const id = String(p.id ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, KEY_ID_LETTERS);
  return `${surname}${p.year ?? "nd"}${id ? `-${id}` : ""}`;
}

/** a, b, … z, aa, ab, … */
function keySuffix(n: number): string {
  let s = "";
  let i = n;
  do {
    s = String.fromCharCode(97 + (i % 26)) + s;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return s;
}

/**
 * A key for each paper, no two the same whatever their case (BibTeX does not
 * tell "Lee2020" from "lee2020"). A paper whose key is taken gets a, b, c… after it.
 */
export function bibtexKeys(papers: PaperOutput[]): string[] {
  const used = new Set<string>();
  return papers.map(p => {
    const base = bibtexKey(p);
    let key = base;
    for (let n = 0; used.has(key.toLowerCase()); n++) key = `${base}${keySuffix(n)}`;
    used.add(key.toLowerCase());
    return key;
  });
}

function bibtexEntry(p: PaperOutput, abstracts: boolean, key: string): string {
  const type = BIBTEX_TYPES[kindOf(p)];
  const fields: [string, string][] = [];
  // The extra braces keep the title's capitals
  fields.push(["title", `{${texEscape(oneLine(p.title))}}`]);
  if (p.authors.length > 0) fields.push(["author", p.authors.map(a => bibtexName(a.name, texEscape)).join(" and ")]);
  if (p.venue) {
    const field = type === "article" ? "journal" : type === "inproceedings" || type === "incollection" ? "booktitle" : type === "book" ? "publisher" : "howpublished";
    fields.push([field, texEscape(p.venue)]);
  }
  if (p.year != null) fields.push(["year", String(p.year)]);
  if (p.volume) fields.push(["volume", texEscape(p.volume)]);
  const { first, last } = pageRange(p.pages);
  if (first) fields.push(["pages", texEscape(last && last !== first ? `${first}--${last}` : first)]);
  // A DOI and an address are written as they stand: see bibtexVerbatim
  if (p.doi) fields.push(["doi", bibtexVerbatim(p.doi)]);
  if (p.arxiv) fields.push(["eprint", texEscape(p.arxiv)], ["archiveprefix", "arXiv"]);
  fields.push(["url", bibtexVerbatim(p.doi ? `https://doi.org/${p.doi}` : p.url)]);
  if (type === "unpublished") fields.push(["note", "Preprint"]);
  if (abstracts && p.abstract) fields.push(["abstract", texEscape(oneLine(p.abstract))]);
  return `@${type}{${key},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

export function toBibtex(papers: PaperOutput[], abstracts = true): string {
  if (papers.length === 0) return "";
  const keys = bibtexKeys(papers);
  return papers.map((p, i) => bibtexEntry(p, abstracts, keys[i])).join("\n\n") + "\n";
}

// ---------- CSV ----------

/**
 * The CSV's columns. The full-text column is named for where its links go:
 * full_text_libkey for LibKey, full_text_link for a library's own resolver.
 * It is left out when full-text links are turned off.
 */
export function csvColumns(abstracts = true, config: FullTextConfig = fullTextConfig()): string[] {
  const fullText = config.mode === "off" ? [] : [config.mode === "resolver" ? "full_text_link" : "full_text_libkey"];
  return [
    "s2_paper_id", "corpus_id", "kind", "title", "authors", "venue", "year", "date", "volume", "pages", "doi", "arxiv", "pmid", "pmcid",
    "citation_count", "influential_citation_count", "open_access_pdf", "url", ...fullText, "tldr", ...(abstracts ? ["abstract"] : []),
  ];
}

/** RFC 4180: quote a value that holds a comma, quote or line break, doubling its quotes. */
export function csvCell(value: string): string {
  // A cell that starts like a formula is given a leading apostrophe, so a spreadsheet shows it as text
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(papers: PaperOutput[], abstracts = true, config: FullTextConfig = fullTextConfig()): string {
  const rows = [csvColumns(abstracts, config).join(",")];
  const linked = config.mode !== "off";
  for (const p of papers) {
    rows.push([
      p.id,
      p.corpus_id != null ? String(p.corpus_id) : "",
      kindOf(p),
      p.title,
      p.authors.map(a => a.name).join("; "),
      p.venue ?? "",
      p.year != null ? String(p.year) : "",
      p.publication_date ?? "",
      p.volume ?? "",
      p.pages ?? "",
      p.doi ?? "",
      p.arxiv ?? "",
      p.pmid ?? "",
      p.pmcid ?? "",
      String(p.citation_count),
      p.influential_citation_count != null ? String(p.influential_citation_count) : "",
      p.pdf_url ?? "",
      p.url,
      ...(linked ? [fullTextUrl({
        doi: p.doi, pmid: p.pmid, title: p.title, journal: p.venue, year: p.year, author: p.authors[0]?.name,
        volume: p.volume, firstPage: pageRange(p.pages).first, type: kindOf(p), id: p.id,
      }, config) ?? ""] : []),
      p.tldr ?? "",
      ...(abstracts ? [p.abstract ?? ""] : []),
    ].map(csvCell).join(","));
  }
  // Some parsers drop the last row without a final line break
  return rows.join(CRLF) + CRLF;
}

// ---------- Deduplication and file details ----------

/**
 * Removes repeats within one export: by Semantic Scholar ID, then by DOI. A
 * preprint and its published article are usually one Semantic Scholar record
 * already; where they are two with different DOIs, both are kept.
 */
export function dedupePapers(papers: PaperOutput[]): { papers: PaperOutput[]; removed: number } {
  const seenId = new Set<string>();
  const seenDoi = new Set<string>();
  const kept: PaperOutput[] = [];
  for (const p of papers) {
    const doi = p.doi?.toLowerCase() ?? "";
    if (seenId.has(p.id) || (doi && seenDoi.has(doi))) continue;
    seenId.add(p.id);
    if (doi) seenDoi.add(doi);
    kept.push(p);
  }
  return { papers: kept, removed: papers.length - kept.length };
}

const FILE_DETAILS: Record<ExportFormat, { extension: string; mimeType: string; label: string }> = {
  ris: { extension: "ris", mimeType: "application/x-research-info-systems", label: "RIS" },
  bibtex: { extension: "bib", mimeType: "application/x-bibtex", label: "BibTeX" },
  csv: { extension: "csv", mimeType: "text/csv", label: "CSV" },
};

export function exportFile(papers: PaperOutput[], format: ExportFormat, abstracts = true, date: Date = new Date()): {
  content: string; filename: string; mimeType: string; label: string;
} {
  const details = FILE_DETAILS[format];
  const content = format === "ris" ? toRis(papers, abstracts) : format === "bibtex" ? toBibtex(papers, abstracts) : toCsv(papers, abstracts);
  return {
    content,
    filename: `semantic-scholar-export-${date.toISOString().slice(0, 10)}.${details.extension}`,
    mimeType: details.mimeType,
    label: details.label,
  };
}
