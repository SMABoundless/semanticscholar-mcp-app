import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { EDGE_FIELDS, GRAPH_API, INTENTS, MAX_BULK_LIMIT } from "../constants.js";
import type { CitationOutput, CitationsOutput } from "../output-types.js";
import { type S2Edge, type S2Page, type S2Paper, LONG_LIST_NOTE, boundedList, forList, num, offsetPage, paperBrief, paperEntry, referencesWithheld, toCitation, toPaper } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { idPath, normalizePaperId, s2Request } from "../services/s2-client.js";
import { remember, seenPaper } from "../services/store.js";
import { PaperIdSchema } from "./papers.js";

type Direction = CitationsOutput["direction"];
type Header = CitationsOutput["paper"];

const HEADER_FIELDS = "paperId,title,year,citationCount,influentialCitationCount,referenceCount,url";

// The papers whose citations have been listed, by the ID they were asked for
// by, so paging and filtering do not look the paper up again each time
const headers = new Map<string, Header>();

/** Forgets the papers held. For the tests. */
export function clearCitationHeaders(): void {
  headers.clear();
}

/** The paper whose citations are listed: from memory when it has been shown, otherwise fetched. */
export async function headerOf(id: string): Promise<Header> {
  const cached = headers.get(id);
  if (cached) return cached;
  const held = seenPaper(id);
  const paper = held && held.influential_citation_count != null && held.reference_count != null
    ? held
    : toPaper(await s2Request<S2Paper>({ base: GRAPH_API, path: `/paper/${idPath(id)}`, params: { fields: HEADER_FIELDS } }));
  headers.set(id, paper);
  if (headers.size > 200) headers.delete(headers.keys().next().value!);
  return paper;
}

/** How one citation reads in the text: the paper, then what the citing text says. */
function citationText(c: CitationOutput, index: number): string {
  const lines = [paperEntry(c.paper, index)];
  const marks = [c.influential ? "Influential citation" : null, c.intents.length > 0 ? `Intent: ${c.intents.join(", ")}` : null].filter(Boolean);
  if (marks.length > 0) lines.push(`**${marks.join(" | ")}**`);
  for (const context of c.contexts.slice(0, 3)) {
    lines.push(`> ${context.text}${context.intents.length > 0 ? ` *(${context.intents.join(", ")})*` : ""}`);
  }
  if (c.contexts.length > 3) lines.push(`…and ${c.contexts.length - 3} more citing passages.`);
  return lines.join("\n");
}

/** One citation in a line: the paper, whether it is influential, and what it is for. */
function citationBrief(c: CitationOutput, index: number): string {
  const marks = [c.influential ? "influential" : null, c.intents.length > 0 ? `intent: ${c.intents.join(", ")}` : null].filter(Boolean).join("; ");
  return paperBrief(c.paper, index, marks);
}

const ARGS = `Args:
  - paper_id (string): the paper, in any form paper_get accepts
  - limit (number): how many to fetch (1-${num(MAX_BULK_LIMIT)}, default 50)
  - offset (number): where the page starts, for paging
  - intent (string, optional): keep only those whose citing text has this purpose: background, methodology or result
  - influential_only (boolean): keep only influential citations
  - publication_date (string, optional): keep only papers published in this range, as start:end, e.g. "2020:2023" or "2022-06:"`;

async function run(direction: Direction, rawId: string, limit: number, offset: number, intent: string | undefined, influentialOnly: boolean, publicationDate: string | undefined) {
  const id = normalizePaperId(rawId);
  const header = await headerOf(id);
  const data = await s2Request<S2Page<S2Edge>>({
    base: GRAPH_API, path: `/paper/${idPath(id)}/${direction}`,
    params: { fields: EDGE_FIELDS, offset, limit, publicationDateOrYear: publicationDate },
  });
  const fetched = (data.data ?? []).map(edge => toCitation(edge, direction));
  remember(fetched.map(c => c.paper));
  const counts = { background: 0, methodology: 0, result: 0, influential: 0, with_context: 0 };
  for (const c of fetched) {
    for (const name of INTENTS) if (c.intents.includes(name)) counts[name]++;
    if (c.influential) counts.influential++;
    if (c.contexts.length > 0) counts.with_context++;
  }
  const kept = fetched.filter(c => (!intent || c.intents.includes(intent)) && (!influentialOnly || c.influential));
  // Semantic Scholar gives no total here; the paper's own count stands in, unless a date range narrows it
  const total = publicationDate ? null : direction === "citations" ? header.citation_count : header.reference_count;
  const output: CitationsOutput = {
    direction,
    paper: { id: header.id, title: header.title, year: header.year, citation_count: header.citation_count, influential_citation_count: header.influential_citation_count, reference_count: header.reference_count, url: header.url },
    page: offsetPage(data, fetched.length, limit, offset, total),
    filter: { intent: intent ?? null, influential_only: influentialOnly },
    fetched: fetched.length,
    counts,
    withheld: direction === "references" && referencesWithheld(data),
    citations: kept.map(c => ({ ...c, paper: forList(c.paper) })),
  };

  const title = `“${header.title}”${header.year ? ` (${header.year})` : ""}`;
  const lines = [direction === "citations" ? `## Papers citing ${title}` : `## References of ${title}`];
  lines.push(direction === "citations"
    ? `Cited ${num(header.citation_count)} times${header.influential_citation_count != null ? `, ${num(header.influential_citation_count)} of them influential` : ""}.`
    : `${num(header.reference_count ?? 0)} references.`);
  if (fetched.length === 0) {
    lines.push(offset > 0 ? "Nothing on this page."
      : direction === "citations" ? "Semantic Scholar lists no citing papers."
      : referencesWithheld(data) ? "The publisher of this paper withholds its reference list from Semantic Scholar, so the references cannot be listed here. Tell the user to look at the paper itself or another index."
      : "Semantic Scholar lists no references for this paper.");
    return toolResult(lines.join("\n"), output);
  }
  const range = `${num(output.page.offset + 1)}–${num(output.page.offset + fetched.length)}`;
  lines.push(`Fetched ${range}${total != null ? ` of ${num(total)}` : ""}${publicationDate ? ` published ${publicationDate}` : ""}.${output.page.next != null ? ` Pass offset=${output.page.next} for the next page.` : ""}`);
  lines.push(`Among these ${num(fetched.length)}: background ${counts.background}, methodology ${counts.methodology}, result ${counts.result}; influential ${counts.influential}; with citing text ${counts.with_context}.`);
  if (intent || influentialOnly) {
    const what = [intent ? `intent ${intent}` : null, influentialOnly ? "influential only" : null].filter(Boolean).join(", ");
    lines.push(`Filter (${what}): ${num(kept.length)} of the ${num(fetched.length)} fetched are kept. The filter applies to this page only; other pages may hold more.`);
  }
  if (kept.length > 0) {
    lines.push("", boundedList(kept, {
      full: citationText, brief: citationBrief,
      more: `All of them are in the view and held for export_papers. To read more of them in full with their citing passages, fetch fewer at a time (limit and offset)${intent || influentialOnly ? "" : ", or narrow the list with intent or influential_only"}. To group them by subject, use cluster_papers with ${direction === "citations" ? "citations_of" : "references_of"}.`,
    }));
  }
  return toolResult(lines.join("\n"), output);
}

const inputSchema = z.object({
  paper_id: PaperIdSchema,
  limit: z.number().int().min(1).max(MAX_BULK_LIMIT).default(50).describe(`How many to fetch (1-${MAX_BULK_LIMIT}, default 50)`),
  offset: z.number().int().min(0).default(0).describe("Offset of the first one, for paging"),
  intent: z.enum(INTENTS).optional().describe("Keep only those whose citing text has this purpose"),
  influential_only: z.boolean().default(false).describe("Keep only influential citations"),
  publication_date: z.string().trim().optional().describe('Keep only papers published in this range, as start:end, e.g. "2020:2023" or "2022-06:"'),
});

export function registerCitationTools(server: McpServer): void {
  registerAppTool(server, "paper_citations", {
    title: "Papers Citing a Paper",
    description: `List the papers that cite a paper, with what each citation is for. For every citing paper Semantic Scholar gives the passages in which the citation occurs, the purpose of each (background, methodology or result), and whether the cited paper was influential for the citing one. Use it to see how a paper has been used, not only how often.

${ARGS}

Returns: the paper's citation and influential-citation counts; how many of the fetched citations fall under each intent; then each citing paper with its intents and up to three citing passages. Newest citing papers come first, and the newest often have no citing text yet. The intent and influential filters are applied to the page fetched, so fetch a large page (up to ${num(MAX_BULK_LIMIT)}) to filter well. Only the first 10,000 citations of a paper can be reached. ${LONG_LIST_NOTE}`,
    inputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-citations.html" } },
  }, async ({ paper_id, limit, offset, intent, influential_only, publication_date }) => {
    try {
      return await run("citations", paper_id, limit, offset, intent, influential_only, publication_date);
    } catch (error) {
      return toolError(error, `paper with the ID ${normalizePaperId(paper_id)}`);
    }
  });

  registerAppTool(server, "paper_references", {
    title: "References of a Paper",
    description: `List the papers a paper cites (its reference list), with what each citation is for: the passages of the paper in which each reference is cited, the purpose of each (background, methodology or result), and whether the reference was influential for the paper. Use it to see what a paper builds on.

${ARGS}

Returns: each referenced paper with its intents and up to three citing passages. A reference Semantic Scholar could not match to a paper in its corpus is listed by title only, without an ID. The filters are applied to the page fetched. ${LONG_LIST_NOTE}`,
    inputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-references.html" } },
  }, async ({ paper_id, limit, offset, intent, influential_only, publication_date }) => {
    try {
      return await run("references", paper_id, limit, offset, intent, influential_only, publication_date);
    } catch (error) {
      return toolError(error, `paper with the ID ${normalizePaperId(paper_id)}`);
    }
  });
}
