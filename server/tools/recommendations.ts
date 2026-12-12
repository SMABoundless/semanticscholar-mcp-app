import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { GRAPH_API, MAX_RECOMMENDATIONS, MAX_SEEDS, PAPER_BULK_FIELDS, RECOMMENDATIONS_API, RECOMMENDATION_POOLS } from "../constants.js";
import type { PaperOutput, RecommendationsOutput, SeedPaper } from "../output-types.js";
import { type S2Paper, LONG_LIST_NOTE, MORE_BY_ID, boundedList, forList, num, paperBrief, paperEntry, toPaper } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { idPath, normalizePaperId, s2Request } from "../services/s2-client.js";
import { remember, seenPaper } from "../services/store.js";
import { PaperIdSchema } from "./papers.js";

const LimitSchema = z.number().int().min(1).max(MAX_RECOMMENDATIONS).default(20).describe(`How many recommendations (1-${MAX_RECOMMENDATIONS}, default 20)`);

/**
 * Titles for the papers recommendations are steered by, so the view can name
 * them. Ones already shown come from memory; the rest are fetched together.
 * A title that cannot be found is left blank: the ID alone still works.
 */
async function seeds(ids: string[]): Promise<SeedPaper[]> {
  const known = new Map<string, SeedPaper>();
  const unknown: string[] = [];
  for (const id of ids) {
    const held = seenPaper(id);
    if (held) known.set(id, { id: held.id, title: held.title, year: held.year });
    else unknown.push(id);
  }
  if (unknown.length > 0) {
    try {
      const found = await s2Request<(S2Paper | null)[]>({ base: GRAPH_API, path: "/paper/batch", method: "POST", params: { fields: "paperId,title,year" }, body: { ids: unknown } });
      unknown.forEach((id, i) => {
        const paper = found[i];
        if (paper?.paperId) known.set(id, { id: paper.paperId, title: paper.title?.trim() || null, year: paper.year ?? null });
      });
    } catch {
      // The recommendations matter more than the seeds' titles
    }
  }
  return ids.map(id => known.get(id) ?? { id, title: null, year: null });
}

const seedLine = (s: SeedPaper): string => `- ${s.title ? `“${s.title}”${s.year ? ` (${s.year})` : ""} ` : ""}\`${s.id}\``;

function listText(papers: PaperOutput[]): string {
  return boundedList(papers, { full: paperEntry, brief: paperBrief, more: MORE_BY_ID });
}

export function registerRecommendationTools(server: McpServer): void {
  registerAppTool(server, "recommendations_for_paper", {
    title: "Papers Similar to a Paper",
    description: `Recommend papers similar to one paper, using Semantic Scholar's recommendation model (built on its paper embeddings, not on shared citations or keywords).

Args:
  - paper_id (string): the paper, in any form paper_get accepts
  - from (string): the pool to recommend from: "recent" (papers of roughly the last two months, any field; default) or "all-cs" (all computer science papers, any date)
  - limit (number): how many (1-${MAX_RECOMMENDATIONS}, default 20)

Returns: a numbered list in the same form as paper_search, most similar first. The pools are narrow: for an older paper outside computer science, "recent" finds only new work and "all-cs" may find little. To steer by several papers, with some to move away from, use recommendations_from_lists. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({
      paper_id: PaperIdSchema,
      from: z.enum(RECOMMENDATION_POOLS).default("recent").describe('The pool: "recent" or "all-cs"'),
      limit: LimitSchema,
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/recommendations-for-paper.html" } },
  }, async ({ paper_id, from, limit }) => {
    const id = normalizePaperId(paper_id);
    try {
      const data = await s2Request<{ recommendedPapers?: S2Paper[] | null }>({
        base: RECOMMENDATIONS_API, path: `/papers/forpaper/${idPath(id)}`, params: { from, limit, fields: PAPER_BULK_FIELDS },
      });
      const papers = (data.recommendedPapers ?? []).map(toPaper);
      const [seed] = await seeds([id]);
      remember(papers);
      const output: RecommendationsOutput = { mode: "paper", pool: from, positive: [seed], negative: [], papers: papers.map(forList) };
      const head = `## Papers similar to ${seed.title ? `“${seed.title}”` : `\`${id}\``}\nPool: ${from === "recent" ? "recent papers" : "all computer science papers"}. ${num(papers.length)} recommendations.`;
      return toolResult(papers.length > 0 ? `${head}\n\n${listText(papers)}` : `${head}\nNothing similar in this pool. Try from="${from === "recent" ? "all-cs" : "recent"}", or recommendations_from_lists with several papers.`, output);
    } catch (error) {
      return toolError(error, `paper with the ID ${id}`);
    }
  });

  registerAppTool(server, "recommendations_from_lists", {
    title: "Recommendations from Example Papers",
    description: `Recommend papers from examples: papers to move towards, and optionally papers to move away from. Use it to build a reading list around a few known papers, and refine it by adding the good and bad finds to the two lists and asking again.

Args:
  - positive_paper_ids (string[]): papers the recommendations should resemble (1-${MAX_SEEDS}), in any form paper_get accepts
  - negative_paper_ids (string[]): papers they should not resemble (0-${MAX_SEEDS})
  - limit (number): how many (1-${MAX_RECOMMENDATIONS}, default 20)

Returns: the two lists by title, then a numbered list of recommendations in the same form as paper_search. Recommendations are drawn from recent papers (roughly the last two months), so this finds new work near the examples, not the classic papers of a field. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({
      positive_paper_ids: z.array(PaperIdSchema).min(1).max(MAX_SEEDS).describe(`Papers to move towards (1-${MAX_SEEDS})`),
      negative_paper_ids: z.array(PaperIdSchema).max(MAX_SEEDS).default([]).describe(`Papers to move away from (0-${MAX_SEEDS})`),
      limit: LimitSchema,
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/recommendations-from-lists.html" } },
  }, async ({ positive_paper_ids, negative_paper_ids, limit }) => {
    try {
      const positive = [...new Set(positive_paper_ids.map(normalizePaperId))];
      // A paper on both lists is taken as a positive
      const negative = [...new Set(negative_paper_ids.map(normalizePaperId))].filter(id => !positive.includes(id));
      const data = await s2Request<{ recommendedPapers?: S2Paper[] | null }>({
        base: RECOMMENDATIONS_API, path: "/papers/", method: "POST", params: { limit, fields: PAPER_BULK_FIELDS },
        body: { positivePaperIds: positive, negativePaperIds: negative },
      });
      const papers = (data.recommendedPapers ?? []).map(toPaper);
      const named = await seeds([...positive, ...negative]);
      remember(papers);
      const output: RecommendationsOutput = {
        mode: "lists", pool: null, positive: named.slice(0, positive.length), negative: named.slice(positive.length), papers: papers.map(forList),
      };
      const lines = ["## Recommendations from example papers", `More like these (${output.positive.length}):`, ...output.positive.map(seedLine)];
      if (output.negative.length > 0) lines.push(`Less like these (${output.negative.length}):`, ...output.negative.map(seedLine));
      lines.push("", papers.length > 0 ? `${num(papers.length)} recommendations, from recent papers:` : "No recommendations: nothing recent is close to these examples. Try other or fewer examples.");
      if (papers.length > 0) lines.push("", listText(papers));
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error, "paper for one of those IDs");
    }
  });
}
