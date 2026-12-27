// The papers this process has shown, kept so they can be exported.
//
// Two things are remembered, in memory only, and gone when the server stops:
// - the most recent list of papers, which the export tool uses when no IDs
//   are given ("export those results");
// - a bounded set of papers by Semantic Scholar ID, so a view can export
//   papers ticked on several pages without asking for them again.
// Nothing is written to disk.
import { BATCH_MAX_PAPERS, GRAPH_API, PAPER_LIST_FIELDS, SEEN_MAX_PAPERS } from "../constants.js";
import type { PaperOutput } from "../output-types.js";
import { type S2Paper, toPaper } from "./papers.js";
import { noneValid, normalizePaperId, s2Request } from "./s2-client.js";

let lastResults: PaperOutput[] = [];
const seen = new Map<string, PaperOutput>();

function keep(papers: PaperOutput[]): void {
  for (const paper of papers) {
    if (!paper.id) continue;
    // A list record must not replace a fuller one of the same paper
    const held = seen.get(paper.id);
    const best = held && held.abstract && !paper.abstract ? held : paper;
    seen.delete(paper.id); // re-inserting moves it to the newest end
    seen.set(paper.id, best);
  }
  // The map runs oldest to newest
  for (const id of seen.keys()) {
    if (seen.size <= SEEN_MAX_PAPERS) break;
    seen.delete(id);
  }
}

/** Records a list of papers as the most recent one. An empty list leaves the earlier one in place; a failed call does not (forgetList). */
export function remember(papers: PaperOutput[]): void {
  const known = papers.filter(p => p.id);
  if (known.length > 0) lastResults = known;
  keep(known);
}

export function lastPapers(): PaperOutput[] {
  return lastResults;
}

/**
 * Forgets the most recent list, after a call that should have replaced it
 * failed. "Export those results" then has nothing to export, and cannot hand
 * over an earlier search's papers as this one's. Papers already shown stay
 * known by ID.
 */
export function forgetList(): void {
  lastResults = [];
}

/** A paper already shown, by its Semantic Scholar ID. */
export function seenPaper(id: string): PaperOutput | undefined {
  return seen.get(id);
}

/** How many papers are held. For the tests. */
export function keptCount(): number {
  return seen.size;
}

/** Forgets everything. For the tests. */
export function clearStore(): void {
  lastResults = [];
  seen.clear();
}

/** Papers by ID, in the order given, as Semantic Scholar returns them: null where it knows none. */
export async function fetchPapers(ids: string[], fields: string = PAPER_LIST_FIELDS): Promise<(S2Paper | null)[]> {
  const out: (S2Paper | null)[] = [];
  for (let i = 0; i < ids.length; i += BATCH_MAX_PAPERS) {
    const batch = ids.slice(i, i + BATCH_MAX_PAPERS);
    let found: (S2Paper | null)[];
    try {
      found = await s2Request<(S2Paper | null)[]>({ base: GRAPH_API, path: "/paper/batch", method: "POST", params: { fields }, body: { ids: batch } });
    } catch (e) {
      if (!noneValid(e)) throw e;
      found = [];
    }
    for (let j = 0; j < batch.length; j++) out.push(found[j] ?? null);
  }
  return out;
}

/**
 * The papers with these IDs, in the order given. Ones already shown come
 * from memory; the rest are fetched in one request.
 */
export async function papersById(rawIds: string[]): Promise<{ papers: PaperOutput[]; notFound: string[] }> {
  const ids = [...new Set(rawIds.map(normalizePaperId))];
  const found = new Map<string, PaperOutput>();
  for (const id of ids) {
    const held = seen.get(id);
    if (held) found.set(id, held);
  }
  const missing = ids.filter(id => !found.has(id));
  if (missing.length > 0) {
    const fetched = await fetchPapers(missing);
    const papers: PaperOutput[] = [];
    fetched.forEach((raw, i) => {
      if (!raw?.paperId) return;
      const paper = toPaper(raw);
      found.set(missing[i], paper);
      papers.push(paper);
    });
    keep(papers);
  }
  const papers: PaperOutput[] = [];
  const notFound: string[] = [];
  for (const id of ids) {
    const paper = found.get(id);
    if (paper) papers.push(paper);
    else notFound.push(id);
  }
  return { papers, notFound };
}
