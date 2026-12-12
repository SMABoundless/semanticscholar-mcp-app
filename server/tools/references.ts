import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { GRAPH_API, MAX_REFERENCES, PAPER_LIST_FIELDS, REFERENCE_CHECK_BUDGET_MS } from "../constants.js";
import type { CheckReferencesOutput, CheckedReference, PaperOutput, ReferenceStatus } from "../output-types.js";
import { type S2Page, type S2Paper, forList, paperEntry, toPaper } from "../services/papers.js";
import {
  type ParsedReference, type ReferenceIdKind, bestCandidate, firstSurname, judgeIdentifiedPaper, judgeSearchCandidate,
  parseReference, titleCandidates, titleSaysRetracted, words,
} from "../services/references.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { S2Error, errorMessage, s2Request } from "../services/s2-client.js";
import { fetchPapers, remember } from "../services/store.js";

/** How long a call may go on starting new look-ups. Changed by the tests. */
export const referenceCheck = { budgetMs: REFERENCE_CHECK_BUDGET_MS };

/** Candidates looked at per search */
const CANDIDATES = 5;

const ID_LABEL: Record<ReferenceIdKind, string> = {
  s2_id: "Semantic Scholar ID", doi: "DOI", arxiv: "arXiv ID", pmid: "PMID", pmcid: "PMCID", corpus_id: "corpus ID",
};

type Found = Pick<CheckedReference, "status" | "method" | "paper" | "title_similarity" | "title_says_retracted" | "notes">;

const NOT_FOUND: Found = { status: "not_found", method: null, paper: null, title_similarity: null, title_says_retracted: false, notes: [] };

function found(paper: PaperOutput, method: Found["method"], status: ReferenceStatus, similarity: number, notes: string[]): Found {
  const retracted = titleSaysRetracted(paper.title);
  return {
    status, method, paper, title_similarity: similarity, title_says_retracted: retracted,
    notes: [...(retracted ? ["The title of this paper in Semantic Scholar marks it as retracted or withdrawn."] : []), ...notes],
  };
}

/** The paper whose title Semantic Scholar thinks is meant, or null when no title is close enough. */
async function matchTitle(title: string): Promise<PaperOutput | null> {
  try {
    const data = await s2Request<{ data?: S2Paper[] | null }>({ base: GRAPH_API, path: "/paper/search/match", params: { query: title, fields: PAPER_LIST_FIELDS } });
    const match = data.data?.[0];
    return match?.paperId ? toPaper(match) : null;
  } catch (error) {
    // "Not found" is how the title match says nothing was close enough
    if (error instanceof S2Error && error.status === 404) return null;
    throw error;
  }
}

async function searchPapers(query: string): Promise<PaperOutput[]> {
  const data = await s2Request<S2Page<S2Paper>>({ base: GRAPH_API, path: "/paper/search", params: { query, fields: PAPER_LIST_FIELDS, limit: CANDIDATES } });
  return (data.data ?? []).filter(p => p.paperId).map(toPaper);
}

/**
 * Finds a citation that has no usable identifier. Up to three requests:
 * the likeliest title is matched exactly; failing a confident match, it is
 * searched for together with the first author's name, which copes with short
 * and common titles; and if the first guess at the title found nothing at
 * all, the next guess is matched.
 */
async function findByTitle(reference: string): Promise<Found> {
  const titles = titleCandidates(reference).filter(t => words(t).length >= 2);
  if (titles.length === 0) return { ...NOT_FOUND, notes: ["No title could be made out in this reference."] };

  const judged = (paper: PaperOutput, method: Found["method"]) => {
    const judgement = judgeSearchCandidate(paper, reference);
    return judgement.status === "not_found" ? null : found(paper, method, judgement.status, judgement.similarity, judgement.notes);
  };

  const first = await matchTitle(titles[0]);
  if (first) {
    const result = judged(first, "title_match");
    if (result?.status === "likely") return result;
  }

  // The title match returns one paper. A search returns several, so the right
  // "Deep learning" can be told from the others by its authors and year.
  const author = firstSurname(reference);
  const candidates = await searchPapers(author ? `${titles[0]} ${author}` : titles[0]);
  const best = bestCandidate([...(first ? [first] : []), ...candidates], reference);
  if (best && best.judgement.status !== "not_found") {
    return found(best.paper, best.paper.id === first?.id ? "title_match" : "search", best.judgement.status, best.judgement.similarity, best.judgement.notes);
  }
  // Why the nearest candidate was turned down, when there is something to say
  const why = best?.judgement.notes ?? [];

  // Nothing at all for the first guess: the title may be another piece of the citation
  if (titles.length > 1) {
    const second = await matchTitle(titles[1]);
    const result = second ? judged(second, "title_match") : null;
    if (result) return result;
  }
  return { ...NOT_FOUND, notes: why };
}

const STATUS_LABEL: Record<ReferenceStatus, string> = {
  matched: "Found",
  likely: "Likely match",
  possible: "Possible match, check it",
  not_found: "Not found",
  unchecked: "Not checked yet",
  error: "Could not be checked",
};

function referenceText(r: CheckedReference): string {
  const shown = r.input.length > 200 ? `${r.input.slice(0, 200)}…` : r.input;
  const how = r.method === "title_match" || r.method === "search" ? ` (title match ${Math.round((r.title_similarity ?? 0) * 100)}%)` : "";
  const lines = [`${r.index}. **${STATUS_LABEL[r.status]}**${how}`, `   Reference: ${shown}`];
  if (r.paper) {
    // The list layout without its number
    const entry = paperEntry(r.paper, 0).split("\n");
    lines.push(`   Paper: ${entry[0].replace(/^### 0\. /, "")}`, ...entry.slice(1).map(line => `   ${line}`));
  }
  for (const note of r.notes) lines.push(`   Note: ${note}`);
  return lines.join("\n");
}

export function registerReferenceTools(server: McpServer): void {
  registerAppTool(server, "check_references", {
    title: "Check References Against Semantic Scholar",
    description: `Check a list of references against Semantic Scholar: confirm each one exists and get its correct details.

Use this to:
- Verify a reference list or bibliography, including references written by an AI model
- Turn loosely written citations into records with DOIs and Semantic Scholar IDs, ready to export
- Catch a DOI that leads to a different paper than the citation says

Each reference can be a DOI, an arXiv ID, a PMID, a PMCID, a Semantic Scholar ID or page address, or a citation in any style. A citation containing an identifier is looked up by it, and its title is compared with the paper the identifier leads to. A citation without one is matched by its title, then checked against its authors and year.

Args:
  - references (string[]): 1-${MAX_REFERENCES} references, one per item
  - first_index (number): the number of the first reference, for continuing a longer list (default 1)

Returns: for each reference, in the order given, a status and the matching paper if there is one:
  - Found: located by its identifier, and the title agrees with the citation
  - Likely match: located by title; nearly all of the title, an author and the year agree
  - Possible match: something similar exists but it differs (the notes say how); check it by hand
  - Not found: nothing close enough in Semantic Scholar. This does not prove the reference is invented: Semantic Scholar lacks some papers, and books, reports and older works are less well covered.
  - Not checked yet: the call ran out of time before reaching it. Call again with those references, passing first_index to keep their numbers.

References with identifiers are all looked up in one request. Each citation without one takes one to three seconds, so a long list of those comes back partly checked. Semantic Scholar does not record retractions, so this is not a retraction check. The papers found are held for export: export_papers with no IDs exports them.`,
    inputSchema: z.object({
      references: z.array(z.string().trim().min(1).max(1500)).min(1).max(MAX_REFERENCES)
        .describe(`The references to check, one per item (1-${MAX_REFERENCES}). Each can be a DOI, an arXiv ID, a PMID, a PMCID, a Semantic Scholar ID, or a citation in any style.`),
      first_index: z.number().int().min(1).default(1).describe("The number of the first reference, for continuing a longer list"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/check-references.html" } },
  }, async ({ references, first_index }, ctx) => {
    try {
      const started = Date.now();
      const parsed: ParsedReference[] = references.map(parseReference);
      const results: (Found | null)[] = references.map(() => null);

      // Every identifier in one request
      const ids = [...new Set(parsed.flatMap(p => (p.id ? [p.id.id] : [])))];
      const byId = new Map<string, PaperOutput>();
      if (ids.length > 0) {
        const fetched = await fetchPapers(ids);
        fetched.forEach((raw, i) => { if (raw?.paperId) byId.set(ids[i], toPaper(raw)); });
      }

      // What an unknown identifier leaves to say, for the references that go on to a title search
      const idNotes = new Map<number, string>();
      parsed.forEach((p, i) => {
        if (!p.id) return;
        const paper = byId.get(p.id.id);
        if (paper) {
          const judgement = judgeIdentifiedPaper(paper, references[i], p.hasText);
          results[i] = found(paper, p.id.kind, judgement.status, judgement.similarity, judgement.notes);
          return;
        }
        const note = `The ${ID_LABEL[p.id.kind]} ${p.id.value} is not in Semantic Scholar.`;
        // The identifier may be mistyped, or Semantic Scholar may hold the paper without it; the rest of the citation can still be matched
        if (p.hasText) idNotes.set(i, note);
        else results[i] = { ...NOT_FOUND, notes: [note] };
      });

      const byTitle = references.map((_, i) => i).filter(i => results[i] == null);
      const progressToken = ctx?.mcpReq?._meta?.progressToken;
      let firstError: unknown;
      let checked = 0;
      for (const i of byTitle) {
        if (Date.now() - started > referenceCheck.budgetMs) {
          results[i] = { ...NOT_FOUND, status: "unchecked", notes: ["Not reached before this call ran out of time. Check it in another call."] };
          continue;
        }
        try {
          const result = await findByTitle(references[i]);
          const note = idNotes.get(i);
          results[i] = note ? { ...result, notes: [note, ...result.notes] } : result;
        } catch (error) {
          firstError ??= error;
          results[i] = { ...NOT_FOUND, status: "error", notes: [errorMessage(error)] };
        }
        checked++;
        if (progressToken != null) {
          // A host that shows progress, or waits longer while it arrives, gets it; one that does not is not held up
          void ctx.mcpReq.notify({ method: "notifications/progress", params: { progressToken, progress: checked, total: byTitle.length, message: `Checked ${checked} of ${byTitle.length} citations` } }).catch(() => {});
        }
      }

      const checkedResults: CheckedReference[] = references.map((input, i) => ({ index: first_index + i, input, ...(results[i] ?? NOT_FOUND) }));
      // If nothing could be checked, report the cause as an error instead of a list of failures
      if (firstError && checkedResults.every(r => r.status === "error" || r.status === "unchecked")) throw firstError;

      remember(checkedResults.flatMap(r => (r.paper ? [r.paper] : [])));

      const count = (status: ReferenceStatus): number => checkedResults.filter(r => r.status === status).length;
      const output: CheckReferencesOutput = {
        results: checkedResults.map(r => (r.paper ? { ...r, paper: forList(r.paper) } : r)),
        summary: {
          total: checkedResults.length, matched: count("matched"), likely: count("likely"), possible: count("possible"),
          not_found: count("not_found"), unchecked: count("unchecked"), errors: count("error"),
        },
      };

      const s = output.summary;
      const tally = [
        `${s.matched} found`, `${s.likely} likely`, `${s.possible} possible`, `${s.not_found} not found`,
        s.errors > 0 ? `${s.errors} could not be checked` : null,
        s.unchecked > 0 ? `${s.unchecked} not checked yet` : null,
      ].filter(Boolean).join(", ");
      const lines = [`## ${s.total} reference${s.total === 1 ? "" : "s"} checked against Semantic Scholar`, `${tally}.`];
      if (s.unchecked > 0) {
        const left = checkedResults.filter(r => r.status === "unchecked");
        lines.push(`This call ran out of time. Call check_references again with references ${left[0].index}–${left[left.length - 1].index} (first_index=${left[0].index}) to check the rest.`);
      }
      if (s.not_found > 0) lines.push("Not found means nothing close enough is in Semantic Scholar. It does not prove a reference is invented.");
      lines.push("", checkedResults.map(referenceText).join("\n\n"));
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });
}
