// Matching citations to Semantic Scholar papers.
//
// A reference with an identifier (DOI, arXiv ID, PMID, PMCID, Semantic Scholar
// ID) is looked up directly. A free-text citation is harder: Semantic Scholar's
// title match wants a title and nothing else, and its search finds nothing for
// a whole citation. So the title is picked out of the citation and matched on
// its own, and each candidate is scored by how much of its title appears in
// the citation, and whether an author and the year agree.
//
// Everything in this file is pure (no network), so it can be tested directly.
// It follows the reference check of the OpenAlex app in this family, with two
// additions made here: Vancouver-style author lists are cut from the title,
// and a short title whose authors and year both differ is not offered as a match.
import type { PaperOutput, ReferenceStatus } from "../output-types.js";

// ============================================
// Reading a reference
// ============================================

export type ReferenceIdKind = "s2_id" | "doi" | "arxiv" | "pmid" | "pmcid" | "corpus_id";

export interface ParsedReference {
  /** The identifier found in the reference, if any: `id` is in the form the API accepts, `value` as a reader would write it. */
  id: { kind: ReferenceIdKind; id: string; value: string } | null;
  /** True when the reference is more than a bare identifier, so its title can be checked. */
  hasText: boolean;
}

const S2_PATTERN = /^(?:https?:\/\/(?:www\.)?semanticscholar\.org\/paper\/(?:[^/\s]+\/)?)?([0-9a-f]{40})\/?$/i;
const DOI_PATTERN = /\b10\.\d{4,9}\/[^\s"'<>]+/i;
// New-style (1904.01608) and old-style (hep-th/9901001) arXiv IDs, labelled or in an address
const ARXIV_PATTERN = /\barxiv(?:\.org\/(?:abs|pdf)\/|:\s*|\s+)((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[A-Z]{2})?\/\d{7}))(?:v\d+)?(?:\.pdf)?/i;
const PMID_LABELLED = /\bpmid:?\s*(\d{4,9})\b/i;
const PMID_ADDRESS = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,9})/i;
const PMID_BARE = /^\d{6,9}$/;
const PMCID_PATTERN = /\b(?:pmcid:?\s*)?PMC(\d{3,9})\b/i;
const CORPUS_PATTERN = /^corpus\s*id:?\s*(\d+)$/i;

/** True when what is left of a reference after its identifier is taken out is enough to compare a title with. */
const hasWords = (rest: string): boolean => words(rest).length >= 3;

/** Finds an identifier in a reference. One inside a longer citation is picked out. */
export function parseReference(raw: string): ParsedReference {
  const text = raw.trim();

  const s2 = text.match(S2_PATTERN);
  if (s2) return { id: { kind: "s2_id", id: s2[1].toLowerCase(), value: s2[1].toLowerCase() }, hasText: false };

  const corpus = text.match(CORPUS_PATTERN);
  if (corpus) return { id: { kind: "corpus_id", id: `CorpusId:${corpus[1]}`, value: corpus[1] }, hasText: false };

  const doi = text.match(DOI_PATTERN);
  if (doi) {
    // Sentence punctuation after a DOI is not part of it
    const value = doi[0].replace(/[.,;:)\]]+$/, "");
    const rest = text.replace(doi[0], " ").replace(/https?:\/\/(dx\.)?doi\.org\/?/gi, " ").replace(/\bdoi:?/gi, " ");
    return { id: { kind: "doi", id: `DOI:${value}`, value }, hasText: hasWords(rest) };
  }

  const arxiv = text.match(ARXIV_PATTERN);
  if (arxiv) {
    const rest = text.replace(arxiv[0], " ").replace(/https?:\/\/\S*/gi, " ").replace(/\b(arxiv|preprint|e-?print)\b/gi, " ");
    return { id: { kind: "arxiv", id: `ARXIV:${arxiv[1]}`, value: arxiv[1] }, hasText: hasWords(rest) };
  }

  const pmcid = text.match(PMCID_PATTERN);
  if (pmcid) {
    // Semantic Scholar takes the number without its "PMC"
    return { id: { kind: "pmcid", id: `PMCID:${pmcid[1]}`, value: `PMC${pmcid[1]}` }, hasText: hasWords(text.replace(pmcid[0], " ")) };
  }

  if (PMID_BARE.test(text)) return { id: { kind: "pmid", id: `PMID:${text}`, value: text }, hasText: false };
  const pmid = text.match(PMID_LABELLED) ?? text.match(PMID_ADDRESS);
  if (pmid) {
    const rest = text.replace(pmid[0], " ").replace(/https?:\/\/\S*/gi, " ");
    return { id: { kind: "pmid", id: `PMID:${pmid[1]}`, value: pmid[1] }, hasText: hasWords(rest) };
  }

  return { id: null, hasText: true };
}

// ============================================
// Comparing text
// ============================================

/** Lower-case, accents removed, punctuation turned into spaces. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The words of a text that are longer than one character. */
export function words(text: string): string[] {
  return normalizeText(text).split(" ").filter(w => w.length > 1);
}

// Words too common to tell one title from another
const STOP_WORDS = new Set([
  "an", "the", "of", "and", "in", "on", "for", "to", "with", "by", "from", "at", "as", "is", "are", "or",
]);

/** The distinct words of a title that carry meaning. */
export function significantWords(text: string): Set<string> {
  return new Set(words(text).filter(w => !STOP_WORDS.has(w)));
}

// Publishers append notes such as "(Retracted article. See vol 375, pg 445, 2010)"
// to a title, or put "RETRACTED:", "WITHDRAWN:" or "REMOVED:" in front of it.
// Nobody cites those words.
const TITLE_NOTE = /\s*[([][^()[\]]*\bretract[^()[\]]*[)\]]\s*$|^\s*(?:retract(?:ed|ion)(?:\s+article)?|withdrawn|removed)\s*[:—–-]\s*/gi;

/** A title without any retraction note the publisher attached to it. */
export function titleWithoutNotes(title: string): string {
  return title.replace(TITLE_NOTE, "").trim() || title;
}

/** True when the title itself says the paper was retracted or withdrawn. */
export function titleSaysRetracted(title: string): boolean {
  return /^\s*(retracted|withdrawn)\b\s*[:—–-]|[([]\s*retracted\b/i.test(title);
}

/** How many of a title's significant words appear in the citation, and out of how many. */
export function titleOverlap(title: string, citation: string): { shared: number; total: number } {
  const titleWords = significantWords(titleWithoutNotes(title));
  const citationWords = new Set(words(citation));
  let shared = 0;
  for (const w of titleWords) if (citationWords.has(w)) shared++;
  return { shared, total: titleWords.size };
}

/** The share of a title's significant words that appear in the citation, 0-1. */
export function titleSimilarity(title: string, citation: string): number {
  const { shared, total } = titleOverlap(title, citation);
  return total === 0 ? 0 : shared / total;
}

/** Four-digit years mentioned in a citation. */
export function yearsIn(citation: string): number[] {
  return (citation.match(/\b(1[5-9]\d\d|20\d\d)\b/g) ?? []).map(Number);
}

// ============================================
// Picking the title and an author out of a citation
// ============================================

const INITIALS = /^(?:[A-Z]\.?-?){1,3},?$/;
const AUTHOR_FILLER = new Set(["et", "al", "and", "&"]);

/** True when a piece of a citation looks like a list of author names. */
function looksLikeAuthors(piece: string): boolean {
  const parts = piece.split(/\s+/);
  const initials = parts.filter(p => INITIALS.test(p) || AUTHOR_FILLER.has(p.toLowerCase().replace(/[.,]/g, ""))).length;
  const commas = (piece.match(/,/g) ?? []).length;
  return initials / parts.length > 0.25 || commas / parts.length > 0.3;
}

// "Hinton G" or "van Zuylen MM": a family name and initials with no full stops, as Vancouver style writes an author
const VANCOUVER_AUTHOR = /^(?:[\p{L}'’-]+\s+){1,3}[A-Z]{1,3}$/u;

/**
 * Vancouver style ends its author list with an initial and a full stop, so the
 * title runs on from it: "LeCun Y, Bengio Y, Hinton G. Deep learning". Returns
 * what follows the author list, or null when the piece does not start with one.
 */
function afterAuthorList(piece: string): string | null {
  let rest = piece;
  let cut = false;
  for (;;) {
    const boundary = rest.match(/(?<=\b[A-Z]{1,3})\.\s+(?=\p{Lu})/u);
    if (!boundary || boundary.index == null) break;
    const head = rest.slice(0, boundary.index);
    const lastAuthor = head.slice(head.lastIndexOf(",") + 1).replace(/^\s*(?:and|&)\s+/i, "").trim();
    if (!VANCOUVER_AUTHOR.test(lastAuthor)) break;
    rest = rest.slice(boundary.index + boundary[0].length);
    cut = true;
  }
  return cut ? rest : null;
}

/**
 * The pieces of a citation most likely to be its title, best guess first:
 * anything in quotation marks, then the longest pieces that do not look like
 * an author list.
 */
export function titleCandidates(citation: string): string[] {
  const quoted = [...citation.matchAll(/["“]([^"”]{10,})["”]/g)].map(m => m[1].trim().replace(/[.,;:]+$/, ""));

  const pieces = citation
    .split(/(?<=[a-z0-9)\]])[.?!]\s+|\s*["“”]\s*|\(\d{4}[a-z]?\)[.,:]?\s*|;\s+/)
    .map(p => p.trim().replace(/^[\s.,;:]+|[\s.,;:]+$/g, ""))
    .map(p => {
      const tail = afterAuthorList(p);
      // A title that follows its authors directly may be short ("Deep learning"); a piece on its own needs three words
      return tail == null ? { text: p, least: 3 } : { text: tail.replace(/[\s.,;:]+$/, ""), least: 2 };
    })
    .filter(p => p.text.split(/\s+/).length >= p.least)
    .map(p => ({ text: p.text, authors: looksLikeAuthors(p.text), length: p.text.split(/\s+/).length }))
    .sort((a, b) => Number(a.authors) - Number(b.authors) || b.length - a.length)
    .map(p => p.text);

  return [...new Set([...quoted, ...pieces])];
}

// Words that open a citation without being a surname
const NOT_A_SURNAME = new Set(["the", "van", "von", "de", "der", "den", "del", "della", "di", "da", "du", "la", "le", "el", "al", "and", "et"]);

/**
 * The first author's family name, as far as it can be told: the first word of
 * the citation that is not an initial. Styles that put given names first
 * ("Arman Cohan, …") yield the given name, which does no harm in a search.
 */
export function firstSurname(citation: string): string | null {
  // Leave a list number ("[12]", "3.") out of it
  const start = citation.trim().replace(/^[[(]?\d{1,3}[\])]?[.:]?\s+/, "");
  for (const raw of start.split(/[\s,;]+/).slice(0, 4)) {
    const word = raw.replace(/[^\p{L}'’-]/gu, "");
    if (word.length < 3 || NOT_A_SURNAME.has(word.toLowerCase())) continue;
    if (!/^\p{Lu}/u.test(word)) return null;
    return word;
  }
  return null;
}

// ============================================
// Judging a candidate
// ============================================

export interface Judgement {
  status: Extract<ReferenceStatus, "matched" | "likely" | "possible" | "not_found">;
  similarity: number;
  notes: string[];
}

/** A title needs at least this many significant words before a match on it means much. */
const MIN_TITLE_WORDS = 3;
const LIKELY_SIMILARITY = 0.9;
const POSSIBLE_SIMILARITY = 0.6;

function surname(name: string): string | null {
  const parts = normalizeText(name).split(" ").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

/** True when the surname of any listed author appears in the citation. */
function authorAppears(paper: PaperOutput, citation: string): boolean {
  const citationWords = new Set(normalizeText(citation).split(" "));
  return paper.authors.some(a => {
    const s = surname(a.name);
    return s != null && s.length > 1 && citationWords.has(s);
  });
}

/** Whether the paper's year is within one of a year in the citation; null when the citation gives no year. */
function yearAgrees(paper: PaperOutput, citation: string): boolean | null {
  const years = yearsIn(citation);
  if (years.length === 0 || paper.year == null) return null;
  return years.some(y => Math.abs(y - paper.year!) <= 1);
}

/**
 * How well a paper found by its title matches a free-text citation.
 * "likely" needs nearly all of the title in the citation, plus an author's
 * surname, and a year that agrees when the citation gives one.
 */
export function judgeSearchCandidate(paper: PaperOutput, citation: string): Judgement {
  const { shared, total } = titleOverlap(paper.title, citation);
  const similarity = total === 0 ? 0 : shared / total;
  const author = authorAppears(paper, citation);
  const year = yearAgrees(paper, citation);
  const longEnough = total >= MIN_TITLE_WORDS;

  // A partial match on only a couple of words ("Prof. Smith's Paper") is noise
  const tooThin = shared < MIN_TITLE_WORDS && similarity < 1;
  if (similarity < POSSIBLE_SIMILARITY || tooThin) return { status: "not_found", similarity, notes: [] };
  // Many papers share a title such as "Deep learning". One whose authors and
  // year both differ from the citation's is another paper, not a near miss.
  if (!longEnough && !author && year === false) {
    return { status: "not_found", similarity, notes: ["Semantic Scholar has a paper with this short title, but its authors and year differ from the citation's."] };
  }

  const notes: string[] = [];
  if (similarity < LIKELY_SIMILARITY) notes.push("The title only partly matches the citation.");
  if (!longEnough) notes.push("The title is very short, so the match is weak evidence.");
  if (!author) notes.push(paper.authors.length > 0 ? "None of the paper's authors is named in the citation." : "Semantic Scholar lists no author for this paper, so the citation's authors could not be compared.");
  if (year === false) notes.push(`The citation's year differs from the paper's (${paper.year}).`);

  const likely = similarity >= LIKELY_SIMILARITY && longEnough && author && year !== false;
  return { status: likely ? "likely" : "possible", similarity, notes };
}

/**
 * Checks a paper found by its identifier against the rest of the citation.
 * A DOI that resolves to a differently titled paper is a common sign of a
 * mistyped or invented reference.
 */
export function judgeIdentifiedPaper(paper: PaperOutput, citation: string, hasText: boolean): Judgement {
  if (!hasText) return { status: "matched", similarity: 1, notes: [] };
  const similarity = titleSimilarity(paper.title, citation);
  if (similarity >= POSSIBLE_SIMILARITY) return { status: "matched", similarity, notes: [] };
  return {
    status: "possible",
    similarity,
    notes: ["The identifier leads to this paper, but its title does not match the citation text."],
  };
}

const RANK: Record<Judgement["status"], number> = { matched: 3, likely: 2, possible: 1, not_found: 0 };

/**
 * The candidate that best matches the citation, with how well it does. Between
 * two of the same standing, the one with more of its title in the citation
 * wins; then the one with less against it (its author named, its year right);
 * then the more cited, since Semantic Scholar sometimes holds several records
 * of one paper and the more cited is usually the main one.
 */
export function bestCandidate(candidates: PaperOutput[], citation: string): { paper: PaperOutput; judgement: Judgement } | null {
  let best: { paper: PaperOutput; judgement: Judgement } | null = null;
  for (const paper of candidates) {
    const judgement = judgeSearchCandidate(paper, citation);
    const better = best == null || [
      RANK[judgement.status] - RANK[best.judgement.status],
      judgement.similarity - best.judgement.similarity,
      best.judgement.notes.length - judgement.notes.length,
      paper.citation_count - best.paper.citation_count,
    ].find(d => d !== 0)! > 0;
    if (better) best = { paper, judgement };
  }
  return best;
}
