// What the snowballing view works out for itself. Pure, so it can be tested
// without a browser.
import type { SnowballCandidate, SnowballOutput } from "../../../server/output-types";

/** Most seeds one snowballing takes; the server's limit */
export const MAX_SEEDS = 50;
/** Most candidates one call returns in full; the server's limit */
export const MAX_CANDIDATES = 500;

export type SnowballOrder = "connected" | "cited" | "newest";

/** The candidates in another order. "connected" is the order they arrive in. */
export function orderCandidates(candidates: SnowballCandidate[], order: SnowballOrder): SnowballCandidate[] {
  if (order === "connected") return candidates;
  const sorted = [...candidates];
  if (order === "cited") sorted.sort((a, b) => b.paper.citation_count - a.paper.citation_count);
  else sorted.sort((a, b) => (b.paper.publication_date ?? String(b.paper.year ?? "")).localeCompare(a.paper.publication_date ?? String(a.paper.year ?? "")));
  return sorted;
}

/**
 * The seeds for another round: the present ones, then the ticked candidates,
 * as far as the limit allows. `added` is how many of the ticked went in.
 */
export function withTicked(data: Pick<SnowballOutput, "seeds">, ticked: Iterable<string>, max: number = MAX_SEEDS): { ids: string[]; added: number; left: number } {
  const ids = data.seeds.map((s) => s.id);
  const have = new Set(ids);
  let added = 0;
  let left = 0;
  for (const id of ticked) {
    if (have.has(id)) continue;
    if (ids.length >= max) {
      left++;
      continue;
    }
    ids.push(id);
    have.add(id);
    added++;
  }
  return { ids, added, left };
}

/** The choices for "linked to at least": 1 up to the most seeds any candidate is linked to, six at most. */
export function minSeedChoices(data: Pick<SnowballOutput, "by_seeds" | "filter">): number[] {
  const most = Math.max(1, data.filter.min_seeds, ...data.by_seeds.map((b) => b.seeds));
  return Array.from({ length: Math.min(most, 6) }, (_, i) => i + 1);
}

/** How many candidates are linked to at least this many seeds. */
export function linkedToAtLeast(data: Pick<SnowballOutput, "by_seeds">, seeds: number): number {
  return data.by_seeds.filter((b) => b.seeds >= seeds).reduce((sum, b) => sum + b.papers, 0);
}

/** How many candidates to ask for next: twice as many, at least 200, and no more than there are or the server gives. */
export function nextLimit(data: Pick<SnowballOutput, "candidates" | "candidates_total">): number | null {
  if (data.candidates.length >= data.candidates_total || data.candidates.length >= MAX_CANDIDATES) return null;
  return Math.min(MAX_CANDIDATES, data.candidates_total, Math.max(200, data.candidates.length * 2));
}

/** "the papers the seeds cite and the papers that cite them", for the heading. */
export function directionWords(direction: SnowballOutput["direction"]): string {
  return direction === "backward" ? "the papers the seeds cite" : direction === "forward" ? "the papers that cite the seeds" : "the papers the seeds cite and the papers that cite them";
}

const list = (items: (string | number)[]): string => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** "seed 3", "seeds 1 and 4", "seeds 1, 2 and 5". */
export function seedNumbers(numbers: number[]): string {
  return `seed${numbers.length === 1 ? "" : "s"} ${list(numbers)}`;
}
