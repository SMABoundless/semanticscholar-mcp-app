import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  BATCH_MAX_PAPERS, BULK_SORTS, DEFAULT_LIMIT, GRAPH_API, MAX_BULK_LIMIT, MAX_LIMIT, PAPER_BULK_FIELDS, PAPER_DETAIL_FIELDS,
  PAPER_LIST_FIELDS, RELEVANCE_SEARCH_REACH,
} from "../constants.js";
import type { AutocompleteOutput, BulkSearchOutput, PaperBatchOutput, PaperSearchOutput } from "../output-types.js";
import {
  type S2Page, type S2Paper, LONG_LIST_NOTE, MORE_BY_ID, MORE_BY_OFFSET, boundedList, filterNotes, filtersLine, forList, num, offsetPage, pageLine, paperBrief, paperDetailText, paperEntry,
  s2PaperUrl, toPaper, toPaperDetail,
} from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { S2Error, idPath, normalizePaperId, s2Request } from "../services/s2-client.js";
import { fetchPapers, remember } from "../services/store.js";

export const PaperIdSchema = z.string().trim().min(1).describe(
  'Paper identifier: a Semantic Scholar ID (40 hexadecimal characters), or "DOI:10.x/y", "ARXIV:2106.15928", "PMID:19872477", ' +
  '"PMCID:PMC2323736", "CorpusId:215416146", "ACL:W12-3903", "MAG:112218234", or "URL:" followed by a page on semanticscholar.org, arxiv.org, ' +
  "aclweb.org, acm.org or biorxiv.org. A bare DOI or a doi.org address is also accepted."
);

// The filters the relevance search and the bulk search share
export const FILTERS = {
  year: z.string().trim().optional().describe('Publication year or range: "2019", "2016-2020", "2010-" (2010 on) or "-2015" (up to 2015)'),
  publication_date: z.string().trim().optional().describe('Publication date range as start:end, each YYYY-MM-DD, YYYY-MM or YYYY; either end may be left out, e.g. "2019-03-05:2020-06", "2019-03:" or ":2020"'),
  venue: z.string().trim().optional().describe('Venue names, comma-separated, e.g. "Nature,Radiology" or "ACL". Semantic Scholar also knows ISO4 abbreviations such as "N. Engl. J. Med."'),
  fields_of_study: z.string().trim().optional().describe('Fields of study, comma-separated; a paper in any of them matches. One or more of: Computer Science, Medicine, Chemistry, Biology, Materials Science, Physics, Geology, Psychology, Art, History, Geography, Sociology, Business, Political Science, Economics, Philosophy, Mathematics, Engineering, Environmental Science, Agricultural and Food Sciences, Education, Law, Linguistics'),
  publication_types: z.string().trim().optional().describe("Publication types, comma-separated; a paper of any of them matches. One or more of: Review, JournalArticle, CaseReport, ClinicalTrial, Conference, Dataset, Editorial, LettersAndComments, MetaAnalysis, News, Study, Book, BookSection"),
  open_access_pdf: z.boolean().default(false).describe("Only papers with an open-access PDF"),
  min_citation_count: z.number().int().min(0).optional().describe("Only papers cited at least this many times"),
};

export type Filters = { year?: string; publication_date?: string; venue?: string; fields_of_study?: string; publication_types?: string; open_access_pdf: boolean; min_citation_count?: number };

export function filterParams(f: Filters): Record<string, string | number | boolean | undefined> {
  return {
    year: f.year,
    publicationDateOrYear: f.publication_date,
    venue: f.venue,
    fieldsOfStudy: f.fields_of_study,
    publicationTypes: f.publication_types,
    // A flag: it filters when present
    openAccessPdf: f.open_access_pdf || undefined,
    minCitationCount: f.min_citation_count,
  };
}

export const notesOf = (f: Filters) =>
  filterNotes([
    ["Year", f.year], ["Published", f.publication_date], ["Venue", f.venue], ["Field", f.fields_of_study], ["Type", f.publication_types],
    ["Open-access PDF only", f.open_access_pdf], ["Cited at least", f.min_citation_count],
  ]);

export const FILTER_ARGS = `  - year (string, optional): "2019", "2016-2020", "2010-" or "-2015"
  - publication_date (string, optional): a date range start:end, e.g. "2019-03-05:2020-06"
  - venue (string, optional): venue names, comma-separated
  - fields_of_study (string, optional): e.g. "Medicine,Biology"
  - publication_types (string, optional): e.g. "Review,MetaAnalysis"
  - open_access_pdf (boolean): only papers with an open-access PDF
  - min_citation_count (number, optional): only papers cited at least this many times`;

// The bulk search hands matches over in batches of up to 1,000. The batch last
// fetched is kept, so paging through it does not ask for it again.
let bulkBatch: { key: string; total: number; token: string | null; papers: ReturnType<typeof toPaper>[] } | null = null;

/** Forgets the bulk batch held. For the tests. */
export function clearBulkBatch(): void {
  bulkBatch = null;
}

export function registerPaperTools(server: McpServer): void {
  registerAppTool(server, "paper_search", {
    title: "Search Papers",
    description: `Search Semantic Scholar's 200M+ papers by relevance. Best for finding the most relevant papers on a topic in plain words.

Args:
  - query (string): plain search words. No special syntax: quotes, AND, OR and - are not operators here (use paper_search_bulk for those)
${FILTER_ARGS}
  - limit (number): results per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT})
  - offset (number): where the page starts, for paging

Returns: a numbered list with title, authors, venue, year, citation count (and how many of those citations are influential), Semantic Scholar's one-sentence TLDR summary, IDs and open-access PDF. Relevance order only, and only the first ${num(RELEVANCE_SEARCH_REACH)} results can be reached; to sort, use boolean syntax, or go beyond ${num(RELEVANCE_SEARCH_REACH)}, use paper_search_bulk. Follow up with paper_get for one paper, paper_citations for who cites it and why, recommendations_for_paper for similar papers, snippet_search to search inside full text, and export_papers to export results.`,
    inputSchema: z.object({
      query: z.string().trim().min(1).describe("Plain search words"),
      ...FILTERS,
      limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe(`Results per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT})`),
      offset: z.number().int().min(0).default(0).describe("Offset of the first result, for paging"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-search.html" } },
  }, async ({ query, limit, offset, ...filters }) => {
    try {
      if (offset + limit > RELEVANCE_SEARCH_REACH) {
        return { isError: true, content: [{ type: "text" as const, text: `A relevance search reaches only the first ${num(RELEVANCE_SEARCH_REACH)} results (offset + limit must be ${RELEVANCE_SEARCH_REACH} or less). Use paper_search_bulk to go further.` }] };
      }
      const data = await s2Request<S2Page<S2Paper>>({
        base: GRAPH_API, path: "/paper/search",
        params: { query, fields: PAPER_LIST_FIELDS, ...filterParams(filters), offset, limit },
      });
      const papers = (data.data ?? []).map(toPaper);
      remember(papers);
      const page = offsetPage(data, papers.length, limit, offset);
      // The search stops at a fixed depth, whatever the total says
      if (page.next != null && page.next >= RELEVANCE_SEARCH_REACH) page.next = null;
      const output: PaperSearchOutput = { query, filters: notesOf(filters), page, papers: papers.map(forList) };
      const head = `## Paper search: "${query}"\n${filtersLine(output.filters)}${pageLine(page, "papers")}`;
      return toolResult(papers.length > 0 ? `${head}\n\n${boundedList(papers, { first: page.offset + 1, full: paperEntry, brief: paperBrief, more: MORE_BY_OFFSET })}` : head, output);
    } catch (error) {
      return toolError(error);
    }
  });

  registerAppTool(server, "paper_search_bulk", {
    title: "Search Papers (Bulk, Boolean)",
    description: `Search Semantic Scholar with boolean syntax and sorting, without the ${num(RELEVANCE_SEARCH_REACH)}-result ceiling of paper_search. Use it to collect a whole set of papers systematically. Matches are found in titles and abstracts.

Query syntax:
  - words are ANDed by default; | is OR; - negates a term; + requires it
  - "quoted phrase" matches the phrase; * after a word matches its prefix (neuro*)
  - ( ) groups; ~N after a word allows N edits (fuzzy), after a phrase allows N words between its words
  e.g. ("citation intent" | "citation function") +classification -survey

Args:
  - query (string): the query, in the syntax above
${FILTER_ARGS}
  - sort (string): paperId:asc (default; stable, no ranking), publicationDate:desc, publicationDate:asc, citationCount:desc or citationCount:asc
  - limit (number): papers shown per page (1-${num(MAX_BULK_LIMIT)}, default 50)
  - token (string, optional) and offset (number): for paging; pass the values the previous page gave as its next page

Returns: the number of matching papers and a numbered list. There is no relevance ranking and no TLDR here. Semantic Scholar hands matches over in batches of up to ${num(MAX_BULK_LIMIT)}; the whole batch is held for export, so export_papers with no IDs exports all of it, not only the page shown. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({
      query: z.string().trim().min(1).describe('Query in bulk-search syntax, e.g. ("citation intent" | "citation function") +classification -survey'),
      ...FILTERS,
      sort: z.enum(BULK_SORTS).default("paperId:asc").describe("Sort order"),
      limit: z.number().int().min(1).max(MAX_BULK_LIMIT).default(50).describe(`Papers shown per page (1-${MAX_BULK_LIMIT}, default 50)`),
      token: z.string().trim().optional().describe("Continuation token from the previous page's next page, for the next batch"),
      offset: z.number().int().min(0).default(0).describe("Where the page starts within the batch, from the previous page's next page"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-search-bulk.html" } },
  }, async ({ query, sort, limit, token, offset, ...filters }) => {
    try {
      const params = { query, fields: PAPER_BULK_FIELDS, ...filterParams(filters), sort, token };
      const key = JSON.stringify(params);
      if (bulkBatch?.key !== key) {
        const data = await s2Request<{ total?: number; token?: string | null; data?: S2Paper[] | null }>({ base: GRAPH_API, path: "/paper/search/bulk", params });
        bulkBatch = { key, total: data.total ?? 0, token: data.token || null, papers: (data.data ?? []).map(toPaper) };
      }
      const batch = bulkBatch;
      remember(batch.papers);
      const papers = batch.papers.slice(offset, offset + limit);
      const end = offset + papers.length;
      const next = end < batch.papers.length ? { token: token ?? null, offset: end } : batch.token ? { token: batch.token, offset: 0 } : null;
      const output: BulkSearchOutput = {
        query, filters: notesOf(filters), sort, total: batch.total, batch_size: batch.papers.length, offset, count: papers.length, next,
        papers: papers.map(forList),
      };
      const lines = [`## Bulk paper search: ${query}`, `${filtersLine(output.filters)}${num(batch.total)} matching papers, sorted by ${sort}.`];
      if (papers.length > 0) {
        lines.push(`Showing ${num(offset + 1)}–${num(end)} of the ${num(batch.papers.length)} in this batch.`);
        lines.push(next
          ? `Next page: ${next.token ? `token="${next.token}", ` : ""}offset=${next.offset}.`
          : "This is the last page.");
        if (batch.papers.length > papers.length) lines.push(`All ${num(batch.papers.length)} papers of the batch are held for export: export_papers with no IDs exports them.`);
        lines.push("", boundedList(papers, { first: offset + 1, full: paperEntry, brief: paperBrief, more: MORE_BY_OFFSET }));
      } else {
        lines.push(batch.total > 0 ? "No papers on this page." : "No papers found.");
      }
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });

  registerAppTool(server, "paper_match", {
    title: "Find a Paper by Title",
    description: `Find the one paper whose title best matches the given title. Use it to turn a citation or a remembered title into a Semantic Scholar record; more exact than paper_search when the title is known.

Args:
  - query (string): the paper's title, or as much of it as is known
${FILTER_ARGS}

Returns: the best match in full (as paper_get gives it), with a match score, or a message that nothing matched. A low score means a loose match: check the title and year.`,
    inputSchema: z.object({ query: z.string().trim().min(1).describe("The paper's title"), ...FILTERS }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-match.html" } },
  }, async ({ query, ...filters }) => {
    try {
      const data = await s2Request<{ data?: S2Paper[] | null }>({
        base: GRAPH_API, path: "/paper/search/match", params: { query, fields: PAPER_DETAIL_FIELDS, ...filterParams(filters) },
      });
      const match = data.data?.[0];
      if (!match?.paperId) return { isError: true, content: [{ type: "text" as const, text: `No paper matched the title "${query}". Try paper_search with its key words.` }] };
      const detail = toPaperDetail(match, query);
      remember([detail]);
      return toolResult(paperDetailText(detail), detail);
    } catch (error) {
      // Semantic Scholar answers "not found" when no title is close enough
      if (error instanceof S2Error && error.status === 404) {
        return { isError: true, content: [{ type: "text" as const, text: `No paper matched the title "${query}". Try paper_search with its key words.` }] };
      }
      return toolError(error);
    }
  });

  registerAppTool(server, "paper_autocomplete", {
    title: "Complete a Paper Title",
    description: `Suggest papers from the start of a title, as a search box does while typing. Quick, and useful for telling apart papers with similar titles.

Args:
  - query (string): the beginning of a title (the first 100 characters are used)

Returns: up to 10 suggestions, each with its title, first author and year, and Semantic Scholar ID. Use paper_get with an ID for the full record.`,
    inputSchema: z.object({ query: z.string().trim().min(1).describe("The beginning of a paper's title") }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-autocomplete.html" } },
  }, async ({ query }) => {
    try {
      const data = await s2Request<{ matches?: { id?: string; title?: string; authorsYear?: string }[] | null }>({
        base: GRAPH_API, path: "/paper/autocomplete", params: { query: query.slice(0, 100) },
      });
      const matches = (data.matches ?? [])
        .filter((m): m is { id: string; title?: string; authorsYear?: string } => Boolean(m.id))
        .map(m => ({ id: m.id, title: m.title?.trim() || "Untitled", authors_year: m.authorsYear?.trim() || null, url: s2PaperUrl(m.id) }));
      const output: AutocompleteOutput = { query, matches };
      const text = matches.length > 0
        ? `## Titles beginning "${query}"\n\n${matches.map((m, i) => `${i + 1}. **${m.title}**${m.authors_year ? ` — ${m.authors_year}` : ""}\n   ID: \`${m.id}\``).join("\n")}`
        : `No titles begin "${query}". Try paper_search or paper_match.`;
      return toolResult(text, output);
    } catch (error) {
      return toolError(error);
    }
  });

  registerAppTool(server, "paper_get", {
    title: "Get a Paper",
    description: `Retrieve everything Semantic Scholar holds about one paper.

Args:
  - paper_id (string): a Semantic Scholar ID, or "DOI:...", "ARXIV:...", "PMID:...", "PMCID:...", "CorpusId:...", "ACL:...", "MAG:...", "URL:..."; a bare DOI also works

Returns: title, authors with their author IDs, venue, dates, publication types, fields of study, citation, influential-citation and reference counts, Semantic Scholar's one-sentence TLDR summary, the abstract, every external identifier, the open-access PDF and its licence, whether Semantic Scholar holds the full text (so snippet_search can search inside it), and a BibTeX entry.`,
    inputSchema: z.object({ paper_id: PaperIdSchema }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-get.html" } },
  }, async ({ paper_id }) => {
    const id = normalizePaperId(paper_id);
    try {
      const paper = await s2Request<S2Paper>({ base: GRAPH_API, path: `/paper/${idPath(id)}`, params: { fields: PAPER_DETAIL_FIELDS } });
      const detail = toPaperDetail(paper);
      remember([detail]);
      return toolResult(paperDetailText(detail), detail);
    } catch (error) {
      return toolError(error, `paper with the ID ${id}`);
    }
  });

  registerAppTool(server, "paper_batch", {
    title: "Get Several Papers",
    description: `Retrieve several papers at once by their IDs (up to ${BATCH_MAX_PAPERS}); far quicker than paper_get one at a time. Use it to resolve a list of DOIs, PMIDs or arXiv IDs.

Args:
  - paper_ids (string[]): IDs in any form paper_get accepts, mixed freely, e.g. ["DOI:10.18653/v1/N19-1361", "ARXIV:1706.03762", "PMID:19872477"]

Returns: a numbered list in the same form as paper_search, in the order asked, and the IDs Semantic Scholar does not know. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({ paper_ids: z.array(PaperIdSchema).min(1).max(BATCH_MAX_PAPERS).describe(`Paper IDs (1-${BATCH_MAX_PAPERS})`) }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-batch.html" } },
  }, async ({ paper_ids }) => {
    try {
      const ids = [...new Set(paper_ids.map(normalizePaperId))];
      const found = await fetchPapers(ids);
      const papers = found.filter((p): p is S2Paper => Boolean(p?.paperId)).map(toPaper);
      const notFound = ids.filter((_, i) => !found[i]?.paperId);
      remember(papers);
      const output: PaperBatchOutput = { papers: papers.map(forList), not_found: notFound };
      const lines = [`## ${num(papers.length)} of ${num(ids.length)} papers found`];
      if (notFound.length > 0) lines.push(`Not known to Semantic Scholar: ${notFound.join(", ")}`);
      if (papers.length > 0) lines.push("", boundedList(papers, { full: paperEntry, brief: paperBrief, more: MORE_BY_ID }));
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });
}
