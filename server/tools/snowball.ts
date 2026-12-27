import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  GRAPH_API, INTENTS, MAX_BULK_LIMIT, SNOWBALL_BUDGET_MS, SNOWBALL_DEFAULT_CANDIDATES, SNOWBALL_DEFAULT_CITATIONS, SNOWBALL_HELD_MS,
  SNOWBALL_LINK_FIELDS, SNOWBALL_LINKS_HELD, SNOWBALL_MAX_CANDIDATES, SNOWBALL_MAX_CITATIONS, SNOWBALL_MAX_SEEDS,
} from "../constants.js";
import type { PaperOutput, SnowballCandidate, SnowballOutput, SnowballSeed } from "../output-types.js";
import { type S2Edge, type S2Page, LONG_LIST_NOTE, boundedList, forList, num, paperBrief, paperEntry, referencesWithheld } from "../services/papers.js";
import { READ_ONLY_ANNOTATIONS, listError, toolError, toolResult } from "../services/result.js";
import { S2Error, errorMessage, s2Request } from "../services/s2-client.js";
import { type Link, type SeedLinks, bySeeds, linksInWords, parseYears, rankCandidates } from "../services/snowball.js";
import { lastPapers, papersById, remember } from "../services/store.js";
import { PaperIdSchema } from "./papers.js";

type Side = "references" | "citations";

/** One side of one seed, as far as it has been read. */
interface Held {
  at: number;
  links: Link[];
  /** Links read from Semantic Scholar, with or without a paper at the far end: where the next page starts */
  read: number;
  /** Whether there are no more to read */
  complete: boolean;
  /** Links without a paper at the far end: references Semantic Scholar could not match */
  unmatched: number;
  /** A reference list the publisher does not let Semantic Scholar give out */
  withheld: boolean;
}

// What has been read, by seed and side, so that carrying on after the time
// ran out, or asking again with a filter changed, reads nothing twice
const held = new Map<string, Held>();

/** How long one call may go on starting new seeds. The tests change it. */
export const snowballBudget = { ms: SNOWBALL_BUDGET_MS };

/** Forgets the links held. For the tests. */
export function clearSnowball(): void {
  held.clear();
}

function keep(key: string, entry: Held): void {
  held.delete(key); // re-inserting moves it to the newest end
  held.set(key, entry);
  let total = 0;
  for (const each of held.values()) total += each.links.length;
  for (const [oldest, each] of held) {
    if (total <= SNOWBALL_LINKS_HELD || oldest === key) break;
    total -= each.links.length;
    held.delete(oldest);
  }
}

/** A seed has at most this many references or citations within reach: Semantic Scholar stops at 10,000 */
const REACH = 9000;

/** Reads one side of a seed until `want` links have been read or there are no more. */
async function readSide(id: string, side: Side, want: number): Promise<Held> {
  const key = `${id}:${side}`;
  const before = held.get(key);
  const entry: Held = before && Date.now() - before.at <= SNOWBALL_HELD_MS ? before : { at: Date.now(), links: [], read: 0, complete: false, unmatched: 0, withheld: false };
  while (!entry.complete && entry.read < want) {
    const data = await s2Request<S2Page<S2Edge>>({
      base: GRAPH_API, path: `/paper/${id}/${side}`,
      params: { fields: SNOWBALL_LINK_FIELDS, offset: entry.read, limit: Math.min(MAX_BULK_LIMIT, want - entry.read) },
    });
    const edges = data.data ?? [];
    if (side === "references" && referencesWithheld(data)) entry.withheld = true;
    for (const edge of edges) {
      const paper = side === "citations" ? edge.citingPaper : edge.citedPaper;
      if (!paper?.paperId) {
        entry.unmatched++;
        continue;
      }
      entry.links.push({ id: paper.paperId, year: paper.year ?? null, citations: paper.citationCount ?? 0, influential: Boolean(edge.isInfluential), intents: edge.intents ?? [] });
    }
    entry.read += edges.length;
    if (data.next == null || edges.length === 0) entry.complete = true;
    // Kept page by page, so a failure part-way loses nothing already read
    keep(key, entry);
  }
  return entry;
}

/** Whether a side is already in memory as far as it is wanted, so reading it costs nothing. */
function isHeld(id: string, side: Side, want: number): boolean {
  const entry = held.get(`${id}:${side}`);
  return entry != null && Date.now() - entry.at <= SNOWBALL_HELD_MS && (entry.complete || entry.read >= want);
}

/** A failure that will meet the next seed too: going too fast, the service down, no answer. */
const lasting = (e: unknown): boolean => (e instanceof S2Error && (e.status === 429 || e.status >= 500)) || (e instanceof Error && e.name === "TimeoutError");

const plural = (n: number, one: string, many = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;

/** "3", "1 and 4", "1, 2 and 5" */
const numbered = (numbers: number[]): string => (numbers.length <= 2 ? numbers.join(" and ") : `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`);

function seedLine(seed: SnowballSeed): string {
  const name = `${seed.number}. ${seed.title}${seed.year ? ` (${seed.year})` : ""}`;
  const id = `ID: \`${seed.id}\``;
  if (seed.state === "waiting") return `${name} — not read yet — ${id}`;
  if (seed.state === "failed") return `${name} — could not be read: ${seed.problem} — ${id}`;
  const facts = [
    seed.references_read == null ? null
      : seed.references_withheld ? `its ${seed.reference_count ? `${num(seed.reference_count)} ` : ""}references are withheld by the publisher`
      : seed.references_read === 0 && seed.references_unmatched === 0 ? "Semantic Scholar lists no references for it"
      : `${plural(seed.references_read, "reference")} read${seed.references_unmatched > 0 ? ` (${num(seed.references_unmatched)} more are not matched to a paper)` : ""}`,
    seed.citations_read != null
      ? seed.citations_cut
        ? `the newest ${num(seed.citations_read)} of its ${num(seed.citation_count)} citing papers read`
        : `${plural(seed.citations_read, "citing paper")} read`
      : null,
    seed.linked_seeds > 0 ? `linked to ${plural(seed.linked_seeds, "other seed")}` : null,
  ].filter(Boolean);
  return `${name} — ${facts.join(" — ")} — ${id}`;
}

const DIRECTIONS = ["both", "backward", "forward"] as const;

export function registerSnowballTools(server: McpServer): void {
  registerAppTool(server, "snowball_papers", {
    title: "Snowball from Seed Papers",
    description: `Find papers by citation chasing ("snowballing"): starting from papers already known to be relevant (the seeds), gather the papers they cite (backward) and the papers that cite them (forward), remove repeats and the seeds themselves, and rank what is left by how many of the seeds each paper is linked to. A paper tied to several seeds is likely to belong with them, whatever words it uses, which is why this finds papers a keyword search misses. Use it for a literature or systematic review once a few relevant papers are in hand.

Args:
  - seed_ids (string[], optional): the seed papers (1-${SNOWBALL_MAX_SEEDS}), in any form paper_get accepts. Leave out to use the most recent list of papers any tool returned (its first ${SNOWBALL_MAX_SEEDS}); name them whenever the user has chosen particular papers.
  - direction (string): both (default), backward (only the papers the seeds cite) or forward (only the papers citing the seeds)
  - citations_per_seed (number): how many citing papers to read for each seed (100-${num(SNOWBALL_MAX_CITATIONS)}, default ${num(SNOWBALL_DEFAULT_CITATIONS)}). Semantic Scholar gives the newest first, so a seed cited more often than this contributes only its newest citing papers. Each 1,000 takes about two seconds a seed.
  - min_seeds (number): keep only papers linked to at least this many seeds (default 1)
  - year (string, optional): keep only papers published in this year or range: "2019", "2016-2020", "2010-" or "-2015"
  - intent (string, optional): count only links whose citing text has this purpose: background, methodology or result. With forward and methodology, for instance, this finds papers that used the seeds' methods.
  - influential_only (boolean): count only links Semantic Scholar judges influential (the cited paper strongly shaped the citing one)
  - limit (number): how many of the most connected papers to return in full (1-${SNOWBALL_MAX_CANDIDATES}, default ${SNOWBALL_DEFAULT_CANDIDATES})

Returns: the seeds with what was read for each; how many candidate papers are linked to each number of seeds; then the candidates, the most connected first, each with which seeds it is cited by and which it cites, and for each link whether it is influential and what it is for. Among papers linked to the same number of seeds, those with more influential links come first, then the more cited. With one seed every candidate is linked once, so the order is by influence and citation count only; several seeds are what make the ranking tell.

About a dozen seeds can be read in one call. With more, the reply says how many are still waiting: call again with the same arguments to carry on, and nothing already read is read again. The same holds for changing min_seeds, year, intent, influential_only or limit afterwards: it costs one request, not a new reading.

Limits: one step only (the seeds' own references and citing papers, not theirs in turn); some publishers withhold their papers' reference lists from Semantic Scholar, and the reply names the seeds whose references could not be read for that reason; references Semantic Scholar could not match to a paper are counted and left out; the newest citing papers often have no purpose recorded yet, so the intent filter passes over them. export_papers afterwards exports the candidates returned. ${LONG_LIST_NOTE}`,
    inputSchema: z.object({
      seed_ids: z.array(PaperIdSchema).min(1).max(SNOWBALL_MAX_SEEDS).optional().describe(`The seed papers (1-${SNOWBALL_MAX_SEEDS}). Leave out to use the most recent list of papers.`),
      direction: z.enum(DIRECTIONS).default("both").describe("both, backward (the papers the seeds cite) or forward (the papers citing the seeds)"),
      citations_per_seed: z.number().int().min(100).max(SNOWBALL_MAX_CITATIONS).default(SNOWBALL_DEFAULT_CITATIONS).describe(`Citing papers to read for each seed, newest first (100-${SNOWBALL_MAX_CITATIONS}, default ${SNOWBALL_DEFAULT_CITATIONS})`),
      min_seeds: z.number().int().min(1).max(SNOWBALL_MAX_SEEDS).default(1).describe("Keep only papers linked to at least this many seeds"),
      year: z.string().trim().optional().describe('Keep only papers published in this year or range: "2019", "2016-2020", "2010-" or "-2015"'),
      intent: z.enum(INTENTS).optional().describe("Count only links whose citing text has this purpose"),
      influential_only: z.boolean().default(false).describe("Count only links Semantic Scholar judges influential"),
      limit: z.number().int().min(1).max(SNOWBALL_MAX_CANDIDATES).default(SNOWBALL_DEFAULT_CANDIDATES).describe(`How many of the most connected papers to return in full (1-${SNOWBALL_MAX_CANDIDATES}, default ${SNOWBALL_DEFAULT_CANDIDATES})`),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://semanticscholar/snowball-papers.html" } },
  }, async ({ seed_ids, direction, citations_per_seed, min_seeds, year, intent, influential_only, limit }) => {
    // Seeds taken from the most recent list: a failure must leave that list, so the call can be made again
    const named = seed_ids && seed_ids.length > 0;
    try {
      const years = year ? parseYears(year) : { from: null, to: null };
      if (!years) {
        return { isError: true, content: [{ type: "text" as const, text: `The year "${year}" is not one this tool reads. Give one year or a range: "2019", "2016-2020", "2010-" or "-2015".` }] };
      }
      const started = Date.now();
      const gathered: { papers: PaperOutput[]; notFound: string[] } = named ? await papersById(seed_ids) : { papers: lastPapers().slice(0, SNOWBALL_MAX_SEEDS), notFound: [] };
      const seedPapers = gathered.papers.slice(0, SNOWBALL_MAX_SEEDS);
      const filter = { year: year || null, intent: intent ?? null, influential_only, min_seeds };
      const base = { direction, seeds_from: named ? "ids" as const : seedPapers.length > 0 ? "last_results" as const : "none" as const, not_found: gathered.notFound, citations_per_seed, filter };
      const notFound = gathered.notFound.length > 0 ? `Not known to Semantic Scholar: ${gathered.notFound.join(", ")}` : null;
      if (seedPapers.length === 0) {
        const output: SnowballOutput = { ...base, seeds: [], waiting: 0, candidates_total: 0, by_seeds: [], candidates: [] };
        return toolResult(named ? `None of the seed papers named is known to Semantic Scholar. ${notFound}` : "There are no papers to start from. Pass seed_ids, or run a search first.", output);
      }

      // Read each seed's links, the ones already in memory first, until the time allowed is used
      const wantBackward = direction !== "forward";
      const wantForward = direction !== "backward";
      const read: (SeedLinks | null)[] = seedPapers.map(() => null);
      const seeds: SnowballSeed[] = seedPapers.map((p, i) => ({
        number: i + 1, id: p.id, title: p.title, year: p.year, url: p.url, citation_count: p.citation_count, reference_count: p.reference_count,
        state: "waiting", references_read: null, references_unmatched: 0, references_withheld: false, citations_read: null, citations_cut: false, linked_seeds: 0, problem: null,
      }));
      let stopped = false;
      for (let i = 0; i < seeds.length; i++) {
        const seed = seeds[i];
        const free = (!wantBackward || isHeld(seed.id, "references", REACH)) && (!wantForward || isHeld(seed.id, "citations", citations_per_seed));
        // A seed still to be read is not started once the time is used; one already in memory costs nothing
        if (!free && (stopped || Date.now() - started > snowballBudget.ms)) continue;
        try {
          const backward = wantBackward ? await readSide(seed.id, "references", REACH) : null;
          const forward = wantForward ? await readSide(seed.id, "citations", citations_per_seed) : null;
          read[i] = { backward: backward?.links ?? null, forward: forward?.links ?? null };
          seed.state = "read";
          seed.references_read = backward ? backward.links.length : null;
          seed.references_unmatched = backward?.unmatched ?? 0;
          seed.references_withheld = backward?.withheld ?? false;
          seed.citations_read = forward ? forward.links.length : null;
          seed.citations_cut = forward ? !forward.complete : false;
        } catch (e) {
          seed.state = "failed";
          seed.problem = errorMessage(e, "links for this paper");
          if (lasting(e)) stopped = true;
        }
      }

      const ranked = rankCandidates(seeds.map(s => s.id), read, { yearFrom: years.from, yearTo: years.to, intent: intent ?? null, influentialOnly: influential_only });
      seeds.forEach((seed, i) => { seed.linked_seeds = ranked.seedLinks[i]; });
      const kept = ranked.candidates.filter(c => c.seeds >= min_seeds);
      const top = kept.slice(0, limit);
      // Only the candidates returned are asked for in full: one request for up to 500
      const details = top.length > 0 ? await papersById(top.map(c => c.id)) : { papers: [], notFound: [] };
      const byId = new Map(details.papers.map(p => [p.id, p]));
      const candidates: SnowballCandidate[] = [];
      for (const c of top) {
        const paper = byId.get(c.id);
        if (!paper) continue;
        candidates.push({ paper: forList(paper), seeds: c.seeds, cited_by_seeds: c.cited_by_seeds, cites_seeds: c.cites_seeds, influential_links: c.influential_links, links: c.links });
      }
      if (candidates.length > 0) remember(candidates.map(c => byId.get(c.paper.id)!));

      const waiting = seeds.filter(s => s.state === "waiting").length;
      const failed = seeds.filter(s => s.state === "failed").length;
      const done = seeds.length - waiting - failed;
      const output: SnowballOutput = { ...base, seeds, waiting, candidates_total: kept.length, by_seeds: bySeeds(ranked.candidates), candidates };

      const n = seeds.length;
      const lines = [`## Snowballing from ${plural(n, "seed paper")}`];
      lines.push(direction === "both" ? "Backward and forward: the papers the seeds cite, and the papers that cite the seeds."
        : direction === "backward" ? "Backward only: the papers the seeds cite."
        : "Forward only: the papers that cite the seeds.");
      if (!named) lines.push(`The seeds are the most recent list of papers${lastPapers().length > n ? ` (its first ${n})` : ""}.`);
      if (notFound) lines.push(notFound);
      const again = `Call snowball_papers again with these seed_ids and the same other arguments: ${JSON.stringify(seeds.map(s => s.id))}`;
      if (waiting > 0) {
        lines.push(`**${num(done)} of the ${num(n)} seeds have been read so far**, because one call may only take so long; the ranking below covers those ${num(done)}. ${again}. What has been read is kept and is not read again.`);
      }
      if (failed > 0) lines.push(`${plural(failed, "seed")} could not be read (see the list of seeds). ${waiting > 0 ? "The next call tries again." : `${again}, to try again.`}`);

      const filters = [
        year ? `published ${year}` : null, intent ? `links for ${intent} only` : null, influential_only ? "influential links only" : null,
        min_seeds > 1 ? `linked to at least ${min_seeds} seeds` : null,
      ].filter(Boolean);
      if (filters.length > 0) lines.push(`Kept: ${filters.join("; ")}.`);
      if (ranked.candidates.length === 0) {
        lines.push(done === 0 ? "No seed has been read, so there are no candidates yet."
          : filters.length > 0 ? "No paper linked to the seeds passes these filters."
          : "Semantic Scholar lists no references or citing papers for the seeds read.");
      } else {
        lines.push(`${plural(ranked.candidates.length, "candidate paper")}, the seeds themselves left out. ${output.by_seeds.map(b => `Linked to ${plural(b.seeds, "seed")}: ${num(b.papers)}`).join("; ")}.`);
        if (min_seeds > 1 && kept.length === 0) lines.push(`None is linked to ${min_seeds} seeds or more. Pass a lower min_seeds.`);
        if (done === 1 && n === 1) lines.push("With one seed every candidate is linked once, so they are ordered by influential links, then by citation count. Add seeds to rank by connection.");
      }
      const withheld = seeds.filter(s => s.references_withheld);
      if (withheld.length > 0) {
        lines.push(`**The publisher${withheld.length === 1 ? "" : "s"} of seed${withheld.length === 1 ? "" : "s"} ${numbered(withheld.map(s => s.number))} withhold${withheld.length === 1 ? "s its reference list" : " their reference lists"} from Semantic Scholar**, so the papers ${withheld.length === 1 ? "it cites" : "they cite"} are not among the candidates. Tell the user: ${withheld.length === 1 ? "that reference list needs" : "those reference lists need"} checking by hand, or in another index.`);
      }
      const cut = seeds.filter(s => s.citations_cut);
      if (cut.length > 0) lines.push(`For ${cut.length === 1 ? `seed ${cut[0].number}` : `${num(cut.length)} seeds`} only the newest citing papers were read (see the list of seeds). Pass citations_per_seed (up to ${num(SNOWBALL_MAX_CITATIONS)}) to read more.`);
      lines.push("", "### Seeds", ...seeds.map(seedLine));

      if (candidates.length > 0) {
        lines.push("", kept.length > candidates.length
          ? `### The ${num(candidates.length)} most connected of ${num(kept.length)} candidates`
          : `### ${plural(candidates.length, "candidate")}, the most connected first`);
        if (kept.length > candidates.length) lines.push(`Pass limit (up to ${SNOWBALL_MAX_CANDIDATES}) for more, or min_seeds to keep only the better connected.`);
        lines.push("In each: “cited by seed 2” means seed 2 cites the paper; “cites seed 2” means the paper cites seed 2.", "");
        lines.push(boundedList(candidates, {
          full: (c, index) => `${paperEntry(c.paper, index)}\n**Linked to ${num(c.seeds)} of ${num(n)} seed${n === 1 ? "" : "s"}:** ${linksInWords(c.links)}`,
          brief: (c, index) => paperBrief(c.paper, index, `linked to ${plural(c.seeds, "seed")}: ${linksInWords(c.links)}`),
          more: "All of them are in the view and held for export_papers. To read fewer of them in full, pass a smaller limit or a higher min_seeds; to read one in full, pass its ID to paper_get.",
        }));
      }
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return (named ? listError : toolError)(error);
    }
  });
}
