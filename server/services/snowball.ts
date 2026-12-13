// Snowballing: from a set of seed papers, the papers they cite and the papers
// that cite them, ranked by how many of the seeds each is linked to.
//
// Everything here is pure: the links are read elsewhere and handed in.
import type { SnowballLink } from "../output-types.js";

/** One end of a citation as it is read from Semantic Scholar: the paper at the other end from the seed. */
export interface Link {
  id: string;
  year: number | null;
  citations: number;
  influential: boolean;
  intents: string[];
}

/** What was read for one seed. A side is null when it was not asked for or not read. */
export interface SeedLinks {
  /** The papers the seed cites */
  backward: Link[] | null;
  /** The papers that cite the seed */
  forward: Link[] | null;
}

export interface LinkFilter {
  yearFrom: number | null;
  yearTo: number | null;
  /** Keep only links whose citing text has this purpose */
  intent: string | null;
  influentialOnly: boolean;
}

export interface Ranked {
  id: string;
  year: number | null;
  citations: number;
  seeds: number;
  cited_by_seeds: number;
  cites_seeds: number;
  influential_links: number;
  links: SnowballLink[];
}

/**
 * A year or a range of years: "2019", "2016-2020", "2010-" (2010 on) or
 * "-2015" (up to 2015). Null when the text is none of these.
 */
export function parseYears(text: string): { from: number | null; to: number | null } | null {
  const range = text.trim().match(/^(\d{4})?\s*[-–:]\s*(\d{4})?$/);
  if (range && (range[1] || range[2])) {
    const from = range[1] ? Number(range[1]) : null;
    const to = range[2] ? Number(range[2]) : null;
    return from != null && to != null && from > to ? null : { from, to };
  }
  const one = text.trim().match(/^\d{4}$/);
  return one ? { from: Number(one[0]), to: Number(one[0]) } : null;
}

/**
 * The candidates: every paper linked to a seed that is not itself a seed,
 * the most connected first. A paper linked to more seeds comes before one
 * linked to fewer; then one with more influential links; then one with more
 * links of either kind; then the more cited; then by ID, so the order is the
 * same every time.
 *
 * `read[i]` holds the links of seed i, or null when that seed has not been
 * read. `seedLinks[i]` counts the other seeds that seed i cites or is cited by.
 */
export function rankCandidates(seedIds: string[], read: (SeedLinks | null)[], filter: LinkFilter): { candidates: Ranked[]; seedLinks: number[] } {
  const seedIndex = new Map(seedIds.map((id, i) => [id, i]));
  const found = new Map<string, Ranked>();
  const between: Set<number>[] = seedIds.map(() => new Set<number>());
  const filtering = filter.yearFrom != null || filter.yearTo != null;

  read.forEach((links, i) => {
    if (!links) return;
    for (const [kind, side] of [["cited_by_seed", links.backward], ["cites_seed", links.forward]] as const) {
      for (const link of side ?? []) {
        const other = seedIndex.get(link.id);
        if (other !== undefined) {
          // A seed that cites another seed is not a candidate; it says the seeds hang together
          if (other !== i) {
            between[i].add(other);
            between[other].add(i);
          }
          continue;
        }
        if (filter.influentialOnly && !link.influential) continue;
        if (filter.intent && !link.intents.includes(filter.intent)) continue;
        // A paper without a year cannot be shown to fall in a range of years
        if (filtering && (link.year == null || (filter.yearFrom != null && link.year < filter.yearFrom) || (filter.yearTo != null && link.year > filter.yearTo))) continue;
        let candidate = found.get(link.id);
        if (!candidate) {
          candidate = { id: link.id, year: link.year, citations: link.citations, seeds: 0, cited_by_seeds: 0, cites_seeds: 0, influential_links: 0, links: [] };
          found.set(link.id, candidate);
        }
        // Semantic Scholar now and then lists one citation twice
        if (candidate.links.some(l => l.seed === i + 1 && l.kind === kind)) continue;
        candidate.links.push({ seed: i + 1, kind, influential: link.influential, intents: link.intents });
      }
    }
  });

  const candidates = [...found.values()];
  for (const c of candidates) {
    c.seeds = new Set(c.links.map(l => l.seed)).size;
    c.cited_by_seeds = c.links.filter(l => l.kind === "cited_by_seed").length;
    c.cites_seeds = c.links.filter(l => l.kind === "cites_seed").length;
    c.influential_links = c.links.filter(l => l.influential).length;
    c.links.sort((a, b) => a.seed - b.seed || a.kind.localeCompare(b.kind));
  }
  candidates.sort((a, b) =>
    b.seeds - a.seeds || b.influential_links - a.influential_links || b.links.length - a.links.length || b.citations - a.citations || a.id.localeCompare(b.id));
  return { candidates, seedLinks: between.map(set => set.size) };
}

/** How many candidates are linked to each number of seeds, most seeds first. */
export function bySeeds(candidates: Pick<Ranked, "seeds">[]): { seeds: number; papers: number }[] {
  const counts = new Map<number, number>();
  for (const c of candidates) counts.set(c.seeds, (counts.get(c.seeds) ?? 0) + 1);
  return [...counts].map(([seeds, papers]) => ({ seeds, papers })).sort((a, b) => b.seeds - a.seeds);
}

const list = (items: string[]): string => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * How a candidate is linked to the seeds, in words:
 * "cited by seeds 1 and 4; cites seed 2 (influential, methodology)".
 */
export function linksInWords(links: SnowballLink[]): string {
  const parts: string[] = [];
  for (const [kind, verb] of [["cited_by_seed", "cited by"], ["cites_seed", "cites"]] as const) {
    const these = links.filter(l => l.kind === kind);
    if (these.length === 0) continue;
    const named = these.map(l => {
      const marks = [l.influential ? "influential" : null, ...l.intents].filter(Boolean);
      return marks.length > 0 ? `${l.seed} (${marks.join(", ")})` : String(l.seed);
    });
    parts.push(`${verb} seed${these.length === 1 ? "" : "s"} ${list(named)}`);
  }
  return parts.join("; ");
}
