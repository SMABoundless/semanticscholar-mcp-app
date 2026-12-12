import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { GRAPH_API, MAX_BULK_LIMIT, SNIPPET_FIELDS } from "../constants.js";
import type { SnippetGroup, SnippetSearchOutput } from "../output-types.js";
import { LONG_LIST_NOTE, boundedList, filterNotes, filtersLine, num } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { normalizePaperId, s2Request } from "../services/s2-client.js";
import { PaperIdSchema } from "./papers.js";

interface S2Snippet {
  score?: number | null;
  paper?: {
    corpusId?: string | number | null;
    title?: string | null;
    authors?: (string | { name?: string | null })[] | null;
    openAccessInfo?: { license?: string | null; status?: string | null } | null;
  } | null;
  snippet?: { text?: string | null; snippetKind?: string | null; section?: string | null } | null;
}

/** Passages grouped by the paper they come from, papers in the order of their best passage. */
export function groupSnippets(snippets: S2Snippet[]): SnippetGroup[] {
  const groups = new Map<string, SnippetGroup>();
  for (const s of snippets) {
    const text = s.snippet?.text?.trim();
    const corpusId = s.paper?.corpusId != null ? String(s.paper.corpusId) : "";
    if (!text || !corpusId) continue;
    let group = groups.get(corpusId);
    if (!group) {
      group = {
        id: `CorpusId:${corpusId}`,
        corpus_id: corpusId,
        title: s.paper?.title?.trim() || "Untitled",
        authors: (s.paper?.authors ?? []).map(a => (typeof a === "string" ? a : a.name ?? "")).map(a => a.trim()).filter(Boolean),
        url: `https://api.semanticscholar.org/CorpusID:${corpusId}`,
        license: s.paper?.openAccessInfo?.license || null,
        oa_status: s.paper?.openAccessInfo?.status || null,
        snippets: [],
      };
      groups.set(corpusId, group);
    }
    group.snippets.push({ text, kind: s.snippet?.snippetKind || null, section: s.snippet?.section?.trim() || null, score: s.score ?? null });
  }
  return [...groups.values()];
}

const TEXT_CHARS = 700;
const shorten = (text: string): string => (text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS).trimEnd()}…` : text);

export function registerSnippetTools(server: McpServer): void {
  registerAppTool(server, "snippet_search", {
    title: "Search Inside Papers",
    description: `Search the text of papers themselves: titles, abstracts and the body of open-access full texts. Returns the passages (about 500 words each) that best match the query, with the section each is from. Use it to find where a method, dataset, measure or claim is actually discussed, which a title-and-abstract search misses.

Args:
  - query (string): plain words describing what the passage should say. No special syntax.
  - limit (number): passages to return (1-${num(MAX_BULK_LIMIT)}, default 10)
  - paper_ids (string[], optional): search only inside these papers (up to 100), in any form paper_get accepts
  - authors (string, optional): author names, comma-separated; a paper by any of them matches
  - year (string, optional): "2019", "2016-2020", "2010-" or "-2015"
  - publication_date (string, optional): a date range start:end, e.g. "2019-03-05:2020-06"
  - venue (string, optional): venue names, comma-separated
  - fields_of_study (string, optional): e.g. "Medicine,Biology"
  - min_citation_count (number, optional): only papers cited at least this many times
  - inserted_before (string, optional): only papers added to Semantic Scholar before this date (YYYY-MM-DD, YYYY-MM or YYYY)

Returns: passages grouped by paper, each with its section heading, where it is from (title, abstract or body) and a match score. Each paper is named by its corpus ID ("CorpusId:123"), which paper_get, paper_citations and export_papers accept. Body passages exist only for papers whose full text Semantic Scholar holds, mostly open access; figure captions and bibliographies are not searched. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({
      query: z.string().trim().min(1).describe("Plain words describing what the passage should say"),
      limit: z.number().int().min(1).max(MAX_BULK_LIMIT).default(10).describe(`Passages to return (1-${MAX_BULK_LIMIT}, default 10)`),
      paper_ids: z.array(PaperIdSchema).max(100).optional().describe("Search only inside these papers (up to 100)"),
      authors: z.string().trim().optional().describe("Author names, comma-separated"),
      year: z.string().trim().optional().describe('Publication year or range, e.g. "2016-2020"'),
      publication_date: z.string().trim().optional().describe('Publication date range as start:end, e.g. "2019-03-05:2020-06"'),
      venue: z.string().trim().optional().describe("Venue names, comma-separated"),
      fields_of_study: z.string().trim().optional().describe('Fields of study, comma-separated, e.g. "Medicine,Biology"'),
      min_citation_count: z.number().int().min(0).optional().describe("Only papers cited at least this many times"),
      inserted_before: z.string().trim().optional().describe("Only papers added to Semantic Scholar before this date"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/snippet-search.html" } },
  }, async ({ query, limit, paper_ids, authors, year, publication_date, venue, fields_of_study, min_citation_count, inserted_before }) => {
    try {
      const ids = paper_ids?.map(normalizePaperId);
      const data = await s2Request<{ data?: S2Snippet[] | null }>({
        base: GRAPH_API, path: "/snippet/search",
        params: {
          query, limit, fields: SNIPPET_FIELDS, paperIds: ids?.join(","), authors, year, publicationDateOrYear: publication_date, venue,
          fieldsOfStudy: fields_of_study, minCitationCount: min_citation_count, insertedBefore: inserted_before,
        },
      });
      const groups = groupSnippets(data.data ?? []);
      const count = groups.reduce((n, g) => n + g.snippets.length, 0);
      const filters = filterNotes([
        ["Inside", ids ? `${ids.length} named paper${ids.length === 1 ? "" : "s"}` : null], ["Author", authors], ["Year", year], ["Published", publication_date],
        ["Venue", venue], ["Field", fields_of_study], ["Cited at least", min_citation_count], ["Added before", inserted_before],
      ]);
      const output: SnippetSearchOutput = { query, filters, count, groups };
      const head = `## Passages matching "${query}"\n${filtersLine(filters)}${count > 0 ? `${num(count)} passages from ${num(groups.length)} papers.` : "No passages found. Body text is searched only for papers whose full text Semantic Scholar holds; try fewer or plainer words, or paper_search."}`;
      const groupText = (g: SnippetGroup, n: number): string => {
        const lines = [`### ${n}. ${g.title}`, `${g.authors.slice(0, 3).join(", ")}${g.authors.length > 3 ? " et al." : ""}${g.authors.length > 0 ? " | " : ""}ID: \`${g.id}\`${g.license ? ` | Licence: ${g.license}` : ""}`];
        for (const s of g.snippets) {
          const where = [s.kind, s.section].filter(Boolean).join(": ");
          lines.push(`${where ? `**${where}**` : "**Passage**"}${s.score != null ? ` (score ${s.score.toFixed(2)})` : ""}`, `> ${shorten(s.text).replace(/\n+/g, "\n> ")}`);
        }
        return lines.join("\n");
      };
      const body = boundedList(groups, {
        full: groupText,
        brief: (g, n) => `${n}. ${g.title} — ${g.snippets.length} passage${g.snippets.length === 1 ? "" : "s"} — ID: \`${g.id}\``,
        more: "The papers are numbered here; all their passages are in the view. To read more of them, ask for fewer passages, or search inside the papers that matter with paper_ids.",
      });
      return toolResult(count > 0 ? `${head}\n\n${body}` : head, output);
    } catch (error) {
      return toolError(error);
    }
  });
}
