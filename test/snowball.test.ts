// Snowballing's workings: which papers become candidates, the order they are
// put in, and what the view works out for itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Link, type LinkFilter, type SeedLinks, bySeeds, linksInWords, parseYears, rankCandidates } from "../server/services/snowball.js";
import { referencesWithheld } from "../server/services/papers.js";
import type { PaperOutput, SnowballCandidate, SnowballOutput, SnowballSeed } from "../server/output-types.js";
import * as view from "../ui/shared/utils/snowball.js";
import { summarize } from "../ui/shared/utils/summary.js";
import { categoryOf } from "../ui/shared/components/BrandBar.js";

const link = (id: string, over: Partial<Link> = {}): Link => ({ id, year: 2020, citations: 10, influential: false, intents: [], ...over });
const all: LinkFilter = { yearFrom: null, yearTo: null, intent: null, influentialOnly: false };
const sides = (backward: Link[] | null, forward: Link[] | null): SeedLinks => ({ backward, forward });

test("a year or a range of years is read, and anything else is not", () => {
  assert.deepEqual(parseYears("2019"), { from: 2019, to: 2019 });
  assert.deepEqual(parseYears("2016-2020"), { from: 2016, to: 2020 });
  assert.deepEqual(parseYears(" 2010- "), { from: 2010, to: null });
  assert.deepEqual(parseYears("-2015"), { from: null, to: 2015 });
  assert.deepEqual(parseYears("2016–2020"), { from: 2016, to: 2020 }, "an en dash, as pasted from a document");
  assert.deepEqual(parseYears("2016:2020"), { from: 2016, to: 2020 });
  for (const bad of ["soon", "", "-", "20", "2020-2016", "2019-03", "last five years"]) assert.equal(parseYears(bad), null, bad);
});

test("candidates are the papers linked to the seeds, without the seeds, the most connected first", () => {
  const seeds = ["s1", "s2", "s3"];
  const read = [
    sides([link("a"), link("b"), link("s2")], [link("c"), link("d", { citations: 50 })]),
    sides([link("a", { influential: true, intents: ["methodology"] }), link("e", { citations: 500 })], [link("c"), link("s1")]),
    sides([link("a")], [link("b"), link("c", { influential: true })]),
  ];
  const { candidates, seedLinks } = rankCandidates(seeds, read, all);
  // a and c are both linked to all three; each has one influential link and three links, and the same citation count, so the ID decides
  // b is linked to two seeds; then the papers linked to one, the more cited first
  assert.deepEqual(candidates.map(c => c.id), ["a", "c", "b", "e", "d"]);
  assert.deepEqual(candidates.map(c => c.seeds), [3, 3, 2, 1, 1]);
  const a = candidates[0];
  assert.deepEqual([a.cited_by_seeds, a.cites_seeds, a.influential_links], [3, 0, 1]);
  assert.deepEqual(a.links, [
    { seed: 1, kind: "cited_by_seed", influential: false, intents: [] },
    { seed: 2, kind: "cited_by_seed", influential: true, intents: ["methodology"] },
    { seed: 3, kind: "cited_by_seed", influential: false, intents: [] },
  ]);
  const b = candidates[2];
  assert.deepEqual([b.cited_by_seeds, b.cites_seeds], [1, 1], "cited by seed 1, and cites seed 3");
  assert.ok(!candidates.some(c => seeds.includes(c.id)), "no seed is a candidate");
  // Seed 1 cites seed 2, and seed 1 is among the papers citing seed 2: one tie, seen from both ends
  assert.deepEqual(seedLinks, [1, 1, 0]);
  assert.deepEqual(bySeeds(candidates), [{ seeds: 3, papers: 2 }, { seeds: 2, papers: 1 }, { seeds: 1, papers: 2 }]);
});

test("the order among papers linked to as many seeds: influential links, then links, then citations", () => {
  const read = [
    sides([link("plain", { citations: 900 }), link("both"), link("strong", { influential: true }), link("cited", { citations: 30 }), link("uncited", { citations: 0 })], [link("both")]),
  ];
  const { candidates } = rankCandidates(["s1"], read, all);
  assert.deepEqual(candidates.map(c => c.id), ["strong", "both", "plain", "cited", "uncited"]);
  assert.equal(candidates[1].seeds, 1, "cited by a seed and citing it is still one seed");
  assert.equal(candidates[1].links.length, 2);
});

test("a citation listed twice counts once, and a seed not read yet contributes nothing", () => {
  const read = [sides([link("a"), link("a")], null), null, sides(null, [link("a"), link("b")])];
  const { candidates, seedLinks } = rankCandidates(["s1", "s2", "s3"], read, all);
  assert.deepEqual(candidates.map(c => [c.id, c.seeds, c.links.length]), [["a", 2, 2], ["b", 1, 1]]);
  assert.deepEqual(seedLinks, [0, 0, 0]);
  assert.deepEqual(rankCandidates(["s1"], [null], all), { candidates: [], seedLinks: [0] });
});

test("filters: the purpose of a link, influential links only, and the candidate's year", () => {
  const read = [
    sides(
      [link("method", { intents: ["methodology"], year: 2015 }), link("strong", { influential: true, intents: ["background"], year: 2021 }), link("plain", { year: 2022 }), link("undated", { year: null })],
      [link("method", { year: 2015 })],
    ),
  ];
  const ids = (filter: Partial<typeof all>) => rankCandidates(["s1"], read, { ...all, ...filter }).candidates.map(c => c.id).sort();
  assert.deepEqual(ids({ intent: "methodology" }), ["method"]);
  assert.equal(rankCandidates(["s1"], read, { ...all, intent: "methodology" }).candidates[0].links.length, 1, "only the link with that purpose is counted");
  assert.deepEqual(ids({ influentialOnly: true }), ["strong"]);
  assert.deepEqual(ids({ yearFrom: 2020 }), ["plain", "strong"]);
  assert.deepEqual(ids({ yearTo: 2015 }), ["method"]);
  assert.deepEqual(ids({ yearFrom: 2015, yearTo: 2021 }), ["method", "strong"]);
  assert.deepEqual(ids({}), ["method", "plain", "strong", "undated"], "a paper without a year is kept when no years are asked for");
});

test("how a paper is linked, in words", () => {
  assert.equal(linksInWords([{ seed: 2, kind: "cites_seed", influential: false, intents: [] }]), "cites seed 2");
  assert.equal(
    linksInWords([
      { seed: 1, kind: "cited_by_seed", influential: false, intents: [] },
      { seed: 4, kind: "cited_by_seed", influential: false, intents: [] },
      { seed: 2, kind: "cites_seed", influential: true, intents: ["methodology"] },
    ]),
    "cited by seeds 1 and 4; cites seed 2 (influential, methodology)",
  );
  assert.equal(
    linksInWords([2, 3, 4, 5].map(seed => ({ seed, kind: "cites_seed" as const, influential: false, intents: seed === 3 ? ["background"] : [] }))),
    "cites seeds 2, 3 (background), 4 and 5",
  );
  assert.equal(linksInWords([]), "");
});

test("an empty reference list is told from one the publisher withholds", () => {
  const notice = "Notice: The following paper fields have been elided by the publisher: {'references'}. Paper or abstract available at https://doi.org/10.1/x.";
  assert.equal(referencesWithheld({ data: null, citingPaperInfo: { openAccessPdf: { disclaimer: notice } } }), true);
  assert.equal(referencesWithheld({ data: [], citingPaperInfo: { openAccessPdf: { disclaimer: notice } } }), true);
  assert.equal(referencesWithheld({ data: [{}], citingPaperInfo: { openAccessPdf: { disclaimer: notice } } }), false, "references were given after all");
  assert.equal(referencesWithheld({ data: null, citingPaperInfo: { openAccessPdf: { disclaimer: "Notice: Paper or abstract available at https://arxiv.org/abs/1." } } }), false);
  assert.equal(referencesWithheld({ data: null, citingPaperInfo: { openAccessPdf: { disclaimer: "Notice: The following paper fields have been elided by the publisher: {'abstract'}." } } }), false);
  assert.equal(referencesWithheld({ data: [] }), false);
});

// ---------- The view ----------

const paper = (id: string, over: Partial<PaperOutput> = {}): PaperOutput => ({
  id, corpus_id: null, title: `Paper ${id}`, authors: [], year: 2020, publication_date: null, venue: null, venue_type: null, volume: null, pages: null,
  types: [], fields_of_study: [], citation_count: 0, influential_citation_count: null, reference_count: null, doi: null, arxiv: null, pmid: null, pmcid: null,
  url: `https://www.semanticscholar.org/paper/${id}`, open_access: false, pdf_url: null, full_text: null, tldr: null, abstract: null, abstract_truncated: false, ...over,
});
const candidate = (id: string, seeds: number, over: Partial<PaperOutput> = {}): SnowballCandidate => ({ paper: paper(id, over), seeds, cited_by_seeds: seeds, cites_seeds: 0, influential_links: 0, links: [] });
const seed = (number: number, over: Partial<SnowballSeed> = {}): SnowballSeed => ({
  number, id: `s${number}`, title: `Seed ${number}`, year: 2019, url: "", citation_count: 10, reference_count: 20, state: "read",
  references_read: 20, references_unmatched: 0, references_withheld: false, citations_read: 10, citations_cut: false, linked_seeds: 0, problem: null, ...over,
});
const output = (over: Partial<SnowballOutput> = {}): SnowballOutput => ({
  direction: "both", seeds_from: "ids", seeds: [seed(1), seed(2), seed(3)], not_found: [], waiting: 0, citations_per_seed: 1000,
  filter: { year: null, intent: null, influential_only: false, min_seeds: 1 },
  candidates_total: 124, by_seeds: [{ seeds: 3, papers: 4 }, { seeds: 2, papers: 20 }, { seeds: 1, papers: 100 }],
  candidates: [candidate("a", 3, { citation_count: 5, publication_date: "2021-03-01", year: 2021 }), candidate("b", 2, { citation_count: 90, year: 2018 }), candidate("c", 1, { citation_count: 40, publication_date: "2024-06-30", year: 2024 })],
  ...over,
});

test("the view: other orders, and the choices for how well connected", () => {
  const data = output();
  assert.deepEqual(view.orderCandidates(data.candidates, "connected").map(c => c.paper.id), ["a", "b", "c"]);
  assert.deepEqual(view.orderCandidates(data.candidates, "cited").map(c => c.paper.id), ["b", "c", "a"]);
  assert.deepEqual(view.orderCandidates(data.candidates, "newest").map(c => c.paper.id), ["c", "a", "b"]);
  assert.deepEqual(data.candidates.map(c => c.paper.id), ["a", "b", "c"], "the list given is left as it was");
  assert.deepEqual(view.minSeedChoices(data), [1, 2, 3]);
  assert.deepEqual(view.minSeedChoices(output({ by_seeds: [] })), [1]);
  assert.deepEqual(view.minSeedChoices(output({ by_seeds: [{ seeds: 14, papers: 1 }] })), [1, 2, 3, 4, 5, 6], "six at most");
  assert.deepEqual([1, 2, 3, 4].map(k => view.linkedToAtLeast(data, k)), [124, 24, 4, 0]);
  assert.equal(view.nextLimit(data), 124, "all of them, when there are fewer than the next step");
  assert.equal(view.nextLimit(output({ candidates_total: 3265 })), 200);
  assert.equal(view.nextLimit(output({ candidates_total: 3265, candidates: Array.from({ length: 300 }, (_, i) => candidate(`p${i}`, 1)) })), 500);
  assert.equal(view.nextLimit(output({ candidates_total: 3265, candidates: Array.from({ length: 500 }, (_, i) => candidate(`p${i}`, 1)) })), null, "500 is the most");
  assert.equal(view.nextLimit(output({ candidates_total: 3 })), null, "all are here");
});

test("the view: ticked papers join the seeds as far as the limit allows", () => {
  const data = output();
  assert.deepEqual(view.withTicked(data, ["a", "b"]), { ids: ["s1", "s2", "s3", "a", "b"], added: 2, left: 0 });
  assert.deepEqual(view.withTicked(data, ["a", "s2", "a"]), { ids: ["s1", "s2", "s3", "a"], added: 1, left: 0 }, "a seed, or a paper ticked twice, is not added again");
  assert.deepEqual(view.withTicked(data, ["a", "b", "c"], 4), { ids: ["s1", "s2", "s3", "a"], added: 1, left: 2 });
  assert.deepEqual(view.withTicked(data, []), { ids: ["s1", "s2", "s3"], added: 0, left: 0 });
  assert.equal(view.MAX_SEEDS, 50);
});

test("the view: words for the direction and for seeds", () => {
  assert.equal(view.directionWords("both"), "the papers the seeds cite and the papers that cite them");
  assert.equal(view.directionWords("backward"), "the papers the seeds cite");
  assert.equal(view.directionWords("forward"), "the papers that cite the seeds");
  assert.equal(view.seedNumbers([3]), "seed 3");
  assert.equal(view.seedNumbers([1, 4]), "seeds 1 and 4");
  assert.equal(view.seedNumbers([1, 2, 5]), "seeds 1, 2 and 5");
});

test("the folded view says how many candidates there are and what is still to do", () => {
  assert.deepEqual(categoryOf("snowball_papers"), { category: "funders", label: "Snowball" });
  assert.deepEqual(summarize("snowball_papers", output()), { title: "Snowballing from 3 seeds", facts: ["124 candidates", "4 linked to all 3 seeds"], alerts: [] });
  assert.deepEqual(
    summarize("snowball_papers", output({ seeds: [seed(1), seed(2), seed(3), seed(4)], by_seeds: [{ seeds: 2, papers: 20 }, { seeds: 1, papers: 100 }], candidates_total: 120 })).facts,
    ["120 candidates", "20 linked to 2 seeds"],
  );
  assert.deepEqual(summarize("snowball_papers", output({ seeds: [seed(1)], by_seeds: [{ seeds: 1, papers: 100 }], candidates_total: 100 })).facts, ["100 candidates"], "one seed: nothing is better connected");
  const waiting = summarize("snowball_papers", output({ seeds: [seed(1), seed(2, { state: "failed" }), seed(3, { state: "waiting" }), seed(4, { state: "waiting" })], waiting: 2, not_found: ["DOI:10.1/x"] }));
  assert.deepEqual(waiting.alerts, [{ tone: "warn", text: "1 of 4 seeds read" }, { tone: "bad", text: "1 not read" }, { tone: "warn", text: "1 not found" }]);
  assert.deepEqual(summarize("snowball_papers", output({ seeds: [], candidates: [], candidates_total: 0, by_seeds: [] })).alerts, [{ tone: "warn", text: "No seeds" }]);
  assert.deepEqual(summarize("snowball_papers", output({ candidates: [], candidates_total: 0, by_seeds: [] })).alerts, [{ tone: "warn", text: "Nothing found" }]);
});
