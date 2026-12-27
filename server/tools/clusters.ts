import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  CLUSTER_DEFAULT_PAPERS, CLUSTER_MAX_PAPERS, EMBEDDING_BATCH, EMBEDDING_FIELD, GRAPH_API, MAX_LIMIT, PAPER_BULK_FIELDS, PAPER_LIST_FIELDS,
  RELEVANCE_SEARCH_REACH, VECTORS_HELD,
} from "../constants.js";
import type { ClusterPapersOutput, GroupedPaper, PaperGroup, PaperOutput } from "../output-types.js";
import { MAX_GROUPS, MIN_TO_GROUP, centres, cosine, groupTerms, groupVectors, layOut, unit } from "../services/clusters.js";
import { BRIEF_ENTRIES_CHARS, FULL_ENTRIES_CHARS, type S2Edge, type S2Page, type S2Paper, authorsLine, forList, num, toPaper } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, listError, toolError, toolResult } from "../services/result.js";
import { S2Error, idPath, noneValid, normalizePaperId, s2Request } from "../services/s2-client.js";
import { lastPapers, papersById, remember, seenPaper } from "../services/store.js";
import { headerOf } from "./citations.js";
import { FILTERS, FILTER_ARGS, type Filters, PaperIdSchema, filterParams, notesOf } from "./papers.js";

// Embeddings by Semantic Scholar paper ID, so that grouping the same papers
// again (into more or fewer groups, or against another seed) asks for nothing.
// null records that Semantic Scholar has no embedding for the paper.
const vectors = new Map<string, Float32Array | null>();

function hold(id: string, raw: S2Paper["embedding"]): void {
  const vector = raw?.vector && raw.vector.length > 0 ? Float32Array.from(raw.vector) : null;
  vectors.delete(id); // re-inserting moves it to the newest end
  vectors.set(id, vector);
  for (const oldest of vectors.keys()) {
    if (vectors.size <= VECTORS_HELD) break;
    vectors.delete(oldest);
  }
}

/** Forgets the embeddings held. For the tests. */
export function clearVectors(): void {
  vectors.clear();
}

/** Fetches the embeddings not yet held for these Semantic Scholar IDs. */
async function fetchVectors(ids: string[]): Promise<void> {
  const missing = ids.filter(id => !vectors.has(id));
  for (let i = 0; i < missing.length; i += EMBEDDING_BATCH) {
    const batch = missing.slice(i, i + EMBEDDING_BATCH);
    let found: (S2Paper | null)[];
    try {
      found = await s2Request<(S2Paper | null)[]>({ base: GRAPH_API, path: "/paper/batch", method: "POST", params: { fields: `paperId,${EMBEDDING_FIELD}` }, body: { ids: batch } });
    } catch (e) {
      if (!noneValid(e)) throw e;
      found = [];
    }
    batch.forEach((id, j) => hold(id, found[j]?.embedding));
  }
}

interface Gathered {
  kind: ClusterPapersOutput["source"]["kind"];
  label: string;
  papers: PaperOutput[];
  notFound: string[];
  /** Papers beyond those gathered */
  leftOut: number;
}

/** The top results of a relevance search, with their embeddings, a page at a time. */
async function fromSearch(query: string, filters: Filters, limit: number): Promise<Gathered> {
  const papers: PaperOutput[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (let offset = 0; offset < limit; offset += MAX_LIMIT) {
    const data = await s2Request<S2Page<S2Paper>>({
      base: GRAPH_API, path: "/paper/search",
      params: { query, fields: `${PAPER_LIST_FIELDS},${EMBEDDING_FIELD}`, ...filterParams(filters), offset, limit: Math.min(MAX_LIMIT, limit - offset) },
    });
    total = data.total ?? total;
    const page = data.data ?? [];
    for (const raw of page) {
      if (!raw.paperId || seen.has(raw.paperId)) continue;
      seen.add(raw.paperId);
      hold(raw.paperId, raw.embedding);
      papers.push(toPaper(raw));
    }
    if (page.length === 0 || data.next == null) break;
  }
  remember(papers);
  const notes = notesOf(filters).map(f => (f.value === "yes" ? f.label : `${f.label}: ${f.value}`));
  return {
    kind: "search", label: [`Search: “${query}”`, ...notes].join(" · "), papers, notFound: [],
    leftOut: Math.max(0, Math.min(total, RELEVANCE_SEARCH_REACH) - papers.length),
  };
}

async function fromIds(ids: string[], label: string | undefined): Promise<Gathered> {
  const { papers, notFound } = await papersById(ids);
  remember(papers);
  return { kind: "ids", label: label ?? `${num(papers.length)} papers named by ID`, papers, notFound, leftOut: 0 };
}

/** The papers that cite a paper (the newest first, as Semantic Scholar lists them), or the papers it cites. */
async function fromCitations(direction: "citations" | "references", rawId: string, limit: number, label: string | undefined): Promise<Gathered> {
  const id = normalizePaperId(rawId);
  const header = await headerOf(id);
  // Only the papers are asked for, not what each citation says: that is paper_citations' business
  const data = await s2Request<S2Page<S2Edge>>({ base: GRAPH_API, path: `/paper/${idPath(id)}/${direction}`, params: { fields: PAPER_BULK_FIELDS, offset: 0, limit } });
  const papers: PaperOutput[] = [];
  const seen = new Set<string>();
  for (const edge of data.data ?? []) {
    const raw = direction === "citations" ? edge.citingPaper : edge.citedPaper;
    // A reference Semantic Scholar could not match to a paper has no ID and no embedding
    if (!raw?.paperId || seen.has(raw.paperId)) continue;
    seen.add(raw.paperId);
    papers.push(toPaper(raw));
  }
  remember(papers);
  const total = (direction === "citations" ? header.citation_count : header.reference_count) ?? 0;
  const named = `“${header.title}”${header.year ? ` (${header.year})` : ""}`;
  return {
    kind: direction, label: label ?? (direction === "citations" ? `Papers citing ${named}` : `Papers cited by ${named}`), papers, notFound: [],
    leftOut: data.next != null ? Math.max(0, total - (data.data ?? []).length) : 0,
  };
}

function fromLastResults(limit: number, label: string | undefined): Gathered {
  const held = lastPapers();
  const papers = held.slice(0, limit);
  return { kind: held.length > 0 ? "last_results" : "none", label: label ?? "The most recent results", papers, notFound: [], leftOut: held.length - papers.length };
}

type Seed = { id: string; title: string; year: number | null; url: string; vector: Float64Array };

/** The paper the others are compared with: from memory when it is held, otherwise asked for. */
async function findSeed(rawId: string): Promise<{ seed: Seed | null; problem: string | null }> {
  const id = normalizePaperId(rawId);
  const held = seenPaper(id);
  let paper = held ? { id: held.id, title: held.title, year: held.year, url: held.url } : null;
  if (!paper || !vectors.has(paper.id)) {
    try {
      const raw = await s2Request<S2Paper>({ base: GRAPH_API, path: `/paper/${idPath(id)}`, params: { fields: `paperId,title,year,url,${EMBEDDING_FIELD}` } });
      if (!raw.paperId) return { seed: null, problem: `Semantic Scholar does not know the paper ${rawId}, so nothing is compared with it.` };
      hold(raw.paperId, raw.embedding);
      paper = { id: raw.paperId, title: raw.title ?? "Untitled", year: raw.year ?? null, url: raw.url ?? `https://www.semanticscholar.org/paper/${raw.paperId}` };
    } catch (e) {
      if (e instanceof S2Error && e.status === 404) return { seed: null, problem: `Semantic Scholar does not know the paper ${rawId}, so nothing is compared with it.` };
      throw e;
    }
  }
  const vector = unit(vectors.get(paper.id));
  if (!vector) return { seed: null, problem: `Semantic Scholar has no embedding for “${paper.title}”, so nothing is compared with it.` };
  return { seed: { ...paper, vector }, problem: null };
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** Groups the papers that have an embedding and describes each group. */
export function describeGroups(
  placed: PaperOutput[], units: Float64Array[], wanted: number | undefined, seed: Seed | null
): Pick<ClusterPapersOutput, "groups" | "separation" | "map_kept" | "seed"> {
  const grouping = groupVectors(units, wanted);
  const layout = layOut(units, grouping.labels, grouping.count, seed ? [seed.vector] : []);
  const middles = centres(units, grouping.labels, grouping.count);
  const terms = grouping.count > 1 ? groupTerms(placed.map(p => p.title), grouping.labels, grouping.count) : [[]];
  const groups: PaperGroup[] = Array.from({ length: grouping.count }, (_, g) => {
    const members: GroupedPaper[] = [];
    placed.forEach((paper, i) => {
      if (grouping.labels[i] !== g) return;
      members.push({
        paper: forList(paper), x: layout.points[i].x, y: layout.points[i].y,
        centrality: round3(cosine(units[i], middles[g])),
        seed_similarity: seed ? round3(cosine(units[i], seed.vector)) : null,
      });
    });
    members.sort((a, b) => b.centrality - a.centrality);
    const fields = new Map<string, number>();
    for (const m of members) for (const field of m.paper.fields_of_study) fields.set(field, (fields.get(field) ?? 0) + 1);
    const years = members.map(m => m.paper.year).filter((y): y is number => y != null);
    const mean = (pick: (m: GroupedPaper) => number): number => members.reduce((sum, m) => sum + pick(m), 0) / members.length;
    return {
      number: g + 1, size: members.length, terms: terms[g] ?? [],
      fields: [...fields].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 3),
      year_from: years.length > 0 ? Math.min(...years) : null, year_to: years.length > 0 ? Math.max(...years) : null, year_median: median(years),
      x: round3(mean(m => m.x)), y: round3(mean(m => m.y)),
      seed_similarity: seed ? round3(mean(m => m.seed_similarity ?? 0)) : null,
      papers: members,
    };
  });
  let nearest = 0;
  if (seed) middles.forEach((middle, g) => { if (cosine(seed.vector, middle) > cosine(seed.vector, middles[nearest])) nearest = g; });
  return {
    groups, separation: round3(grouping.separation), map_kept: round3(layout.kept),
    seed: seed ? { id: seed.id, title: seed.title, year: seed.year, url: seed.url, x: layout.extra[0].x, y: layout.extra[0].y, nearest_group: nearest + 1, in_set: placed.some(p => p.id === seed.id) } : null,
  };
}

/** Papers of a group listed in the reply before "and N more" */
const TYPICAL_SHOWN = 5;

const paperLine = (m: GroupedPaper, withSeed: boolean): string =>
  `- ${m.paper.title}${m.paper.year ? ` (${m.paper.year})` : ""} — ${authorsLine(m.paper, 2)} — cited ${num(m.paper.citation_count)}${withSeed && m.seed_similarity != null ? ` — likeness to the seed ${m.seed_similarity.toFixed(2)}` : ""} — ID: \`${m.paper.id}\``;

function groupText(group: PaperGroup, whole: boolean, withSeed: boolean): string {
  const facts = [
    group.year_from != null ? (group.year_from === group.year_to ? `${group.year_from}` : `${group.year_from}–${group.year_to}, median ${group.year_median}`) : null,
    group.fields.length > 0 ? group.fields.map(f => `${f.name} (${f.count})`).join(", ") : null,
    withSeed && group.seed_similarity != null ? `mean likeness to the seed ${group.seed_similarity.toFixed(2)}` : null,
  ].filter(Boolean);
  const lines = [
    `### Group ${group.number}: ${num(group.size)} paper${group.size === 1 ? "" : "s"}${group.terms.length > 0 ? ` · title words: ${group.terms.join(", ")}` : ""}`,
    ...(facts.length > 0 ? [facts.join(" · ")] : []),
  ];
  const shown = whole ? group.papers : group.papers.slice(0, TYPICAL_SHOWN);
  const listed = shown.map(m => paperLine(m, withSeed));
  // A very large group listed whole is cut where the reply would stop being readable
  let fit = listed.length;
  for (let used = 0, i = 0; i < listed.length; i++) {
    used += listed[i].length;
    if (used > FULL_ENTRIES_CHARS + BRIEF_ENTRIES_CHARS) { fit = i; break; }
  }
  lines.push(!whole ? (group.size > TYPICAL_SHOWN ? "Most typical:" : "Papers:") : fit < listed.length ? `The ${num(fit)} most typical papers, the most typical first:` : "Every paper, the most typical first:");
  lines.push(...listed.slice(0, fit));
  if (fit < listed.length) lines.push(`…and ${num(listed.length - fit)} more, not listed here because the list is long. All of them are in the view; ask for more groups to split this one.`);
  if (!whole) {
    const top = [...group.papers].sort((a, b) => b.paper.citation_count - a.paper.citation_count)[0];
    if (top && !shown.includes(top)) lines.push("Most cited:", paperLine(top, withSeed));
    if (group.size > shown.length) lines.push(`…and ${num(group.size - shown.length)} more (pass detail_group=${group.number} to list them all).`);
  }
  return lines.join("\n");
}

export function registerClusterTools(server: McpServer): void {
  registerAppTool(server, "cluster_papers", {
    title: "Group Papers by Similarity",
    description: `Divide a set of papers into groups of similar papers, to see what a literature is made of. Uses Semantic Scholar's SPECTER2 embeddings: one vector per paper, made from its title and abstract by a model trained on which papers cite which. The grouping is computed by this server from those vectors (Ward's method), the same way every time.

What is grouped, in this order of precedence:
  - query: the top results of a relevance search (the same search as paper_search, with the same filters)
  - paper_ids: the papers named
  - citations_of: the papers that cite a paper, the newest first. Use this, not paper_citations, when only the grouping is wanted: it fetches the papers without their citing passages.
  - references_of: the papers a paper cites
  - none of these: the most recent list of papers any tool returned (a search, recommendations, an author's papers), of which the first \`limit\` are grouped. After paper_search_bulk that is up to 1,000 papers.

Args:
  - query (string, optional): plain search words
${FILTER_ARGS}
  - paper_ids (string[], optional): up to ${CLUSTER_MAX_PAPERS} papers, in any form paper_get accepts
  - citations_of (string, optional): a paper, in any form paper_get accepts: group the papers citing it
  - references_of (string, optional): a paper: group the papers it cites
  - limit (number): how many papers to group from a search, a citation list or the most recent results (${MIN_TO_GROUP}-${CLUSTER_MAX_PAPERS}, default ${CLUSTER_DEFAULT_PAPERS}). Each 100 papers of a search takes about a second.
  - groups (number, optional): how many groups to make (2-${MAX_GROUPS}). Leave out to have the number chosen: between 3 and 10 (fewer for under 50 papers), the finest division that separates the papers nearly as well as the best one in that range.
  - seed_paper_id (string, optional): a paper to compare the others with. Each paper and group then carries its likeness to it, and the view marks where it falls.
  - detail_group (number, optional): list every paper of this group in the reply, not only the most typical
  - label (string, optional): what the papers are, shown as the view's heading when they come from paper_ids or the most recent results, e.g. "Papers citing Vaswani et al. (2017)"

Returns: the groups, largest first. For each: its size, the words that set its titles apart from the other groups', its span of years, its commonest fields of study, its most typical papers (those nearest the middle of the group) and its most cited paper. The title words are a hint and not a name: read the typical papers to say what a group is about. Groups shade into each other, so a paper near the edge of one could as well sit in the next; the "separation" figure (a silhouette, -1 to 1) is typically small for papers on one topic. Papers without an embedding (Semantic Scholar has none for some) are listed apart. export_papers afterwards exports the whole set; pass a group's paper IDs to export one group. For papers like one paper from the whole corpus, use recommendations_for_paper.`,
    inputSchema: z.object({
      query: z.string().trim().min(1).optional().describe("Plain search words: group the top results of this relevance search"),
      ...FILTERS,
      paper_ids: z.array(PaperIdSchema).min(1).max(CLUSTER_MAX_PAPERS).optional().describe(`Papers to group (up to ${CLUSTER_MAX_PAPERS}). Used when no query is given.`),
      citations_of: PaperIdSchema.optional().describe("Group the papers that cite this paper"),
      references_of: PaperIdSchema.optional().describe("Group the papers this paper cites"),
      limit: z.number().int().min(MIN_TO_GROUP).max(CLUSTER_MAX_PAPERS).default(CLUSTER_DEFAULT_PAPERS).describe(`Papers to group from a search, a citation list or the most recent results (${MIN_TO_GROUP}-${CLUSTER_MAX_PAPERS}, default ${CLUSTER_DEFAULT_PAPERS})`),
      groups: z.number().int().min(2).max(MAX_GROUPS).optional().describe(`How many groups to make (2-${MAX_GROUPS}). Leave out to have it chosen.`),
      seed_paper_id: PaperIdSchema.optional().describe("A paper to compare the others with"),
      detail_group: z.number().int().min(1).max(MAX_GROUPS).optional().describe("List every paper of this group in the reply"),
      label: z.string().trim().min(1).max(200).optional().describe("What the papers are, for the view's heading"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/cluster-papers.html" } },
  }, async ({ query, paper_ids, citations_of, references_of, limit, groups, seed_paper_id, detail_group, label, ...filters }) => {
    try {
      const gathered = query ? await fromSearch(query, filters, limit)
        : paper_ids ? await fromIds(paper_ids, label)
        : citations_of ? await fromCitations("citations", citations_of, limit, label)
        : references_of ? await fromCitations("references", references_of, limit, label)
        : fromLastResults(limit, label);
      await fetchVectors(gathered.papers.map(p => p.id));
      const placed: PaperOutput[] = [];
      const units: Float64Array[] = [];
      const without: PaperOutput[] = [];
      for (const paper of gathered.papers) {
        const vector = unit(vectors.get(paper.id));
        if (vector) {
          placed.push(paper);
          units.push(vector);
        } else {
          without.push(forList(paper));
        }
      }
      const { seed, problem } = seed_paper_id ? await findSeed(seed_paper_id) : { seed: null, problem: null };
      const described = placed.length > 0 ? describeGroups(placed, units, groups, seed) : { groups: [], separation: 0, map_kept: 0, seed: null };
      const output: ClusterPapersOutput = {
        source: { kind: gathered.kind, label: gathered.label },
        considered: gathered.papers.length, left_out: gathered.leftOut, placed: placed.length,
        ...described,
        groups_asked: groups ?? null,
        without_embedding: without, not_found: gathered.notFound, seed_problem: problem,
      };

      const notFound = gathered.notFound.length > 0 ? `Not known to Semantic Scholar: ${gathered.notFound.join(", ")}` : null;
      if (gathered.papers.length === 0) {
        const why = gathered.kind === "search" ? `The search “${query}” found no papers.`
          : gathered.kind === "ids" ? "None of the papers named is known to Semantic Scholar."
          : gathered.kind === "citations" ? "Semantic Scholar lists no papers citing that paper."
          : gathered.kind === "references" ? "Semantic Scholar lists no references for that paper."
          : "There are no papers to group. Pass query, paper_ids, citations_of or references_of, or run a search first.";
        return toolResult([why, notFound].filter(Boolean).join("\n"), output);
      }
      const lines = [`## Papers grouped by similarity: ${gathered.label}`];
      const k = output.groups.length;
      if (placed.length === 0) {
        lines.push(`Semantic Scholar has no embedding for any of the ${num(gathered.papers.length)} papers, so they cannot be grouped.`);
      } else if (k === 1) {
        lines.push(`${num(placed.length)} paper${placed.length === 1 ? "" : "s"}: too few to divide (at least ${MIN_TO_GROUP} with an embedding are needed), so they are shown as one group.`);
      } else {
        lines.push(`${num(placed.length)} papers in ${k} groups, by SPECTER2 embeddings. ${groups ? (k < groups ? `${groups} groups were asked for; there are papers enough for ${k}.` : "The number of groups was asked for.") : "The number of groups was chosen here; pass groups to change it."} Separation ${output.separation.toFixed(2)} (silhouette; near 0 the groups run into each other).`);
      }
      if (gathered.leftOut > 0) lines.push(`Only the first ${num(gathered.papers.length)} were taken; ${num(gathered.leftOut)} more ${gathered.kind === "search" ? "match the search" : gathered.kind === "citations" ? "cite the paper (these are the newest)" : gathered.kind === "references" ? "are cited by it" : "are held"}. Pass limit (up to ${CLUSTER_MAX_PAPERS}) to group more.`);
      if (without.length > 0 && placed.length > 0) lines.push(`${num(without.length)} paper${without.length === 1 ? " has" : "s have"} no embedding and ${without.length === 1 ? "is" : "are"} not placed: ${without.slice(0, 5).map(p => `“${p.title}”`).join(", ")}${without.length > 5 ? ", …" : ""}`);
      if (notFound) lines.push(notFound);
      if (output.seed) lines.push(`Compared with “${output.seed.title}”${output.seed.year ? ` (${output.seed.year})` : ""}: it falls nearest group ${output.seed.nearest_group}${output.seed.in_set ? " and is one of the papers grouped" : ""}. Likeness is the cosine of two embeddings; 1 is identical.`);
      if (problem) lines.push(problem);
      if (detail_group && detail_group > k && k > 0) lines.push(`There is no group ${detail_group}: the groups are numbered 1 to ${k}.`);
      const withSeed = output.seed != null;
      const body = output.groups.map(g => groupText(g, detail_group === g.number, withSeed)).join("\n\n");
      if (k > 1) lines.push("The title words are a hint, not a name: say what each group is about from its typical papers.");
      return toolResult(body ? `${lines.join("\n")}\n\n${body}` : lines.join("\n"), output);
    } catch (error) {
      // Grouping the most recent list leaves it in place, so the call can be made again
      return (query || paper_ids || citations_of || references_of ? listError : toolError)(error);
    }
  });
}
