// The arithmetic that groups papers by their embeddings, and the helpers of
// the view that shows the groups. No network: the vectors are made here.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIN_TO_GROUP, centres, cosine, groupTerms, groupVectors, layOut, mostGroupsFor, silhouette, squaredDistances, dotTable, titleTerms, unit, wardCuts,
} from "../server/services/clusters.js";
import { allPaperIds, frameFor, nearestPlace, orderPapers, spreadLabels, yearSpan } from "../ui/shared/utils/groups.js";
import { summarize } from "../ui/shared/utils/summary.js";

/** A stand-in for chance that gives the same numbers every time. */
const wobble = (n: number): number => Math.sin(n * 12.9898) * 0.5;

/**
 * Vectors in `clusters` tight clouds, in eight dimensions: cloud c points
 * along axis c, with a small wobble on every axis. Sizes give how many each has.
 */
function clouds(sizes: number[], spread = 0.15): { vectors: Float64Array[]; truth: number[] } {
  const vectors: Float64Array[] = [];
  const truth: number[] = [];
  let n = 0;
  sizes.forEach((size, c) => {
    for (let i = 0; i < size; i++) {
      const v = Array.from({ length: 8 }, (_, d) => (d === c ? 1 : 0) + spread * wobble(++n));
      vectors.push(unit(v)!);
      truth.push(c);
    }
  });
  return { vectors, truth };
}

/** True when two labellings divide the papers the same way, whatever the groups are called. */
function sameDivision(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  const names = new Map<number, number>();
  const taken = new Set<number>();
  for (let i = 0; i < a.length; i++) {
    if (!names.has(a[i])) {
      if (taken.has(b[i])) return false;
      names.set(a[i], b[i]);
      taken.add(b[i]);
    }
    if (names.get(a[i]) !== b[i]) return false;
  }
  return true;
}

test("a vector is scaled to length one, and an empty or zero one is refused", () => {
  const v = unit([3, 4])!;
  assert.deepEqual(Array.from(v), [0.6, 0.8]);
  assert.equal(unit([]), null);
  assert.equal(unit([0, 0, 0]), null);
  assert.equal(unit(null), null);
  assert.equal(unit([Number.NaN, 1]), null);
  assert.ok(Math.abs(cosine(unit(Float32Array.from([1, 1]))!, unit([2, 2])!) - 1) < 1e-6, "typed arrays are accepted");
});

test("Ward's method finds the clouds the vectors were drawn from", () => {
  const { vectors, truth } = clouds([12, 9, 7]);
  const squared = squaredDistances(dotTable(vectors));
  const cuts = wardCuts(squared, vectors.length, 5);
  assert.ok(sameDivision(cuts[3], truth), "three groups are the three clouds");
  assert.deepEqual(new Set(cuts[1]), new Set([0]), "one group holds everything");
  assert.equal(new Set(cuts[5]).size, 5);
  assert.equal(cuts[6], undefined, "no finer than asked");
  // The right number of groups separates best
  const s = (k: number) => silhouette(squared, vectors.length, cuts[k], k);
  assert.ok(s(3) > s(2) && s(3) > s(4) && s(3) > 0.5, `silhouettes ${s(2).toFixed(2)}, ${s(3).toFixed(2)}, ${s(4).toFixed(2)}`);
});

test("the number of groups is chosen, or taken as asked, and the largest group comes first", () => {
  const { vectors, truth } = clouds([7, 15, 10]);
  const chosen = groupVectors(vectors);
  assert.equal(chosen.count, 3);
  assert.ok(sameDivision(chosen.labels, truth));
  const sizes = [0, 0, 0];
  for (const l of chosen.labels) sizes[l]++;
  assert.deepEqual(sizes, [15, 10, 7], "numbered by size");
  assert.ok(chosen.separation > 0.5);
  assert.ok(chosen.tried.every(t => t.groups >= 3), "with 24 papers or more, two groups are not considered");

  const asked = groupVectors(vectors, 2);
  assert.equal(asked.count, 2);
  assert.equal(new Set(asked.labels).size, 2);
  assert.deepEqual(asked.tried, []);

  assert.deepEqual(Array.from(groupVectors(vectors).labels), Array.from(chosen.labels), "the same papers always give the same groups");
});

test("too few papers stay in one group, and a small set may be split in two", () => {
  const few = clouds([4, 3]).vectors;
  assert.ok(few.length < MIN_TO_GROUP);
  const one = groupVectors(few);
  assert.equal(one.count, 1);
  assert.deepEqual(Array.from(one.labels), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(groupVectors([]).count, 0);
  assert.equal(groupVectors(few, 3).count, 1, "asking does not change that");

  const small = clouds([6, 5]);
  const two = groupVectors(small.vectors);
  assert.equal(two.count, 2);
  assert.ok(sameDivision(two.labels, small.truth));

  assert.equal(groupVectors(clouds([5, 5]).vectors, 12).count, 10, "no more groups than papers");
  assert.deepEqual([8, 30, 50, 100, 200, 500].map(mostGroupsFor), [2, 4, 5, 7, 10, 10]);
});

test("the map sets the groups apart, keeps its proportions and is the same every time", () => {
  const { vectors, truth } = clouds([12, 9, 7]);
  const labels = Int32Array.from(truth);
  const outside = unit([0, 0, 0, 0, 1, 0, 0, 0])!;
  const map = layOut(vectors, labels, 3, [vectors[0], outside]);
  assert.equal(map.points.length, vectors.length);
  for (const p of map.points) assert.ok(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1);
  assert.ok(map.points.some(p => Math.abs(p.x) === 1 || Math.abs(p.y) === 1), "the furthest paper reaches the edge");
  assert.ok(map.kept > 0.8 && map.kept <= 1, `three clouds differ along two directions, so the map keeps most of it (${map.kept.toFixed(2)})`);
  // Every paper is nearer the middle of its own group than of any other
  const middle = [0, 1, 2].map(g => {
    const mine = map.points.filter((_, i) => truth[i] === g);
    return { x: mine.reduce((s, p) => s + p.x, 0) / mine.length, y: mine.reduce((s, p) => s + p.y, 0) / mine.length };
  });
  map.points.forEach((p, i) => {
    const d = middle.map(m => Math.hypot(p.x - m.x, p.y - m.y));
    assert.equal(d.indexOf(Math.min(...d)), truth[i], `paper ${i} sits with its group`);
  });
  assert.deepEqual(map.extra[0], map.points[0], "a further vector lands where the same paper does");
  assert.ok(Math.abs(map.extra[1].x) <= 1 && Math.abs(map.extra[1].y) <= 1, "one from elsewhere stays on the map");
  assert.deepEqual(layOut(vectors, labels, 3, [vectors[0], outside]), map);

  // One group leaves both directions to the papers' own spread
  const flat = layOut(vectors, new Int32Array(vectors.length), 1);
  assert.ok(flat.kept > 0.8);
  assert.deepEqual(layOut([], new Int32Array(0), 0), { points: [], extra: [], kept: 1 });
  assert.deepEqual(layOut([vectors[0], vectors[20]], new Int32Array(2), 1).points, [{ x: -1, y: 0 }, { x: 1, y: 0 }]);
});

test("the middle of a group is nearer its own papers than the others'", () => {
  const { vectors, truth } = clouds([10, 10]);
  const mid = centres(vectors, Int32Array.from(truth), 2);
  vectors.forEach((v, i) => assert.ok(cosine(v, mid[truth[i]]) > cosine(v, mid[1 - truth[i]])));
});

test("a title gives its telling words and two-word phrases", () => {
  assert.deepEqual([...titleTerms("A Review of Diabetic Retinopathy Screening using Deep Learning in 2024")].sort(),
    ["deep", "deep learning", "diabetic", "diabetic retinopathy", "learning", "retinopathy", "retinopathy screening", "screening"]);
  assert.deepEqual([...titleTerms("The role of the gut")], ["gut"], "words on either side of a common word do not make a phrase");
});

test("a group is described by the words that set its titles apart", () => {
  const titles = [
    "Diabetic retinopathy screening with fundus images", "Fundus photography for diabetic retinopathy", "Diabetic retinopathy grading from fundus images",
    "Deep learning for diabetic retinopathy detection", "Fundus images and diabetic retinopathy: a study",
    "Breast cancer screening by mammography", "Mammography reading for breast cancer", "Breast cancer risk and mammography screening",
    "Screening mammography in breast cancer detection",
  ];
  const labels = Int32Array.from([0, 0, 0, 0, 0, 1, 1, 1, 1]);
  const [eyes, breast] = groupTerms(titles, labels, 2);
  assert.equal(eyes[0], "diabetic retinopathy", "a word that only comes in one phrase is left to the phrase");
  assert.ok(eyes.includes("fundus images") || eyes.includes("fundus"));
  assert.ok(!eyes.includes("retinopathy") && !eyes.includes("diabetic"), "a word is not said twice");
  assert.ok(breast.includes("breast cancer") && breast.includes("mammography"));
  assert.ok(!eyes.includes("screening") && !breast.includes("detection"), "a word in both groups sets neither apart");
  assert.ok(eyes.length <= 4 && breast.length <= 4);
  // A word in only one title of a group is not telling
  assert.deepEqual(groupTerms(["Alpha beta", "Gamma delta", "Epsilon zeta", "Eta theta"], Int32Array.from([0, 0, 1, 1]), 2), [[], []]);
});

// ---------- The view's helpers ----------

const member = (n: number, over: Record<string, unknown> = {}) => ({
  paper: { id: `p${n}`, citation_count: n * 10, year: 2000 + n, publication_date: null, ...(over.paper as object ?? {}) },
  x: 0, y: 0, centrality: 1 - n / 100, seed_similarity: (over.seed_similarity as number | null | undefined) ?? null,
}) as never;

test("a group's papers can be put in each order", () => {
  const papers = [member(1, { seed_similarity: 0.5 }), member(3, { seed_similarity: 0.9 }), member(2, { seed_similarity: 0.7, paper: { publication_date: "2010-05-01" } })];
  const ids = (order: Parameters<typeof orderPapers>[1]) => orderPapers(papers, order).map((m: { paper: { id: string } }) => m.paper.id);
  assert.deepEqual(ids("typical"), ["p1", "p3", "p2"], "as given: the most typical first");
  assert.deepEqual(ids("cited"), ["p3", "p2", "p1"]);
  assert.deepEqual(ids("newest"), ["p2", "p3", "p1"], "a full date sorts with the years");
  assert.deepEqual(ids("seed"), ["p3", "p2", "p1"]);
  assert.deepEqual(papers.map((m: { paper: { id: string } }) => m.paper.id), ["p1", "p3", "p2"], "the list given is left alone");
});

test("years, IDs and the map's frame", () => {
  assert.equal(yearSpan({ year_from: 2015, year_to: 2024 }), "2015–2024");
  assert.equal(yearSpan({ year_from: 2021, year_to: 2021 }), "2021");
  assert.equal(yearSpan({ year_from: null, year_to: null }), null);
  assert.deepEqual(allPaperIds({ groups: [{ papers: [member(1), member(2)] }, { papers: [member(3)] }] as never, without_embedding: [{ id: "p9" }] as never }), ["p1", "p2", "p3", "p9"]);

  // A wide spread: the width is filled, the height follows, and a step across equals a step up
  const wide = frameFor([{ x: -1, y: -0.2 }, { x: 1, y: 0.2 }], 680, 28, 100, 460);
  const a = wide.place(0, 0);
  const b = wide.place(0.5, 0);
  const c = wide.place(0, 0.5);
  assert.ok(Math.abs((b.px - a.px) - (a.py - c.py)) < 1e-9, "the same scale both ways");
  assert.equal(wide.place(-1, 0).px, 28);
  assert.equal(wide.place(1, 0).px, 652);
  assert.ok(wide.height < 300);
  // A tall spread is held to the height allowed and centred across
  const tall = frameFor([{ x: -0.1, y: -1 }, { x: 0.1, y: 1 }], 680);
  assert.equal(tall.height, 460);
  assert.ok(Math.abs(tall.place(0, 0).px - 340) < 1e-9);
  assert.ok(tall.place(0, 1).py < tall.place(0, -1).py, "up on the map is up in the drawing");
});

test("the pointer finds the nearest dot within reach, and labels are moved apart", () => {
  const places = [{ px: 10, py: 10 }, { px: 50, py: 10 }, { px: 52, py: 12 }];
  assert.equal(nearestPlace(places, 12, 11, 24), 0);
  assert.equal(nearestPlace(places, 53, 13, 24), 2);
  assert.equal(nearestPlace(places, 200, 200, 24), -1);
  assert.equal(nearestPlace([], 0, 0, 24), -1);

  const spread = spreadLabels([{ px: 100, py: 100 }, { px: 100, py: 100 }, { px: 104, py: 100 }, { px: 400, py: 300 }], 26, 680, 400);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(Math.hypot(spread[i].px - spread[j].px, spread[i].py - spread[j].py) >= 25, `labels ${i} and ${j} are apart`);
  assert.deepEqual(spread[3], { px: 400, py: 300 }, "a label with room is left where it was");
  const edge = spreadLabels([{ px: 2, py: 2 }], 26, 680, 400);
  assert.deepEqual(edge, [{ px: 13, py: 13 }], "a label is kept inside the drawing");
});

test("the folded label of a grouping says what was grouped and how", () => {
  const base = { source: { kind: "search", label: "Search: “citation intent”" }, considered: 82, placed: 80, without_embedding: [{}, {}], groups: [{}, {}, {}, {}] };
  assert.deepEqual(summarize("cluster_papers", base), { title: "Grouped: Search: “citation intent”", facts: ["80 papers in 4 groups", "2 not placed"], alerts: [] });
  assert.deepEqual(summarize("cluster_papers", { ...base, considered: 5, placed: 5, without_embedding: [], groups: [{}] }),
    { title: "Grouped: Search: “citation intent”", facts: ["5 papers"], alerts: [{ tone: "warn", text: "Too few to group" }] });
  assert.deepEqual(summarize("cluster_papers", { ...base, considered: 0, placed: 0, without_embedding: [], groups: [] }).alerts, [{ tone: "warn", text: "Nothing found" }]);
});
