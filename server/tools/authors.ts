import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { AUTHOR_FIELDS, BATCH_MAX_AUTHORS, DEFAULT_LIMIT, GRAPH_API, MAX_LIMIT, PAPER_BULK_FIELDS } from "../constants.js";
import type { AuthorBatchOutput, AuthorPapersOutput, AuthorSearchOutput, PaperAuthorsOutput } from "../output-types.js";
import {
  type S2Author, type S2Page, type S2Paper, LONG_LIST_NOTE, MORE_BY_OFFSET, authorBrief, authorDetailText, authorEntry, boundedList, forList, num, offsetPage, pageLine, paperBrief, paperEntry,
  toAuthor, toPaper,
} from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, listError, toolError, toolResult } from "../services/result.js";
import { idPath, noneValid, normalizePaperId, s2Request } from "../services/s2-client.js";
import { remember, seenPaper } from "../services/store.js";
import { PaperIdSchema } from "./papers.js";

/** An author ID as typed, or the address of an author's page on semanticscholar.org. */
export function normalizeAuthorId(raw: string): string {
  const page = raw.trim().match(/semanticscholar\.org\/author\/(?:[^/]+\/)?(\d+)/i);
  return page ? page[1] : raw.trim();
}

const AuthorIdSchema = z.string().trim().min(1).describe('Semantic Scholar author ID, a number such as "2527954" (from author_search, or the authors of a paper)');

const MORE_AUTHORS = "All of them are in the view. To read more of them in full, ask for fewer at a time with limit and offset.";

const LimitSchema = z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe(`Results per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT})`);
const OffsetSchema = z.number().int().min(0).default(0).describe("Offset of the first result, for paging");

// Author names are remembered so a list of an author's papers can be headed with the name
const names = new Map<string, { name: string; paper_count: number }>();
function note(authors: { id: string; name: string; paper_count: number }[]): void {
  for (const a of authors) if (a.id) names.set(a.id, { name: a.name, paper_count: a.paper_count });
  for (const id of names.keys()) {
    if (names.size <= 2000) break;
    names.delete(id);
  }
}

const PROFILE_NOTE = "Semantic Scholar builds author profiles automatically, so one person's papers can be split across several profiles.";

export function registerAuthorTools(server: McpServer): void {
  registerAppTool(server, "author_search", {
    title: "Search Authors",
    description: `Search Semantic Scholar's author profiles by name.

Args:
  - query (string): the author's name
  - limit (number): results per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT})
  - offset (number): where the page starts, for paging

Returns: matching profiles with affiliations, h-index, paper count, citation count, author ID and ORCID where known. ${PROFILE_NOTE} A common name returns many profiles: tell them apart by affiliation and paper count, then use author_papers.`,
    inputSchema: z.object({ query: z.string().trim().min(1).describe("Author name"), limit: LimitSchema, offset: OffsetSchema }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/author-search.html" } },
  }, async ({ query, limit, offset }) => {
    try {
      const data = await s2Request<S2Page<S2Author>>({ base: GRAPH_API, path: "/author/search", params: { query, fields: AUTHOR_FIELDS, offset, limit } });
      const authors = (data.data ?? []).map(toAuthor);
      note(authors);
      const page = offsetPage(data, authors.length, limit, offset);
      const output: AuthorSearchOutput = { query, page, authors };
      const head = `## Author search: "${query}"\n${pageLine(page, "author profiles")}`;
      return toolResult(authors.length > 0 ? `${head}\n\n${boundedList(authors, { first: page.offset + 1, full: authorEntry, brief: authorBrief, more: MORE_AUTHORS })}` : head, output);
    } catch (error) {
      return toolError(error);
    }
  });

  registerAppTool(server, "author_get", {
    title: "Get an Author",
    description: `Retrieve one Semantic Scholar author profile.

Args:
  - author_id (string): the author's Semantic Scholar ID, e.g. "2527954"

Returns: name, affiliations, homepage, ORCID and DBLP name where known, h-index, paper count and citation count. ${PROFILE_NOTE} Use author_papers to list the profile's papers.`,
    inputSchema: z.object({ author_id: AuthorIdSchema }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/author-get.html" } },
  }, async ({ author_id }) => {
    const id = normalizeAuthorId(author_id);
    try {
      const author = toAuthor(await s2Request<S2Author>({ base: GRAPH_API, path: `/author/${idPath(id)}`, params: { fields: AUTHOR_FIELDS } }));
      note([author]);
      return toolResult(authorDetailText(author), author);
    } catch (error) {
      return toolError(error, `author with the ID ${id}`);
    }
  });

  registerAppTool(server, "author_batch", {
    title: "Get Several Authors",
    description: `Retrieve several author profiles at once by their IDs (up to ${num(BATCH_MAX_AUTHORS)}). Use it to compare the authors of a paper, or a set of candidates from author_search.

Args:
  - author_ids (string[]): Semantic Scholar author IDs, e.g. ["2527954", "1741101"]

Returns: each profile with affiliations, h-index, paper count and citation count, in the order asked, and the IDs Semantic Scholar does not know. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({ author_ids: z.array(AuthorIdSchema).min(1).max(BATCH_MAX_AUTHORS).describe(`Author IDs (1-${BATCH_MAX_AUTHORS})`) }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/author-batch.html" } },
  }, async ({ author_ids }) => {
    try {
      const ids = [...new Set(author_ids.map(normalizeAuthorId))];
      const found = await s2Request<(S2Author | null)[]>({ base: GRAPH_API, path: "/author/batch", method: "POST", params: { fields: AUTHOR_FIELDS }, body: { ids } })
        .catch(e => { if (noneValid(e)) return [] as (S2Author | null)[]; throw e; });
      const authors = found.filter((a): a is S2Author => Boolean(a?.authorId)).map(toAuthor);
      const notFound = ids.filter((_, i) => !found[i]?.authorId);
      note(authors);
      const output: AuthorBatchOutput = { authors, not_found: notFound };
      const lines = [`## ${num(authors.length)} of ${num(ids.length)} author profiles found`];
      if (notFound.length > 0) lines.push(`Not known to Semantic Scholar: ${notFound.join(", ")}`);
      if (authors.length > 0) lines.push("", boundedList(authors, { full: authorEntry, brief: authorBrief, more: "All of them are in the view. To read one in full, pass its ID to author_get." }));
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });

  registerAppTool(server, "author_papers", {
    title: "Papers by an Author",
    description: `List the papers on one Semantic Scholar author profile.

Args:
  - author_id (string): the author's Semantic Scholar ID
  - publication_date (string, optional): keep only papers published in this range, as start:end, e.g. "2020:2023" or "2022-06:"
  - limit (number): results per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT})
  - offset (number): where the page starts, for paging

Returns: a numbered list in the same form as paper_search. Semantic Scholar returns the papers in no stated order and does not say how many there are in all; the profile's paper count stands in for the total. ${PROFILE_NOTE}`,
    inputSchema: z.object({
      author_id: AuthorIdSchema,
      publication_date: z.string().trim().optional().describe('Keep only papers published in this range, as start:end, e.g. "2020:2023"'),
      limit: LimitSchema,
      offset: OffsetSchema,
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/author-papers.html" } },
  }, async ({ author_id, publication_date, limit, offset }) => {
    const id = normalizeAuthorId(author_id);
    try {
      let known = names.get(id);
      if (!known) {
        const author = toAuthor(await s2Request<S2Author>({ base: GRAPH_API, path: `/author/${idPath(id)}`, params: { fields: "authorId,name,paperCount" } }));
        note([author]);
        known = { name: author.name, paper_count: author.paper_count };
      }
      const data = await s2Request<S2Page<S2Paper>>({
        base: GRAPH_API, path: `/author/${idPath(id)}/papers`,
        params: { fields: PAPER_BULK_FIELDS, offset, limit, publicationDateOrYear: publication_date },
      });
      const papers = (data.data ?? []).map(toPaper);
      remember(papers);
      const page = offsetPage(data, papers.length, limit, offset, publication_date ? null : known.paper_count);
      const output: AuthorPapersOutput = { author: { id, name: known.name, paper_count: known.paper_count }, page, papers: papers.map(forList) };
      const head = `## Papers by ${known.name} (author ${id})\n${publication_date ? `Published ${publication_date}. ` : ""}${pageLine(page, "papers")}`;
      return toolResult(papers.length > 0 ? `${head}\n\n${boundedList(papers, { first: page.offset + 1, full: paperEntry, brief: paperBrief, more: MORE_BY_OFFSET })}` : head, output);
    } catch (error) {
      return listError(error, `author with the ID ${id}`);
    }
  });

  registerAppTool(server, "paper_authors", {
    title: "Authors of a Paper",
    description: `List the authors of a paper with each author's profile: affiliations, h-index, paper count and citation count.

Args:
  - paper_id (string): the paper, in any form paper_get accepts
  - limit (number): results per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT}); raise it for papers with many authors
  - offset (number): where the page starts, for paging

Returns: the authors in the order the paper lists them. An author's h-index and counts cover the whole profile, not this paper.`,
    inputSchema: z.object({ paper_id: PaperIdSchema, limit: LimitSchema, offset: OffsetSchema }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/paper-authors.html" } },
  }, async ({ paper_id, limit, offset }) => {
    const id = normalizePaperId(paper_id);
    try {
      const data = await s2Request<S2Page<S2Author>>({ base: GRAPH_API, path: `/paper/${idPath(id)}/authors`, params: { fields: AUTHOR_FIELDS, offset, limit } });
      const authors = (data.data ?? []).map(toAuthor);
      note(authors);
      const page = offsetPage(data, authors.length, limit, offset);
      const title = seenPaper(id)?.title ?? null;
      const output: PaperAuthorsOutput = { paper: { id, title }, page, authors };
      const head = `## Authors of ${title ? `“${title}”` : `paper ${id}`}\n${pageLine(page, "authors")}`;
      return toolResult(authors.length > 0 ? `${head}\n\n${boundedList(authors, { first: page.offset + 1, full: authorEntry, brief: authorBrief, more: MORE_AUTHORS })}` : head, output);
    } catch (error) {
      return toolError(error, `paper with the ID ${id}`);
    }
  });
}
